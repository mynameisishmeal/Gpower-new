export type ClientDeviceType = 'android' | 'desktop' | 'web';

export interface ClientDeviceInfo {
  deviceId: string;
  deviceName: string;
  deviceType: ClientDeviceType;
}

const DEVICE_ID_KEY = 'gpowerDeviceId';
const DEVICE_NAME_KEY = 'gpowerDeviceName';

function randomDeviceId(): string {
  try {
    if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
      return crypto.randomUUID();
    }
  } catch {
    // fall through to manual id
  }
  const bytes = new Uint8Array(16);
  if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
    crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < bytes.length; i++) bytes[i] = Math.floor(Math.random() * 256);
  }
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

/**
 * Stable per-install identity for this screen. The Electron desktop app and every browser keep their
 * own id in localStorage, so each PC/browser counts as its own device.
 */
export function getDeviceInfo(): ClientDeviceInfo | null {
  if (typeof window === 'undefined') return null;

  let deviceId = '';
  try {
    deviceId = localStorage.getItem(DEVICE_ID_KEY) || '';
    if (!/^[A-Za-z0-9_-]{8,64}$/.test(deviceId)) {
      deviceId = randomDeviceId();
      localStorage.setItem(DEVICE_ID_KEY, deviceId);
    }
  } catch {
    return null;
  }

  const deviceType: ClientDeviceType = window.electronAPI?.isElectron ? 'desktop' : 'web';
  let deviceName = '';
  try {
    deviceName = localStorage.getItem(DEVICE_NAME_KEY) || '';
  } catch {
    // ignore
  }
  if (!deviceName) {
    const label = deviceType === 'desktop' ? 'Desktop PC' : 'Web Browser';
    deviceName = `${label} ${deviceId.slice(-4).toUpperCase()}`;
  }

  return { deviceId, deviceName, deviceType };
}

/**
 * Sessions created before devices existed (or on a re-installed client) are re-bound to this device
 * so every sale is tagged. Safe to call repeatedly; only talks to the server on a mismatch.
 */
export async function bindDeviceIfNeeded(
  serverDeviceId?: string | null
): Promise<ClientDeviceInfo | null> {
  const info = getDeviceInfo();
  if (!info) return null;
  if (serverDeviceId && serverDeviceId === info.deviceId) return null;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 3000);
  try {
    const res = await fetch('/api/auth/device', {
      method: 'POST',
      credentials: 'include',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(info),
      signal: controller.signal,
    });
    if (!res.ok) return null;
    const data = await res.json().catch(() => null);
    if (data?.success && data.device?.deviceId) {
      return {
        deviceId: String(data.device.deviceId),
        deviceName: String(data.device.deviceName || info.deviceName),
        deviceType: (data.device.deviceType as ClientDeviceType) || info.deviceType,
      };
    }
    return null;
  } catch {
    // non-fatal: sales will simply use existing binding until the next successful bind
    return null;
  } finally {
    clearTimeout(timer);
  }
}
