import assert from "node:assert/strict";
import { test } from "node:test";
import {
  fetchPublishedPost,
  fetchPublishedPosts,
  getAdjacentPublishedPosts,
} from "./public-blog-api.js";

test("published list requests the public API and preserves string IDs", async () => {
  const post = { id: "9223372036854775807", slug: "hello-world" };
  const requestedUrls = [];
  const posts = await fetchPublishedPosts(async (url) => {
    requestedUrls.push(url);
    return Response.json([post]);
  });

  assert.deepEqual(requestedUrls, ["/api/posts"]);
  assert.deepEqual(posts, [post]);
  assert.equal(typeof posts[0].id, "string");
});

test("single-post requests encode the slug and handle not found", async () => {
  const requestedUrls = [];
  const post = await fetchPublishedPost("café", async (url) => {
    requestedUrls.push(url);
    return Response.json({ id: "9", slug: "café" });
  });
  const missing = await fetchPublishedPost("missing", async (url) => {
    requestedUrls.push(url);
    return new Response(null, { status: 404 });
  });

  assert.deepEqual(requestedUrls, [
    "/api/posts/caf%C3%A9",
    "/api/posts/missing",
  ]);
  assert.equal(post.id, "9");
  assert.equal(missing, null);
});

test("API failures do not surface response details", async () => {
  await assert.rejects(
    fetchPublishedPosts(async () => new Response("SQL login details", { status: 500 })),
    (error) => {
      assert.equal(error.message, "PUBLIC_BLOG_API_ERROR");
      assert.equal(error.message.includes("SQL login details"), false);
      return true;
    }
  );
});

test("adjacent navigation uses only the nearest strictly older and newer posts", () => {
  const posts = [
    { slug: "newest", title_en: "Newest", title_vi: "Mới", date_publish: "2026-03-20" },
    { slug: "same-day", title_en: "Same", title_vi: "Cùng", date_publish: "2026-03-16" },
    { slug: "current", title_en: "Current", title_vi: "Hiện tại", date_publish: "2026-03-16" },
    { slug: "older", title_en: "Older", title_vi: "Cũ", date_publish: "2026-03-12" },
    { slug: "oldest", title_en: "Oldest", title_vi: "Cũ nhất", date_publish: "2026-03-01" },
    { slug: "undated", title_en: "Undated", title_vi: "Không ngày", date_publish: null },
  ];

  assert.deepEqual(
    getAdjacentPublishedPosts(posts, "2026-03-16"),
    {
      previous: { slug: "older", title_en: "Older", title_vi: "Cũ" },
      next: { slug: "newest", title_en: "Newest", title_vi: "Mới" },
    }
  );
  assert.deepEqual(getAdjacentPublishedPosts(posts, null), {
    previous: null,
    next: null,
  });
});
