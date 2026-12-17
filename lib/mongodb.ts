import mongoose from 'mongoose';
import fs from 'fs';
import path from 'path';
import dotenv from 'dotenv';

function resolveMongoUri(): string {
  if (process.env.MONGODB_URI) return process.env.MONGODB_URI;
  if (process.env.ONLINE_URI) return process.env.ONLINE_URI;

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
        const uri = process.env.MONGODB_URI || process.env.ONLINE_URI;
        if (uri) {
          console.log(`[MongoDB] Loaded connection string from: ${envPath}`);
          return uri;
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

  // If connection dropped or disconnected, reset cache before reconnecting
  if (mongoose.connection.readyState === 0 || mongoose.connection.readyState === 3) {
    cached.conn = null;
    if (mongoose.connection.readyState === 0) {
      cached.promise = null;
    }
  }

  if (!cached.promise) {
    const mongoUri = resolveMongoUri();
    if (!mongoUri) {
      throw new Error('Please define the MONGODB_URI environment variable inside .env.local');
    }

    const opts: mongoose.ConnectOptions = {
      bufferCommands: false,
      family: 4,
      serverSelectionTimeoutMS: 10000,
    };

    const connectPromise = mongoose
      .connect(mongoUri, opts)
      .then((mongooseInstance) => {
        console.log('✅ MongoDB Connected Successfully');
        return mongooseInstance;
      })
      .catch((error: unknown) => {
        const message = error instanceof Error ? error.message : String(error);
        console.error('❌ MongoDB Connection Error:', message);
        // Only clear if this promise is still the active one
        if (cached.promise === connectPromise) {
          cached.promise = null;
          cached.conn = null;
        }
        throw error;
      });

    cached.promise = connectPromise;
  }

  cached.conn = await cached.promise;
  return cached.conn;
}

export default dbConnect;
