import { NextResponse } from 'next/server';
import { clearSession } from '@/lib/auth/session';

export async function POST(request: Request) {
  try {
    await clearSession(request);
    return NextResponse.json({ success: true, message: 'Logged out successfully' });
  } catch {
    return NextResponse.json({ success: false, error: 'Failed to logout' }, { status: 500 });
  }
}
