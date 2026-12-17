import { NextResponse } from 'next/server';
import os from 'os';
import { requireAuth, requireSuperAdmin } from '@/lib/auth/serverAuth';

export const dynamic = 'force-dynamic';

function getLanIpv4Addresses(): string[] {
  const interfaces = os.networkInterfaces();
  const addresses: string[] = [];
  for (const entries of Object.values(interfaces)) {
    if (!entries) continue;
    for (const info of entries) {
      if (info.family === 'IPv4' && !info.internal && info.address) {
        // Ignore link-local 169.254.x.x addresses
        if (!info.address.startsWith('169.254.')) {
          addresses.push(info.address);
        }
      }
    }
  }
  return Array.from(new Set(addresses));
}

export async function GET() {
  const auth = await requireAuth();
  if (!auth.authorized) {
    return auth.response!;
  }

  const isCloud = Boolean(
    process.env.VERCEL || process.env.RAILWAY_ENVIRONMENT || process.env.RENDER
  );
  const port = process.env.GPOWER_SERVER_PORT || process.env.PORT || '3000';
  const ips = isCloud ? [] : getLanIpv4Addresses();
  const lanUrls = ips.map((ip) => `http://${ip}:${port}`);

  return NextResponse.json({
    success: true,
    isCloud,
    hostname: os.hostname(),
    port: Number(port) || 3000,
    lanUrls,
  });
}

export async function POST(request: Request) {
  const auth = await requireSuperAdmin();
  if (!auth.authorized) {
    return auth.response!;
  }

  const body = await request.json().catch(() => null);
  const rawUrl = typeof body?.url === 'string' ? body.url.trim().replace(/\/+$/, '') : '';

  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return NextResponse.json({ success: false, error: 'Invalid server URL' }, { status: 400 });
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return NextResponse.json(
      { success: false, error: 'Only http:// and https:// URLs are supported' },
      { status: 400 }
    );
  }

  const target = `${parsed.origin}${parsed.pathname.replace(/\/+$/, '')}/api/health/db`;
  const start = Date.now();
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 5000);

  try {
    const res = await fetch(target, {
      method: 'GET',
      signal: controller.signal,
      cache: 'no-store',
    });
    const latencyMs = Date.now() - start;
    const data = await res.json().catch(() => ({}));

    return NextResponse.json({
      success: true,
      reachable: res.ok && data?.connected === true,
      httpStatus: res.status,
      latencyMs,
      error: res.ok && data?.connected === true ? undefined : data?.error || `HTTP ${res.status}`,
    });
  } catch (err: unknown) {
    const latencyMs = Date.now() - start;
    const message =
      err instanceof DOMException && err.name === 'AbortError'
        ? 'Timed out after 5s'
        : err instanceof Error
        ? err.message
        : 'Server unreachable';
    return NextResponse.json({
      success: true,
      reachable: false,
      latencyMs,
      error: message,
    });
  } finally {
    clearTimeout(timeout);
  }
}
