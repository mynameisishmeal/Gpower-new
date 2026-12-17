import { NextResponse } from 'next/server';
import mongoose from 'mongoose';
import dbConnect from '@/lib/mongodb';
import User from '@/models/User';
import { getSession } from '@/lib/auth/session';
import { isSuperAdminRole } from '@/lib/auth/serverAuth';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export async function GET() {
  const startTime = Date.now();
  try {
    await dbConnect();
    const isConnected = mongoose.connection.readyState === 1;

    if (!isConnected) {
      return NextResponse.json(
        {
          success: false,
          connected: false,
          error: 'Database is not connected',
          latencyMs: Date.now() - startTime,
        },
        { status: 503 }
      );
    }

    const session = await getSession();
    let isSuperAdmin = false;
    if (session?.userId && mongoose.Types.ObjectId.isValid(session.userId)) {
      const dbUser = await User.findById(session.userId).select('role').lean();
      isSuperAdmin = Boolean(dbUser && isSuperAdminRole(dbUser.role));
    }

    if (!isSuperAdmin) {
      // Minimal health payload for unauthenticated/standard callers (no internal topology leaks)
      return NextResponse.json({
        success: true,
        connected: true,
        latencyMs: Date.now() - startTime,
      });
    }

    let userCount = 0;
    let collectionsCount = 0;

    if (mongoose.connection.db) {
      userCount = await mongoose.connection.db.collection('users').countDocuments();
      const collList = await mongoose.connection.db.listCollections().toArray();
      collectionsCount = collList.length;
    }

    return NextResponse.json({
      success: true,
      connected: true,
      host: mongoose.connection.host || 'MongoDB',
      database: mongoose.connection.name || 'mfvpos',
      userCount,
      collectionsCount,
      latencyMs: Date.now() - startTime,
    });
  } catch (err: unknown) {
    console.error('[Health API] Database check failed:', err);
    return NextResponse.json(
      {
        success: false,
        connected: false,
        error: 'Database connection unavailable',
        latencyMs: Date.now() - startTime,
      },
      { status: 503 }
    );
  }
}
