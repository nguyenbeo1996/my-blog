import { pathToFileURL } from "node:url";
import { registerHooks } from "node:module";
import dotenv from "dotenv";

export const RUNTIME_ENVIRONMENT_KEYS = Object.freeze([
  "AZURE_SQL_SERVER",
  "AZURE_SQL_DATABASE",
  "AZURE_SQL_PUBLIC_USERNAME",
  "AZURE_SQL_PUBLIC_PASSWORD",
  "AZURE_SQL_ADMIN_USERNAME",
  "AZURE_SQL_ADMIN_PASSWORD",
]);

const EXPECTED_SERVER = "sql-myblog-18091996";
const EXPECTED_DATABASE = "blog-staging";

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

export function getEnvironmentStatus(env, initialKeys, dotenvKeys) {
  return Object.fromEntries(
    RUNTIME_ENVIRONMENT_KEYS.map((name) => {
      const source = initialKeys.has(name)
        ? "process"
        : dotenvKeys.has(name)
          ? ".env.local"
          : "missing";
      return [name, { set: Boolean(env[name]), source }];
    })
  );
}

function serverMatchesExpected(serverName) {
  if (typeof serverName !== "string") {
    return false;
  }
  const normalized = serverName.toLowerCase().replace(/\.database\.windows\.net$/, "");
  return normalized === EXPECTED_SERVER;
}

function assertStagingConfiguration(config) {
  const configuredServer = config.server.toLowerCase()
    .replace(/\.database\.windows\.net$/, "");
  if (
    configuredServer !== EXPECTED_SERVER ||
    config.database !== EXPECTED_DATABASE
  ) {
    throw new Error("CHECK_FAILED");
  }
}

function toCount(value) {
  if (typeof value !== "string" && typeof value !== "number" && typeof value !== "bigint") {
    throw new Error("CHECK_FAILED");
  }
  const count = String(value);
  if (!/^\d+$/.test(count)) {
    throw new Error("CHECK_FAILED");
  }
  return count;
}

function safeError(error, operation, phase, createSafeSqlDiagnostic) {
  if (
    error?.operation &&
    error?.phase &&
    error?.driverErrorCode
  ) {
    return {
      operation: error.operation,
      phase: error.phase,
      driverErrorCode: error.driverErrorCode,
      ...(Number.isSafeInteger(error.sqlServerErrorNumber)
        ? { sqlServerErrorNumber: error.sqlServerErrorNumber }
        : {}),
    };
  }
  return createSafeSqlDiagnostic(error, operation, phase);
}

async function runStep(output, operation, phase, createSafeSqlDiagnostic, action) {
  try {
    return { succeeded: true, value: await action() };
  } catch (error) {
    output.safeError = safeError(
      error,
      operation,
      phase,
      createSafeSqlDiagnostic
    );
    return { succeeded: false, value: undefined };
  }
}

async function checkIdentity(pool) {
  const result = await pool.request().query(`
    SELECT
      CONVERT(nvarchar(256), SERVERPROPERTY('ServerName')) AS [server_name],
      DB_NAME() AS [database_name];
  `);
  const row = result.recordset?.[0];
  return {
    serverMatches: serverMatchesExpected(row?.server_name),
    databaseMatches: row?.database_name === EXPECTED_DATABASE,
  };
}

async function checkPermissions(pool) {
  const result = await pool.request().query(`
    SELECT
      CONVERT(bit, ISNULL(HAS_PERMS_BY_NAME(N'blog.published_posts', N'OBJECT', N'SELECT'), 0)) AS [published_posts_select],
      CONVERT(bit, ISNULL(HAS_PERMS_BY_NAME(N'blog.posts', N'OBJECT', N'SELECT'), 0)) AS [posts_select],
      CONVERT(bit, ISNULL(HAS_PERMS_BY_NAME(N'health.daily_metrics', N'OBJECT', N'SELECT'), 0)) AS [health_select],
      CONVERT(bit, ISNULL(HAS_PERMS_BY_NAME(N'genealogy.individuals', N'OBJECT', N'SELECT'), 0)) AS [genealogy_select];
  `);
  return result.recordset?.[0] ?? {};
}

async function checkCount(pool, objectName) {
  const result = await pool.request().query(
    `SELECT COUNT_BIG(*) AS [row_count] FROM ${objectName};`
  );
  return toCount(result.recordset?.[0]?.row_count);
}

async function checkIdentityAndPermissions(output, label, pool, expectedChecks, helpers) {
  const identity = await runStep(
    output[label],
    `verify_${label}_identity`,
    "query",
    helpers.createSafeSqlDiagnostic,
    () => checkIdentity(pool)
  );
  if (!identity.succeeded) {
    return false;
  }

  Object.assign(output[label], identity.value);
  if (!identity.value.serverMatches || !identity.value.databaseMatches) {
    return false;
  }

  const permissions = await runStep(
    output[label],
    `check_${label}_permissions`,
    "query",
    helpers.createSafeSqlDiagnostic,
    () => checkPermissions(pool)
  );
  if (!permissions.succeeded) {
    return false;
  }

  Object.assign(output[label], expectedChecks(permissions.value));
  return true;
}

async function runPublicChecks(output, getPublicSqlPool, helpers) {
  const connected = await runStep(
    output.public,
    "connect_public_pool",
    "connection",
    helpers.createSafeSqlDiagnostic,
    getPublicSqlPool
  );
  if (!connected.succeeded) {
    return;
  }
  output.public.connectionSucceeded = true;

  const checksPassed = await checkIdentityAndPermissions(
    output,
    "public",
    connected.value,
    (permissions) => ({
      publishedPostsSelect: permissions.published_posts_select === true,
      postsSelectDenied: permissions.posts_select === false,
      healthSelectDenied: permissions.health_select === false,
      genealogySelectDenied: permissions.genealogy_select === false,
    }),
    helpers
  );
  if (checksPassed && output.public.publishedPostsSelect) {
    const count = await runStep(
      output.public,
      "count_published_posts",
      "query",
      helpers.createSafeSqlDiagnostic,
      () => checkCount(connected.value, "[blog].[published_posts]")
    );
    if (count.succeeded) {
      output.public.publishedPostsCount = count.value;
    }
  }
}

async function runAdminChecks(output, getAdminSqlPool, helpers) {
  const connected = await runStep(
    output.admin,
    "connect_admin_pool",
    "connection",
    helpers.createSafeSqlDiagnostic,
    getAdminSqlPool
  );
  if (!connected.succeeded) {
    return;
  }
  output.admin.connectionSucceeded = true;

  const checksPassed = await checkIdentityAndPermissions(
    output,
    "admin",
    connected.value,
    (permissions) => ({
      postsSelect: permissions.posts_select === true,
      healthSelectDenied: permissions.health_select === false,
      genealogySelectDenied: permissions.genealogy_select === false,
    }),
    helpers
  );
  if (checksPassed && output.admin.postsSelect) {
    const count = await runStep(
      output.admin,
      "count_admin_posts",
      "query",
      helpers.createSafeSqlDiagnostic,
      () => checkCount(connected.value, "[blog].[posts]")
    );
    if (count.succeeded) {
      output.admin.postsCount = count.value;
    }
  }
}

export async function runIntegration({
  env = process.env,
  initialKeys = new Set(),
  dotenvKeys = new Set(),
  getPublicSqlPool,
  getAdminSqlPool,
  createRuntimeSqlConfig,
  createSafeSqlDiagnostic,
} = {}) {
  const output = {
    environment: getEnvironmentStatus(env, initialKeys, dotenvKeys),
    public: {
      connectionSucceeded: false,
      serverMatches: false,
      databaseMatches: false,
      publishedPostsSelect: false,
      publishedPostsCount: null,
      postsSelectDenied: false,
      healthSelectDenied: false,
      genealogySelectDenied: false,
      safeError: null,
    },
    admin: {
      connectionSucceeded: false,
      serverMatches: false,
      databaseMatches: false,
      postsSelect: false,
      postsCount: null,
      healthSelectDenied: false,
      genealogySelectDenied: false,
      safeError: null,
    },
  };

  try {
    const publicConfig = createRuntimeSqlConfig("public", env);
    const adminConfig = createRuntimeSqlConfig("admin", env);
    assertStagingConfiguration(publicConfig);
    assertStagingConfiguration(adminConfig);
  } catch (error) {
    const diagnostic = createSafeSqlDiagnostic(
      error,
      "validate_runtime_configuration",
      "configuration"
    );
    output.public.safeError = diagnostic;
    output.admin.safeError = diagnostic;
    return { passed: false, ...output };
  }

  let publicPool;
  let adminPool;
  try {
    await runPublicChecks(output, async () => {
      publicPool = await getPublicSqlPool();
      return publicPool;
    }, { createSafeSqlDiagnostic });
    await runAdminChecks(output, async () => {
      adminPool = await getAdminSqlPool();
      return adminPool;
    }, { createSafeSqlDiagnostic });
  } finally {
    await Promise.all(
      [publicPool, adminPool]
        .filter(Boolean)
        .map((pool) => pool.close())
    );
  }

  const passed =
    output.public.connectionSucceeded &&
    output.public.serverMatches &&
    output.public.databaseMatches &&
    output.public.publishedPostsSelect &&
    output.public.publishedPostsCount !== null &&
    output.public.postsSelectDenied &&
    output.public.healthSelectDenied &&
    output.public.genealogySelectDenied &&
    output.admin.connectionSucceeded &&
    output.admin.serverMatches &&
    output.admin.databaseMatches &&
    output.admin.postsSelect &&
    output.admin.postsCount !== null &&
    output.admin.healthSelectDenied &&
    output.admin.genealogySelectDenied;

  return { passed, ...output };
}

async function main() {
  const initialKeys = new Set(
    RUNTIME_ENVIRONMENT_KEYS.filter((name) =>
      Object.hasOwn(process.env, name)
    )
  );
  const dotenvResult = dotenv.config({
    path: ".env.local",
    override: false,
    quiet: true,
  });
  const dotenvKeys = new Set(Object.keys(dotenvResult.parsed ?? {}));
  const { createRuntimeSqlConfig, createSafeSqlDiagnostic, getAdminSqlPool, getPublicSqlPool } =
    await import("../app/lib/server/azure-sql.js");
  const result = await runIntegration({
    env: process.env,
    initialKeys,
    dotenvKeys,
    getPublicSqlPool,
    getAdminSqlPool,
    createRuntimeSqlConfig,
    createSafeSqlDiagnostic,
  });
  console.log(JSON.stringify(result, null, 2));
  if (!result.passed) {
    process.exitCode = 1;
  }
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  main().catch((error) => {
    console.log(JSON.stringify({
      passed: false,
      safeError: {
        operation: "run_integration",
        phase: "configuration",
        driverErrorCode: /^[A-Z0-9_]{1,32}$/.test(error?.code ?? "")
          ? error.code
          : "CHECK_FAILED",
      },
    }, null, 2));
    process.exitCode = 1;
  });
}
