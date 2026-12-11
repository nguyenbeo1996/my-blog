import "server-only";
import sql from "mssql";

const poolCacheKey = Symbol.for("my-blog.azure-sql-pools");
const poolCache = globalThis[poolCacheKey] ??= {
  public: null,
  admin: null,
};

const REQUIRED_ENVIRONMENT = [
  "AZURE_SQL_SERVER",
  "AZURE_SQL_DATABASE",
  "AZURE_SQL_PUBLIC_USERNAME",
  "AZURE_SQL_PUBLIC_PASSWORD",
  "AZURE_SQL_ADMIN_USERNAME",
  "AZURE_SQL_ADMIN_PASSWORD",
];

export class AzureSqlConnectionError extends Error {
  constructor(diagnostic) {
    super("Azure SQL connection failed.");
    this.name = "AzureSqlConnectionError";
    this.code = "AZURE_SQL_CONNECTION_FAILED";
    this.operation = diagnostic.operation;
    this.phase = diagnostic.phase;
    this.driverErrorCode = diagnostic.driverErrorCode;
    this.sqlServerErrorNumber = diagnostic.sqlServerErrorNumber;
  }
}

export function createSafeSqlDiagnostic(error, operation, phase) {
  const codeCandidates = [
    error?.driverErrorCode,
    error?.code,
    error?.originalError?.code,
    error?.originalError?.originalError?.code,
  ];
  const driverErrorCode = codeCandidates.find(
    (code) => typeof code === "string" && /^[A-Z0-9_]{1,32}$/.test(code)
  ) ?? "CHECK_FAILED";
  const numberCandidates = [
    error?.number,
    error?.originalError?.number,
    error?.originalError?.originalError?.number,
  ];
  const number = numberCandidates.find(
    (value) => Number.isSafeInteger(value)
  );
  const diagnostic = { operation, phase, driverErrorCode };
  if (number !== undefined) {
    diagnostic.sqlServerErrorNumber = number;
  }
  return diagnostic;
}

export function createRuntimeSqlConfig(identity, env = process.env) {
  if (identity !== "public" && identity !== "admin") {
    throw new TypeError("Azure SQL identity must be public or admin.");
  }

  const missing = REQUIRED_ENVIRONMENT.filter((name) => !env[name]);
  if (missing.length > 0) {
    throw new Error(`Missing required environment variable: ${missing[0]}`);
  }

  if (
    env.AZURE_SQL_PUBLIC_USERNAME !== "blog_public_reader" ||
    env.AZURE_SQL_ADMIN_USERNAME !== "blog_admin_runtime"
  ) {
    throw new Error("Azure SQL runtime usernames do not match the approved principals.");
  }

  if (
    env.AZURE_SQL_PUBLIC_USERNAME === env.AZURE_SQL_ADMIN_USERNAME ||
    env.AZURE_SQL_PUBLIC_PASSWORD === env.AZURE_SQL_ADMIN_PASSWORD
  ) {
    throw new Error("Azure SQL public and admin credentials must be distinct.");
  }

  const isAdmin = identity === "admin";

  return {
    server: env.AZURE_SQL_SERVER,
    database: env.AZURE_SQL_DATABASE,
    user: isAdmin
      ? env.AZURE_SQL_ADMIN_USERNAME
      : env.AZURE_SQL_PUBLIC_USERNAME,
    password: isAdmin
      ? env.AZURE_SQL_ADMIN_PASSWORD
      : env.AZURE_SQL_PUBLIC_PASSWORD,
    options: {
      encrypt: true,
      trustServerCertificate: false,
    },
    connectionTimeout: 120_000,
    requestTimeout: 120_000,
    pool: {
      max: 10,
      min: 0,
      idleTimeoutMillis: 30_000,
    },
  };
}

async function connectPool(identity) {
  const existing = poolCache[identity];
  if (existing) {
    return existing;
  }

  const pool = new sql.ConnectionPool(
    createRuntimeSqlConfig(identity, process.env)
  );
  pool.on("error", (error) => {
    console.error(
      `[azure-sql] ${identity} pool error`,
      createSafeSqlDiagnostic(error, `${identity}_pool`, "connection")
    );
  });

  const pending = pool.connect().catch((error) => {
    if (poolCache[identity] === pending) {
      poolCache[identity] = null;
    }
    throw new AzureSqlConnectionError(
      createSafeSqlDiagnostic(error, `${identity}_pool_connect`, "connection")
    );
  });

  poolCache[identity] = pending;
  return pending;
}

export function getPublicSqlPool() {
  return connectPool("public");
}

export function getAdminSqlPool() {
  return connectPool("admin");
}
