import assert from "node:assert/strict";
import { test } from "node:test";
import {
  getEnvironmentStatus,
  RUNTIME_ENVIRONMENT_KEYS,
  runIntegration,
} from "./azure-sql-runtime-integration.mjs";

const { createSafeSqlDiagnostic } = await import("../app/lib/server/azure-sql.js");

const runtimeEnv = {
  AZURE_SQL_SERVER: "sql-myblog-18091996.database.windows.net",
  AZURE_SQL_DATABASE: "blog-staging",
  AZURE_SQL_PUBLIC_USERNAME: "blog_public_reader",
  AZURE_SQL_PUBLIC_PASSWORD: "public-secret",
  AZURE_SQL_ADMIN_USERNAME: "blog_admin_runtime",
  AZURE_SQL_ADMIN_PASSWORD: "admin-secret",
};

function createConfig(identity, env) {
  return {
    server: env.AZURE_SQL_SERVER,
    database: env.AZURE_SQL_DATABASE,
    user: identity === "public"
      ? env.AZURE_SQL_PUBLIC_USERNAME
      : env.AZURE_SQL_ADMIN_USERNAME,
    password: identity === "public"
      ? env.AZURE_SQL_PUBLIC_PASSWORD
      : env.AZURE_SQL_ADMIN_PASSWORD,
  };
}

test("environment diagnostics identify process precedence without exposing values", () => {
  const status = getEnvironmentStatus(
    runtimeEnv,
    new Set(["AZURE_SQL_PUBLIC_PASSWORD"]),
    new Set(RUNTIME_ENVIRONMENT_KEYS)
  );

  assert.deepEqual(status.AZURE_SQL_PUBLIC_PASSWORD, {
    set: true,
    source: "process",
  });
  assert.deepEqual(status.AZURE_SQL_ADMIN_PASSWORD, {
    set: true,
    source: ".env.local",
  });
  assert.equal(JSON.stringify(status).includes("public-secret"), false);
});

test("safe SQL diagnostics retain only driver code, SQL number, operation and phase", () => {
  const error = Object.assign(new Error("credential and SQL text"), {
    code: "EREQUEST",
    number: 229,
    password: "must-not-appear",
    originalError: { number: 229 },
  });
  const diagnostic = createSafeSqlDiagnostic(
    error,
    "check_public_permissions",
    "query"
  );

  assert.deepEqual(diagnostic, {
    operation: "check_public_permissions",
    phase: "query",
    driverErrorCode: "EREQUEST",
    sqlServerErrorNumber: 229,
  });
  assert.equal(JSON.stringify(diagnostic).includes("must-not-appear"), false);
  assert.equal(JSON.stringify(diagnostic).includes("credential"), false);
});

test("connection failures report separate safe diagnostics for both pools", async () => {
  const loginError = (identity) => Object.assign(new Error("login details"), {
    code: "ELOGIN",
    operation: `${identity}_pool_connect`,
    phase: "connection",
    driverErrorCode: "ELOGIN",
    sqlServerErrorNumber: 18456,
  });
  const output = await runIntegration({
    env: runtimeEnv,
    createRuntimeSqlConfig: createConfig,
    createSafeSqlDiagnostic,
    getPublicSqlPool: async () => { throw loginError("public"); },
    getAdminSqlPool: async () => { throw loginError("admin"); },
  });

  assert.equal(output.public.safeError.operation, "public_pool_connect");
  assert.equal(output.public.safeError.phase, "connection");
  assert.equal(output.public.safeError.driverErrorCode, "ELOGIN");
  assert.equal(output.public.safeError.sqlServerErrorNumber, 18456);
  assert.equal(output.admin.safeError.operation, "admin_pool_connect");
  assert.equal(output.admin.safeError.phase, "connection");
  assert.equal(JSON.stringify(output).includes("login details"), false);
  assert.equal(JSON.stringify(output).includes("public-secret"), false);
});

test("query failures report a safe operation and phase without exposing raw errors", async () => {
  const publicPool = {
    request() {
      return {
        async query(statement) {
          if (statement.includes("SERVERPROPERTY")) {
            return {
              recordset: [{
                server_name: "sql-myblog-18091996",
                database_name: "blog-staging",
              }],
            };
          }
          throw Object.assign(new Error("row contents or credentials"), {
            code: "EREQUEST",
            number: 229,
          });
        },
      };
    },
    async close() {},
  };
  const output = await runIntegration({
    env: runtimeEnv,
    createRuntimeSqlConfig: createConfig,
    createSafeSqlDiagnostic,
    getPublicSqlPool: async () => publicPool,
    getAdminSqlPool: async () => { throw Object.assign(new Error(), { code: "ESOCKET" }); },
  });

  assert.equal(output.public.safeError.operation, "check_public_permissions");
  assert.equal(output.public.safeError.phase, "query");
  assert.equal(output.public.safeError.driverErrorCode, "EREQUEST");
  assert.equal(output.public.safeError.sqlServerErrorNumber, 229);
  assert.equal(JSON.stringify(output).includes("row contents or credentials"), false);
});
