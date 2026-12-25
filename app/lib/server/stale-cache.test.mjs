import { test } from "node:test";
import assert from "node:assert/strict";
import { createStaleCache } from "./stale-cache.mjs";

function makeClock(start = 0) {
  let t = start;
  return { now: () => t, advance: (ms) => { t += ms; } };
}

test("serves from cache while fresh and calls the loader once", async () => {
  const clock = makeClock();
  let calls = 0;
  const get = createStaleCache(async () => ++calls, { freshMs: 1000, now: clock.now });
  assert.equal(await get(), 1);
  clock.advance(500);
  assert.equal(await get(), 1);
  assert.equal(calls, 1);
});

test("concurrent first requests share one loader call", async () => {
  let calls = 0;
  const get = createStaleCache(async () => { calls++; await new Promise((r) => setTimeout(r, 20)); return "posts"; });
  const results = await Promise.all([get(), get(), get()]);
  assert.deepEqual(results, ["posts", "posts", "posts"]);
  assert.equal(calls, 1);
});

test("stale value is returned immediately and refreshed in the background", async () => {
  const clock = makeClock();
  let calls = 0;
  const get = createStaleCache(async () => ++calls, { freshMs: 1000, maxStaleMs: 10_000, now: clock.now });
  assert.equal(await get(), 1);
  clock.advance(2000);
  assert.equal(await get(), 1);
  await new Promise((r) => setImmediate(r));
  assert.equal(await get(), 2);
  assert.equal(calls, 2);
});

test("a failed refresh keeps serving the cached value", async () => {
  const clock = makeClock();
  let fail = false;
  const errors = [];
  const get = createStaleCache(async () => { if (fail) throw new Error("db down"); return "ok"; },
    { freshMs: 1000, maxStaleMs: 10_000, now: clock.now, onBackgroundError: (e) => errors.push(e.message) });
  assert.equal(await get(), "ok");
  fail = true;
  clock.advance(2000);
  assert.equal(await get(), "ok");
  await new Promise((r) => setImmediate(r));
  assert.deepEqual(errors, ["db down"]);
  assert.equal(await get(), "ok");
});

test("first load failure is thrown and not cached", async () => {
  let calls = 0;
  const get = createStaleCache(async () => { calls++; if (calls === 1) throw new Error("boom"); return "ok"; });
  await assert.rejects(get(), /boom/);
  assert.equal(await get(), "ok");
});

test("value older than maxStaleMs is not served", async () => {
  const clock = makeClock();
  let calls = 0;
  const get = createStaleCache(async () => ++calls, { freshMs: 1000, maxStaleMs: 5000, now: clock.now });
  assert.equal(await get(), 1);
  clock.advance(6000);
  assert.equal(await get(), 2);
});
