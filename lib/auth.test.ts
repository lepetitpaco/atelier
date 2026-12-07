import { test } from "node:test";
import assert from "node:assert/strict";
import { hashPassword, isPublicPath, newSecret, safeNext, sessionToken, throttle, validSession, verifyPassword } from "./auth";

test("mot de passe : empreinte salée, jamais en clair, vérification", () => {
  const h = hashPassword("secret-test");
  assert.ok(!h.includes("secret-test"));
  assert.notEqual(h, hashPassword("secret-test")); // sel différent
  assert.ok(verifyPassword("secret-test", h));
  assert.ok(!verifyPassword("Secret-test", h));
  assert.ok(!verifyPassword("secret-test", null));
  assert.ok(!verifyPassword("secret-test", "md5$abc"));
});

test("session : valable avec le bon secret, invalidée quand le secret change", () => {
  const s = newSecret();
  const tok = sessionToken(s);
  assert.ok(validSession(tok, s));
  assert.ok(!validSession(tok, newSecret()));
  assert.ok(!validSession(undefined, s));
  assert.ok(!validSession(tok, null));
  assert.ok(!validSession("x", s));
});

test("chemins ouverts sans session", () => {
  for (const p of ["/login", "/api/auth/login"]) assert.ok(isPublicPath(p), p);
  assert.ok(isPublicPath("/api/health", "?light=1"));
  assert.ok(!isPublicPath("/api/health"), "la santé complète (GPU, modèles) reste derrière le mot de passe");
  for (const p of ["/", "/settings", "/api/chat", "/api/conversations", "/api/attachments/1", "/api/healthz", "/loginx"]) assert.ok(!isPublicPath(p), p);
});

test("retour après connexion : seulement vers Atelier", () => {
  assert.equal(safeNext("/settings?tab=models"), "/settings?tab=models");
  for (const bad of ["https://evil.example", "//evil.example", "/\\evil.example", "", null]) assert.equal(safeNext(bad), "/");
});

test("essais ratés : blocage après 5 en peu de temps, puis levé", () => {
  const t0 = 1_000_000;
  const five = [t0, t0 + 1, t0 + 2, t0 + 3, t0 + 4];
  assert.equal(throttle(five.slice(0, 4), t0 + 5).blocked, false);
  assert.equal(throttle(five, t0 + 10).blocked, true);
  assert.equal(throttle(five, t0 + 31_000).blocked, false);
  assert.equal(throttle(five, t0 + 11 * 60_000).recent.length, 0);
});
