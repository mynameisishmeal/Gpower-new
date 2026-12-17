const { autoUpdater } = require('electron-updater');
const { app, ipcMain } = require('electron');

const FORCE_UPDATE_GRACE_MS = 5 * 60 * 1000; // 5 minutes to wrap up before mandatory restart
const CHECK_INTERVAL_MS = 15 * 60 * 1000; // Check every 15 minutes for prompt detection

let mainWindowRef = null;
let updaterInitialized = false;
let ipcSetupDone = false;
let checkIntervalId = null;
let forceInstallTimer = null;
let forceInstallAt = null;
let downloadedVersion = null;
let isInstalling = false;
let latestStatus = null;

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
  sendStatusToWindow('installing', {
    version: downloadedVersion || latestStatus?.version,
    forceUpdate: true,
    forceInstallAt: Date.now(),
    message: 'Applying mandatory update and restarting Gpower CRM...',
  });

  // Brief delay so the UI displays the installing overlay before quitting
  setTimeout(() => {
    // isSilent = true (unattended NSIS upgrade), isForceRunAfter = true (relaunch automatically)
    autoUpdater.quitAndInstall(true, true);
  }, 800);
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

function initAutoUpdater(mainWindow) {
  mainWindowRef = mainWindow;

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

  autoUpdater.autoDownload = true;
  autoUpdater.autoInstallOnAppQuit = true;

  autoUpdater.on('checking-for-update', () => {
    if (downloadedVersion && forceInstallAt) return;
    sendStatusToWindow('checking', { message: 'Checking for remote updates...' });
  });

  autoUpdater.on('update-available', (info) => {
    if (downloadedVersion && forceInstallAt) return;
    const graceMinutes = Math.round(FORCE_UPDATE_GRACE_MS / 60000);
    sendStatusToWindow('available', {
      version: info.version,
      releaseDate: info.releaseDate,
      releaseNotes: typeof info.releaseNotes === 'string' ? info.releaseNotes : undefined,
      forceUpdate: true,
      gracePeriodMs: FORCE_UPDATE_GRACE_MS,
      message: `Mandatory update v${info.version} detected. Downloading now — you will have ${graceMinutes} minutes to wrap up before automatic restart.`,
    });
  });

  autoUpdater.on('update-not-available', (info) => {
    if (downloadedVersion && forceInstallAt) return;
    sendStatusToWindow('not-available', {
      version: info.version,
      message: 'App is up to date.',
    });
  });

  autoUpdater.on('error', (err) => {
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
      version: latestStatus?.version,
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
    const deadline = scheduleForcedInstall(info.version);
    const graceMinutes = Math.round(FORCE_UPDATE_GRACE_MS / 60000);
    sendStatusToWindow('downloaded', {
      version: info.version,
      forceUpdate: true,
      forceInstallAt: deadline,
      gracePeriodMs: FORCE_UPDATE_GRACE_MS,
      message: `Update v${info.version} is ready. Please wrap up — the app will restart automatically in ${graceMinutes} minutes.`,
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
  if (downloadedVersion || isInstalling) {
    return;
  }
  try {
    console.log('[AutoUpdater] Checking for remote updates from GitHub...');
    autoUpdater
      .checkForUpdates()
      .then((result) => {
        if (result?.downloadPromise) {
          result.downloadPromise.catch((err) => {
            console.warn('[AutoUpdater] Background update download failed:', err?.message || err);
          });
        }
      })
      .catch((err) => {
        console.warn('[AutoUpdater] Silent update check failed (offline or dev):', err.message);
      });
  } catch (err) {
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
    try {
      if (downloadedVersion && forceInstallAt) {
        return {
          success: true,
          updateAvailable: true,
          downloaded: true,
          version: downloadedVersion,
          forceInstallAt,
        };
      }

      const result = await autoUpdater.checkForUpdates();
      if (result?.downloadPromise) {
        result.downloadPromise.catch((err) => {
          console.warn('[AutoUpdater] Update download failed:', err?.message || err);
        });
      }

      // Return only IPC-cloneable primitives (never return raw UpdateCheckResult containing downloadPromise/cancellationToken)
      const latestVersion = result?.updateInfo?.version || null;
      const updateAvailable =
        typeof result?.isUpdateAvailable === 'boolean'
          ? result.isUpdateAvailable
          : Boolean(latestVersion && latestVersion !== app.getVersion());

      return {
        success: true,
        updateAvailable,
        downloaded: false,
        version: latestVersion,
      };
    } catch (error) {
      return { success: false, error: error?.message || String(error) };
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
};
