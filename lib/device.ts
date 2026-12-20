import Device from '@/models/Device';

export type DeviceType = 'android' | 'desktop' | 'web';

export interface DeviceInfo {
  deviceId: string;
  deviceName: string;
  deviceType: DeviceType;
}

const DEVICE_ID_PATTERN = /^[A-Za-z0-9_-]{8,64}$/;
const DEVICE_TYPES: DeviceType[] = ['android', 'desktop', 'web'];

export function isValidDeviceId(value: unknown): value is string {
  return typeof value === 'string' && DEVICE_ID_PATTERN.test(value);
}

/** Validates & normalizes a client-supplied device descriptor. Returns null if invalid. */
export function sanitizeDeviceInput(raw: unknown): DeviceInfo | null {
  if (!raw || typeof raw !== 'object') return null;
  const o = raw as Record<string, unknown>;
  if (!isValidDeviceId(o.deviceId)) return null;

  const type: DeviceType = DEVICE_TYPES.includes(o.deviceType as DeviceType)
    ? (o.deviceType as DeviceType)
    : 'web';
  const name =
    typeof o.deviceName === 'string'
      ? o.deviceName.trim().replace(/\s+/g, ' ').slice(0, 60)
      : '';

  return {
    deviceId: o.deviceId,
    deviceName: name || defaultDeviceName(type, o.deviceId),
    deviceType: type,
  };
}

export function defaultDeviceName(type: DeviceType, deviceId: string): string {
  const label = type === 'android' ? 'Android POS' : type === 'desktop' ? 'Desktop PC' : 'Web Browser';
  return `${label} ${deviceId.slice(-4).toUpperCase()}`;
}

/**
 * Registers (or refreshes) a device. The stored name is only set on first sight so a rename by the
 * Super Admin is never overwritten by the client's default label.
 */
export async function registerDevice(
  info: DeviceInfo,
  sellerEmail: string
): Promise<DeviceInfo> {
  const now = new Date();
  const doc = await Device.findOneAndUpdate(
    { deviceId: info.deviceId },
    {
      $set: { lastSeenAt: now, lastSellerEmail: sellerEmail.trim().toLowerCase() },
      $setOnInsert: {
        deviceId: info.deviceId,
        name: info.deviceName,
        type: info.deviceType,
        firstSeenAt: now,
      },
    },
    { upsert: true, new: true }
  ).lean();

  return {
    deviceId: info.deviceId,
    deviceName: doc?.name || info.deviceName,
    deviceType: (doc?.type as DeviceType) || info.deviceType,
  };
}

/** Looks up the current stored name/type for a session-bound device id (reflects Super Admin renames). */
export async function resolveDeviceTag(
  deviceId: string | undefined
): Promise<{ deviceId: string; deviceName: string; deviceType: DeviceType } | null> {
  if (!isValidDeviceId(deviceId)) return null;
  const doc = await Device.findOne({ deviceId }).lean();
  return {
    deviceId,
    deviceName: doc?.name || defaultDeviceName('web', deviceId),
    deviceType: (doc?.type as DeviceType) || 'web',
  };
}
