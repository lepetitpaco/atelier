/** Mot de passe en base (#29) : empreinte et secret de session dans `settings`, jamais renvoyés par l'API. */
import { getSetting, setSetting } from "./db";
import { hashPassword, newSecret, sessionToken, SESSION_COOKIE, SESSION_MAX_AGE, throttle, validSession, verifyPassword } from "./auth";

const HASH = "authHash";
const SECRET = "authSecret";

export const passwordEnabled = () => !!getSetting<string | null>(HASH, null);
export const checkPassword = (pw: string) => verifyPassword(pw, getSetting<string | null>(HASH, null));
export const sessionOk = (cookie: string | undefined) => validSession(cookie, getSetting<string | null>(SECRET, null));

/** Nouveau mot de passe (ou aucun) : nouveau secret, donc tous les appareils sont déconnectés. */
export function savePassword(pw: string | null) {
  setSetting(HASH, pw ? hashPassword(pw) : null);
  setSetting(SECRET, pw ? newSecret() : null);
}

export function sessionCookie(): string {
  const token = sessionToken(getSetting<string>(SECRET, ""));
  return `${SESSION_COOKIE}=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${SESSION_MAX_AGE}`;
}
export const clearCookie = () => `${SESSION_COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`;

// Essais ratés, en mémoire (une seule personne : un compteur commun suffit).
let fails: number[] = [];
export function tooManyTries(): boolean {
  const r = throttle(fails, Date.now());
  fails = r.recent;
  return r.blocked;
}
export const noteFail = () => void fails.push(Date.now());
export const clearFails = () => void (fails = []);
