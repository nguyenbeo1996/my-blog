import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { registerHooks } from "node:module";
import { test } from "node:test";
import sql from "mssql";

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

const { createPostsRepository } = await import("./posts-repository.js");
const { createRuntimeSqlConfig } = await import("./azure-sql.js");
const publishedViewSql = await readFile(
  new URL("../../../database/published-posts-view.sql", import.meta.url),
  "utf8"
);

function createMockPool({ rows = [], error } = {}) {
  const calls = [];
  return {
    calls,
    request() {
      const inputs = [];
      const request = {
        inputs,
        input(name, type, value) {
          inputs.push({ name, type, value });
          return request;
        },
        async query(statement) {
          calls.push({ statement, inputs });
          if (error) {
            throw error;
          }
          return { recordset: rows };
        },
      };
      return request;
    },
  };
}

const logger = { error() {} };

test("public list reads only the published view and preserves BIGINT ids", async () => {
  const pool = createMockPool({
    rows: [
      {
        id: "9223372036854775807",
        slug: "published",
        date_publish: "2026-03-16",
      },
    ],
  });
  const repository = createPostsRepository({
    getPublicPool: async () => pool,
    logger,
  });

  const posts = await repository.listPublishedPosts();

  assert.equal(posts[0].id, "9223372036854775807");
  assert.match(pool.calls[0].statement, /FROM \[blog\]\.\[published_posts\]/);
  assert.doesNotMatch(pool.calls[0].statement, /FROM \[blog\]\.\[posts\]/);
  assert.doesNotMatch(pool.calls[0].statement, /\[published\]/);
  assert.match(pool.calls[0].statement, /ORDER BY \[date_publish\] DESC/);
});

test("the public database view filters to published posts", () => {
  assert.match(
    publishedViewSql,
    /WHERE\s+\[published\]\s*=\s*CONVERT\(bit,\s*1\)/i
  );
});

test("public slug lookup binds the slug as a parameter", async () => {
  const pool = createMockPool({ rows: [{ id: "4", slug: "hello" }] });
  const repository = createPostsRepository({
    getPublicPool: async () => pool,
    logger,
  });

  await repository.getPublishedPostBySlug("hello");

  assert.match(pool.calls[0].statement, /WHERE \[slug\] = @slug/);
  assert.deepEqual(pool.calls[0].inputs, [
    { name: "slug", type: sql.NVarChar(100), value: "hello" },
  ]);
});

test("repository validates slugs with the shared public and admin rule", async () => {
  const pool = createMockPool();
  const repository = createPostsRepository({
    getPublicPool: async () => pool,
    getAdminPool: async () => pool,
    logger,
  });

  assert.throws(
    () => repository.getPublishedPostBySlug("bad slug"),
    /valid slug characters/
  );
  assert.throws(
    () => repository.updateAdminPost("4", { slug: "bad--slug" }),
    /valid slug characters/
  );
  assert.equal(pool.calls.length, 0);
});

test("admin create binds validated writable fields and keeps identity generated", async () => {
  const pool = createMockPool({ rows: [{ id: "5" }] });
  const repository = createPostsRepository({
    getAdminPool: async () => pool,
    logger,
  });
  const post = {
    title_en: "English",
    title_vi: "Vietnamese",
    slug: "english",
    category: "Life",
    date_publish: "2026-03-16",
    date_update: "2026-03-17",
    published: false,
    excerpt_en: "Excerpt",
    excerpt_vi: "Trích đoạn",
    content_en: '["A paragraph"]',
    content_vi: '["Một đoạn"]',
  };

  const result = await repository.createAdminPost(post);
  const call = pool.calls[0];

  assert.equal(result.id, "5");
  assert.match(call.statement, /INSERT INTO \[blog\]\.\[posts\]/);
  assert.doesNotMatch(call.statement, /INSERT INTO \[blog\]\.\[posts\]\s*\([^)]*\[id\]/);
  assert.doesNotMatch(call.statement, /English|Vietnamese|Excerpt/);
  assert.ok(call.statement.includes("@title_en"));
  assert.deepEqual(
    call.inputs.map(({ name }) => name),
    Object.keys(post)
  );
  assert.equal(call.inputs.find(({ name }) => name === "published").type, sql.Bit);
  assert.ok(call.inputs.find(({ name }) => name === "date_publish").value instanceof Date);
});

test("admin list, get, update and delete use only the admin pool", async () => {
  const adminPool = createMockPool({ rows: [{ id: "4" }] });
  const publicPool = createMockPool({ rows: [{ id: "4" }] });
  const repository = createPostsRepository({
    getAdminPool: async () => adminPool,
    getPublicPool: async () => publicPool,
    logger,
  });

  await repository.listAdminPosts();
  await repository.getAdminPost("4");
  await repository.updateAdminPost("4", { published: true });
  await repository.deleteAdminPost("4");

  assert.equal(adminPool.calls.length, 4);
  assert.equal(publicPool.calls.length, 0);
  assert.match(adminPool.calls[0].statement, /FROM \[blog\]\.\[posts\]/);
  assert.match(adminPool.calls[1].statement, /WHERE \[id\] = @id/);
  assert.match(adminPool.calls[2].statement, /UPDATE \[blog\]\.\[posts\]/);
  assert.match(adminPool.calls[3].statement, /DELETE FROM \[blog\]\.\[posts\]/);
  assert.deepEqual(adminPool.calls[1].inputs.map(({ name }) => name), ["id"]);
  assert.deepEqual(
    adminPool.calls[2].inputs.map(({ name }) => name),
    ["id", "published"]
  );
  assert.deepEqual(adminPool.calls[3].inputs.map(({ name }) => name), ["id"]);
  assert.doesNotMatch(
    adminPool.calls.map(({ statement }) => statement).join("\n"),
    /'4'/
  );
});

test("admin update rejects fields outside the writable allowlist before querying", async () => {
  const pool = createMockPool();
  const repository = createPostsRepository({
    getAdminPool: async () => pool,
    logger,
  });

  assert.throws(
    () => repository.updateAdminPost("4", { lang: "en" }),
    /not writable/
  );
  assert.equal(pool.calls.length, 0);
});

test("IDs must be positive BIGINT values and unsafe numbers are rejected", async () => {
  const pool = createMockPool();
  const repository = createPostsRepository({
    getAdminPool: async () => pool,
    logger,
  });

  assert.throws(() => repository.getAdminPost("0"), /positive BIGINT/);
  assert.throws(
    () => repository.getAdminPost(Number.MAX_SAFE_INTEGER + 1),
    /positive BIGINT/
  );
  assert.equal(pool.calls.length, 0);
});

test("database failures are logged without raw errors or parameter values", async () => {
  const secret = "never-log-this";
  const error = Object.assign(new Error(secret), {
    code: "EREQUEST",
    number: 544,
    state: 1,
    class: 16,
    lineNumber: 8,
  });
  const pool = createMockPool({ error });
  const logged = [];
  const repository = createPostsRepository({
    getAdminPool: async () => pool,
    logger: { error: (...args) => logged.push(args) },
  });

  await assert.rejects(
    repository.deleteAdminPost("4"),
    (failure) => {
      assert.equal(failure.message, "Posts deleteAdminPost failed.");
      assert.equal(failure.code, "POSTS_REPOSITORY_FAILED");
      return true;
    }
  );

  assert.equal(logged.length, 1);
  assert.equal(JSON.stringify(logged).includes(secret), false);
  assert.equal(JSON.stringify(logged).includes('"4"'), false);
  assert.deepEqual(logged[0][1], {
    operation: "deleteAdminPost",
    phase: "query",
    driverErrorCode: "EREQUEST",
    sqlServerErrorNumber: 544,
  });
});

test("runtime SQL configs use separate principals and verified TLS", () => {
  const env = {
    AZURE_SQL_SERVER: "sql.example.test",
    AZURE_SQL_DATABASE: "blog-staging",
    AZURE_SQL_PUBLIC_USERNAME: "blog_public_reader",
    AZURE_SQL_PUBLIC_PASSWORD: "reader-password",
    AZURE_SQL_ADMIN_USERNAME: "blog_admin_runtime",
    AZURE_SQL_ADMIN_PASSWORD: "admin-password",
  };

  const publicConfig = createRuntimeSqlConfig("public", env);
  const adminConfig = createRuntimeSqlConfig("admin", env);

  assert.equal(publicConfig.server, "sql.example.test");
  assert.equal(publicConfig.database, "blog-staging");
  assert.equal(publicConfig.user, "blog_public_reader");
  assert.equal(adminConfig.user, "blog_admin_runtime");
  assert.notEqual(publicConfig.password, adminConfig.password);
  assert.equal(publicConfig.options.encrypt, true);
  assert.equal(publicConfig.options.trustServerCertificate, false);
  assert.equal(publicConfig.connectionTimeout, 120_000);
  assert.equal(publicConfig.requestTimeout, 120_000);
  assert.notEqual(publicConfig, adminConfig);
  assert.throws(() => createRuntimeSqlConfig("migration", env), /public or admin/);
});
