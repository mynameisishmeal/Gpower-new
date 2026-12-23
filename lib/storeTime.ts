import dbConnect from '@/lib/mongodb';
import Settings from '@/models/Settings';
import { DEFAULT_STORE_TIMEZONE, resolveTimeZone } from '@/lib/dateUtils';

const CACHE_TTL_MS = 30_000;

let cachedTimezone: string | null = null;
let cachedAtMs = 0;

export function invalidateStoreTimezoneCache(): void {
  cachedTimezone = null;
  cachedAtMs = 0;
}

/**
 * Reads the admin-configured store IANA timezone from the global Settings singleton
 * (default: "Africa/Lagos", WAT / UTC+1), with a short 30-second in-memory cache.
 */
export async function getStoreTimezone(): Promise<string> {
  if (cachedTimezone && Date.now() - cachedAtMs < CACHE_TTL_MS) {
    return cachedTimezone;
  }
  try {
    await dbConnect();
    const doc = await Settings.findOne({ singletonKey: 'global' }).select('timezone').lean();
    const tz = resolveTimeZone(typeof doc?.timezone === 'string' ? doc.timezone : DEFAULT_STORE_TIMEZONE);
    cachedTimezone = tz;
    cachedAtMs = Date.now();
    return tz;
  } catch {
    return cachedTimezone || DEFAULT_STORE_TIMEZONE;
  }
}
