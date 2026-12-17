import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import test from "node:test";

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier.includes("genealogy-configured-security.mjs")) {
      return {
        url: `data:text/javascript,export function createRuntimeGenealogySecurity(req){if(globalThis.__mockRuntimeThrows)throw new Error('unconfigured');return {login:async()=>new Response('login'),read:async()=>new Response('tree'),securityStatus:async()=>new Response('status'),initializePassword:async()=>new Response('initialize'),rotatePassword:async()=>new Response('rotate'),revokeSessions:async()=>new Response('revoke')}}`,
        shortCircuit: true,
      };
    }
    return nextResolve(specifier, context);
  },
});

const route = await import("./[action]/route.js");
const context = (action) => ({ params: Promise.resolve({ action }) });

test("genealogy endpoints dispatch approved actions in production and fail closed on invalid actions or methods", async () => {
  const previous = process.env.NODE_ENV;
  try {
    process.env.NODE_ENV = "production";
    assert.equal(await (await route.GET(new Request("https://example.com/api/genealogy/tree"), context("tree"))).text(), "tree");
    assert.equal(await (await route.GET(new Request("https://example.com/api/genealogy/status"), context("status"))).text(), "status");
    assert.equal(await (await route.POST(new Request("https://example.com/api/genealogy/login", { method: "POST" }), context("login"))).text(), "login");
    assert.equal(await (await route.POST(new Request("https://example.com/api/genealogy/initialize", { method: "POST" }), context("initialize"))).text(), "initialize");
    assert.equal(await (await route.POST(new Request("https://example.com/api/genealogy/rotate", { method: "POST" }), context("rotate"))).text(), "rotate");
    assert.equal(await (await route.POST(new Request("https://example.com/api/genealogy/revoke", { method: "POST" }), context("revoke"))).text(), "revoke");

    const badMethod = await route.POST(new Request("https://example.com/api/genealogy/tree", { method: "POST" }), context("tree"));
    assert.equal(badMethod.status, 404);
    assert.match(badMethod.headers.get("cache-control"), /private, no-store/);
    assert.equal(badMethod.headers.get("x-content-type-options"), "nosniff");

    const badAction = await route.GET(new Request("https://example.com/api/genealogy/write"), context("write"));
    assert.equal(badAction.status, 404);
    assert.match(badAction.headers.get("cache-control"), /private, no-store/);
  } finally {
    if (previous === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = previous;
  }
});

test("genealogy endpoints return generic 503 with no-store headers when runtime security throws", async () => {
  const originalError = console.error;
  console.error = () => {};
  globalThis.__mockRuntimeThrows = true;
  try {
    const response = await route.GET(new Request("https://example.com/api/genealogy/tree"), context("tree"));
    assert.equal(response.status, 503);
    assert.deepEqual(await response.json(), { error: "Service unavailable." });
    assert.match(response.headers.get("cache-control"), /private, no-store/);
    assert.equal(response.headers.get("x-content-type-options"), "nosniff");
  } finally {
    delete globalThis.__mockRuntimeThrows;
    console.error = originalError;
  }
});
