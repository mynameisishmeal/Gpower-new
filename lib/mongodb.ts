import mongoose from 'mongoose';
import fs from 'fs';
import path from 'path';
import dotenv from 'dotenv';

function resolveMongoUri(): string {
  if (process.env.MONGODB_URI) return process.env.MONGODB_URI;

  try {
    const processWithResources = process as NodeJS.Process & { resourcesPath?: string };
    const candidates = [
      typeof process !== 'undefined' && processWithResources.resourcesPath
        ? path.join(processWithResources.resourcesPath, '.env.local')
        : null,
      path.join(process.cwd(), 'resources', '.env.local'),
      path.join(process.cwd(), '.env.local'),
      path.join(__dirname, '..', '.env.local'),
    ].filter((p): p is string => Boolean(p));

    for (const envPath of candidates) {
      if (fs.existsSync(envPath)) {
        dotenv.config({ path: envPath });
        if (process.env.MONGODB_URI) {
          console.log(`[MongoDB] Loaded connection string from: ${envPath}`);
          return process.env.MONGODB_URI;
        }
      }
    }
  } catch {
    // fallback to system environment
  }

  return process.env.MONGODB_URI || process.env.ONLINE_URI || '';
}

interface MongooseCache {
  conn: typeof mongoose | null;
  promise: Promise<typeof mongoose> | null;
}

declare global {
  var mongoose: MongooseCache | undefined;
}

const cached: MongooseCache = global.mongoose || { conn: null, promise: null };

if (!global.mongoose) {
  global.mongoose = cached;
}

async function dbConnect(): Promise<typeof mongoose> {
  // Verify the cached connection is still live (readyState === 1 means connected)
  if (cached.conn && mongoose.connection.readyState === 1) {
    return cached.conn;
  }

  const state = mongoose.connection.readyState;

  // If currently connecting via an in-flight promise, await it
  if (cached.promise) {
    cached.conn = await cached.promise;
    if (mongoose.connection.readyState === 1) {
      return cached.conn;
    }
  }

  // Clear stale connection references when disconnected or disconnecting
  if (state === 0 || state === 3) {
    cached.conn = null;
    if (state === 3) {
      await mongoose.disconnect().catch(() => {});
    }
  } else if (state === 2) {
    // Already connecting outside our promise: wait briefly for connected/error
    await new Promise<void>((resolve, reject) => {
      const onConnected = () => {
        cleanup();
        resolve();
      };
      const onError = (err: unknown) => {
        cleanup();
        reject(err);
      };
      const timer = setTimeout(() => {
        cleanup();
        reject(new Error('Timed out waiting for MongoDB connection'));
      }, 10000);
      const cleanup = () => {
        clearTimeout(timer);
        mongoose.connection.off('connected', onConnected);
        mongoose.connection.off('error', onError);
      };
      mongoose.connection.once('connected', onConnected);
      mongoose.connection.once('error', onError);
    });
    cached.conn = mongoose;
    return cached.conn;
  }

  const mongoUri = resolveMongoUri();
  if (!mongoUri) {
    throw new Error('Please define the MONGODB_URI environment variable inside .env.local');
  }

  const opts: mongoose.ConnectOptions = {
    bufferCommands: false,
    family: 4,
    serverSelectionTimeoutMS: 10000,
    maxPoolSize: process.env.VERCEL ? 5 : 20,
    minPoolSize: 0,
  };

  const connectPromise = mongoose
    .connect(mongoUri, opts)
    .then((mongooseInstance) => {
      console.log('✅ MongoDB Connected Successfully');
      cached.conn = mongooseInstance;
      return mongooseInstance;
    })
    .catch((error: unknown) => {
      const message = error instanceof Error ? error.message : String(error);
      console.error('❌ MongoDB Connection Error:', message);
      cached.conn = null;
      throw error;
    })
    .finally(() => {
      // Always clear in-flight promise once settled so future drops can cleanly reconnect
      if (cached.promise === connectPromise) {
        cached.promise = null;
      }
    });

  cached.promise = connectPromise;
  cached.conn = await connectPromise;
  return cached.conn;
}

export default dbConnect;
