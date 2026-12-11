'use strict';

const fs = require('node:fs/promises');
const path = require('node:path');
const dotenv = require('dotenv');
const sql = require('mssql');
const { createStagingSqlConfig } = require('./azure-sql-config');
const { assertTargetIdentity } = require('./migration-safety');

const REPOSITORY_ROOT = path.resolve(__dirname, '..');
const SCHEMA_PATH = path.join(REPOSITORY_ROOT, 'database', 'schema.sql');
const SCHEMAS = Object.freeze(['blog', 'health', 'genealogy']);

dotenv.config({
  path: path.join(REPOSITORY_ROOT, '.env.local'),
  override: false,
  quiet: true,
});

function safeError(message) {
  const error = new Error(message);
  error.safeMessage = message;
  return error;
}

function requiredEnv(name) {
  const value = process.env[name];
  if (!value) {
    throw safeError(`Missing required environment variable: ${name}`);
  }
  return value;
}

function parseMode(args) {
  if (args.length === 1 && args[0] === '--ping') {
    return 'ping';
  }
  if (
    args.length === 2
    && args.includes('--apply-schema')
    && args.includes('--confirm-target-write')
  ) {
    return 'apply-schema';
  }
  throw safeError(
    'Usage: node scripts/azure-sql-tools.js --ping | '
      + 'node scripts/azure-sql-tools.js --apply-schema --confirm-target-write',
  );
}

function getErrorCode(error) {
  const code = error?.code ?? error?.number;
  return typeof code === 'string' || typeof code === 'number'
    ? String(code)
    : 'UNKNOWN';
}

async function connectToTarget() {
  const expected = {
    server: requiredEnv('AZURE_SQL_STAGING_SERVER'),
    database: requiredEnv('AZURE_SQL_STAGING_DATABASE'),
  };
  const pool = new sql.ConnectionPool(createStagingSqlConfig(process.env));
  await pool.connect();
  return { pool, expected };
}

async function readTargetIdentity(pool) {
  const result = await pool.request().query(`
    SELECT
      DB_NAME() AS database_name,
      CONVERT(nvarchar(128), SERVERPROPERTY('ServerName')) AS server_name
  `);
  const row = result.recordset[0];
  return {
    server: row?.server_name,
    database: row?.database_name,
  };
}

function matchesTargetIdentity(actual, expected) {
  try {
    assertTargetIdentity(actual, expected);
    return true;
  } catch {
    return false;
  }
}

async function ping() {
  let pool;
  try {
    const target = await connectToTarget();
    pool = target.pool;
    const actual = await readTargetIdentity(pool);
    const matches = matchesTargetIdentity(actual, target.expected);
    console.log(`DB_NAME(): ${actual.database}`);
    console.log(`SERVERPROPERTY('ServerName'): ${actual.server}`);
    console.log(
      `Khớp AZURE_SQL_STAGING_SERVER và AZURE_SQL_STAGING_DATABASE: ${
        matches ? 'CÓ' : 'KHÔNG'
      }`,
    );
    if (!matches) {
      process.exitCode = 1;
    }
  } finally {
    if (pool) {
      await pool.close();
    }
  }
}

function assertStagingTarget(actual, expected) {
  try {
    assertTargetIdentity(actual, expected);
  } catch {
    throw safeError('Connected server/database does not match the staging allowlist');
  }
}

async function assertSchemasDoNotExist(pool) {
  const request = pool.request();
  SCHEMAS.forEach((name, index) => {
    request.input(`schema${index}`, sql.NVarChar(128), name);
  });
  const result = await request.query(`
    SELECT name
    FROM sys.schemas
    WHERE name IN (@schema0, @schema1, @schema2)
  `);
  const existing = result.recordset.map((row) => row.name);
  if (existing.length > 0) {
    throw safeError(`Refusing to apply schema; these schemas already exist: ${existing.join(', ')}`);
  }
}

function splitBatches(schemaSql) {
  const batches = [];
  let current = [];
  for (const line of schemaSql.split(/\r?\n/)) {
    if (line.trim().toUpperCase() === 'GO') {
      const batch = current.join('\n').trim();
      if (batch) {
        batches.push(batch);
      }
      current = [];
    } else {
      current.push(line);
    }
  }
  const finalBatch = current.join('\n').trim();
  if (finalBatch) {
    batches.push(finalBatch);
  }
  if (batches.length === 0) {
    throw safeError('database/schema.sql contains no executable batches');
  }
  return batches;
}

async function applyBatches(pool, batches) {
  const transaction = new sql.Transaction(pool);
  let activeBatch = 0;
  let transactionStarted = false;
  let phase = 'begin';
  try {
    await transaction.begin();
    transactionStarted = true;
    phase = 'execute';
    for (let index = 0; index < batches.length; index += 1) {
      activeBatch = index + 1;
      await new sql.Request(transaction).query(batches[index]);
      console.log(`batch ${activeBatch} executed (pending commit)`);
    }
    phase = 'commit';
    await transaction.commit();
    transactionStarted = false;
    console.log(`Transaction committed; ${batches.length} batches committed`);
  } catch (error) {
    const failedOperation = phase === 'commit'
      ? 'transaction commit'
      : phase === 'begin'
        ? 'transaction begin'
        : `batch ${activeBatch}`;
    console.error(`${failedOperation} failed (code: ${getErrorCode(error)})`);
    if (transactionStarted) {
      try {
        await transaction.rollback();
        console.log('Schema transaction rolled back');
      } catch (rollbackError) {
        console.error(`rollback failed (code: ${getErrorCode(rollbackError)})`);
      }
    }
    process.exitCode = 1;
  }
}

async function applySchema() {
  let pool;
  try {
    const target = await connectToTarget();
    pool = target.pool;
    const actual = await readTargetIdentity(pool);
    assertStagingTarget(actual, target.expected);
    await assertSchemasDoNotExist(pool);

    const schemaSql = await fs.readFile(SCHEMA_PATH, 'utf8');
    const batches = splitBatches(schemaSql);
    await applyBatches(pool, batches);
  } finally {
    if (pool) {
      await pool.close();
    }
  }
}

async function main() {
  const mode = parseMode(process.argv.slice(2));
  if (mode === 'ping') {
    await ping();
  } else {
    await applySchema();
  }
}

main().catch((error) => {
  console.error(
    error?.safeMessage || `Operation failed (code: ${getErrorCode(error)})`,
  );
  process.exitCode = 1;
});
