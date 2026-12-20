import { NextResponse } from 'next/server';
import { requireAuth } from '@/lib/auth/serverAuth';
import { resolveDeviceTag } from '@/lib/device';
import {
  getDeviceCatalogRestrictions,
  resolveEffectiveCatalogRestrictions,
  sanitizeCatalogRestrictions,
} from '@/lib/catalogVisibility';

export const dynamic = 'force-dynamic';
export const revalidate = 0;

export async function GET() {
  const auth = await requireAuth();
  if (!auth.authorized || !auth.user) {
    return auth.response!;
  }

  const userPlain = JSON.parse(JSON.stringify(auth.user)) as Record<string, unknown>;
  const [liveDevice, effectiveVis, deviceCatalogRestrictions] = await Promise.all([
    auth.device?.deviceId
      ? resolveDeviceTag(auth.device.deviceId).catch(() => auth.device)
      : Promise.resolve(auth.device),
    resolveEffectiveCatalogRestrictions(auth),
    getDeviceCatalogRestrictions(auth.device?.deviceId).catch(() =>
      sanitizeCatalogRestrictions(null)
    ),
  ]);

  return NextResponse.json(
    {
      ...userPlain,
      catalogRestrictions: sanitizeCatalogRestrictions(auth.user.catalogRestrictions),
      device: liveDevice || auth.device,
      deviceCatalogRestrictions,
      effectiveCatalogRestrictions: effectiveVis.raw,
    },
    {
      headers: {
        'Cache-Control': 'no-store, no-cache, must-revalidate, proxy-revalidate',
      },
    }
  );
}
