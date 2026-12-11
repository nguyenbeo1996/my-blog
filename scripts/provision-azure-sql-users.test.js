'use strict';

const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const test = require('node:test');
const {
  CONFIRM_FLAG,
  CREATE_BATCH,
  USERS,
  buildCreateUserStatement,
  createAdminConfig,
  formatSqlDiagnostic,
  getSqlErrorMetadata,
  parseArgs,
  promptPasswords,
  readHiddenLine,
  runProvisioning,
  validatePassword,
} = require('./provision-azure-sql-users');

const ENV = Object.freeze({
  AZURE_SQL_TARGET_KIND: 'staging',
  AZURE_SQL_STAGING_SERVER: 'sql-myblog-18091996',
  AZURE_SQL_STAGING_DATABASE: 'blog-staging',
  AZURE_SQL_SERVER: 'sql-myblog-18091996.database.windows.net',
  AZURE_SQL_USERNAME: 'staging-admin',
  AZURE_SQL_PASSWORD: 'admin-secret-not-for-logs',
});

const PASSWORDS = Object.freeze({
  reader: 'ReaderStrong!Passphrase2026',
  admin: 'AdminStrong!Passphrase2026',
});

function passwordBuffers() {
  return {
    reader: Buffer.from(PASSWORDS.reader),
    admin: Buffer.from(PASSWORDS.admin),
  };
}

function createMockSql({
  identity = {
    server_name: 'sql-myblog-18091996',
    database_name: 'blog-staging',
  },
  existingUsers = [],
  failCreateUsername,
  abortOnCreateFailure = false,
} = {}) {
  const state = {
    connected: false,
    closed: false,
    began: 0,
    committed: 0,
    rolledBack: 0,
    queries: [],
    createStatements: [],
  };

  class MockRequest {
    constructor(parent) {
      this.parent = parent;
      this.parameters = {};
    }

    input(name, type, value) {
      this.parameters[name] = { type, value };
      return this;
    }

    async query(text) {
      state.queries.push({
        text,
        parameters: structuredClone(this.parameters),
        inTransaction: this.parent instanceof MockTransaction,
      });

      if (text.includes('DB_NAME()')) {
        return { recordset: [identity] };
      }
      if (text.includes('FROM sys.database_principals')) {
        return { recordset: existingUsers };
      }
      if (text === CREATE_BATCH) {
        const statement = this.parameters.statement.value;
        state.createStatements.push(statement);
        const username = USERS.find((name) => statement.includes(`[${name}]`));
        if (username === failCreateUsername) {
          if (abortOnCreateFailure) {
            this.parent.emit('rollback', true);
          }
          throw Object.assign(new Error('raw SQL error text must never be shown'), {
            code: 'EREQUEST',
            number: 15118,
            state: 1,
            class: 16,
            lineNumber: 7,
          });
        }
        return { recordset: [] };
      }
      throw new Error('Unexpected mock SQL request');
    }
  }

  class MockTransaction extends EventEmitter {
    constructor(pool) {
      super();
      this.pool = pool;
    }

    async begin() {
      state.began += 1;
    }

    async commit() {
      state.committed += 1;
      this.emit('commit');
    }

    async rollback() {
      state.rolledBack += 1;
      this.emit('rollback', false);
    }
  }

  class MockPool {
    constructor(config) {
      state.config = config;
    }

    async connect() {
      state.connected = true;
    }

    request() {
      return new MockRequest(this);
    }

    async close() {
      state.closed = true;
    }
  }

  return {
    state,
    sqlModule: {
      ConnectionPool: MockPool,
      Request: MockRequest,
      Transaction: MockTransaction,
      MAX: -1,
      NVarChar: (length) => ({ type: 'NVarChar', length }),
    },
  };
}

function mockLogger() {
  const messages = [];
  return {
    messages,
    log: (message) => messages.push(String(message)),
    error: (message) => messages.push(String(message)),
  };
}

test('requires the single explicit confirmation flag', () => {
  assert.equal(parseArgs([]), false);
  assert.equal(parseArgs([CONFIRM_FLAG]), true);
  assert.throws(() => parseArgs(['--password=secret']), /Usage:/);
  assert.throws(() => parseArgs([CONFIRM_FLAG, '--extra']), /Usage:/);
});

test('uses only the structured configuration for the exact staging target', () => {
  const config = createAdminConfig(ENV);
  assert.equal(config.server, ENV.AZURE_SQL_SERVER);
  assert.equal(config.database, ENV.AZURE_SQL_STAGING_DATABASE);
  assert.equal(config.user, ENV.AZURE_SQL_USERNAME);
  assert.equal(config.options.encrypt, true);
  assert.equal(config.options.trustServerCertificate, false);

  assert.throws(
    () => createAdminConfig({ ...ENV, AZURE_SQL_TARGET_KIND: 'production' }),
    /not configured for the approved staging target/,
  );
  assert.throws(
    () => createAdminConfig({ ...ENV, AZURE_SQL_SERVER: 'other.database.windows.net' }),
    /do not match the staging allowlist/,
  );
});

test('rejects weak passwords and escapes quotes in the fixed-user DDL', () => {
  assert.doesNotThrow(() => validatePassword(PASSWORDS.reader));
  assert.throws(() => validatePassword('short1!A'), /20-128 printable ASCII/);
  assert.throws(
    () => validatePassword('onlylowercaselettersanddigits2026'),
    /at least three character classes/,
  );
  assert.match(
    buildCreateUserStatement('blog_public_reader', "ReaderStrong!'Passphrase2026"),
    /PASSWORD = 'ReaderStrong!''Passphrase2026';/,
  );
  assert.throws(
    () => buildCreateUserStatement('other_user', PASSWORDS.reader),
    /unapproved database user/,
  );
});

test('formats SQL error metadata without exposing raw message or SQL text', () => {
  const error = Object.assign(new Error('sensitive raw server message'), {
    code: 'EREQUEST',
    originalError: {
      info: {
        number: 15118,
        state: 2,
        class: 16,
        lineNumber: 9,
      },
    },
  });

  assert.deepEqual(getSqlErrorMetadata(error), {
    number: '15118',
    state: '2',
    class: '16',
    lineNumber: '9',
  });
  const diagnostic = formatSqlDiagnostic('create_blog_public_reader', error);
  assert.equal(
    diagnostic,
    'Azure SQL provisioning failed: operation=create_blog_public_reader '
      + 'code=EREQUEST number=15118 state=2 class=16 lineNumber=9',
  );
  assert.equal(diagnostic.includes('sensitive raw server message'), false);
  assert.equal(diagnostic.includes('CREATE USER'), false);
});

test('hidden terminal prompt does not echo password characters and restores raw mode', async () => {
  class MockInput extends EventEmitter {
    constructor() {
      super();
      this.isTTY = true;
      this.isRaw = false;
    }

    setRawMode(value) {
      this.isRaw = value;
    }

    resume() {}

    pause() {}
  }

  const input = new MockInput();
  const output = { text: '', write(value) { this.text += value; } };
  const pending = readHiddenLine('Secret', input, output);
  input.emit('data', Buffer.from('N0Echo!LongPassword2026'));
  input.emit('data', Buffer.from('\r'));

  const password = await pending;
  assert.equal(password.toString(), 'N0Echo!LongPassword2026');
  assert.equal(output.text, 'Secret: \n');
  assert.equal(input.isRaw, false);
  password.fill(0);
});

test('interactive prompt rejects reuse of the same password for both users', async () => {
  class MockInput extends EventEmitter {
    constructor(entries) {
      super();
      this.entries = [...entries];
      this.isTTY = true;
      this.isRaw = false;
    }

    setRawMode(value) {
      this.isRaw = value;
    }

    resume() {}

    pause() {}

    on(event, listener) {
      const result = super.on(event, listener);
      if (event === 'data') {
        const entry = this.entries.shift();
        process.nextTick(() => {
          this.emit('data', Buffer.concat([entry, Buffer.from('\r')]));
        });
      }
      return result;
    }
  }

  const same = Buffer.from(PASSWORDS.reader);
  const input = new MockInput([same, same, same, same]);
  const output = { write() {} };
  await assert.rejects(promptPasswords(input, output), /must be different/);
  assert.equal(input.isRaw, false);
});

test('no confirmation flag returns before reading configuration or connecting', async () => {
  const mock = createMockSql();
  const result = await runProvisioning({
    args: [],
    env: {},
    sqlModule: mock.sqlModule,
    getPasswords: async () => {
      throw new Error('must not prompt');
    },
  });
  assert.equal(result, false);
  assert.equal(mock.state.connected, false);
});

test('creates exactly the two users transactionally without granting permissions', async () => {
  const mock = createMockSql();
  const logger = mockLogger();
  const passwords = passwordBuffers();

  assert.equal(await runProvisioning({
    args: [CONFIRM_FLAG],
    env: ENV,
    sqlModule: mock.sqlModule,
    getPasswords: async () => passwords,
    logger,
  }), true);

  assert.deepEqual(
    mock.state.createStatements.map((statement) => (
      USERS.find((username) => statement.includes(`[${username}]`))
    )),
    [...USERS],
  );
  assert.equal(mock.state.createStatements.some((statement) => /\bGRANT\b/i.test(statement)), false);
  assert.equal(mock.state.queries.filter((query) => query.text === CREATE_BATCH).length, 2);
  assert.equal(
    mock.state.queries.filter((query) => query.text === CREATE_BATCH)
      .every((query) => query.inTransaction),
    true,
  );
  assert.equal(mock.state.committed, 1);
  assert.equal(mock.state.rolledBack, 0);
  assert.equal(mock.state.closed, true);
  assert.equal(passwords.reader.every((byte) => byte === 0), true);
  assert.equal(passwords.admin.every((byte) => byte === 0), true);
  assert.equal(
    logger.messages.join('\n').includes(PASSWORDS.reader)
      || logger.messages.join('\n').includes(PASSWORDS.admin),
    false,
  );
  for (const query of mock.state.queries) {
    assert.equal(query.text.includes(PASSWORDS.reader), false);
    assert.equal(query.text.includes(PASSWORDS.admin), false);
  }
});

test('existing user stops creation and rolls back before any DDL', async () => {
  const mock = createMockSql({ existingUsers: [{ name: USERS[0] }] });
  const passwords = passwordBuffers();

  await assert.rejects(
    runProvisioning({
      args: [CONFIRM_FLAG],
      env: ENV,
      sqlModule: mock.sqlModule,
      getPasswords: async () => passwords,
      logger: mockLogger(),
    }),
    /Refusing to overwrite existing database user/,
  );

  assert.equal(mock.state.createStatements.length, 0);
  assert.equal(mock.state.committed, 0);
  assert.equal(mock.state.rolledBack, 1);
  assert.equal(mock.state.closed, true);
});

test('identity mismatch rolls back before user creation', async () => {
  const mock = createMockSql({
    identity: { server_name: 'production-sql', database_name: 'blog' },
  });

  await assert.rejects(
    runProvisioning({
      args: [CONFIRM_FLAG],
      env: ENV,
      sqlModule: mock.sqlModule,
      getPasswords: async () => passwordBuffers(),
      logger: mockLogger(),
    }),
    /does not match the staging allowlist/,
  );

  assert.equal(mock.state.began, 1);
  assert.equal(mock.state.rolledBack, 1);
  assert.equal(mock.state.createStatements.length, 0);
  assert.equal(mock.state.closed, true);
});

test('rejects equal passwords before opening the database connection', async () => {
  const mock = createMockSql();
  const shared = Buffer.from(PASSWORDS.reader);
  await assert.rejects(
    runProvisioning({
      args: [CONFIRM_FLAG],
      env: ENV,
      sqlModule: mock.sqlModule,
      getPasswords: async () => ({
        reader: shared,
        admin: Buffer.from(PASSWORDS.reader),
      }),
      logger: mockLogger(),
    }),
    /must be different/,
  );
  assert.equal(mock.state.connected, false);
  assert.equal(shared.every((byte) => byte === 0), true);
});

test('second-user failure rolls back both creations without exposing SQL error text', async () => {
  const mock = createMockSql({ failCreateUsername: USERS[1] });
  const logger = mockLogger();
  const passwords = passwordBuffers();

  await assert.rejects(
    runProvisioning({
      args: [CONFIRM_FLAG],
      env: ENV,
      sqlModule: mock.sqlModule,
      getPasswords: async () => passwords,
      logger,
    }),
    (error) => {
      assert.match(
        error.safeMessage,
        /operation=create_blog_admin_runtime code=EREQUEST number=15118 state=1 class=16 lineNumber=7/,
      );
      assert.equal(error.safeMessage.includes('raw SQL error text'), false);
      assert.equal(error.safeMessage.includes('CREATE USER'), false);
      return true;
    },
  );

  assert.equal(mock.state.createStatements.length, 2);
  assert.equal(mock.state.committed, 0);
  assert.equal(mock.state.rolledBack, 1);
  assert.equal(mock.state.closed, true);
  assert.equal(passwords.reader.every((byte) => byte === 0), true);
  assert.equal(passwords.admin.every((byte) => byte === 0), true);
  assert.equal(logger.messages.join('\n').includes('unsafe detail'), false);
});

test('does not send rollback after the transaction reports an abort', async () => {
  const mock = createMockSql({
    failCreateUsername: USERS[1],
    abortOnCreateFailure: true,
  });

  await assert.rejects(
    runProvisioning({
      args: [CONFIRM_FLAG],
      env: ENV,
      sqlModule: mock.sqlModule,
      getPasswords: async () => passwordBuffers(),
      logger: mockLogger(),
    }),
    /operation=create_blog_admin_runtime code=EREQUEST number=15118 state=1 class=16 lineNumber=7/,
  );
  assert.equal(mock.state.rolledBack, 0);
  assert.equal(mock.state.closed, true);
});
