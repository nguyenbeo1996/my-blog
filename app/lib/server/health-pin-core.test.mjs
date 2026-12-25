import { test } from "node:test";
import assert from "node:assert/strict";
import {
  createFailureLimiter, createSessionToken, deriveSessionKey, isValidPin,
  pinMatches, readCookie, verifySessionToken,
} from "./health-pin-core.mjs";

const SECRET = "x".repeat(32);

test("PIN format and comparison", () => {
  assert.equal(isValidPin("4821"), true);
  assert.equal(isValidPin("199"), false);
  assert.equal(isValidPin("19a6"), false);
  assert.equal(pinMatches("4821", "4821"), true);
  assert.equal(pinMatches("4822", "4821"), false);
  assert.equal(pinMatches("", "4821"), false);
  assert.equal(pinMatches(undefined, "4821"), false);
});

test("session token round trip, expiry and tampering", () => {
  const key = deriveSessionKey(SECRET, "4821");
  const now = 1_800_000_000_000;
  const token = createSessionToken(key, now, 60);
  assert.equal(verifySessionToken(token, key, now), true);
  assert.equal(verifySessionToken(token, key, now + 61_000), false);
  const [exp, nonce, sig] = token.split(".");
  assert.equal(verifySessionToken(`${Number(exp) + 9999}.${nonce}.${sig}`, key, now), false);
  assert.equal(verifySessionToken("garbage", key, now), false);
});

test("changing the PIN invalidates existing sessions", () => {
  const oldKey = deriveSessionKey(SECRET, "4821");
  const token = createSessionToken(oldKey);
  assert.equal(verifySessionToken(token, deriveSessionKey(SECRET, "2024")), false);
});

test("weak configuration is rejected", () => {
  assert.throws(() => deriveSessionKey("short", "4821"));
  assert.throws(() => deriveSessionKey(SECRET, "12"));
});

test("cookie parsing requires exactly one match", () => {
  assert.equal(readCookie("a=1; h=abc", "h"), "abc");
  assert.equal(readCookie("h=1; h=2", "h"), null);
  assert.equal(readCookie(null, "h"), null);
});

test("failure limiter blocks after max failures and recovers", () => {
  const limiter = createFailureLimiter({ maxFailures: 3, windowMs: 1000 });
  for (let i = 0; i < 3; i++) limiter.recordFailure(i);
  assert.equal(limiter.isBlocked(10), true);
  assert.ok(limiter.retryAfterSeconds(10) >= 1);
  assert.equal(limiter.isBlocked(2000), false);
});
