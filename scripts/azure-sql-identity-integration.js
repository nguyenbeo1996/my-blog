'use strict';

const path = require('node:path');
const dotenv = require('dotenv');
const { buildInsertStatement } = require('./migrate-to-azure-sql');
const { createStagingSqlConfig } = require('./azure-sql-config');

const EXPECTED_SERVER = 'sql-myblog-18091996';
const EXPECTED_ENDPOINT = `${EXPECTED_SERVER}.database.windows.net`;
const EXPECTED_DATABASE = 'blog-staging';
const PROBE_TABLE = '#migration_identity_insert_probe';
const PROBE_ID = '9007199254740993';

function normalize(value) {
  return String(value || '').trim().replace(/\.$/, '').toLowerCase();
}

function createProbeConfig(env = process.env) {
  if (env.AZURE_SQL_TARGET_KIND !== 'staging'
    || normalize(env.AZURE_SQL_STAGING_SERVER) !== EXPECTED_SERVER
    || normalize(env.AZURE_SQL_STAGING_DATABASE) !== EXPECTED_DATABASE) {
    throw new Error('Isolated identity test is restricted to the approved staging target');
  }

  const config = createStagingSqlConfig(env);
  if (normalize(config.server) !== EXPECTED_ENDPOINT
    || normalize(config.database) !== EXPECTED_DATABASE) {
    throw new Error('Azure SQL connection settings do not match the isolated staging target');
  }

  return {
    ...config,
    connectionTimeout: 120000,
    requestTimeout: 30000,
  };
}

function buildIdentityProbeBatch() {
  const insert = buildInsertStatement(
    PROBE_TABLE,
    '[id], [payload]',
    '(CONVERT(bigint, @id), @payload)',
    true,
  );
  return `CREATE TABLE ${PROBE_TABLE} (
  id bigint IDENTITY(1,1) NOT NULL PRIMARY KEY,
  payload nvarchar(100) NOT NULL
);
${insert}
DECLARE @identity_insert_off_verified bit = 0;
BEGIN TRY
  INSERT INTO ${PROBE_TABLE} (id, payload)
  VALUES (CONVERT(bigint, @off_id), @off_payload);
END TRY
BEGIN CATCH
  IF ERROR_NUMBER() = 544
    SET @identity_insert_off_verified = 1;
  ELSE
    THROW;
END CATCH;
SELECT CONVERT(varchar(20), @@SPID) AS session_id,
       CONVERT(varchar(20), id) AS inserted_id,
       @identity_insert_off_verified AS identity_insert_off
FROM ${PROBE_TABLE}
WHERE id = CONVERT(bigint, @id);`;
}

function safeToken(value) {
  const text = String(value ?? '');
  return /^[A-Za-z0-9_-]{1,40}$/.test(text) ? text : 'unknown';
}

function logSqlError(operation, error) {
  const details = error?.originalError?.info || error?.originalError || error;
  console.error(
    `Isolated Azure SQL test failed: operation=${operation}`
    + ` targetTable=${PROBE_TABLE} batchRange=1-1`
    + ` code=${safeToken(error?.code || details?.code)}`
    + ` number=${safeToken(error?.number ?? details?.number)}`
    + ` state=${safeToken(error?.state ?? details?.state)}`
    + ` class=${safeToken(error?.class ?? details?.class)}`
    + ` lineNumber=${safeToken(error?.lineNumber ?? details?.lineNumber)}.`,
  );
}

function assertEqual(label, actual, expected) {
  if (String(actual) !== String(expected)) {
    throw new Error(`${label} mismatch`);
  }
}

async function runIdentityInsertTest(sqlModule = require('mssql'), env = process.env) {
  const config = createProbeConfig(env);
  const pool = new sqlModule.ConnectionPool(config);
  let transaction;
  let transactionOpen = false;
  let transactionAborted = false;
  let operation = 'connect';
  let testError;
  const cleanupErrors = [];

  try {
    await pool.connect();
    operation = 'verify_staging_identity';
    const identity = await pool.request().query(`
      SELECT DB_NAME() AS database_name,
             CONVERT(nvarchar(256), SERVERPROPERTY('ServerName')) AS server_name;
    `);
    const actualIdentity = identity.recordset[0];
    assertEqual('staging server', normalize(actualIdentity?.server_name), EXPECTED_SERVER);
    assertEqual('staging database', normalize(actualIdentity?.database_name), EXPECTED_DATABASE);

    transaction = new sqlModule.Transaction(pool);
    transaction.on('rollback', (aborted) => {
      transactionOpen = false;
      if (aborted) {
        transactionAborted = true;
      }
    });
    transaction.on('commit', () => {
      transactionOpen = false;
    });
    operation = 'begin_isolated_transaction';
    await transaction.begin(sqlModule.ISOLATION_LEVEL.SERIALIZABLE);
    transactionOpen = true;

    operation = 'verify_transaction_session';
    const sessionResult = await new sqlModule.Request(transaction)
      .query('SELECT CONVERT(varchar(20), @@SPID) AS session_id;');
    const initialSession = sessionResult.recordset[0]?.session_id;
    if (!initialSession) {
      throw new Error('Could not capture the isolated transaction SQL session');
    }

    operation = 'identity_insert_batch';
    const identityRequest = new sqlModule.Request(transaction);
    identityRequest.input('id', sqlModule.VarChar(20), PROBE_ID);
    identityRequest.input('payload', sqlModule.NVarChar(100), 'isolated-identity-probe');
    identityRequest.input('off_id', sqlModule.VarChar(20), '9007199254740994');
    identityRequest.input('off_payload', sqlModule.NVarChar(100), 'off-state-probe');
    const identityResult = await identityRequest.query(buildIdentityProbeBatch());

    const inserted = identityResult.recordset[0];
    assertEqual('identity batch session', inserted?.session_id, initialSession);
    assertEqual('explicit BIGINT identity', inserted?.inserted_id, PROBE_ID);
    if (String(inserted?.identity_insert_off) !== 'true'
      && String(inserted?.identity_insert_off) !== '1') {
      throw new Error('Explicit identity insert succeeded after IDENTITY_INSERT OFF');
    }

    operation = 'verify_transaction_session';
    const finalSession = await new sqlModule.Request(transaction)
      .query('SELECT CONVERT(varchar(20), @@SPID) AS session_id;');
    assertEqual('transaction session', finalSession.recordset[0]?.session_id, initialSession);
  } catch (error) {
    if (error?.code === 'EABORT') {
      transactionAborted = true;
      transactionOpen = false;
    }
    testError = error;
    logSqlError(operation, error);
  } finally {
    if (transactionOpen && !transactionAborted) {
      try {
        await transaction.rollback();
        transactionOpen = false;
      } catch (error) {
        if (error?.code === 'EABORT') {
          transactionAborted = true;
          transactionOpen = false;
        } else {
          cleanupErrors.push(error);
          logSqlError('rollback_temp_transaction', error);
        }
      }
    }

    try {
      await pool.close();
    } catch (error) {
      cleanupErrors.push(error);
      logSqlError('close_test_connection', error);
    }
  }

  if (testError && cleanupErrors.length > 0) {
    throw new AggregateError(
      [testError, ...cleanupErrors],
      'Isolated identity integration test and cleanup failed; see safe diagnostics',
    );
  }
  if (testError) {
    throw testError;
  }
  if (cleanupErrors.length > 0) {
    throw new AggregateError(cleanupErrors, 'Isolated identity integration test cleanup failed');
  }

  console.log(
    'PASS: explicit BIGINT identity preserved; ON/INSERT/OFF shared one transaction-bound batch;'
    + ' IDENTITY_INSERT OFF verified; temporary transaction rolled back.',
  );
}

async function main(args = process.argv.slice(2)) {
  if (!args.includes('--confirm-isolated-staging-test')) {
    console.log('Prepared only. No database connection was opened.');
    console.log('An explicit --confirm-isolated-staging-test flag is required to run.');
    return;
  }
  await runIdentityInsertTest();
}

if (require.main === module) {
  dotenv.config({
    path: path.join(__dirname, '..', '.env.local'),
    override: false,
    quiet: true,
  });
  main().catch(() => {
    console.error('Isolated Azure SQL identity test failed; no migration tables were accessed.');
    process.exitCode = 1;
  });
}

module.exports = {
  buildIdentityProbeBatch,
  createProbeConfig,
  main,
  runIdentityInsertTest,
};
