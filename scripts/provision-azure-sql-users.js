'use strict';

const path = require('node:path');
const dotenv = require('dotenv');
const { createStagingSqlConfig } = require('./azure-sql-config');
const { assertTargetIdentity } = require('./migration-safety');

const CONFIRM_FLAG = '--confirm-create-staging-users';
const EXPECTED_SERVER = 'sql-myblog-18091996';
const EXPECTED_ENDPOINT = `${EXPECTED_SERVER}.database.windows.net`;
const EXPECTED_DATABASE = 'blog-staging';
const USERS = Object.freeze([
  'blog_public_reader',
  'blog_admin_runtime',
]);
const CREATE_BATCH = 'EXEC sys.sp_executesql @stmt = @statement;';

function safeError(message) {
  const error = new Error(message);
  error.safeMessage = message;
  return error;
}

function getErrorCode(error) {
  const code = error?.code ?? error?.number;
  return typeof code === 'string' || typeof code === 'number'
    ? String(code).replace(/[^A-Za-z0-9_-]/g, '').slice(0, 40) || 'UNKNOWN'
    : 'UNKNOWN';
}

function getErrorCandidates(error) {
  const candidates = [error];
  if (error?.originalError) {
    candidates.push(error.originalError);
    if (error.originalError.info) {
      candidates.push(error.originalError.info);
    }
  }
  if (Array.isArray(error?.precedingErrors)) {
    candidates.push(...error.precedingErrors);
  }
  return candidates.filter(Boolean);
}

function getSqlErrorMetadata(error) {
  const candidates = getErrorCandidates(error);
  const readField = (field) => {
    const value = candidates.find((candidate) => candidate[field] !== undefined)?.[field];
    if (
      (typeof value === 'number' && Number.isInteger(value) && value >= 0)
      || (typeof value === 'string' && /^[A-Za-z0-9_-]{1,24}$/.test(value))
    ) {
      return String(value);
    }
    return 'UNKNOWN';
  };
  return {
    number: readField('number'),
    state: readField('state'),
    class: readField('class'),
    lineNumber: readField('lineNumber'),
  };
}

function formatSqlDiagnostic(operation, error) {
  const metadata = getSqlErrorMetadata(error);
  return 'Azure SQL provisioning failed: '
    + `operation=${operation} code=${getErrorCode(error)} `
    + `number=${metadata.number} state=${metadata.state} `
    + `class=${metadata.class} lineNumber=${metadata.lineNumber}`;
}

function normalize(value) {
  return typeof value === 'string'
    ? value.trim().replace(/\.$/, '').toLowerCase()
    : '';
}

function parseArgs(args) {
  if (args.length === 0) {
    return false;
  }
  if (args.length === 1 && args[0] === CONFIRM_FLAG) {
    return true;
  }
  throw safeError(
    `Usage: node scripts/provision-azure-sql-users.js ${CONFIRM_FLAG}`,
  );
}

function createAdminConfig(env = process.env) {
  if (
    env.AZURE_SQL_TARGET_KIND !== 'staging'
    || normalize(env.AZURE_SQL_STAGING_SERVER) !== EXPECTED_SERVER
    || normalize(env.AZURE_SQL_STAGING_DATABASE) !== EXPECTED_DATABASE
  ) {
    throw safeError('Environment is not configured for the approved staging target');
  }

  let config;
  try {
    config = createStagingSqlConfig(env);
  } catch (error) {
    throw safeError(error.safeMessage || error.message);
  }

  if (
    normalize(config.server) !== EXPECTED_ENDPOINT
    || normalize(config.database) !== EXPECTED_DATABASE
  ) {
    throw safeError('Structured Azure SQL settings do not match the staging allowlist');
  }
  return config;
}

function passwordText(password) {
  if (Buffer.isBuffer(password)) {
    return password.toString('ascii');
  }
  return typeof password === 'string' ? password : '';
}

function validatePassword(password) {
  if (
    Buffer.isBuffer(password)
    && password.some((byte) => byte < 32 || byte > 126)
  ) {
    throw safeError('Passwords must use printable ASCII characters');
  }
  const value = passwordText(password);
  if (
    value.length < 20
    || value.length > 128
    || !/^[\x20-\x7E]+$/.test(value)
  ) {
    throw safeError(
      'Passwords must be 20-128 printable ASCII characters and meet the complexity checks',
    );
  }

  const characterClasses = [
    /[a-z]/.test(value),
    /[A-Z]/.test(value),
    /[0-9]/.test(value),
    /[^A-Za-z0-9]/.test(value),
  ].filter(Boolean).length;
  if (characterClasses < 3) {
    throw safeError(
      'Passwords must contain characters from at least three character classes',
    );
  }
}

function buildCreateUserStatement(username, password) {
  if (!USERS.includes(username)) {
    throw safeError('Refusing to create an unapproved database user');
  }
  validatePassword(password);
  const escapedPassword = passwordText(password).replace(/'/g, "''");
  // CREATE USER requires a password literal; the generated batch is sent as an RPC parameter.
  return `CREATE USER [${username}] WITH PASSWORD = '${escapedPassword}';`;
}

function readHiddenLine(prompt, input = process.stdin, output = process.stdout) {
  if (!input.isTTY || typeof input.setRawMode !== 'function') {
    return Promise.reject(safeError('Password entry requires an interactive terminal'));
  }

  const previousRawMode = Boolean(input.isRaw);
  output.write(`${prompt}: `);

  return new Promise((resolve, reject) => {
    const bytes = [];
    let finished = false;

    const finish = (error) => {
      if (finished) {
        return;
      }
      finished = true;
      input.removeListener('data', onData);
      let cleanupError;
      try {
        input.setRawMode(previousRawMode);
      } catch {
        cleanupError = safeError('Could not restore terminal input mode');
      }
      try {
        input.pause();
      } catch {
        cleanupError ||= safeError('Could not pause terminal input');
      }
      try {
        output.write('\n');
      } catch {
        cleanupError ||= safeError('Could not restore terminal output');
      }

      const result = Buffer.from(bytes);
      bytes.fill(0);
      if (error || cleanupError) {
        result.fill(0);
        reject(error || cleanupError);
      } else {
        resolve(result);
      }
    };

    const onData = (chunk) => {
      for (const byte of chunk) {
        if (byte === 3 || byte === 4) {
          finish(safeError('Password entry cancelled'));
          return;
        }
        if (byte === 10 || byte === 13) {
          finish();
          return;
        }
        if (byte === 8 || byte === 127) {
          bytes.pop();
          continue;
        }
        if (byte < 32 || byte > 126) {
          finish(safeError('Passwords must use printable ASCII characters'));
          return;
        }
        bytes.push(byte);
      }
    };

    try {
      input.setRawMode(true);
      input.resume();
      input.on('data', onData);
    } catch {
      finish(safeError('Could not enable hidden password input'));
    }
  });
}

async function promptPasswordPair(label, input, output) {
  const password = await readHiddenLine(`${label} password`, input, output);
  try {
    validatePassword(password);
    const confirmation = await readHiddenLine(
      `Confirm ${label} password`,
      input,
      output,
    );
    if (!password.equals(confirmation)) {
      confirmation.fill(0);
      throw safeError('Password confirmation did not match');
    }
    confirmation.fill(0);
    return password;
  } catch (error) {
    password.fill(0);
    throw error;
  }
}

async function promptPasswords(input = process.stdin, output = process.stdout) {
  let readerPassword;
  try {
    readerPassword = await promptPasswordPair('Public reader', input, output);
    const adminPassword = await promptPasswordPair('Admin runtime', input, output);
    if (readerPassword.equals(adminPassword)) {
      adminPassword.fill(0);
      throw safeError('The two database passwords must be different');
    }
    return {
      reader: readerPassword,
      admin: adminPassword,
    };
  } catch (error) {
    readerPassword?.fill(0);
    throw error;
  }
}

function safeFailure(operation, error) {
  if (error?.safeMessage) {
    return error;
  }
  return safeError(formatSqlDiagnostic(operation, error));
}

async function runProvisioning({
  args = [],
  env = process.env,
  sqlModule = require('mssql'),
  getPasswords = promptPasswords,
  logger = console,
} = {}) {
  if (!parseArgs(args)) {
    return false;
  }

  const config = createAdminConfig(env);
  let passwords;
  let pool;
  let transaction;
  let transactionOpen = false;
  let transactionAborted = false;
  let operation = 'connect';
  let primaryError;

  try {
    passwords = await getPasswords();
    operation = 'validate_passwords';
    validatePassword(passwords.reader);
    validatePassword(passwords.admin);
    const samePasswords = Buffer.isBuffer(passwords.reader)
      && Buffer.isBuffer(passwords.admin)
      ? passwords.reader.equals(passwords.admin)
      : passwordText(passwords.reader) === passwordText(passwords.admin);
    if (samePasswords) {
      throw safeError('The two database passwords must be different');
    }

    operation = 'connect';
    pool = new sqlModule.ConnectionPool(config);
    await pool.connect();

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

    operation = 'begin_user_creation_transaction';
    await transaction.begin();
    transactionOpen = true;

    operation = 'verify_staging_identity';
    const identityResult = await new sqlModule.Request(transaction).query(`
      SELECT DB_NAME() AS database_name,
             CONVERT(nvarchar(128), SERVERPROPERTY('ServerName')) AS server_name;
    `);
    const identity = identityResult.recordset[0];
    try {
      assertTargetIdentity(
        {
          server: identity?.server_name,
          database: identity?.database_name,
        },
        {
          server: EXPECTED_SERVER,
          database: EXPECTED_DATABASE,
        },
      );
    } catch {
      throw safeError('Connected server/database does not match the staging allowlist');
    }

    operation = 'check_existing_users';
    const existingUsersRequest = new sqlModule.Request(transaction);
    existingUsersRequest.input('reader', sqlModule.NVarChar(128), USERS[0]);
    existingUsersRequest.input('admin', sqlModule.NVarChar(128), USERS[1]);
    const existingUsers = await existingUsersRequest.query(`
      SELECT name
      FROM sys.database_principals
      WHERE name IN (@reader, @admin);
    `);
    if (existingUsers.recordset.length > 0) {
      const names = existingUsers.recordset
        .map((row) => row.name)
        .filter(Boolean);
      throw safeError(
        `Refusing to overwrite existing database user(s): ${names.join(', ')}`,
      );
    }

    for (const [username, password] of [
      [USERS[0], passwords.reader],
      [USERS[1], passwords.admin],
    ]) {
      operation = `create_${username}`;
      const statement = buildCreateUserStatement(username, password);
      const request = new sqlModule.Request(transaction);
      request.input('statement', sqlModule.NVarChar(sqlModule.MAX), statement);
      await request.query(CREATE_BATCH);
    }

    operation = 'commit_user_creation_transaction';
    await transaction.commit();
    transactionOpen = false;
    logger.log('Created both contained staging users; no permissions were granted.');
  } catch (error) {
    if (error?.code === 'EABORT') {
      transactionAborted = true;
      transactionOpen = false;
    }
    primaryError = safeFailure(operation, error);
    if (transactionOpen && !transactionAborted) {
      try {
        await transaction.rollback();
        transactionOpen = false;
      } catch (rollbackError) {
        if (rollbackError?.code === 'EABORT') {
          transactionAborted = true;
          transactionOpen = false;
        } else {
          logger.error(formatSqlDiagnostic('rollback_user_creation_transaction', rollbackError));
        }
      }
    }
  } finally {
    passwords?.reader?.fill?.(0);
    passwords?.admin?.fill?.(0);
    if (pool) {
      try {
        await pool.close();
      } catch (error) {
        if (primaryError) {
          logger.error(`Connection cleanup failed (code: ${getErrorCode(error)})`);
        } else {
          primaryError = safeFailure('Connection cleanup', error);
        }
      }
    }
  }

  if (primaryError) {
    throw primaryError;
  }
  return true;
}

async function main(args = process.argv.slice(2)) {
  if (!parseArgs(args)) {
    console.log(
      `Prepared only. No database connection opened. `
        + `Pass ${CONFIRM_FLAG} to provision the staging users.`,
    );
    return;
  }

  dotenv.config({
    path: path.join(__dirname, '..', '.env.local'),
    override: false,
    quiet: true,
  });
  await runProvisioning({ args });
}

if (require.main === module) {
  main().catch((error) => {
    console.error(error?.safeMessage || 'Azure SQL user provisioning failed safely');
    process.exitCode = 1;
  });
}

module.exports = {
  CONFIRM_FLAG,
  CREATE_BATCH,
  EXPECTED_DATABASE,
  EXPECTED_ENDPOINT,
  EXPECTED_SERVER,
  USERS,
  buildCreateUserStatement,
  createAdminConfig,
  formatSqlDiagnostic,
  getSqlErrorMetadata,
  main,
  parseArgs,
  promptPasswords,
  readHiddenLine,
  runProvisioning,
  validatePassword,
};
