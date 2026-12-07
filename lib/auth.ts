/**
 * Mot de passe d'Atelier (#29) : une seule personne, pas de nom d'utilisateur.
 * - en base, seulement une empreinte scrypt salée (`authHash`), jamais le mot de passe ;
 * - session = cookie httpOnly signé (HMAC) avec un secret en base (`authSecret`), changé avec le mot de passe :
 *   changer ou retirer le mot de passe déconnecte tous les appareils ;
 * - sans mot de passe défini, rien n'est demandé (Atelier n'écoute alors que sur la machine, par défaut).
 * Fonctions pures (sauf le hasard), testées ; le garde est dans proxy.ts.
 */
import { createHmac, randomBytes, scryptSync, timingSafeEqual } from "node:crypto";

export const SESSION_COOKIE = "atelier_session";
export const SESSION_MAX_AGE = 60 * 60 * 24 * 365; // un an : on se connecte une fois par appareil
export const MIN_PASSWORD = 4;
export { isPublicPath, safeNext } from "./auth-client";

const N = 16384; // coût scrypt (≈ 50 ms) : assez lent pour décourager les essais en série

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

/** Jeton de session : dépend seulement du secret, donc invalidé quand le mot de passe change. */
export function sessionToken(secret: string): string {
  return createHmac("sha256", secret).update("atelier-session-v1").digest("base64url");
}

export function validSession(cookie: string | undefined, secret: string | null | undefined): boolean {
  if (!cookie || !secret) return false;
  const a = Buffer.from(cookie);
  const b = Buffer.from(sessionToken(secret));
  return a.length === b.length && timingSafeEqual(a, b);
}

/** Essais ratés : au-delà de 5 en 10 min depuis une même adresse, attente de 30 s. Pur (horloge en paramètre). */
export function throttle(fails: number[], now: number): { blocked: boolean; recent: number[] } {
  const recent = fails.filter((t) => now - t < 10 * 60_000);
  const last = recent[recent.length - 1] ?? 0;
  return { blocked: recent.length >= 5 && now - last < 30_000, recent };
}
