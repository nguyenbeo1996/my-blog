// Pure helpers for the health dashboard PIN gate (no Next.js imports, unit-testable).
import { createHash, createHmac, hkdfSync, randomBytes, timingSafeEqual } from "node:crypto";

export const HEALTH_COOKIE = "__Host-health_session";
export const HEALTH_SESSION_SECONDS = 12 * 60 * 60;

export function isValidPin(pin) {
  return typeof pin === "string" && /^\d{4,12}$/.test(pin);
}

// Session key depends on AUTH_SECRET *and* the current PIN:
// changing HEALTH_DASHBOARD_PIN automatically invalidates every existing session.
export function deriveSessionKey(authSecret, pin) {
  if (typeof authSecret !== "string" || Buffer.byteLength(authSecret, "utf8") < 32) {
    throw new Error("AUTH_SECRET must be at least 32 bytes.");
  }
  if (!isValidPin(pin)) throw new Error("HEALTH_DASHBOARD_PIN must be 4-12 digits.");
  return Buffer.from(hkdfSync(
    "sha256",
    Buffer.from(authSecret, "utf8"),
    Buffer.from(pin, "utf8"),
    Buffer.from("my-blog health session v1"),
    32,
  ));
}

export function pinMatches(input, pin) {
  if (typeof input !== "string" || input.length > 64 || !isValidPin(pin)) return false;
  const a = createHash("sha256").update(input, "utf8").digest();
  const b = createHash("sha256").update(pin, "utf8").digest();
  return timingSafeEqual(a, b);
}

function sign(key, payload) {
  return createHmac("sha256", key).update(payload, "utf8").digest("base64url");
}

export function createSessionToken(key, now = Date.now(), seconds = HEALTH_SESSION_SECONDS) {
  const payload = `${Math.floor(now / 1000) + seconds}.${randomBytes(16).toString("base64url")}`;
  return `${payload}.${sign(key, payload)}`;
}

export function verifySessionToken(token, key, now = Date.now()) {
  if (typeof token !== "string" || token.length > 200) return false;
  const parts = token.split(".");
  if (parts.length !== 3 || !/^\d{1,12}$/.test(parts[0]) ||
      !/^[A-Za-z0-9_-]{22}$/.test(parts[1]) || !/^[A-Za-z0-9_-]{43}$/.test(parts[2])) return false;
  const expected = Buffer.from(sign(key, `${parts[0]}.${parts[1]}`), "utf8");
  const actual = Buffer.from(parts[2], "utf8");
  if (expected.length !== actual.length || !timingSafeEqual(expected, actual)) return false;
  return Number(parts[0]) * 1000 > now;
}

export function readCookie(header, name) {
  const matches = String(header ?? "").split(";").map((p) => p.trim())
    .filter((p) => p.startsWith(`${name}=`));
  return matches.length === 1 ? matches[0].slice(name.length + 1) : null;
}

// Global (not per-IP) failure limiter: client IPs are not trusted behind the proxy,
// same approach as the genealogy gate. 5 wrong PINs => locked for the rest of the window.
export function createFailureLimiter({ maxFailures = 5, windowMs = 15 * 60 * 1000 } = {}) {
  let failures = [];
  const prune = (now) => { failures = failures.filter((t) => now - t < windowMs); };
  return {
    isBlocked(now = Date.now()) { prune(now); return failures.length >= maxFailures; },
    recordFailure(now = Date.now()) { prune(now); failures.push(now); },
    retryAfterSeconds(now = Date.now()) {
      prune(now);
      return failures.length ? Math.max(1, Math.ceil((failures[0] + windowMs - now) / 1000)) : 0;
    },
  };
}
