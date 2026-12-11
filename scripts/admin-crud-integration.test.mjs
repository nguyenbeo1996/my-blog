import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import vm from "node:vm";
import { test } from "node:test";
import {
  runAdminCrudPlaywright,
  waitForAdminStagingAuthorization,
} from "./admin-crud-integration.playwright.mjs";

const script = await readFile(
  new URL("./admin-crud-integration.browser.js", import.meta.url),
  "utf8"
);
const originalRows = Array.from({ length: 4 }, (_, index) => ({
  id: String(index + 1),
  title_en: `Original title ${index + 1}`,
  title_vi: `Tiêu đề gốc ${index + 1}`,
  slug: `original-post-${index + 1}`,
  category: "Existing",
  date_publish: "2026-03-16",
  date_update: null,
  published: true,
  excerpt_en: `Private original excerpt ${index + 1}`,
  excerpt_vi: "Nội dung gốc",
  content_en: `Sensitive original content ${index + 1}`,
  content_vi: "Nội dung riêng tư",
}));

function createMockApi({
  identityStatus = 200,
  serverMatches = true,
  databaseMatches = true,
  createFailureAfterInsert = false,
  deleteFailure = false,
} = {}) {
  const rows = new Map(originalRows.map((row) => [row.id, structuredClone(row)]));
  const originalSnapshots = new Map(
    originalRows.map((row) => [row.id, JSON.stringify(row)])
  );
  const deleteIds = [];
  const requests = [];
  let nextId = 5;

  function response(body, status = 200) {
    return new Response(
      status === 204 ? null : JSON.stringify(body),
      { status, headers: status === 204 ? undefined : { "Content-Type": "application/json" } }
    );
  }

  async function fetch(path, options = {}) {
    requests.push({ path, options });
    const method = options.method ?? "GET";

    if (path === "/api/admin/integration/staging-check") {
      if (identityStatus !== 200) {
        return response({ error: "Unavailable" }, identityStatus);
      }
      return response({
        authorized: true,
        serverMatches,
        databaseMatches,
      }, serverMatches && databaseMatches ? 200 : 412);
    }

    if (path === "/api/admin/posts" && method === "GET") {
      const posts = [...rows.values()].map((row) => ({
        id: row.id,
        slug: row.slug,
        title_en: row.title_en,
        title_vi: row.title_vi,
        category: row.category,
        date_publish: row.date_publish,
        published: row.published,
      }));
      return response(posts);
    }

    if (path === "/api/admin/posts" && method === "POST") {
      const post = JSON.parse(options.body);
      const id = String(nextId++);
      rows.set(id, { id, ...post });
      if (createFailureAfterInsert) {
        return response({ error: "Unavailable" }, 500);
      }
      return response({ id }, 201);
    }

    const match = /^\/api\/admin\/posts\/([^/]+)$/.exec(path);
    if (!match) {
      return response({ error: "Not found" }, 404);
    }
    const id = decodeURIComponent(match[1]);
    const existing = rows.get(id);
    if (method === "GET") {
      return existing
        ? response(existing)
        : response({ error: "Not found" }, 404);
    }
    if (method === "PATCH") {
      if (!existing) {
        return response({ error: "Not found" }, 404);
      }
      rows.set(id, { ...existing, ...JSON.parse(options.body) });
      return response({ id });
    }
    if (method === "DELETE") {
      if (deleteFailure) {
        return response({ error: "Unavailable" }, 500);
      }
      deleteIds.push(id);
      rows.delete(id);
      return response(null, 204);
    }
    return response({ error: "Method not allowed" }, 405);
  }

  return { rows, originalSnapshots, deleteIds, requests, fetch };
}

async function runScript(api, confirmWrite = async () => true) {
  const logs = [];
  const context = vm.createContext({
    location: { origin: "http://localhost:3000" },
    fetch: api.fetch,
    crypto: { randomUUID: () => "12345678-1234-4234-8234-123456789abc" },
    confirmAdminCrudIntegrationWrite: confirmWrite,
    console: { info: (...args) => logs.push(args) },
  });
  vm.runInContext(script, context);
  const report = await context.runAdminCrudIntegrationTest();
  return { report, logs };
}

test("browser integration test completes CRUD and preserves original rows", async () => {
  const api = createMockApi();
  const { report, logs } = await runScript(api);

  assert.equal(report.passed, true);
  assert.deepEqual(Object.values(report.checks), Array(11).fill(true));
  assert.equal(report.failedPhase, null);
  assert.deepEqual(
    JSON.parse(JSON.stringify(report.phases))
      .filter((event) => event.status === "passed")
      .map((event) => event.phase),
    [
      "admin_authorization",
      "staging_identity_verification",
      "crud_execution",
      "cleanup",
    ]
  );
  assert.equal(report.originalPostCount, 4);
  assert.equal(report.finalPostCount, 4);
  assert.deepEqual(api.deleteIds, ["5"]);
  assert.equal(api.rows.size, 4);
  for (const [id, row] of api.rows) {
    assert.equal(JSON.stringify(row), api.originalSnapshots.get(id));
  }
  assert.equal(JSON.stringify(logs).includes("Sensitive original content"), false);
  assert.equal(JSON.stringify(logs).includes("Private original excerpt"), false);
  assert.equal(JSON.stringify(report).includes("admin-crud-test-"), false);
  assert.ok(api.requests.every(({ options }) => (
    options.credentials === "same-origin" &&
    !Object.keys(options.headers ?? {}).some((key) => /cookie|authorization/i.test(key))
  )));
});

test("unauthenticated preflight aborts before any post request or write", async () => {
  const api = createMockApi({ identityStatus: 401 });
  const { report } = await runScript(api);

  assert.equal(report.passed, false);
  assert.equal(report.safeError.code, "HTTP_401");
  assert.equal(report.failedPhase, "admin_authorization");
  assert.equal(report.safeErrorCode, "HTTP_401");
  assert.equal(
    api.requests.some(({ path }) => path === "/api/admin/posts"),
    false
  );
  assert.equal(api.deleteIds.length, 0);
  assert.equal(api.rows.size, 4);
});

test("staging identity mismatch aborts before reading or writing posts", async () => {
  const api = createMockApi({ serverMatches: false });
  const { report } = await runScript(api);

  assert.equal(report.passed, false);
  assert.equal(report.checks.adminAuthorized, true);
  assert.equal(report.checks.stagingServerMatches, false);
  assert.equal(report.failedPhase, "staging_identity_verification");
  assert.equal(report.safeErrorCode, "STAGING_IDENTITY_MISMATCH");
  assert.equal(
    api.requests.some(({ path }) => path === "/api/admin/posts"),
    false
  );
  assert.equal(api.rows.size, 4);
});

test("declined write confirmation makes no changes", async () => {
  const api = createMockApi();
  const { report } = await runScript(api, async () => false);

  assert.equal(report.passed, false);
  assert.equal(report.safeError.code, "NOT_CONFIRMED");
  assert.equal(report.failedPhase, "crud_execution");
  assert.equal(report.checks.originalPostsUnchanged, true);
  assert.equal(api.requests.some(({ options }) => options.method === "POST"), false);
  assert.equal(api.rows.size, 4);
});

test("partial CREATE failure cleans up only the identifiable temporary post", async () => {
  const api = createMockApi({ createFailureAfterInsert: true });
  const { report, logs } = await runScript(api);

  assert.equal(report.passed, false);
  assert.equal(report.checks.cleanupSucceeded, true);
  assert.equal(report.checks.originalPostsUnchanged, true);
  assert.equal(report.failedPhase, "crud_execution");
  assert.equal(report.safeErrorCode, "HTTP_500");
  assert.deepEqual(api.deleteIds, ["5"]);
  assert.equal(api.rows.size, 4);
  assert.equal(JSON.stringify(logs).includes("Sensitive original content"), false);
  assert.equal(JSON.stringify(report).includes("Temporary Admin CRUD"), false);
});

test("cleanup failure is reported without deleting original rows", async () => {
  const api = createMockApi({ deleteFailure: true });
  const { report } = await runScript(api);

  assert.equal(report.passed, false);
  assert.equal(report.checks.cleanupSucceeded, false);
  assert.equal(report.checks.finalPostCountVerified, false);
  assert.equal(report.checks.originalPostsUnchanged, true);
  assert.equal(report.failedPhase, "cleanup");
  assert.deepEqual(api.deleteIds, []);
  assert.equal(
    [...api.rows.keys()].filter((id) => !api.originalSnapshots.has(id)).length,
    1
  );
  for (const [id, original] of api.originalSnapshots) {
    assert.equal(JSON.stringify(api.rows.get(id)), original);
  }
});

test("Playwright runner uses an ephemeral context and confirmation after safe preflight", async () => {
  const logEntries = [];
  let exposedConfirmation;
  let contextOptions;
  let contextClosed = false;
  let browserClosed = false;
  let signInPrompted = false;
  const phases = [
    { phase: "admin_authorization", status: "started" },
    { phase: "admin_authorization", status: "passed" },
    { phase: "staging_identity_verification", status: "started" },
    { phase: "staging_identity_verification", status: "passed" },
    { phase: "crud_execution", status: "started" },
    { phase: "crud_execution", status: "passed" },
    { phase: "cleanup", status: "started" },
    { phase: "cleanup", status: "passed" },
  ];
  const expectedReport = {
    passed: true,
    checks: { cleanupSucceeded: true },
    phases,
  };
  const navigations = [];

  const page = {
    async goto(url) {
      navigations.push(url);
    },
    async exposeFunction(name, callback) {
      assert.equal(name, "confirmAdminCrudIntegrationWrite");
      exposedConfirmation = callback;
    },
    async addScriptTag({ path }) {
      assert.ok(path.endsWith("admin-crud-integration.browser.js"));
    },
    async evaluate() {
      assert.equal(
        await exposedConfirmation({
          adminAuthorized: true,
          stagingServerMatches: true,
          stagingDatabaseMatches: true,
          originalPostCount: 4,
          phases,
        }),
        true
      );
      return expectedReport;
    },
  };
  const context = {
    async newPage() {
      return page;
    },
    async close() {
      contextClosed = true;
    },
  };
  const browser = {
    on() {},
    removeListener() {},
    async newContext(...args) {
      contextOptions = args;
      return context;
    },
    async close() {
      browserClosed = true;
    },
  };

  const report = await runAdminCrudPlaywright({
    launchBrowser: async () => browser,
    waitForAuthorization: async ({ onAuthenticated }) => {
      signInPrompted = true;
      onAuthenticated();
    },
    confirmWrite: async (preflight) => preflight.originalPostCount === 4,
    logger: {
      info: (...args) => logEntries.push(args),
      error: (...args) => logEntries.push(args),
    },
  });

  assert.equal(report, expectedReport);
  assert.equal(signInPrompted, true);
  assert.deepEqual(navigations, [
    "http://localhost:3000/api/auth/signin?callbackUrl=http%3A%2F%2Flocalhost%3A3000",
    "http://localhost:3000",
  ]);
  assert.deepEqual(contextOptions, []);
  assert.equal(contextClosed, true);
  assert.equal(browserClosed, true);
  assert.equal(JSON.stringify(logEntries).includes("cookie"), false);
  assert.equal(JSON.stringify(logEntries).includes("token"), false);
  const loggedPhases = logEntries
    .filter(([, value]) => {
      try {
        return JSON.parse(value)?.phase;
      } catch {
        return false;
      }
    })
    .map(([, value]) => JSON.parse(value).phase);
  for (const phase of [
    "browser_launch",
    "localhost_navigation",
    "microsoft_sign_in",
    "admin_authorization",
    "staging_identity_verification",
    "crud_execution",
    "cleanup",
  ]) {
    assert.ok(loggedPhases.includes(phase), `missing phase log: ${phase}`);
  }
});

test("Playwright confirmation fails closed when preflight is not exact", async () => {
  let exposedConfirmation;
  let writesConfirmed = false;
  const page = {
    async goto() {},
    async waitForURL() {},
    async exposeFunction(_name, callback) {
      exposedConfirmation = callback;
    },
    async addScriptTag() {},
    async evaluate() {
      const approved = await exposedConfirmation({
        adminAuthorized: true,
        stagingServerMatches: true,
        stagingDatabaseMatches: false,
        originalPostCount: 4,
      });
      assert.equal(approved, false);
      return { passed: false };
    },
  };
  const context = {
    async newPage() {
      return page;
    },
    async close() {},
  };
  const browser = {
    on() {},
    removeListener() {},
    async newContext() {
      return context;
    },
    async close() {},
  };

  await runAdminCrudPlaywright({
    launchBrowser: async () => browser,
    waitForAuthorization: async ({ onAuthenticated }) => onAuthenticated(),
    confirmWrite: async () => {
      writesConfirmed = true;
      return true;
    },
    logger: { info() {}, error() {} },
  });
  assert.equal(writesConfirmed, false);
});

test("Playwright launch diagnostics identify the phase without exposing errors", async () => {
  const logs = [];
  const secretText = "session token and cookie value";
  await assert.rejects(
    runAdminCrudPlaywright({
      launchBrowser: async () => {
        throw new Error(secretText);
      },
      logger: {
        info: (...args) => logs.push(args),
        error: (...args) => logs.push(args),
      },
    }),
    (error) => error.code === "CHROME_LAUNCH_FAILED"
  );

  assert.equal(JSON.stringify(logs).includes(secretText), false);
  assert.ok(logs.some(([, value]) => (
    JSON.parse(value).phase === "browser_launch" &&
    JSON.parse(value).status === "failed" &&
    JSON.parse(value).errorCode === "CHROME_LAUNCH_FAILED"
  )));
});

test("Playwright navigation diagnostics report localhost failures safely", async () => {
  const logs = [];
  const context = {
    async newPage() {
      return {
        async goto() {
          throw new Error("sensitive navigation detail");
        },
      };
    },
    async close() {},
  };
  const browser = {
    on() {},
    removeListener() {},
    async newContext() {
      return context;
    },
    async close() {},
  };

  await assert.rejects(
    runAdminCrudPlaywright({
      launchBrowser: async () => browser,
      logger: {
        info: (...args) => logs.push(args),
        error: (...args) => logs.push(args),
      },
    }),
    (error) => error.code === "LOCAL_APP_UNAVAILABLE"
  );
  assert.equal(JSON.stringify(logs).includes("sensitive navigation detail"), false);
  assert.ok(logs.some(([, value]) => (
    JSON.parse(value).phase === "localhost_navigation" &&
    JSON.parse(value).status === "failed" &&
    JSON.parse(value).errorCode === "LOCAL_APP_UNAVAILABLE"
  )));
});

test("Playwright sign-in diagnostics identify authentication timeout safely", async () => {
  const logs = [];
  const page = {
    async goto() {},
  };
  const context = {
    async newPage() {
      return page;
    },
    async close() {},
  };
  const browser = {
    on() {},
    removeListener() {},
    async newContext() {
      return context;
    },
    async close() {},
  };

  await assert.rejects(
    runAdminCrudPlaywright({
      launchBrowser: async () => browser,
      waitForAuthorization: async () => {
        throw new Error("authorization code or token");
      },
      logger: {
        info: (...args) => logs.push(args),
        error: (...args) => logs.push(args),
      },
    }),
    (error) => error.code === "MICROSOFT_SIGNIN_NOT_COMPLETED"
  );
  assert.equal(JSON.stringify(logs).includes("authorization code or token"), false);
  assert.ok(logs.some(([, value]) => {
    if (!value) {
      return false;
    }
    const entry = JSON.parse(value);
    return (
      entry.phase === "microsoft_sign_in" &&
      entry.status === "failed" &&
      entry.errorCode === "MICROSOFT_SIGNIN_NOT_COMPLETED"
    );
  }));
});

test("Admin staging preflight waits for an interactive sign-in, then verifies identity", async () => {
  const statuses = [
    { status: 401 },
    { status: 403 },
    {
      status: 200,
      body: {
        authorized: true,
        serverMatches: true,
        databaseMatches: true,
      },
    },
  ];
  const calls = [];
  const phases = [];
  let authenticated = 0;

  await waitForAdminStagingAuthorization({
    request: {
      async get(url, options) {
        calls.push({ url, options });
        const next = statuses.shift();
        return {
          status: () => next.status,
          json: async () => next.body,
        };
      },
    },
    logger: {
      info(_label, value) {
        phases.push(JSON.parse(value));
      },
    },
    timeoutMs: 1_000,
    pollIntervalMs: 1,
    sleep: async () => {},
    onAuthenticated: () => {
      authenticated += 1;
    },
  });

  assert.equal(authenticated, 1);
  assert.equal(calls.length, 3);
  assert.ok(calls.every(({ url }) =>
    url === "http://localhost:3000/api/admin/integration/staging-check"
  ));
  assert.ok(phases.some((entry) => (
    entry.phase === "admin_authorization" &&
    entry.status === "waiting" &&
    entry.errorCode === "HTTP_401"
  )));
  assert.ok(phases.some((entry) => (
    entry.phase === "staging_identity_verification" &&
    entry.status === "passed"
  )));
});

test("staging identity mismatch stops before the CRUD phase", async () => {
  const phases = [];
  await assert.rejects(
    waitForAdminStagingAuthorization({
      request: {
        async get() {
          return {
            status: () => 412,
            json: async () => ({
              authorized: true,
              serverMatches: false,
              databaseMatches: false,
            }),
          };
        },
      },
      logger: {
        info(_label, value) {
          phases.push(JSON.parse(value));
        },
      },
      onAuthenticated() {},
    }),
    (error) => error.code === "STAGING_IDENTITY_MISMATCH"
  );
  assert.ok(phases.some((entry) => (
    entry.phase === "staging_identity_verification" &&
    entry.status === "failed" &&
    entry.errorCode === "STAGING_IDENTITY_MISMATCH"
  )));
  assert.equal(phases.some((entry) => entry.phase === "crud_execution"), false);
});
