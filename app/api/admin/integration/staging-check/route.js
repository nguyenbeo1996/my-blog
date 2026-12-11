import { getAdminSqlPool } from "../../../../lib/server/azure-sql.js";
import {
  createSafeSqlDiagnostic,
} from "../../../../lib/server/azure-sql.js";
import {
  AdminAuthenticationError,
  AdminAuthorizationError,
  requireAdmin,
} from "../../../../lib/server/admin-auth.js";

const EXPECTED_SERVER = "sql-myblog-18091996";
const EXPECTED_DATABASE = "blog-staging";
const responseHeaders = {
  "Cache-Control": "private, no-store, max-age=0",
  "X-Content-Type-Options": "nosniff",
};

function jsonResponse(body, status = 200) {
  return Response.json(body, { status, headers: responseHeaders });
}

function normalizedServerName(value) {
  return typeof value === "string"
    ? value.trim().toLowerCase().replace(/\.database\.windows\.net\.?$/, "")
    : "";
}

function isLocalDevelopmentRequest(request, env) {
  if (env.NODE_ENV !== "development") {
    return false;
  }
  const { hostname } = new URL(request.url);
  return ["localhost", "127.0.0.1", "[::1]", "::1"].includes(hostname);
}

export function createStagingCheckHandler({
  requireAdminFn = requireAdmin,
  getAdminPool = getAdminSqlPool,
  env = process.env,
  logger = console,
} = {}) {
  return async function GET(request) {
    if (!isLocalDevelopmentRequest(request, env)) {
      return new Response(null, { status: 404, headers: responseHeaders });
    }

    try {
      await requireAdminFn();
    } catch (error) {
      if (error instanceof AdminAuthenticationError) {
        return jsonResponse({ error: "Authentication required." }, 401);
      }
      if (error instanceof AdminAuthorizationError) {
        return jsonResponse({ error: "Forbidden." }, 403);
      }
      throw error;
    }

    const configuredServerMatches =
      normalizedServerName(env.AZURE_SQL_SERVER) === EXPECTED_SERVER;
    const configuredDatabaseMatches =
      env.AZURE_SQL_DATABASE === EXPECTED_DATABASE;
    if (!configuredServerMatches || !configuredDatabaseMatches) {
      return jsonResponse({
        authorized: true,
        serverMatches: false,
        databaseMatches: false,
      }, 412);
    }

    try {
      const pool = await getAdminPool();
      const result = await pool.request().query(`
        SELECT
          CONVERT(nvarchar(256), SERVERPROPERTY('ServerName')) AS [server_name],
          DB_NAME() AS [database_name];
      `);
      const row = result.recordset?.[0];
      const serverMatches =
        normalizedServerName(row?.server_name) === EXPECTED_SERVER;
      const databaseMatches = row?.database_name === EXPECTED_DATABASE;
      return jsonResponse({
        authorized: true,
        serverMatches,
        databaseMatches,
      }, serverMatches && databaseMatches ? 200 : 412);
    } catch (error) {
      logger.error(
        "[api/admin/integration/staging-check] identity query failed",
        createSafeSqlDiagnostic(
          error,
          "GET /api/admin/integration/staging-check",
          error?.phase ?? "query"
        )
      );
      return jsonResponse(
        {
          authorized: true,
          error: "Unable to verify the staging database.",
        },
        500
      );
    }
  };
}

export const GET = createStagingCheckHandler();
