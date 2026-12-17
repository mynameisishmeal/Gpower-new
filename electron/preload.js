const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('electronAPI', {
  isElectron: true,
  platform: process.platform,

  // App version
  getVersion: () => ipcRenderer.invoke('app:get-version'),

  // Updater commands
  getUpdateStatus: () => ipcRenderer.invoke('app:get-update-status'),
  checkForUpdates: () => ipcRenderer.invoke('app:check-for-updates'),
  startDownload: () => ipcRenderer.invoke('app:start-download'),
  installUpdate: () => ipcRenderer.invoke('app:install-update'),

  // Listeners for update events
  onUpdateStatus: (callback) => {
    const handler = (_event, data) => callback(data);
    ipcRenderer.on('update:status', handler);
    return () => ipcRenderer.removeListener('update:status', handler);
  },

  // Window controls (optional minimize/maximize/close)
  minimizeWindow: () => ipcRenderer.invoke('window:minimize'),
  maximizeWindow: () => ipcRenderer.invoke('window:maximize'),
  closeWindow: () => ipcRenderer.invoke('window:close'),

  // Web Bluetooth Device Chooser (for thermal receipt printers)
  onBluetoothDevicesFound: (callback) => {
    const handler = (_event, deviceList) => callback(deviceList);
    ipcRenderer.on('bluetooth:devices-found', handler);
    return () => ipcRenderer.removeListener('bluetooth:devices-found', handler);
  },
  selectBluetoothDevice: (deviceId) => ipcRenderer.send('bluetooth:select-device', deviceId),
  cancelBluetoothDevice: () => ipcRenderer.send('bluetooth:cancel'),

  // Cloudflare Tunnel (CGNAT bypass & wide-range remote POS access)
  getTunnelStatus: () => ipcRenderer.invoke('tunnel:get-status'),
  startQuickTunnel: (opts) => ipcRenderer.invoke('tunnel:start-quick', opts),
  startNamedTunnelToken: (opts) => ipcRenderer.invoke('tunnel:start-named-token', opts),
  signInWithCloudflare: () => ipcRenderer.invoke('tunnel:sign-in-cloudflare'),
  provisionCloudflareDomain: (opts) => ipcRenderer.invoke('tunnel:provision-oauth-domain', opts),
  startSavedTunnel: () => ipcRenderer.invoke('tunnel:start-saved'),
  stopTunnel: () => ipcRenderer.invoke('tunnel:stop'),
  setTunnelAutoStart: (enabled) => ipcRenderer.invoke('tunnel:set-autostart', enabled),
  openCloudflareDashboard: () => ipcRenderer.invoke('tunnel:open-dashboard'),
  onTunnelStatus: (callback) => {
    const handler = (_event, data) => callback(data);
    ipcRenderer.on('tunnel:status', handler);
    return () => ipcRenderer.removeListener('tunnel:status', handler);
  },
});
