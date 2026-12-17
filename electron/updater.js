const { autoUpdater } = require('electron-updater');
const { app, ipcMain } = require('electron');
const { spawn } = require('child_process');
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');

const FORCE_UPDATE_GRACE_MS = 5 * 60 * 1000; // 5 minutes to wrap up before mandatory restart
const CHECK_INTERVAL_MS = 15 * 60 * 1000; // Check every 15 minutes for prompt detection

// Detached Windows WinForms progress window shown while silent NSIS upgrade runs
// (runs from os.tmpdir() so it never locks files in the app install directory).
const WINDOWS_UPDATE_PROGRESS_PS1 = `
param(
    [string]$Version = "",
    [int]$OldPid = 0,
    [string]$ProcessName = "Gpower CRM",
    [string]$ScriptPath = ""
)

Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing
[System.Windows.Forms.Application]::EnableVisualStyles()

$form = New-Object System.Windows.Forms.Form
$form.Text = "Gpower CRM - Updating"
$form.Size = New-Object System.Drawing.Size(440, 190)
$form.StartPosition = [System.Windows.Forms.FormStartPosition]::CenterScreen
$form.FormBorderStyle = [System.Windows.Forms.FormBorderStyle]::FixedDialog
$form.MaximizeBox = $false
$form.MinimizeBox = $false
$form.ControlBox = $false
$form.TopMost = $true
$form.BackColor = [System.Drawing.Color]::FromArgb(15, 23, 42)
$form.ForeColor = [System.Drawing.Color]::White

$title = New-Object System.Windows.Forms.Label
$title.Text = if ($Version) { "Installing Gpower CRM v$Version..." } else { "Installing Gpower CRM Update..." }
$title.Font = New-Object System.Drawing.Font("Segoe UI", 13, [System.Drawing.FontStyle]::Bold)
$title.ForeColor = [System.Drawing.Color]::White
$title.AutoSize = $false
$title.Size = New-Object System.Drawing.Size(392, 30)
$title.Location = New-Object System.Drawing.Point(24, 24)
$form.Controls.Add($title)

$subtitle = New-Object System.Windows.Forms.Label
$subtitle.Text = "Please wait - Gpower CRM is updating and will reopen automatically."
$subtitle.Font = New-Object System.Drawing.Font("Segoe UI", 9.5)
$subtitle.ForeColor = [System.Drawing.Color]::FromArgb(148, 163, 184)
$subtitle.AutoSize = $false
$subtitle.Size = New-Object System.Drawing.Size(392, 36)
$subtitle.Location = New-Object System.Drawing.Point(24, 58)
$form.Controls.Add($subtitle)

$progress = New-Object System.Windows.Forms.ProgressBar
$progress.Style = [System.Windows.Forms.ProgressBarStyle]::Marquee
$progress.MarqueeAnimationSpeed = 28
$progress.Size = New-Object System.Drawing.Size(392, 18)
$progress.Location = New-Object System.Drawing.Point(24, 104)
$form.Controls.Add($progress)

$status = New-Object System.Windows.Forms.Label
$status.Text = "Applying update files..."
$status.Font = New-Object System.Drawing.Font("Segoe UI", 8.5)
$status.ForeColor = [System.Drawing.Color]::FromArgb(56, 189, 248)
$status.AutoSize = $false
$status.Size = New-Object System.Drawing.Size(392, 22)
$status.Location = New-Object System.Drawing.Point(24, 132)
$form.Controls.Add($status)

$startedAt = Get-Date
$timer = New-Object System.Windows.Forms.Timer
$timer.Interval = 750
$timer.Add_Tick({
    $elapsed = [int]((Get-Date) - $startedAt).TotalSeconds
    $status.Text = "Applying update files... ($($elapsed)s elapsed)"

    if ($elapsed -ge 4) {
        $restarted = Get-Process -Name $ProcessName -ErrorAction SilentlyContinue |
            Where-Object { $_.Id -ne $OldPid -and $_.MainWindowHandle -ne 0 } |
            Select-Object -First 1
        if ($restarted) {
            $timer.Stop()
            $form.Close()
            return
        }
    }

    if ($elapsed -ge 150) {
        $timer.Stop()
        $form.Close()
    }
})
$timer.Start()

[void]$form.ShowDialog()
$timer.Dispose()

if ($ScriptPath -and (Test-Path -LiteralPath $ScriptPath)) {
    Remove-Item -LiteralPath $ScriptPath -Force -ErrorAction SilentlyContinue
}
`;

function spawnWindowsUpdateProgressDialog(version) {
  if (process.platform !== 'win32') return;
  try {
    const safeVersion =
      typeof version === 'string' && /^[0-9A-Za-z._-]{1,32}$/.test(version) ? version : '';
    const exeName = path.basename(process.execPath, '.exe') || 'Gpower CRM';
    const tempScript = path.join(os.tmpdir(), `gpower_updating_${crypto.randomUUID()}.ps1`);
    fs.writeFileSync(tempScript, WINDOWS_UPDATE_PROGRESS_PS1, 'utf8');

    const child = spawn(
      'powershell.exe',
      [
        '-WindowStyle',
        'Hidden',
        '-NoProfile',
        '-NonInteractive',
        '-ExecutionPolicy',
        'Bypass',
        '-File',
        tempScript,
        '-Version',
        safeVersion,
        '-OldPid',
        String(process.pid),
        '-ProcessName',
        exeName,
        '-ScriptPath',
        tempScript,
      ],
      {
        detached: true,
        stdio: 'ignore',
        windowsHide: true,
      }
    );
    child.unref();
  } catch (err) {
    console.warn('[AutoUpdater] Could not open Windows progress dialog:', err?.message || err);
  }
}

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
  const targetVersion = downloadedVersion || latestStatus?.version;
  sendStatusToWindow('installing', {
    version: targetVersion,
    forceUpdate: true,
    forceInstallAt: Date.now(),
    message: 'Applying mandatory update and restarting Gpower CRM...',
  });

  // Launch detached Windows progress window so users clearly see the update installing
  // instead of staring at a closed desktop while NSIS runs unattended.
  spawnWindowsUpdateProgressDialog(targetVersion);

  // Brief delay so both overlays appear cleanly before quitting
  setTimeout(() => {
    // isSilent = true (unattended NSIS upgrade), isForceRunAfter = true (relaunch automatically)
    autoUpdater.quitAndInstall(true, true);
  }, 900);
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
