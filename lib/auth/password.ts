import bcrypt from 'bcryptjs';
import crypto from 'crypto';

const BCRYPT_ROUNDS = 10;
const BCRYPT_PATTERN = /^\$2[aby]\$\d{2}\$/;

export function isPasswordHashed(storedPassword: string): boolean {
  return typeof storedPassword === 'string' && BCRYPT_PATTERN.test(storedPassword);
}

export async function hashPassword(password: string): Promise<string> {
  return bcrypt.hash(password, BCRYPT_ROUNDS);
}

/**
 * Verifies a password against either a bcrypt hash or a legacy plaintext password.
 * When a legacy plaintext password matches, `needsRehash` is true so callers can
 * transparently upgrade the stored password to bcrypt.
 */
export async function verifyPassword(
  password: string,
  storedPassword: string
): Promise<{ valid: boolean; needsRehash: boolean }> {
  if (typeof password !== 'string' || typeof storedPassword !== 'string' || !storedPassword) {
    return { valid: false, needsRehash: false };
  }

  if (isPasswordHashed(storedPassword)) {
    const valid = await bcrypt.compare(password, storedPassword);
    return { valid, needsRehash: false };
  }

  // Legacy plaintext compatibility with constant-time hash comparison
  const inputDigest = crypto.createHash('sha256').update(password).digest();
  const storedDigest = crypto.createHash('sha256').update(storedPassword).digest();
  const valid = crypto.timingSafeEqual(inputDigest, storedDigest);
  return { valid, needsRehash: valid };
}

export function isPasswordStrong(password: string): { valid: boolean; message?: string } {
  if (password.length < 8) {
    return { valid: false, message: 'Password must be at least 8 characters' };
  }

  if (!/[A-Z]/.test(password)) {
    return { valid: false, message: 'Password must contain at least one uppercase letter' };
  }

  if (!/[a-z]/.test(password)) {
    return { valid: false, message: 'Password must contain at least one lowercase letter' };
  }

  if (!/[0-9]/.test(password)) {
    return { valid: false, message: 'Password must contain at least one number' };
  }

  return { valid: true };
}
