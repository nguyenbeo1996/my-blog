import "server-only";
import sql from "mssql";
import { getAdminSqlPool } from "./azure-sql.js";
import { adaptGenealogyRows } from "./genealogy-adapter.mjs";

const expectedServer = "sql-myblog-18091996";
const expectedDatabase = "blog-staging";

function normalizedServer(value) {
  return typeof value === "string"
    ? value.trim().toLowerCase().replace(/\.database\.windows\.net\.?$/, "")
    : "";
}

function targetMatches(server, database) {
  return normalizedServer(server) === expectedServer && database === expectedDatabase;
}

export class GenealogyReadError extends Error {
  constructor(code, message) {
    super(message);
    this.name = "GenealogyReadError";
    this.code = code;
  }
}

const statements = {
  identity: `SELECT CONVERT(nvarchar(256), SERVERPROPERTY('ServerName')) AS [server_name],
                   DB_NAME() AS [database_name];`,
  individuals: `SELECT [id], [full_name], [given_name], [surname], [sex], [birth_year],
                       [birth_place], [death_year], [death_place], [photo_url], [family_child], [created_at]
                FROM [genealogy].[individuals] WITH (HOLDLOCK) ORDER BY [id];`,
  families: `SELECT [id], [husband_id], [wife_id], [children_was_null], [created_at]
             FROM [genealogy].[families] WITH (HOLDLOCK) ORDER BY [id];`,
  family_children: `SELECT [family_id], [ordinal], [child_value]
                    FROM [genealogy].[family_children] WITH (HOLDLOCK)
                    ORDER BY [family_id], [ordinal];`,
};

function rows(result) {
  if (!Array.isArray(result?.recordset)) {
    throw new GenealogyReadError("INVALID_RESULT", "The genealogy read returned an invalid result.");
  }
  return result.recordset;
}

// This internal result contains private metadata and photo references. A future
// route must authorize each request and serialize an explicit safe projection.
export function createGenealogyReadRepository({
  requireReadAccess,
  getPool = getAdminSqlPool,
  createTransaction = (pool) => new sql.Transaction(pool),
  env = process.env,
}) {
  if (typeof requireReadAccess !== "function" || typeof getPool !== "function" ||
      typeof createTransaction !== "function") {
    throw new TypeError("A trusted read authorization and SQL provider are required.");
  }
  return Object.freeze({
    async read() {
      await requireReadAccess();
      if (!targetMatches(env.AZURE_SQL_SERVER, env.AZURE_SQL_DATABASE)) {
        throw new GenealogyReadError("TARGET_MISMATCH", "Configured database is not the approved staging target.");
      }

      const pool = await getPool();
      const transaction = createTransaction(pool);
      let active = false;
      try {
        await transaction.begin(sql.ISOLATION_LEVEL.SERIALIZABLE);
        active = true;
        const identity = rows(await transaction.request().query(statements.identity));
        if (identity.length !== 1 || !targetMatches(identity[0].server_name, identity[0].database_name)) {
          throw new GenealogyReadError("TARGET_MISMATCH", "Connected database is not the approved staging target.");
        }
        const source = {};
        for (const table of ["individuals", "families", "family_children"]) {
          source[table] = rows(await transaction.request().query(statements[table]));
        }
        const { model, errors, warnings } = adaptGenealogyRows(source);
        if (errors.length) {
          const codes = [...new Set(errors.map((error) => error.code))];
          throw new GenealogyReadError("INVALID_GRAPH", `Genealogy validation failed: ${codes.join(", ")}.`);
        }
        await transaction.commit();
        active = false;
        return {
          model,
          counts: {
            individuals: source.individuals.length,
            families: source.families.length,
            childMemberships: source.family_children.length,
          },
          warningCodes: [...new Set(warnings.map((warning) => warning.code))],
        };
      } catch (error) {
        if (active) {
          try {
            await transaction.rollback();
          } catch (rollbackError) {
            throw new AggregateError([error, rollbackError], "Genealogy read and transaction cleanup failed.");
          }
        }
        throw error;
      }
    },
  });
}
