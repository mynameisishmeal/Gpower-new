const { autoUpdater } = require('electron-updater');
const { app, ipcMain } = require('electron');
const { spawn } = require('child_process');
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');

const FORCE_UPDATE_GRACE_MS = 5 * 60 * 1000; // 5 minutes to wrap up before mandatory restart
const CHECK_INTERVAL_MS = 15 * 60 * 1000; // Check every 15 minutes for prompt detection
const STALE_TEMP_AGE_MS = 30 * 60 * 1000; // Clean up leftover temp monitor files older than 30 min
const ACTIVE_LOCK_MAX_AGE_MS = 15 * 60 * 1000; // Max lifetime of an active install lock file
const UPDATE_LOCK_PATH = path.join(os.tmpdir(), 'gpower-update-in-progress.json');

let mainWindowRef = null;
let updaterInitialized = false;
let ipcSetupDone = false;
let checkIntervalId = null;
let forceInstallTimer = null;
let forceInstallAt = null;
let downloadedVersion = null;
let downloadedFilePath = '';
let downloadingVersion = null;
let checkingInProgress = false;
let isInstalling = false;
let monitorSpawned = false;
let latestStatus = null;
let beforeQuitAndInstallHook = null;

function compareSemver(a, b) {
  const parse = (v) =>
    String(v || '')
      .replace(/^v/i, '')
      .split('-')[0]
      .split('.')
      .map((part) => {
        const num = parseInt(part, 10);
        return Number.isFinite(num) ? num : 0;
      });
  const pa = parse(a);
  const pb = parse(b);
  const len = Math.max(pa.length, pb.length, 3);
  for (let i = 0; i < len; i++) {
    const va = pa[i] || 0;
    const vb = pb[i] || 0;
    if (va !== vb) return va > vb ? 1 : -1;
  }
  return 0;
}

function resolveDesktopLogPath() {
  try {
    if (app && typeof app.getPath === 'function') {
      const userDataDir = app.getPath('userData');
      if (userDataDir) {
        return path.join(userDataDir, 'gpower-desktop.log');
      }
    }
  } catch {
    // ignore
  }
  return path.join(os.tmpdir(), 'gpower-desktop.log');
}

function cleanupStaleMonitorFiles() {
  try {
    const tmpDir = os.tmpdir();
    const entries = fs.readdirSync(tmpDir);
    const now = Date.now();
    for (const entry of entries) {
      if (
        /^gpower_updating_[0-9a-f-]+\.(ps1|vbs)$/i.test(entry) ||
        /^gpower_update_cfg_[0-9a-f-]+\.json$/i.test(entry)
      ) {
        const fullPath = path.join(tmpDir, entry);
        try {
          const stat = fs.statSync(fullPath);
          if (now - stat.mtimeMs > STALE_TEMP_AGE_MS) {
            fs.unlinkSync(fullPath);
          }
        } catch {
          // ignore individual cleanup errors
        }
      }
    }
  } catch {
    // ignore temp scan errors
  }
}

function isProcessAlive(pid) {
  if (typeof pid !== 'number' || !Number.isInteger(pid) || pid <= 0) {
    return false;
  }
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    // EPERM means the process exists even if signaling is denied
    return Boolean(err && err.code === 'EPERM');
  }
}

/**
 * Checks if a Gpower CRM background update monitor is actively tracking an NSIS upgrade.
 * Automatically clears stale lock files if the monitor process is no longer alive.
 */
function getActiveBackgroundUpdateState() {
  if (process.platform !== 'win32') return null;
  try {
    if (!fs.existsSync(UPDATE_LOCK_PATH)) return null;
    const raw = fs.readFileSync(UPDATE_LOCK_PATH, 'utf8');
    const data = JSON.parse(raw);
    const activePhases = new Set(['closing', 'uninstalling', 'installing']);
    const startedMs = data?.startedAt ? Date.parse(data.startedAt) : 0;
    const isRecent = Number.isFinite(startedMs) && Date.now() - startedMs < ACTIVE_LOCK_MAX_AGE_MS;
    const alive = isProcessAlive(data?.monitorPid);

    if (activePhases.has(data?.phase) && isRecent && alive) {
      return data;
    }

    // Stale or finished lock — remove cleanly so startup is never blocked
    try {
      fs.unlinkSync(UPDATE_LOCK_PATH);
    } catch {
      // ignore
    }
    return null;
  } catch {
    try {
      if (fs.existsSync(UPDATE_LOCK_PATH)) fs.unlinkSync(UPDATE_LOCK_PATH);
    } catch {
      // ignore
    }
    return null;
  }
}

/**
 * Launches a detached Windows GUI progress monitor via wscript.exe -> powershell.exe -STA.
 *
 * Why wscript.exe instead of spawning powershell.exe directly with { detached: true }?
 * On Windows, Node's `detached: true` sets `DETACHED_PROCESS`, causing Windows PowerShell 5.1
 * (a console-subsystem binary) to exit immediately with code 0 without executing `-File`.
 * Spawning `wscript.exe` (a GUI-subsystem host) launches PowerShell cleanly with `SW_HIDE`,
 * detaches it from Electron's process tree so it survives `app.quit()`, shows ZERO black console
 * flash, and renders a topmost live WinForms status window from `os.tmpdir()` (so install-dir
 * files are never locked during NSIS uninstall/reinstall).
 */
function spawnWindowsUpdateProgressDialog({
  targetVersion = '',
  currentVersion = '',
  pendingInstallerPath = '',
  autoRelaunch = true,
  testMode = false,
  testDurationSeconds = 0,
} = {}) {
  if (process.platform !== 'win32') return { spawned: false };

  try {
    const unpackedElectronDir = process.resourcesPath
      ? path.join(process.resourcesPath, 'app.asar.unpacked', 'electron')
      : null;
    const srcPs1 =
      unpackedElectronDir && fs.existsSync(path.join(unpackedElectronDir, 'update-monitor.ps1'))
        ? path.join(unpackedElectronDir, 'update-monitor.ps1')
        : path.join(__dirname, 'update-monitor.ps1');
    const srcVbs =
      unpackedElectronDir && fs.existsSync(path.join(unpackedElectronDir, 'launch-monitor.vbs'))
        ? path.join(unpackedElectronDir, 'launch-monitor.vbs')
        : path.join(__dirname, 'launch-monitor.vbs');
    if (!fs.existsSync(srcPs1) || !fs.existsSync(srcVbs)) {
      console.warn('[AutoUpdater] Monitor scripts missing in electron directory; skipping overlay.');
      return { spawned: false };
    }

    const runId = crypto.randomUUID();
    const tmpDir = os.tmpdir();
    const tempPs1 = path.join(tmpDir, `gpower_updating_${runId}.ps1`);
    const tempVbs = path.join(tmpDir, `gpower_updating_${runId}.vbs`);
    const tempCfg = path.join(tmpDir, `gpower_update_cfg_${runId}.json`);

    fs.copyFileSync(srcPs1, tempPs1);
    fs.copyFileSync(srcVbs, tempVbs);

    const safeTargetVersion =
      typeof targetVersion === 'string' && /^[0-9A-Za-z._-]{1,32}$/.test(targetVersion)
        ? targetVersion
        : '';
    const safeCurrentVersion =
      typeof currentVersion === 'string' && /^[0-9A-Za-z._-]{1,32}$/.test(currentVersion)
        ? currentVersion
        : '';

    const exeName = path.basename(process.execPath, '.exe') || 'Gpower CRM';
    const installDir = path.dirname(process.execPath);

    const configPayload = {
      targetVersion: safeTargetVersion,
      currentVersion: safeCurrentVersion,
      oldPid: process.pid,
      processName: exeName,
      installDir,
      appExePath: process.execPath,
      pendingInstallerPath: typeof pendingInstallerPath === 'string' ? pendingInstallerPath : '',
      autoRelaunch: Boolean(autoRelaunch),
      scriptPath: tempPs1,
      vbsPath: tempVbs,
      lockPath: UPDATE_LOCK_PATH,
      logPath: resolveDesktopLogPath(),
      testMode: Boolean(testMode),
      testDurationSeconds: Number.isFinite(testDurationSeconds) ? testDurationSeconds : 0,
    };

    fs.writeFileSync(tempCfg, JSON.stringify(configPayload, null, 2), 'utf8');

    const child = spawn('wscript.exe', ['//B', '//Nologo', tempVbs, tempPs1, tempCfg], {
      detached: true,
      stdio: 'ignore',
      windowsHide: true,
    });
    child.unref();

    console.log(
      `[AutoUpdater] Launched Windows on-screen update monitor (wscript PID=${child.pid}, target=${safeTargetVersion || 'unknown'}, autoRelaunch=${Boolean(autoRelaunch)})`
    );

    return {
      spawned: true,
      pid: child.pid,
      tempPs1,
      tempVbs,
      tempCfg,
    };
  } catch (err) {
    console.warn('[AutoUpdater] Could not open Windows progress dialog:', err?.message || err);
    return { spawned: false, error: err?.message || String(err) };
  }
}

function sanitizeStatusPayload(status, payload = {}) {
  const clean = {
    status,
    timestamp: new Date().toISOString(),
  };

  if (typeof payload.version === 'string') clean.version = payload.version;
  if (typeof payload.releaseDate === 'string') clean.releaseDate = payload.releaseDate;
  if (typeof payload.releaseNotes === 'string') clean.releaseNotes = payload.releaseNotes;
  if (typeof payload.percent === 'number' && Number.isFinite(payload.percent)) {
    clean.percent = payload.percent;
  }
  if (typeof payload.bytesPerSecond === 'number' && Number.isFinite(payload.bytesPerSecond)) {
    clean.bytesPerSecond = payload.bytesPerSecond;
  }
  if (typeof payload.transferred === 'number' && Number.isFinite(payload.transferred)) {
    clean.transferred = payload.transferred;
  }
  if (typeof payload.total === 'number' && Number.isFinite(payload.total)) {
    clean.total = payload.total;
  }
  if (typeof payload.message === 'string') clean.message = payload.message;
  if (typeof payload.forceUpdate === 'boolean') clean.forceUpdate = payload.forceUpdate;
  if (typeof payload.forceInstallAt === 'number' && Number.isFinite(payload.forceInstallAt)) {
    clean.forceInstallAt = payload.forceInstallAt;
  }
  if (typeof payload.gracePeriodMs === 'number' && Number.isFinite(payload.gracePeriodMs)) {
    clean.gracePeriodMs = payload.gracePeriodMs;
  }

  return clean;
}

function sendStatusToWindow(status, payload = {}) {
  const cleanPayload = sanitizeStatusPayload(status, payload);
  latestStatus = cleanPayload;
  console.log(`[AutoUpdater] ${status}`, cleanPayload);
  if (mainWindowRef && !mainWindowRef.isDestroyed()) {
    mainWindowRef.webContents.send('update:status', cleanPayload);
  }
}

function resolvePendingInstallerPath(targetVersion) {
  if (downloadedFilePath && fs.existsSync(downloadedFilePath)) {
    return downloadedFilePath;
  }
  try {
    const helperFile = autoUpdater?.downloadedUpdateHelper?.file;
    if (typeof helperFile === 'string' && helperFile && fs.existsSync(helperFile)) {
      return helperFile;
    }
  } catch {
    // ignore
  }
  if (process.platform === 'win32' && targetVersion && process.env.LOCALAPPDATA) {
    const fallback = path.join(
      process.env.LOCALAPPDATA,
      'gpower-nextjs-updater',
      'pending',
      `Gpower-CRM-Setup-${targetVersion}.exe`
    );
    if (fs.existsSync(fallback)) {
      return fallback;
    }
  }
  return '';
}

function executeInstallUpdate(reason = 'manual') {
  if (isInstalling) {
    return;
  }
  isInstalling = true;

  if (forceInstallTimer) {
    clearTimeout(forceInstallTimer);
    forceInstallTimer = null;
  }
  if (checkIntervalId) {
    clearInterval(checkIntervalId);
    checkIntervalId = null;
  }

  console.log(`[AutoUpdater] Quitting and installing update (reason: ${reason})...`);
  const targetVersion = downloadedVersion || latestStatus?.version || '';
  const currentVersion = typeof app.getVersion === 'function' ? app.getVersion() : '';
  const installerPath = resolvePendingInstallerPath(targetVersion);

  sendStatusToWindow('installing', {
    version: targetVersion,
    forceUpdate: true,
    forceInstallAt: Date.now(),
    message: 'Applying mandatory update and restarting Gpower CRM...',
  });

  // Launch detached Windows live progress monitor BEFORE quitting so users clearly see
  // real-time background install progress instead of staring at a closed desktop.
  if (!monitorSpawned) {
    monitorSpawned = true;
    spawnWindowsUpdateProgressDialog({
      targetVersion,
      currentVersion,
      pendingInstallerPath: installerPath,
      autoRelaunch: true,
    });
  }

  // First let the monitor & in-app overlay appear, then cleanly tear down tunnel + Next.js server
  // BEFORE spawning the silent NSIS installer so zero file locks remain in the install directory.
  setTimeout(() => {
    if (typeof beforeQuitAndInstallHook === 'function') {
      try {
        console.log('[AutoUpdater] Preparing clean server shutdown before NSIS launch...');
        beforeQuitAndInstallHook();
      } catch (err) {
        console.warn('[AutoUpdater] Pre-update shutdown hook failed:', err?.message || err);
      }
    }

    setTimeout(() => {
      // isSilent = true (unattended NSIS upgrade), isForceRunAfter = true (relaunch automatically)
      autoUpdater.quitAndInstall(true, true);
    }, 350);
  }, 750);
}

function scheduleForcedInstall(version) {
  // Never reset an active countdown for the same downloaded version
  if (forceInstallAt && downloadedVersion === version) {
    return forceInstallAt;
  }

  downloadedVersion = version;
  forceInstallAt = Date.now() + FORCE_UPDATE_GRACE_MS;

  if (forceInstallTimer) {
    clearTimeout(forceInstallTimer);
  }

  console.log(
    `[AutoUpdater] Mandatory update v${version} scheduled to auto-install at ${new Date(forceInstallAt).toISOString()}`
  );
  forceInstallTimer = setTimeout(() => {
    executeInstallUpdate('grace-period-expired');
  }, FORCE_UPDATE_GRACE_MS);

  return forceInstallAt;
}

function initAutoUpdater(mainWindow, options = {}) {
  mainWindowRef = mainWindow;
  if (typeof options.onBeforeQuitAndInstall === 'function') {
    beforeQuitAndInstallHook = options.onBeforeQuitAndInstall;
  }

  // Guard against registering duplicate listeners & intervals if mainWindow is recreated
  if (updaterInitialized) {
    if (latestStatus && mainWindowRef && !mainWindowRef.isDestroyed()) {
      mainWindowRef.webContents.once('did-finish-load', () => {
        if (latestStatus && mainWindowRef && !mainWindowRef.isDestroyed()) {
          mainWindowRef.webContents.send('update:status', { ...latestStatus });
        }
      });
    }
    return;
  }
  updaterInitialized = true;

  cleanupStaleMonitorFiles();

  // Route electron-updater internal logs into gpower-desktop.log for full diagnostics
  autoUpdater.logger = {
    info: (...args) => console.log('[electron-updater]', ...args),
    warn: (...args) => console.warn('[electron-updater]', ...args),
    error: (...args) => console.error('[electron-updater]', ...args),
    debug: () => {},
  };

  autoUpdater.autoDownload = true;
  autoUpdater.autoInstallOnAppQuit = true;

  // If the user closes the app manually (X button) after an update already downloaded,
  // electron-updater will silently run `autoInstallOnAppQuit`. Spawn our live on-screen
  // monitor so the user STILL sees clear installation progress instead of an invisible install.
  app.on('before-quit', () => {
    if (downloadedVersion && !isInstalling && !monitorSpawned && autoUpdater.autoInstallOnAppQuit) {
      monitorSpawned = true;
      const currentVersion = typeof app.getVersion === 'function' ? app.getVersion() : '';
      const installerPath = resolvePendingInstallerPath(downloadedVersion);
      console.log(
        `[AutoUpdater] App closing with downloaded v${downloadedVersion}; launching background install monitor.`
      );
      spawnWindowsUpdateProgressDialog({
        targetVersion: downloadedVersion,
        currentVersion,
        pendingInstallerPath: installerPath,
        autoRelaunch: false,
      });
    }
  });

  autoUpdater.on('checking-for-update', () => {
    if (downloadedVersion && forceInstallAt) return;
    sendStatusToWindow('checking', { message: 'Checking for remote updates...' });
  });

  autoUpdater.on('update-available', (info) => {
    const incomingVersion = info?.version || '';
    if (downloadedVersion && forceInstallAt) {
      // Only supersede the pending downloaded update if GitHub has a strictly newer release
      if (!incomingVersion || compareSemver(incomingVersion, downloadedVersion) <= 0) {
        return;
      }
      const superseded = downloadedVersion;
      console.log(
        `[AutoUpdater] Newer update v${incomingVersion} supersedes pending v${superseded}; cancelling older timer and downloading latest.`
      );
      if (forceInstallTimer) {
        clearTimeout(forceInstallTimer);
        forceInstallTimer = null;
      }
      forceInstallAt = null;
      downloadedVersion = null;
      downloadedFilePath = '';
    }

    downloadingVersion = incomingVersion || null;
    const graceMinutes = Math.round(FORCE_UPDATE_GRACE_MS / 60000);
    sendStatusToWindow('available', {
      version: incomingVersion,
      releaseDate: info.releaseDate,
      releaseNotes: typeof info.releaseNotes === 'string' ? info.releaseNotes : undefined,
      forceUpdate: true,
      gracePeriodMs: FORCE_UPDATE_GRACE_MS,
      message: `Mandatory update v${incomingVersion} detected. Downloading now — you will have ${graceMinutes} minutes to wrap up before automatic restart.`,
    });
  });

  autoUpdater.on('update-not-available', (info) => {
    downloadingVersion = null;
    if (downloadedVersion && forceInstallAt) return;
    sendStatusToWindow('not-available', {
      version: info.version,
      message: 'App is up to date.',
    });
  });

  autoUpdater.on('error', (err) => {
    downloadingVersion = null;
    console.error('[AutoUpdater] Error:', err);
    if (downloadedVersion && forceInstallAt) return;
    const msg = err == null ? '' : (err.message || err).toString();
    if (
      msg.includes('406') ||
      msg.includes('404') ||
      msg.includes('Cannot parse releases feed') ||
      msg.includes('Unable to find latest version') ||
      msg.includes('No published versions') ||
      msg.includes('ENOENT')
    ) {
      console.warn('[AutoUpdater] No published release found on GitHub yet. Suppressing UI popup.');
      return;
    }
    sendStatusToWindow('error', { message: msg });
  });

  autoUpdater.on('download-progress', (progressObj) => {
    if (downloadedVersion && forceInstallAt) return;
    const percent = Math.round(progressObj.percent || 0);
    sendStatusToWindow('downloading', {
      version: downloadingVersion || latestStatus?.version,
      forceUpdate: true,
      gracePeriodMs: FORCE_UPDATE_GRACE_MS,
      percent,
      bytesPerSecond: progressObj.bytesPerSecond,
      transferred: progressObj.transferred,
      total: progressObj.total,
      message: `Downloading mandatory update: ${percent}%`,
    });
  });

  autoUpdater.on('update-downloaded', (info) => {
    downloadingVersion = null;
    const incomingVersion = info?.version || '';
    if (typeof info?.downloadedFile === 'string' && info.downloadedFile) {
      downloadedFilePath = info.downloadedFile;
    }
    // If re-check re-emitted the exact same already-downloaded version, keep countdown quiet
    if (downloadedVersion && forceInstallAt && incomingVersion === downloadedVersion) {
      return;
    }
    const deadline = scheduleForcedInstall(incomingVersion);
    const graceMinutes = Math.round(FORCE_UPDATE_GRACE_MS / 60000);
    sendStatusToWindow('downloaded', {
      version: incomingVersion,
      forceUpdate: true,
      forceInstallAt: deadline,
      gracePeriodMs: FORCE_UPDATE_GRACE_MS,
      message: `Update v${incomingVersion} is ready. Please wrap up — the app will restart automatically in ${graceMinutes} minutes.`,
    });
  });

  setTimeout(() => {
    checkForUpdatesSilently();
  }, 5000);

  if (checkIntervalId) clearInterval(checkIntervalId);
  checkIntervalId = setInterval(() => {
    checkForUpdatesSilently();
  }, CHECK_INTERVAL_MS);
}

function checkForUpdatesSilently() {
  if (isInstalling || checkingInProgress || downloadingVersion) {
    return;
  }
  checkingInProgress = true;
  try {
    console.log('[AutoUpdater] Checking for remote updates from GitHub...');
    autoUpdater
      .checkForUpdates()
      .then((result) => {
        if (result?.downloadPromise) {
          result.downloadPromise.catch((err) => {
            downloadingVersion = null;
            console.warn('[AutoUpdater] Background update download failed:', err?.message || err);
          });
        }
      })
      .catch((err) => {
        console.warn('[AutoUpdater] Silent update check failed (offline or dev):', err.message);
      })
      .finally(() => {
        checkingInProgress = false;
      });
  } catch (err) {
    checkingInProgress = false;
    console.warn('[AutoUpdater] Error in silent update check:', err.message);
  }
}

function setupUpdaterIpc() {
  if (ipcSetupDone) {
    return;
  }
  ipcSetupDone = true;

  ipcMain.handle('app:get-update-status', () => {
    return latestStatus ? { ...latestStatus } : null;
  });

  ipcMain.handle('app:check-for-updates', async () => {
    if (isInstalling) {
      return {
        success: true,
        updateAvailable: true,
        downloaded: true,
        version: downloadedVersion || undefined,
        forceInstallAt: forceInstallAt || undefined,
      };
    }

    checkingInProgress = true;
    try {
      const result = await autoUpdater.checkForUpdates();
      if (result?.downloadPromise) {
        result.downloadPromise.catch((err) => {
          downloadingVersion = null;
          console.warn('[AutoUpdater] Update download failed:', err?.message || err);
        });
      }

      // Return only IPC-cloneable primitives (never return raw UpdateCheckResult containing downloadPromise/cancellationToken)
      const latestVersion = result?.updateInfo?.version || null;
      const currentVersion = typeof app.getVersion === 'function' ? app.getVersion() : '';
      const alreadyHasLatestDownloaded = Boolean(
        downloadedVersion &&
          forceInstallAt &&
          (!latestVersion || compareSemver(latestVersion, downloadedVersion) <= 0)
      );

      if (alreadyHasLatestDownloaded) {
        return {
          success: true,
          updateAvailable: true,
          downloaded: true,
          version: downloadedVersion,
          forceInstallAt,
        };
      }

      const updateAvailable =
        typeof result?.isUpdateAvailable === 'boolean'
          ? result.isUpdateAvailable
          : Boolean(latestVersion && compareSemver(latestVersion, currentVersion) > 0);

      return {
        success: true,
        updateAvailable,
        downloaded: false,
        version: latestVersion || undefined,
      };
    } catch (error) {
      // If offline while a previous update is already downloaded, keep it available
      if (downloadedVersion && forceInstallAt) {
        return {
          success: true,
          updateAvailable: true,
          downloaded: true,
          version: downloadedVersion,
          forceInstallAt,
        };
      }
      return { success: false, error: error?.message || String(error) };
    } finally {
      checkingInProgress = false;
    }
  });

  ipcMain.handle('app:start-download', async () => {
    try {
      await autoUpdater.downloadUpdate();
      return { success: true };
    } catch (error) {
      return { success: false, error: error?.message || String(error) };
    }
  });

  ipcMain.handle('app:install-update', () => {
    executeInstallUpdate('user-confirmed');
    return { success: true };
  });
}

module.exports = {
  initAutoUpdater,
  setupUpdaterIpc,
  checkForUpdatesSilently,
  getActiveBackgroundUpdateState,
  spawnWindowsUpdateProgressDialog,
};
