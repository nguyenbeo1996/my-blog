import assert from "node:assert/strict";
import { test } from "node:test";
import {
  AdminPostsApiError,
  adminPostsApi,
} from "./admin-posts-api.js";

function jsonResponse(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

test("Admin API list uses same-origin authenticated no-store requests", async () => {
  let request;
  const posts = [{ id: "9223372036854775807", published: false }];
  const result = await adminPostsApi.list({
    fetchImpl: async (path, options) => {
      request = { path, options };
      return jsonResponse(posts);
    },
  });

  assert.deepEqual(result, posts);
  assert.equal(request.path, "/api/admin/posts");
  assert.equal(request.options.credentials, "same-origin");
  assert.equal(request.options.cache, "no-store");
});

test("Admin API create and update preserve publication dates and fields", async () => {
  const requests = [];
  const post = {
    title_en: "Test",
    slug: "test-post",
    date_publish: "2026-12-11",
    published: false,
  };
  const fetchImpl = async (path, options) => {
    requests.push({ path, options });
    return jsonResponse({ id: "8" }, options.method === "POST" ? 201 : 200);
  };

  await adminPostsApi.create(post, { fetchImpl });
  await adminPostsApi.update("8", { date_publish: "2026-12-11" }, { fetchImpl });

  assert.equal(requests[0].options.method, "POST");
  assert.deepEqual(JSON.parse(requests[0].options.body), post);
  assert.equal(requests[1].options.method, "PATCH");
  assert.equal(requests[1].path, "/api/admin/posts/8");
  assert.deepEqual(
    JSON.parse(requests[1].options.body),
    { date_publish: "2026-12-11" }
  );
});

test("Admin API item routes encode IDs and handle 204 deletes", async () => {
  let request;
  const result = await adminPostsApi.delete("id/with space", {
    fetchImpl: async (path, options) => {
      request = { path, options };
      return new Response(null, { status: 204 });
    },
  });

  assert.equal(result, null);
  assert.equal(request.path, "/api/admin/posts/id%2Fwith%20space");
  assert.equal(request.options.method, "DELETE");
});

test("Admin API maps unauthorized, forbidden and service failures safely", async () => {
  for (const [status, code] of [
    [401, "UNAUTHENTICATED"],
    [403, "FORBIDDEN"],
    [500, "REQUEST_FAILED"],
  ]) {
    await assert.rejects(
      adminPostsApi.list({
        fetchImpl: async () => new Response("sensitive server body", { status }),
      }),
      (error) =>
        error instanceof AdminPostsApiError &&
        error.code === code &&
        !error.message.includes("sensitive server body")
    );
  }
});

test("Admin API reports origin and server configuration failures distinctly", async () => {
  for (const [response, code] of [
    [new Response(null, { status: 403, headers: { "X-Admin-Error": "INVALID_ORIGIN" } }), "INVALID_ORIGIN"],
    [new Response(null, { status: 415 }), "INVALID_REQUEST"],
    [new Response(null, { status: 503 }), "SERVICE_UNAVAILABLE"],
  ]) {
    await assert.rejects(
      adminPostsApi.delete("8", { fetchImpl: async () => response }),
      (error) => error.code === code
    );
  }
});

test("Admin API reports network and malformed-success responses without raw errors", async () => {
  await assert.rejects(
    adminPostsApi.list({
      fetchImpl: async () => {
        throw new Error("credential-bearing transport details");
      },
    }),
    (error) =>
      error.code === "NETWORK_ERROR" &&
      !error.message.includes("credential-bearing")
  );
  await assert.rejects(
    adminPostsApi.list({
      fetchImpl: async () => new Response("not json", { status: 200 }),
    }),
    (error) => error.code === "INVALID_RESPONSE"
  );
});
