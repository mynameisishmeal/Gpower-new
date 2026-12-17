const { autoUpdater } = require('electron-updater');
const { app, ipcMain } = require('electron');

let mainWindowRef = null;
let updaterInitialized = false;
let checkIntervalId = null;

function sendStatusToWindow(status, payload = {}) {
  console.log(`[AutoUpdater] ${status}`, payload);
  if (mainWindowRef && !mainWindowRef.isDestroyed()) {
    mainWindowRef.webContents.send('update:status', {
      status,
      ...payload,
      timestamp: new Date().toISOString(),
    });
  }
}

function initAutoUpdater(mainWindow) {
  mainWindowRef = mainWindow;

  // Guard against registering duplicate listeners & intervals if mainWindow is recreated
  if (updaterInitialized) {
    return;
  }
  updaterInitialized = true;

  autoUpdater.autoDownload = true;
  autoUpdater.autoInstallOnAppQuit = true;

  autoUpdater.on('checking-for-update', () => {
    sendStatusToWindow('checking', { message: 'Checking for remote updates...' });
  });

  autoUpdater.on('update-available', (info) => {
    sendStatusToWindow('available', {
      version: info.version,
      releaseDate: info.releaseDate,
      releaseNotes: info.releaseNotes,
      message: `Update v${info.version} is available. Downloading in background...`,
    });
  });

  autoUpdater.on('update-not-available', (info) => {
    sendStatusToWindow('not-available', {
      version: info.version,
      message: 'App is up to date.',
    });
  });

  autoUpdater.on('error', (err) => {
    console.error('[AutoUpdater] Error:', err);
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
    sendStatusToWindow('downloading', {
      percent: Math.round(progressObj.percent || 0),
      bytesPerSecond: progressObj.bytesPerSecond,
      transferred: progressObj.transferred,
      total: progressObj.total,
      message: `Downloading update: ${Math.round(progressObj.percent || 0)}%`,
    });
  });

  autoUpdater.on('update-downloaded', (info) => {
    sendStatusToWindow('downloaded', {
      version: info.version,
      message: `Update v${info.version} downloaded and ready to install.`,
    });
  });

  setTimeout(() => {
    checkForUpdatesSilently();
  }, 5000);

  if (checkIntervalId) clearInterval(checkIntervalId);
  checkIntervalId = setInterval(() => {
    checkForUpdatesSilently();
  }, 60 * 60 * 1000);
}

function checkForUpdatesSilently() {
  try {
    console.log('[AutoUpdater] Checking for remote updates from GitHub...');
    autoUpdater.checkForUpdates().catch((err) => {
      console.warn('[AutoUpdater] Silent update check failed (offline or dev):', err.message);
    });
  } catch (err) {
    console.warn('[AutoUpdater] Error in silent update check:', err.message);
  }
}

function setupUpdaterIpc() {
  ipcMain.handle('app:check-for-updates', async () => {
    try {
      const result = await autoUpdater.checkForUpdates();
      // Return only IPC-cloneable primitives (never return raw UpdateCheckResult containing downloadPromise/cancellationToken)
      const latestVersion = result?.updateInfo?.version || null;
      const currentVersion = app.getVersion();
      return {
        success: true,
        updateAvailable: Boolean(latestVersion && latestVersion !== currentVersion),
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
    console.log('[AutoUpdater] Quitting and installing update...');
    autoUpdater.quitAndInstall(false, true);
  });
}

module.exports = {
  initAutoUpdater,
  setupUpdaterIpc,
  checkForUpdatesSilently,
};
