import "server-only";
import sql from "mssql";

const identities = Object.freeze({
  visitor: ["AZURE_SQL_GENEALOGY_VISITOR", "genealogy_security_visitor"],
  admin: ["AZURE_SQL_GENEALOGY_ADMIN", "genealogy_security_admin"],
  bootstrap: ["AZURE_SQL_GENEALOGY_BOOTSTRAP", "genealogy_security_bootstrap"],
});

function isStagingTarget(server, database) {
  return typeof server === "string" &&
    ["sql-myblog-18091996", "sql-myblog-18091996.database.windows.net"].includes(server.trim().toLowerCase()) &&
    database === "blog-staging";
}

export function createGenealogySecurityPoolProvider(identity, {
  env = process.env,
  createPool = (config) => new sql.ConnectionPool(config),
} = {}) {
  const principal = identities[identity];
  if (!principal || typeof createPool !== "function") throw new TypeError("Invalid security pool provider.");
  return async () => {
    const [prefix, username] = principal;
    if (!isStagingTarget(env.AZURE_SQL_SERVER, env.AZURE_SQL_DATABASE) ||
        env[`${prefix}_USERNAME`] !== username || !env[`${prefix}_PASSWORD`]) {
      throw new Error("Genealogy security database configuration is invalid.");
    }

    const pool = createPool({
      server: env.AZURE_SQL_SERVER,
      database: env.AZURE_SQL_DATABASE,
      user: username,
      password: env[`${prefix}_PASSWORD`],
      options: { encrypt: true, trustServerCertificate: false },
      connectionTimeout: 45000,
      requestTimeout: 15000,
      pool: { min: 0, max: 1 },
    });
    pool.on("error", () => {
      console.error("[genealogy-security] SQL pool error.");
    });
    try {
      await pool.connect();
      const result = await pool.request().query(`
        SELECT CONVERT(nvarchar(256), SERVERPROPERTY('ServerName')) AS [server_name],
               DB_NAME() AS [database_name], USER_NAME() AS [user_name];
      `);
      const rows = result.recordset;
      if (!Array.isArray(rows) || rows.length !== 1 ||
          !isStagingTarget(rows[0].server_name, rows[0].database_name) ||
          rows[0].user_name !== username) {
        throw new Error("Genealogy security database identity mismatch.");
      }
      return pool;
    } catch {
      try {
        await pool.close();
      } catch {
        throw new Error("Genealogy security connection cleanup could not be confirmed.");
      }
      throw new Error("Genealogy security database connection failed.");
    }
  };
}

export const getGenealogyVisitorSecurityPool = createGenealogySecurityPoolProvider("visitor");
export const getGenealogyAdminSecurityPool = createGenealogySecurityPoolProvider("admin");
export const getGenealogyBootstrapSecurityPool = createGenealogySecurityPoolProvider("bootstrap");
