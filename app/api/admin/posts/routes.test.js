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
    headers: body === undefined
      ? undefined
      : { "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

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
});

test("collection GET and POST return repository results with safe status codes", async () => {
  const calls = [];
  const handlers = createAdminPostsCollectionHandlers({
    requireAdminFn: async () => ({}),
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
    createPost: async () => { writes += 1; return { id: "5" }; },
  });

  const malformedResponse = await handlers.POST(new Request(
    "http://localhost/api/admin/posts",
    { method: "POST", body: "{" }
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
