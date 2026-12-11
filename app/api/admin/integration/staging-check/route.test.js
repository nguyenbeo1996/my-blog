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
} = await import("../../../../lib/server/admin-auth.js");
const { createStagingCheckHandler } = await import("./route.js");

const localEnv = {
  NODE_ENV: "development",
  AZURE_SQL_SERVER: "sql-myblog-18091996.database.windows.net",
  AZURE_SQL_DATABASE: "blog-staging",
};
const request = (host = "localhost:3000") =>
  new Request(`http://${host}/api/admin/integration/staging-check`);

function createPool(serverName, databaseName, onQuery = () => {}) {
  return {
    request() {
      return {
        async query(statement) {
          onQuery(statement);
          return {
            recordset: [{
              server_name: serverName,
              database_name: databaseName,
            }],
          };
        },
      };
    },
  };
}

test("staging identity check requires authentication and allowlist authorization", async () => {
  let connectionAttempts = 0;
  for (const [requireAdminFn, expectedStatus] of [
    [async () => { throw new AdminAuthenticationError(); }, 401],
    [async () => { throw new AdminAuthorizationError(); }, 403],
  ]) {
    const handler = createStagingCheckHandler({
      requireAdminFn,
      getAdminPool: async () => {
        connectionAttempts += 1;
        throw new Error("must not connect");
      },
      env: localEnv,
    });

    const response = await handler(request());
    assert.equal(response.status, expectedStatus);
  }
  assert.equal(connectionAttempts, 0);
});

test("wrong configured staging identity aborts before connecting", async () => {
  let connectionAttempts = 0;
  const handler = createStagingCheckHandler({
    requireAdminFn: async () => ({}),
    getAdminPool: async () => {
      connectionAttempts += 1;
      throw new Error("must not connect");
    },
    env: { ...localEnv, AZURE_SQL_DATABASE: "production" },
  });

  const response = await handler(request());
  assert.equal(response.status, 412);
  assert.deepEqual(await response.json(), {
    authorized: true,
    serverMatches: false,
    databaseMatches: false,
  });
  assert.equal(connectionAttempts, 0);
});

test("staging check connects only through admin pool and returns booleans", async () => {
  let query = "";
  const handler = createStagingCheckHandler({
    requireAdminFn: async () => ({}),
    getAdminPool: async () => createPool(
      "sql-myblog-18091996.database.windows.net.",
      "blog-staging",
      (statement) => { query = statement; }
    ),
    env: localEnv,
  });

  const response = await handler(request());
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), {
    authorized: true,
    serverMatches: true,
    databaseMatches: true,
  });
  assert.match(query, /SERVERPROPERTY\('ServerName'\)/);
  assert.match(query, /DB_NAME\(\)/);
  assert.doesNotMatch(query, /\b(?:INSERT|UPDATE|DELETE)\b/i);
});

test("non-staging database identity fails closed", async () => {
  const handler = createStagingCheckHandler({
    requireAdminFn: async () => ({}),
    getAdminPool: async () => createPool(
      "sql-myblog-18091996",
      "other-database"
    ),
    env: localEnv,
  });

  const response = await handler(request());
  assert.equal(response.status, 412);
  assert.deepEqual(await response.json(), {
    authorized: true,
    serverMatches: true,
    databaseMatches: false,
  });
});

test("staging identity check is unavailable outside local development", async () => {
  let connectionAttempts = 0;
  const handler = createStagingCheckHandler({
    requireAdminFn: async () => ({}),
    getAdminPool: async () => {
      connectionAttempts += 1;
      return createPool("sql-myblog-18091996", "blog-staging");
    },
    env: { ...localEnv, NODE_ENV: "production" },
  });

  const response = await handler(request());
  assert.equal(response.status, 404);
  assert.equal(connectionAttempts, 0);
});

test("staging query errors return generic responses and safe diagnostics", async () => {
  const secret = "credentials and raw query";
  const logs = [];
  const handler = createStagingCheckHandler({
    requireAdminFn: async () => ({}),
    getAdminPool: async () => ({
      request() {
        return {
          async query() {
            throw Object.assign(new Error(secret), {
              code: "EREQUEST",
              number: 229,
            });
          },
        };
      },
    }),
    env: localEnv,
    logger: { error: (...args) => logs.push(args) },
  });

  const response = await handler(request());
  assert.equal(response.status, 500);
  assert.deepEqual(await response.json(), {
    authorized: true,
    error: "Unable to verify the staging database.",
  });
  assert.equal(JSON.stringify(logs).includes(secret), false);
  assert.deepEqual(logs[0][1], {
    operation: "GET /api/admin/integration/staging-check",
    phase: "query",
    driverErrorCode: "EREQUEST",
    sqlServerErrorNumber: 229,
  });
});
