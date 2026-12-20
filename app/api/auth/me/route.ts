import { NextResponse } from 'next/server';
import { requireAuth } from '@/lib/auth/serverAuth';

export const dynamic = 'force-dynamic';
export const revalidate = 0;

export async function GET() {
  const auth = await requireAuth();
  if (!auth.authorized || !auth.user) {
    return auth.response!;
  }

  const userPlain = JSON.parse(JSON.stringify(auth.user)) as Record<string, unknown>;

  return NextResponse.json(
    { ...userPlain, device: auth.device },
    {
      headers: {
        'Cache-Control': 'no-store, no-cache, must-revalidate, proxy-revalidate',
      },
    }
  );
}
