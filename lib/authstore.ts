/** Password in the database (#29): hash and session secret in `settings`, never returned by the API. */
import { getSetting, setSetting } from "./db";
import { hashPassword, newSecret, sessionToken, SESSION_COOKIE, SESSION_MAX_AGE, throttle, validSession, verifyPassword } from "./auth";

const HASH = "authHash";
const SECRET = "authSecret";

export const passwordEnabled = () => !!getSetting<string | null>(HASH, null);
export const checkPassword = (pw: string) => verifyPassword(pw, getSetting<string | null>(HASH, null));
export const sessionOk = (cookie: string | undefined) => validSession(cookie, getSetting<string | null>(SECRET, null));

/** New password (or none): new secret, so every device is logged out. */
export function savePassword(pw: string | null) {
  setSetting(HASH, pw ? hashPassword(pw) : null);
  setSetting(SECRET, pw ? newSecret() : null);
}

export function sessionCookie(): string {
  const token = sessionToken(getSetting<string>(SECRET, ""));
  return `${SESSION_COOKIE}=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${SESSION_MAX_AGE}`;
}
export const clearCookie = () => `${SESSION_COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`;

// Failed attempts, in memory (single user: one shared counter is enough).
let fails: number[] = [];
export function tooManyTries(): boolean {
  const r = throttle(fails, Date.now());
  fails = r.recent;
  return r.blocked;
}
export const noteFail = () => void fails.push(Date.now());
export const clearFails = () => void (fails = []);
