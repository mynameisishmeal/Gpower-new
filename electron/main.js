const { app, BrowserWindow, ipcMain, shell, dialog } = require('electron');
const path = require('path');
const http = require('http');
const fs = require('fs');
const {
  initAutoUpdater,
  setupUpdaterIpc,
  getActiveBackgroundUpdateState,
} = require('./updater');
const {
  initTunnelManager,
  setupTunnelIpc,
  autoStartTunnelIfEnabled,
  stopTunnel,
} = require('./tunnel');
const { startNextServer, loadEnvironment, logToFile } = require('./server');

// Enable Chromium Web Bluetooth flags for Electron
app.commandLine.appendSwitch('enable-web-bluetooth', 'true');
app.commandLine.appendSwitch('enable-experimental-web-platform-features', 'true');

process.on('uncaughtException', (err) => {
  const msg = `[CRITICAL UNCAUGHT EXCEPTION] ${err?.stack || err}`;
  console.error(msg);
  if (logToFile) logToFile(msg);
});

process.on('unhandledRejection', (reason) => {
  const msg = `[UNHANDLED PROMISE REJECTION] ${reason?.stack || reason}`;
  console.error(msg);
  if (logToFile) logToFile(msg);
});

// Ensure single instance lock
const gotTheLock = app.requestSingleInstanceLock();
if (!gotTheLock) {
  console.log('[Electron] Another instance is already running. Quitting.');
  app.quit();
  process.exit(0);
}

let mainWindow = null;
let splashWindow = null;
let nextServerInstance = null;
let activeServerPort = 3000;
let bluetoothSelectCallback = null;

const isDev = !app.isPackaged && process.env.NODE_ENV !== 'production';
const APP_DIR = path.join(__dirname, '..');

// Load environment variables immediately
loadEnvironment(APP_DIR);

function cancelPendingBluetoothSelection() {
  if (bluetoothSelectCallback) {
    try {
      bluetoothSelectCallback('');
    } catch {
      // ignore if callback already resolved
    }
    bluetoothSelectCallback = null;
  }
}

function getAppIcon() {
  const unpackedDir = process.resourcesPath
    ? path.join(process.resourcesPath, 'app.asar.unpacked', 'electron')
    : null;
  const candidates = [
    unpackedDir ? path.join(unpackedDir, 'icon.ico') : null,
    unpackedDir ? path.join(unpackedDir, 'logo.png') : null,
    path.join(__dirname, 'icon.ico'),
    path.join(__dirname, 'logo.png'),
    path.join(APP_DIR, 'app', 'favicon.ico'),
    path.join(APP_DIR, 'public', 'logo.png'),
    path.join(APP_DIR, 'app', 'web-app-manifest-512x512.png'),
  ].filter(Boolean);
  for (const c of candidates) {
    if (fs.existsSync(c)) return c;
  }
  return path.join(__dirname, 'icon.ico');
}

const ICON_PATH = getAppIcon();

function createSplashWindow() {
  splashWindow = new BrowserWindow({
    width: 440,
    height: 340,
    frame: false,
    transparent: true,
    resizable: false,
    alwaysOnTop: true,
    icon: ICON_PATH,
    webPreferences: {
      nodeIntegration: false,
      contextIsolation: true,
    },
  });

  splashWindow.loadFile(path.join(__dirname, 'splash.html'));
  splashWindow.center();
}

function createMainWindow(loadUrl) {
  mainWindow = new BrowserWindow({
    width: 1366,
    height: 850,
    minWidth: 1024,
    minHeight: 700,
    show: false,
    title: 'Gpower CRM',
    icon: ICON_PATH,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      nodeIntegration: false,
      contextIsolation: true,
      webSecurity: true,
    },
  });

  if (!isDev) {
    mainWindow.setMenuBarVisibility(false);
  }

  // Allow toggling DevTools with F12 or Ctrl+Shift+I (keyDown only to prevent keyUp double-toggle)
  mainWindow.webContents.on('before-input-event', (event, input) => {
    if (input.type !== 'keyDown') return;
    if (input.key === 'F12' || (input.control && input.shift && input.key.toLowerCase() === 'i')) {
      mainWindow.webContents.toggleDevTools();
      event.preventDefault();
    }
  });

  const allowedOrigin = new URL(loadUrl).origin;

  // Prevent same-window navigation away from our local app origin
  mainWindow.webContents.on('will-navigate', (event, url) => {
    try {
      const parsed = new URL(url);
      if (parsed.origin === allowedOrigin) {
        return;
      }
      event.preventDefault();
      if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
        shell.openExternal(parsed.href);
      }
    } catch {
      event.preventDefault();
    }
  });

  // Strictly validate URL scheme and exact origin for window.open / target="_blank"
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    try {
      const parsed = new URL(url);
      if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
        if (parsed.origin === allowedOrigin) {
          return { action: 'allow' };
        }
        shell.openExternal(parsed.href);
      }
    } catch {
      // deny malformed URLs and unsafe protocols (file:, javascript:, etc.)
    }
    return { action: 'deny' };
  });

  mainWindow.webContents.on('did-start-navigation', () => {
    cancelPendingBluetoothSelection();
  });

  // Web Bluetooth Device Selection handler
  mainWindow.webContents.on('select-bluetooth-device', (event, deviceList, callback) => {
    event.preventDefault();
    bluetoothSelectCallback = callback;

    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('bluetooth:devices-found', deviceList);
    }
  });

  // Handle Windows Bluetooth pairing (PIN entry for receipt printers)
  mainWindow.webContents.session.setBluetoothPairingHandler((details, callback) => {
    console.log(
      '[Electron Bluetooth] Pairing request received:',
      details.deviceName,
      details.pairingKind
    );
    if (details.pairingKind === 'providePin') {
      callback({ confirmed: true, pin: '0000' });
    } else {
      callback({ confirmed: true });
    }
  });

  console.log(`[Electron] Loading URL: ${loadUrl}`);
  mainWindow.loadURL(loadUrl);

  mainWindow.once('ready-to-show', () => {
    if (splashWindow && !splashWindow.isDestroyed()) {
      splashWindow.close();
      splashWindow = null;
    }
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.show();
      mainWindow.focus();
      initTunnelManager(mainWindow, activeServerPort);
      if (!isDev) {
        initAutoUpdater(mainWindow, { onBeforeQuitAndInstall: cleanupServer });
      }
    }
  });

  mainWindow.on('closed', () => {
    cancelPendingBluetoothSelection();
    mainWindow = null;
  });
}

function waitForServer(url, timeoutMs = 45000) {
  const startTime = Date.now();
  return new Promise((resolve, reject) => {
    let settled = false;

    const retry = () => {
      if (settled) return;
      if (Date.now() - startTime > timeoutMs) {
        settled = true;
        reject(new Error(`Timeout waiting for server at ${url}`));
      } else {
        setTimeout(check, 400);
      }
    };

    const check = () => {
      if (settled) return;
      const req = http.get(url, (res) => {
        // Consume response body so underlying sockets are freed immediately
        res.resume();
        if (res.statusCode && res.statusCode >= 200 && res.statusCode < 500) {
          settled = true;
          resolve(true);
        } else {
          retry();
        }
      });
      req.setTimeout(3000, () => {
        req.destroy();
      });
      req.on('error', () => {
        retry();
      });
    };

    check();
  });
}

function setupWindowIpc() {
  ipcMain.handle('app:get-version', () => app.getVersion());

  ipcMain.handle('window:minimize', () => {
    if (mainWindow) mainWindow.minimize();
  });

  ipcMain.handle('window:maximize', () => {
    if (mainWindow) {
      if (mainWindow.isMaximized()) {
        mainWindow.unmaximize();
      } else {
        mainWindow.maximize();
      }
    }
  });

  ipcMain.handle('window:close', () => {
    if (mainWindow) mainWindow.close();
  });

  ipcMain.on('bluetooth:select-device', (_event, deviceId) => {
    console.log('[Electron Bluetooth] Device selected by user:', deviceId);
    if (bluetoothSelectCallback) {
      const cb = bluetoothSelectCallback;
      bluetoothSelectCallback = null;
      cb(deviceId);
    }
  });

  ipcMain.on('bluetooth:cancel', () => {
    console.log('[Electron Bluetooth] Selection cancelled by user');
    cancelPendingBluetoothSelection();
  });
}

app.whenReady().then(async () => {
  // Mid-update launch guard: if a background update is actively installing on Windows and the
  // user manually clicks the Gpower shortcut mid-install, alert them clearly and exit cleanly
  // so we never interfere with or corrupt the running NSIS upgrade.
  if (!isDev && !process.argv.includes('--updated')) {
    const activeUpdate = getActiveBackgroundUpdateState();
    if (activeUpdate) {
      const verText = activeUpdate.targetVersion ? ` v${activeUpdate.targetVersion}` : '';
      console.log(
        `[Electron] Active background update${verText} detected (phase=${activeUpdate.phase}, monitorPid=${activeUpdate.monitorPid}). Alerting user and exiting cleanly.`
      );
      dialog.showMessageBoxSync({
        type: 'info',
        title: 'Gpower CRM Update In Progress',
        message: `Gpower CRM${verText} is currently installing in the background.`,
        detail:
          'Please wait for the on-screen "Gpower CRM - Updating" progress window (also visible in your Windows taskbar) to finish. Gpower CRM will reopen automatically as soon as installation completes.',
        buttons: ['OK'],
      });
      app.exit(0);
      return;
    }
  }

  setupWindowIpc();
  setupUpdaterIpc();
  setupTunnelIpc();

  let targetUrl = 'http://127.0.0.1:3000';

  if (isDev) {
    console.log('[Electron Dev] Waiting for Next.js dev server on http://127.0.0.1:3000...');
    createSplashWindow();
    try {
      await waitForServer('http://127.0.0.1:3000');
      activeServerPort = 3000;
      createMainWindow('http://127.0.0.1:3000');
      void autoStartTunnelIfEnabled(activeServerPort);
    } catch (err) {
      console.error('[Electron Dev] Failed to connect to dev server:', err);
      if (splashWindow && !splashWindow.isDestroyed()) splashWindow.close();
      app.quit();
    }
  } else {
    createSplashWindow();
    try {
      console.log('[Electron Prod] Launching internal Next.js server...');
      const { server, url, port } = await startNextServer({
        appDir: APP_DIR,
        preferredPort: 3000,
      });
      nextServerInstance = server;
      activeServerPort = port || 3000;
      targetUrl = url;

      await waitForServer(targetUrl);
      createMainWindow(targetUrl);
      void autoStartTunnelIfEnabled(activeServerPort);
    } catch (err) {
      console.error('[Electron Prod] Failed to start internal Next.js server:', err);
      if (splashWindow && !splashWindow.isDestroyed()) splashWindow.close();
      app.quit();
    }
  }

  app.on('second-instance', () => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.focus();
    }
  });

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createMainWindow(targetUrl);
    }
  });
});

function cleanupServer() {
  try {
    stopTunnel();
  } catch {
    // ignore
  }
  if (nextServerInstance) {
    console.log('[Electron] Shutting down internal Next.js server...');
    try {
      if (typeof nextServerInstance.closeAllConnections === 'function') {
        nextServerInstance.closeAllConnections();
      }
      nextServerInstance.close();
    } catch (e) {
      console.error('[Electron] Error closing server:', e);
    }
    nextServerInstance = null;
  }
}

app.on('before-quit', cleanupServer);
app.on('will-quit', cleanupServer);

app.on('window-all-closed', () => {
  cleanupServer();
  if (process.platform !== 'darwin') {
    app.quit();
  }
});
