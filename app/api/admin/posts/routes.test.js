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
    if (
      specifier === "../../../auth.js" &&
      context.parentURL?.endsWith("/app/lib/server/admin-auth.js")
    ) {
      return {
        url: "data:text/javascript,export%20async%20function%20auth()%7Breturn%20null%7D",
        shortCircuit: true,
      };
    }
    return nextResolve(specifier, context);
  },
});

const {
  AdminAuthenticationError,
  AdminAuthorizationError,
} = await import("../../../lib/server/admin-auth.js");
const {
  createAdminPostsCollectionHandlers,
  createAdminPostItemHandlers,
} = await import("../../../lib/server/admin-posts-api.js");

const validPost = {
  title_en: "English title",
  title_vi: "Tiêu đề",
  slug: "english-title",
  excerpt_vi: "Mô tả",
};

function request(method, body) {
  return new Request("http://localhost/api/admin/posts", {
    method,
    headers: {
      ...(method !== "GET" ? { Origin: "http://localhost" } : {}),
      ...(body === undefined ? {} : { "Content-Type": "application/json" }),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

const localEnv = { NODE_ENV: "test" };

const itemContext = (id = "9223372036854775807") => ({
  params: Promise.resolve({ id }),
});

test("every collection and item handler returns 401 before repository access", async () => {
  let repositoryCalls = 0;
  const requireAdminFn = async () => {
    throw new AdminAuthenticationError();
  };
  const collection = createAdminPostsCollectionHandlers({
    requireAdminFn,
    listPosts: async () => { repositoryCalls += 1; return []; },
    createPost: async () => { repositoryCalls += 1; return { id: "4" }; },
  });
  const item = createAdminPostItemHandlers({
    requireAdminFn,
    getPost: async () => { repositoryCalls += 1; return { id: "4" }; },
    updatePost: async () => { repositoryCalls += 1; return { id: "4" }; },
    deletePost: async () => { repositoryCalls += 1; return { id: "4" }; },
  });

  const handlers = [
    () => collection.GET(),
    () => collection.POST(request("POST", validPost)),
    () => item.GET(request("GET"), itemContext()),
    () => item.PATCH(request("PATCH", { published: false }), itemContext()),
    () => item.DELETE(request("DELETE"), itemContext()),
  ];

  for (const invoke of handlers) {
    const response = await invoke();
    assert.equal(response.status, 401);
    assert.deepEqual(await response.json(), {
      error: "Authentication required.",
    });
    assert.equal(response.headers.get("cache-control"), "private, no-store, max-age=0");
  }
  assert.equal((await collection.POST(writeRequest("POST"))).status, 401);
  assert.equal(repositoryCalls, 0);
});

test("every collection and item handler returns 403 for authenticated non-admins", async () => {
  const requireAdminFn = async () => {
    throw new AdminAuthorizationError();
  };
  const collection = createAdminPostsCollectionHandlers({ requireAdminFn });
  const item = createAdminPostItemHandlers({ requireAdminFn });
  const handlers = [
    () => collection.GET(),
    () => collection.POST(request("POST", validPost)),
    () => item.GET(request("GET"), itemContext()),
    () => item.PATCH(request("PATCH", { published: false }), itemContext()),
    () => item.DELETE(request("DELETE"), itemContext()),
  ];

  for (const invoke of handlers) {
    const response = await invoke();
    assert.equal(response.status, 403);
    assert.deepEqual(await response.json(), { error: "Forbidden." });
  }
  assert.equal((await collection.POST(writeRequest("POST"))).status, 403);
});

test("collection GET and POST return repository results with safe status codes", async () => {
  const calls = [];
  const handlers = createAdminPostsCollectionHandlers({
    requireAdminFn: async () => ({}),
    env: localEnv,
    listPosts: async () => [{ id: "9223372036854775807" }],
    createPost: async (post) => {
      calls.push(post);
      return { id: "5" };
    },
  });

  const listResponse = await handlers.GET();
  assert.equal(listResponse.status, 200);
  assert.deepEqual(await listResponse.json(), [
    { id: "9223372036854775807" },
  ]);

  const createResponse = await handlers.POST(request("POST", validPost));
  assert.equal(createResponse.status, 201);
  assert.deepEqual(await createResponse.json(), { id: "5" });
  assert.deepEqual(calls, [validPost]);
});

test("collection POST rejects malformed JSON and invalid slugs before writing", async () => {
  let writes = 0;
  const handlers = createAdminPostsCollectionHandlers({
    requireAdminFn: async () => ({}),
    env: localEnv,
    createPost: async () => { writes += 1; return { id: "5" }; },
  });

  const malformedResponse = await handlers.POST(new Request(
    "http://localhost/api/admin/posts",
    {
      method: "POST",
      headers: { Origin: "http://localhost", "Content-Type": "application/json" },
      body: "{",
    }
  ));
  assert.equal(malformedResponse.status, 400);

  const invalidSlugResponse = await handlers.POST(
    request("POST", { ...validPost, slug: "bad slug" })
  );
  assert.equal(invalidSlugResponse.status, 400);
  assert.equal(writes, 0);
});

test("item handlers validate IDs and slugs and preserve not-found responses", async () => {
  let repositoryCalls = 0;
  const handlers = createAdminPostItemHandlers({
    requireAdminFn: async () => ({}),
    env: localEnv,
    getPost: async () => { repositoryCalls += 1; return null; },
    updatePost: async () => { repositoryCalls += 1; return null; },
    deletePost: async () => { repositoryCalls += 1; return null; },
  });

  const invalidId = await handlers.GET(
    request("GET"),
    itemContext("9223372036854775808")
  );
  assert.equal(invalidId.status, 400);

  const invalidSlug = await handlers.PATCH(
    request("PATCH", { slug: "bad--slug" }),
    itemContext("4")
  );
  assert.equal(invalidSlug.status, 400);

  const missingGet = await handlers.GET(request("GET"), itemContext("4"));
  const missingPatch = await handlers.PATCH(
    request("PATCH", { published: false }),
    itemContext("4")
  );
  const missingDelete = await handlers.DELETE(
    request("DELETE"),
    itemContext("4")
  );
  assert.equal(missingGet.status, 404);
  assert.equal(missingPatch.status, 404);
  assert.equal(missingDelete.status, 404);
  assert.equal(repositoryCalls, 3);
});

test("item handlers update and delete by validated string ID", async () => {
  const calls = [];
  const handlers = createAdminPostItemHandlers({
    requireAdminFn: async () => ({}),
    env: localEnv,
    getPost: async (id) => ({ id }),
    updatePost: async (id, post) => {
      calls.push({ operation: "update", id, post });
      return { id };
    },
    deletePost: async (id) => {
      calls.push({ operation: "delete", id });
      return { id };
    },
  });

  const updateResponse = await handlers.PATCH(
    request("PATCH", { published: false }),
    itemContext()
  );
  assert.equal(updateResponse.status, 200);
  assert.deepEqual(await updateResponse.json(), {
    id: "9223372036854775807",
  });

  const deleteResponse = await handlers.DELETE(
    request("DELETE"),
    itemContext()
  );
  assert.equal(deleteResponse.status, 204);
  assert.deepEqual(calls, [
    {
      operation: "update",
      id: "9223372036854775807",
      post: { published: false },
    },
    { operation: "delete", id: "9223372036854775807" },
  ]);
});

function writeRequest(method, { origin, contentType = "application/json", url = "https://internal.example.test/api/admin/posts", body = validPost } = {}) {
  const headers = {};
  if (origin !== undefined) headers.Origin = origin;
  if (contentType !== undefined) headers["Content-Type"] = contentType;
  return new Request(url, {
    method,
    headers,
    body: method === "DELETE" ? undefined : JSON.stringify(body),
  });
}

test("Admin writes reject missing, malformed and cross-origin requests before repository access", async () => {
  let writes = 0;
  const common = {
    requireAdminFn: async () => ({}),
    env: { NODE_ENV: "production", AUTH_URL: "https://admin.example.test" },
  };
  const collection = createAdminPostsCollectionHandlers({
    ...common,
    createPost: async () => { writes += 1; return { id: "4" }; },
  });
  const item = createAdminPostItemHandlers({
    ...common,
    updatePost: async () => { writes += 1; return { id: "4" }; },
    deletePost: async () => { writes += 1; return { id: "4" }; },
  });
  const handlers = [
    ["POST", (req) => collection.POST(req)],
    ["PATCH", (req) => item.PATCH(req, itemContext("4"))],
    ["DELETE", (req) => item.DELETE(req, itemContext("4"))],
  ];

  for (const [method, invoke] of handlers) {
    for (const origin of [
      undefined,
      "null",
      "https://sibling.example.test",
      "https://admin.example.test.attacker.test",
      "http://admin.example.test",
      "https://admin.example.test:444",
      "https://admin.example.test/path",
      "https://admin.example.test, https://sibling.example.test",
    ]) {
      const response = await invoke(writeRequest(method, { origin }));
      assert.equal(response.status, 403, `${method} ${origin}`);
      assert.equal(response.headers.get("X-Admin-Error"), "INVALID_ORIGIN");
    }
  }
  assert.equal(writes, 0);
});

test("production Admin writes fail closed without a valid trusted HTTPS origin", async () => {
  let writes = 0;
  const logs = [];
  for (const authUrl of [
    undefined,
    "",
    "not-a-url",
    "http://admin.example.test",
    "file:///tmp/site",
    "https://user:password@admin.example.test",
  ]) {
    const common = {
      requireAdminFn: async () => ({}),
      env: { NODE_ENV: "production", AUTH_URL: authUrl },
      logger: { error: (...args) => logs.push(args) },
    };
    const collection = createAdminPostsCollectionHandlers({
      ...common,
      createPost: async () => { writes += 1; return { id: "4" }; },
    });
    const item = createAdminPostItemHandlers({
      ...common,
      updatePost: async () => { writes += 1; return { id: "4" }; },
      deletePost: async () => { writes += 1; return { id: "4" }; },
    });
    const origin = "https://admin.example.test";
    assert.equal((await collection.POST(writeRequest("POST", { origin }))).status, 503);
    assert.equal((await item.PATCH(writeRequest("PATCH", { origin }), itemContext("4"))).status, 503);
    assert.equal((await item.DELETE(writeRequest("DELETE", { origin }), itemContext("4"))).status, 503);
  }
  assert.equal(writes, 0);
  assert.equal(logs.length, 18);
  assert.equal(JSON.stringify(logs).includes("password"), false);
});

test("same-origin Admin writes work behind a proxy and POST/PATCH require JSON", async () => {
  let writes = 0;
  const common = {
    requireAdminFn: async () => ({}),
    env: { NODE_ENV: "production", AUTH_URL: "https://admin.example.test/api/auth" },
  };
  const collection = createAdminPostsCollectionHandlers({
    ...common,
    createPost: async () => { writes += 1; return { id: "4" }; },
  });
  const item = createAdminPostItemHandlers({
    ...common,
    updatePost: async () => { writes += 1; return { id: "4" }; },
    deletePost: async () => { writes += 1; return { id: "4" }; },
  });
  const origin = "https://admin.example.test";
  for (const contentType of ["text/plain", "application/jsonp", "", "application/json, text/plain"]) {
    assert.equal((await collection.POST(writeRequest("POST", { origin, contentType }))).status, 415);
    assert.equal((await item.PATCH(writeRequest("PATCH", { origin, contentType }), itemContext("4"))).status, 415);
  }
  for (const method of ["POST", "PATCH"]) {
    const req = writeRequest(method, { origin });
    req.headers.delete("Content-Type");
    const response = method === "POST"
      ? await collection.POST(req)
      : await item.PATCH(req, itemContext("4"));
    assert.equal(response.status, 415);
  }
  assert.equal(writes, 0);

  const forwardedRequest = writeRequest("POST", {
    origin, contentType: "Application/JSON; charset=UTF-8",
  });
  forwardedRequest.headers.set("X-Forwarded-Host", "attacker.example.test");
  assert.equal((await collection.POST(forwardedRequest)).status, 201);
  assert.equal((await item.PATCH(writeRequest("PATCH", { origin }), itemContext("4"))).status, 200);
  const deleteRequest = writeRequest("DELETE", { origin });
  deleteRequest.headers.delete("Content-Type");
  assert.equal((await item.DELETE(deleteRequest, itemContext("4"))).status, 204);
  assert.equal(writes, 3);
});

test("development fallback accepts only exact localhost origins and does not affect reads", async () => {
  let writes = 0;
  const handlers = createAdminPostsCollectionHandlers({
    requireAdminFn: async () => ({}),
    env: localEnv,
    logger: { error() {} },
    listPosts: async () => [],
    createPost: async () => { writes += 1; return { id: "4" }; },
  });
  assert.equal((await handlers.GET()).status, 200);
  for (const origin of ["http://localhost:3000", "http://127.0.0.1:3000", "http://[::1]:3000"]) {
    assert.equal((await handlers.POST(writeRequest("POST", {
      origin,
      url: `${origin}/api/admin/posts`,
    }))).status, 201);
  }
  assert.equal((await handlers.POST(writeRequest("POST", {
    origin: "https://internal.example.test",
  }))).status, 503);
  assert.equal(writes, 3);
});

test("repository failures return generic responses and safe diagnostics", async () => {
  const secret = "raw SQL and credentials";
  const logs = [];
  const handlers = createAdminPostsCollectionHandlers({
    requireAdminFn: async () => ({}),
    listPosts: async () => {
      throw Object.assign(new Error(secret), {
        code: "EREQUEST",
        number: 229,
      });
    },
    logger: { error: (...args) => logs.push(args) },
  });

  const response = await handlers.GET();
  assert.equal(response.status, 500);
  assert.deepEqual(await response.json(), {
    error: "Unable to process post request.",
  });
  assert.equal(JSON.stringify(logs).includes(secret), false);
  assert.deepEqual(logs[0][1], {
    operation: "GET /api/admin/posts",
    phase: "query",
    driverErrorCode: "EREQUEST",
    sqlServerErrorNumber: 229,
  });
});
