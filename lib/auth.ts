/**
 * Atelier password (#29): a single user, no username.
 * - in the database, only a salted scrypt hash (`authHash`), never the password;
 * - session = httpOnly cookie signed (HMAC) with a secret in the database (`authSecret`), changed with the password:
 *   changing or removing the password logs out every device;
 * - with no password set, nothing is asked (Atelier then only listens on the local machine, by default).
 * Pure functions (except randomness), tested; the guard lives in proxy.ts.
 */
import { createHmac, randomBytes, scryptSync, timingSafeEqual } from "node:crypto";

export const SESSION_COOKIE = "atelier_session";
export const SESSION_MAX_AGE = 60 * 60 * 24 * 365; // one year: log in once per device
export const MIN_PASSWORD = 4;
export { isPublicPath, safeNext } from "./auth-client";

const N = 16384; // scrypt cost (≈ 50 ms): slow enough to discourage repeated attempts

export function hashPassword(password: string, salt = randomBytes(16).toString("hex")): string {
  const hash = scryptSync(password.normalize("NFC"), salt, 32, { N, r: 8, p: 1 }).toString("hex");
  return `scrypt$${N}$${salt}$${hash}`;
}

export function verifyPassword(password: string, stored: string | null | undefined): boolean {
  if (!stored) return false;
  const [algo, n, salt, hash] = stored.split("$");
  if (algo !== "scrypt" || !salt || !hash) return false;
  const got = scryptSync(password.normalize("NFC"), salt, 32, { N: Number(n) || N, r: 8, p: 1 });
  const want = Buffer.from(hash, "hex");
  return got.length === want.length && timingSafeEqual(got, want);
}

export const newSecret = () => randomBytes(32).toString("hex");

/** Session token: depends only on the secret, so it is invalidated when the password changes. */
export function sessionToken(secret: string): string {
  return createHmac("sha256", secret).update("atelier-session-v1").digest("base64url");
}

export function validSession(cookie: string | undefined, secret: string | null | undefined): boolean {
  if (!cookie || !secret) return false;
  const a = Buffer.from(cookie);
  const b = Buffer.from(sessionToken(secret));
  return a.length === b.length && timingSafeEqual(a, b);
}

/** Failed attempts: beyond 5 in 10 min from the same address, wait 30 s. Pure (clock passed in). */
export function throttle(fails: number[], now: number): { blocked: boolean; recent: number[] } {
  const recent = fails.filter((t) => now - t < 10 * 60_000);
  const last = recent[recent.length - 1] ?? 0;
  return { blocked: recent.length >= 5 && now - last < 30_000, recent };
}
