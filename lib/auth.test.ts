import { test } from "node:test";
import assert from "node:assert/strict";
import { hashPassword, isPublicPath, newSecret, safeNext, sessionToken, throttle, validSession, verifyPassword } from "./auth";

test("password: salted hash, never in clear text, verification", () => {
  const h = hashPassword("secret-test");
  assert.ok(!h.includes("secret-test"));
  assert.notEqual(h, hashPassword("secret-test")); // different salt
  assert.ok(verifyPassword("secret-test", h));
  assert.ok(!verifyPassword("Secret-test", h));
  assert.ok(!verifyPassword("secret-test", null));
  assert.ok(!verifyPassword("secret-test", "md5$abc"));
});

test("session: valid with the right secret, invalidated when the secret changes", () => {
  const s = newSecret();
  const tok = sessionToken(s);
  assert.ok(validSession(tok, s));
  assert.ok(!validSession(tok, newSecret()));
  assert.ok(!validSession(undefined, s));
  assert.ok(!validSession(tok, null));
  assert.ok(!validSession("x", s));
});

test("paths open without a session", () => {
  for (const p of ["/login", "/api/auth/login"]) assert.ok(isPublicPath(p), p);
  assert.ok(isPublicPath("/api/health", "?light=1"));
  assert.ok(!isPublicPath("/api/health"), "the full health check (GPU, models) stays behind the password");
  for (const p of ["/", "/settings", "/api/chat", "/api/conversations", "/api/attachments/1", "/api/healthz", "/loginx"]) assert.ok(!isPublicPath(p), p);
});

test("redirect after login: only to Atelier", () => {
  assert.equal(safeNext("/settings?tab=models"), "/settings?tab=models");
  for (const bad of ["https://evil.example", "//evil.example", "/\\evil.example", "", null]) assert.equal(safeNext(bad), "/");
});

test("failed attempts: blocked after 5 in a short time, then lifted", () => {
  const t0 = 1_000_000;
  const five = [t0, t0 + 1, t0 + 2, t0 + 3, t0 + 4];
  assert.equal(throttle(five.slice(0, 4), t0 + 5).blocked, false);
  assert.equal(throttle(five, t0 + 10).blocked, true);
  assert.equal(throttle(five, t0 + 31_000).blocked, false);
  assert.equal(throttle(five, t0 + 11 * 60_000).recent.length, 0);
});
