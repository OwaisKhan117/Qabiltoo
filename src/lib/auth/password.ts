import bcrypt from "bcryptjs";

/**
 * Password hashing — bcrypt at cost 10.
 * Hashes are stored in the `users.passwordHash` column; plain-text passwords
 * are never persisted or logged.
 */

const BCRYPT_ROUNDS = 10;

export async function hashPassword(plain: string): Promise<string> {
  return bcrypt.hash(plain, BCRYPT_ROUNDS);
}

export async function verifyPassword(plain: string, hash: string): Promise<boolean> {
  try {
    return await bcrypt.compare(plain, hash);
  } catch {
    return false;
  }
}

/** True when the value looks like a bcrypt hash ($2a$/$2b$/$2y$…). */
export function isBcryptHash(value: string | null | undefined): boolean {
  return typeof value === "string" && /^\$2[aby]\$\d{2}\$/.test(value);
}
