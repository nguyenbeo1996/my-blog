import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { test } from "node:test";

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === "server-only") {
      return {
        url: "data:text/javascript,export%20{}",
        shortCircuit: true,
      };
    }
    return nextResolve(specifier, context);
  },
});

const { createGetPostsHandler } = await import("./route.js");
const { createGetPostHandler, isValidPostSlug } = await import("./[slug]/route.js");

test("GET /api/posts returns repository results with BIGINT IDs as strings", async () => {
  const post = { id: "9223372036854775807", slug: "hello-world" };
  let called = false;
  const handler = createGetPostsHandler(async () => {
    called = true;
    return [post];
  });

  const response = await handler();
  const body = await response.json();
  assert.equal(response.status, 200);
  assert.deepEqual(body, [post]);
  assert.equal(typeof body[0].id, "string");
  assert.equal(called, true);
});

test("GET /api/posts/[slug] passes validated slug to the published repository", async () => {
  const post = { id: "7", slug: "hello-world", title_en: "Hello" };
  const requestedSlugs = [];
  const handler = createGetPostHandler(async (slug) => {
    requestedSlugs.push(slug);
    return post;
  });

  const response = await handler(new Request("http://localhost/api/posts/hello-world"), {
    params: Promise.resolve({ slug: "hello-world" }),
  });

  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), post);
  assert.deepEqual(requestedSlugs, ["hello-world"]);
});

test("slug validation rejects empty, oversized, malformed and path-like input", () => {
  assert.equal(isValidPostSlug("valid-post_2.test"), true);
  assert.equal(isValidPostSlug(""), false);
  assert.equal(isValidPostSlug("bad slug"), false);
  assert.equal(isValidPostSlug("bad/slug"), false);
  assert.equal(isValidPostSlug("bad--slug"), false);
  assert.equal(isValidPostSlug("x".repeat(101)), false);
});

test("invalid slugs return 400 without calling the repository", async () => {
  let called = false;
  const handler = createGetPostHandler(async () => {
    called = true;
    return null;
  });

  const response = await handler(new Request("http://localhost/api/posts/%27"), {
    params: Promise.resolve({ slug: "' OR 1=1--" }),
  });

  assert.equal(response.status, 400);
  assert.deepEqual(await response.json(), { error: "Invalid post slug." });
  assert.equal(called, false);
});

test("missing published posts return 404", async () => {
  const handler = createGetPostHandler(async () => null);
  const response = await handler(new Request("http://localhost/api/posts/missing"), {
    params: Promise.resolve({ slug: "missing" }),
  });

  assert.equal(response.status, 404);
  assert.deepEqual(await response.json(), { error: "Post not found." });
});

test("malformed route params return 400", async () => {
  const handler = createGetPostHandler(async () => null);
  const response = await handler(new Request("http://localhost/api/posts"), {
    params: Promise.reject(new Error("framework detail")),
  });

  assert.equal(response.status, 400);
  assert.deepEqual(await response.json(), { error: "Invalid post slug." });
});

test("single-post database errors return generic responses and safe diagnostics", async () => {
  const secret = "password and SQL text";
  const logs = [];
  const handler = createGetPostHandler(
    async () => {
      throw Object.assign(new Error(secret), {
        code: "EREQUEST",
        number: 229,
      });
    },
    { error: (...args) => logs.push(args) }
  );
  const response = await handler(new Request("http://localhost/api/posts/valid"), {
    params: Promise.resolve({ slug: "valid" }),
  });

  assert.equal(response.status, 500);
  assert.deepEqual(await response.json(), { error: "Unable to load post." });
  assert.equal(JSON.stringify(logs).includes(secret), false);
  assert.deepEqual(logs[0][1], {
    operation: "GET /api/posts/[slug]",
    phase: "query",
    driverErrorCode: "EREQUEST",
    sqlServerErrorNumber: 229,
  });
});

test("database errors return generic responses and log only sanitized diagnostics", async () => {
  const secret = "password and SQL text";
  const logs = [];
  const error = Object.assign(new Error(secret), {
    code: "EREQUEST",
    number: 229,
  });
  const handler = createGetPostsHandler(
    async () => { throw error; },
    { error: (...args) => logs.push(args) }
  );

  const response = await handler();

  assert.equal(response.status, 500);
  assert.deepEqual(await response.json(), { error: "Unable to load posts." });
  assert.equal(JSON.stringify(logs).includes(secret), false);
  assert.deepEqual(logs[0][1], {
    operation: "GET /api/posts",
    phase: "query",
    driverErrorCode: "EREQUEST",
    sqlServerErrorNumber: 229,
  });
});
