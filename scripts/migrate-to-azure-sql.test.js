'use strict';

const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const test = require('node:test');
const {
  createStagingSqlConfig,
  getMigrationTargetConfig,
} = require('./azure-sql-config');
const {
  assertFingerprintsEqual,
  assertTargetIdentity,
  calculateIdentityReseed,
  fingerprintDataset,
  normalizeTimestamp,
  withIdentityInsert,
} = require('./migration-safety');
const {
  buildColumns,
  buildInsertStatement,
  insertRows,
  logSourceNullabilityFailures,
  main,
  querySourceRows,
  setPostsIdentityInsert,
  validateSourceNullability,
} = require('./migrate-to-azure-sql');
const {
  buildIdentityProbeBatch,
  createProbeConfig,
  runIdentityInsertTest,
} = require('./azure-sql-identity-integration');

test('staging SQL credentials use structured config with encryption enabled', () => {
  assert.deepEqual(
    createStagingSqlConfig({
      AZURE_SQL_SERVER: 'sql.example.database.windows.net',
      AZURE_SQL_STAGING_DATABASE: 'blog-staging',
      AZURE_SQL_USERNAME: 'blogadmin',
      AZURE_SQL_PASSWORD: 'mock-password',
    }),
    {
      server: 'sql.example.database.windows.net',
      database: 'blog-staging',
      user: 'blogadmin',
      password: 'mock-password',
      options: {
        encrypt: true,
        trustServerCertificate: false,
      },
    },
  );
});

test('migration target uses legacy connection string only when structured credentials are absent', () => {
  const legacyConnectionString = 'mock-legacy-connection-string';
  assert.equal(
    getMigrationTargetConfig({
      AZURE_SQL_CONNECTION_STRING: legacyConnectionString,
    }),
    legacyConnectionString,
  );
  assert.throws(
    () => getMigrationTargetConfig({
      AZURE_SQL_CONNECTION_STRING: legacyConnectionString,
      AZURE_SQL_USERNAME: 'blogadmin',
    }),
    /Missing required environment variable: AZURE_SQL_SERVER/,
  );
});

test('migration target prefers structured credentials when they are configured', () => {
  const config = getMigrationTargetConfig({
    AZURE_SQL_SERVER: 'sql.example.database.windows.net',
    AZURE_SQL_STAGING_DATABASE: 'blog-staging',
    AZURE_SQL_USERNAME: 'blogadmin',
    AZURE_SQL_PASSWORD: 'mock-password',
    AZURE_SQL_CONNECTION_STRING: 'mock-legacy-connection-string',
  });
  assert.equal(config.server, 'sql.example.database.windows.net');
  assert.equal(config.database, 'blog-staging');
  assert.equal(config.user, 'blogadmin');
  assert.equal(config.password, 'mock-password');
  assert.equal(config.options.encrypt, true);
  assert.equal(config.options.trustServerCertificate, false);
});

function mockDataset() {
  return {
    posts: [{
      id: '9007199254740993',
      title_vi: 'Tiếng Việt',
      slug: 'bài-viết',
      excerpt_en: null,
      content_en: 'Unicode ☕',
      category: null,
      date_publish: '2026-12-09',
      published: true,
      created_at: '2026-12-09 07:24:40.123456',
      lang: 'both',
      title_en: 'Title',
      excerpt_vi: 'Tóm tắt',
      content_vi: null,
      date_update: null,
    }],
    daily_metrics: [{
      date: '2026-12-09',
      steps_xiaomi: 1.25,
      distance_km: null,
      hr_avg: 70,
      hr_min: 60,
      hr_max: 90,
      resting_hr: null,
      spo2_avg: 98.5,
      stress_avg: null,
      calories: 12,
      sleep_sessions: 1,
      sleep_total_hours: 7.5,
      longest_sleep_hours: null,
      steps_iphone: 2,
      steps_final: 2,
      steps_source: 'phone',
    }],
    individuals: [{
      id: 'người-01',
      full_name: 'Nguyễn Ánh',
      given_name: 'Ánh',
      surname: 'Nguyễn',
      sex: null,
      birth_year: '1980',
      birth_place: null,
      death_year: null,
      death_place: null,
      photo_url: null,
      family_child: null,
      created_at: null,
    }],
    families: [{
      id: 'family-01',
      husband_id: 'người-01',
      wife_id: null,
      children_is_null: false,
      created_at: '2026-12-09 07:24:40',
    }],
    family_children: [
      { family_id: 'family-01', ordinal: 1, child_value: 'người-con' },
      { family_id: 'family-01', ordinal: 2, child_value: null },
    ],
  };
}

function createIdentityInsertSql(statements, requests, insertError) {
  class MockRequest {
    constructor(parent) {
      this.parent = parent;
      this.parameters = {};
      requests.push(this);
    }

    input(name, type, value) {
      this.parameters[name] = { type, value };
    }

    async query(text) {
      statements.push(text);
      if (insertError && text.includes('INSERT INTO blog.posts')) {
        throw insertError;
      }
      return { recordset: [] };
    }
  }
  const type = (name) => (size) => ({ name, size });
  return {
    MAX: -1,
    NVarChar: type('NVarChar'),
    VarChar: type('VarChar'),
    Int: { name: 'Int' },
    Bit: { name: 'Bit' },
    Float: { name: 'Float' },
    Request: MockRequest,
  };
}

test('source table reads are sequential on the repeatable-read client', async () => {
  let activeQueries = 0;
  let maximumActiveQueries = 0;
  const queriedTables = [];
  const source = {
    async query(text) {
      activeQueries += 1;
      maximumActiveQueries = Math.max(maximumActiveQueries, activeQueries);
      if (text.includes('FROM public.posts')) queriedTables.push('posts');
      else if (text.includes('FROM public.daily_metrics')) queriedTables.push('daily_metrics');
      else if (text.includes('FROM public.individuals')) queriedTables.push('individuals');
      else if (text.includes('FROM public.families AS f')) queriedTables.push('family_children');
      else if (text.includes('FROM public.families')) queriedTables.push('families');
      await new Promise((resolve) => setImmediate(resolve));
      activeQueries -= 1;
      return { rows: [] };
    },
  };

  const result = await querySourceRows(source);
  assert.equal(maximumActiveQueries, 1);
  assert.deepEqual(queriedTables, [
    'posts',
    'daily_metrics',
    'individuals',
    'families',
    'family_children',
  ]);
  assert.deepEqual(result, {
    posts: [],
    daily_metrics: [],
    individuals: [],
    families: [],
    family_children: [],
  });
});

test('IDENTITY_INSERT and posts INSERT share one transaction-bound query in order', async () => {
  const statements = [];
  const requests = [];
  const transaction = { session: { id: 'mock-session' } };
  const sql = createIdentityInsertSql(statements, requests);
  const rows = mockDataset().posts;
  const stateChanges = [];

  await insertRows(
    transaction,
    sql,
    'blog.posts',
    buildColumns(sql).posts,
    rows,
    {
      identityInsert: true,
      onIdentityInsertStateChange: (enabled) => stateChanges.push(enabled),
    },
  );

  assert.equal(statements.length, 1);
  const statement = statements[0];
  const identityOnPosition = statement.indexOf('SET IDENTITY_INSERT blog.posts ON;');
  const insertPosition = statement.indexOf('INSERT INTO blog.posts');
  const identityOffPosition = statement.indexOf('SET IDENTITY_INSERT blog.posts OFF;');
  assert.ok(identityOnPosition >= 0);
  assert.ok(identityOnPosition < insertPosition);
  assert.ok(insertPosition < identityOffPosition);
  assert.ok(requests.every((request) => request.parent === transaction));
  assert.equal(requests[0].parent.session.id, 'mock-session');
  assert.equal(requests[0].parameters.p0.value, rows[0].id);
  assert.match(statement, /\[id\]/);
  assert.deepEqual(stateChanges, [true, false]);
});

test('isolated identity probe reuses the migration batch and rejects non-staging targets', () => {
  const batch = buildIdentityProbeBatch();
  const createPosition = batch.indexOf('CREATE TABLE #migration_identity_insert_probe');
  const onPosition = batch.indexOf('SET IDENTITY_INSERT #migration_identity_insert_probe ON;');
  const insertPosition = batch.indexOf('INSERT INTO #migration_identity_insert_probe');
  const offPosition = batch.indexOf('SET IDENTITY_INSERT #migration_identity_insert_probe OFF;');
  const offCheckPosition = batch.indexOf('IF ERROR_NUMBER() = 544');
  assert.ok(createPosition >= 0);
  assert.ok(createPosition < onPosition);
  assert.ok(onPosition >= 0);
  assert.ok(onPosition < insertPosition);
  assert.ok(insertPosition < offPosition);
  assert.ok(offPosition < offCheckPosition);
  assert.match(batch, /BEGIN TRY[\s\S]*INSERT INTO #migration_identity_insert_probe \(id, payload\)[\s\S]*END TRY/);
  assert.match(batch, /CONVERT\(bigint, @id\)/);
  assert.match(batch, /@@SPID/);
  assert.match(batch, /@identity_insert_off_verified/);
  assert.doesNotMatch(batch, /blog\.posts|daily_metrics|genealogy\./);
  assert.equal((batch.match(/CREATE TABLE #migration_identity_insert_probe/g) || []).length, 1);
  assert.equal(
    buildInsertStatement('#probe', '[id]', '(@id)', false),
    'INSERT INTO #probe ([id]) VALUES (@id);',
  );

  const config = createProbeConfig({
    AZURE_SQL_TARGET_KIND: 'staging',
    AZURE_SQL_STAGING_SERVER: 'sql-myblog-18091996',
    AZURE_SQL_STAGING_DATABASE: 'blog-staging',
    AZURE_SQL_SERVER: 'sql-myblog-18091996.database.windows.net',
    AZURE_SQL_USERNAME: 'mock-user',
    AZURE_SQL_PASSWORD: 'mock-password',
  });
  assert.equal(config.database, 'blog-staging');
  assert.equal(config.connectionTimeout, 120000);
  assert.equal(config.options.encrypt, true);
  assert.equal(config.options.trustServerCertificate, false);
  assert.throws(
    () => createProbeConfig({
      AZURE_SQL_TARGET_KIND: 'production',
      AZURE_SQL_STAGING_SERVER: 'sql-myblog-18091996',
      AZURE_SQL_STAGING_DATABASE: 'blog-staging',
      AZURE_SQL_SERVER: 'sql-myblog-18091996.database.windows.net',
      AZURE_SQL_USERNAME: 'mock-user',
      AZURE_SQL_PASSWORD: 'mock-password',
    }),
    /restricted to the approved staging target/,
  );
});

test('aborted isolated identity probe skips SQL cleanup and preserves SQL diagnostics', async () => {
  const calls = [];
  let rollbackCount = 0;
  let closeCount = 0;
  const expectedError = Object.assign(new Error('mock SQL failure'), {
    code: 'EREQUEST',
    number: 1088,
    state: 11,
    class: 16,
    lineNumber: 1,
  });

  class MockRequest {
    constructor(parent) {
      this.parent = parent;
      this.parameters = {};
    }

    input(name, _type, value) {
      this.parameters[name] = value;
      return this;
    }

    async query(statement) {
      calls.push({ parent: this.parent, statement, parameters: this.parameters });
      if (this.parent.kind === 'pool') {
        return {
          recordset: [{
            database_name: 'blog-staging',
            server_name: 'sql-myblog-18091996',
          }],
        };
      }
      if (!statement.includes('CREATE TABLE #migration_identity_insert_probe')) {
        return { recordset: [{ session_id: '42' }] };
      }
      this.parent.emit('rollback', true);
      throw expectedError;
    }
  }

  class MockPool {
    constructor() {
      this.kind = 'pool';
    }

    async connect() {}

    request() {
      return new MockRequest(this);
    }

    async close() {
      closeCount += 1;
    }
  }

  class MockTransaction extends EventEmitter {
    constructor() {
      super();
      this.kind = 'transaction';
    }

    async begin() {}

    async rollback() {
      rollbackCount += 1;
    }
  }

  const mockSql = {
    ConnectionPool: MockPool,
    Transaction: MockTransaction,
    Request: MockRequest,
    ISOLATION_LEVEL: { SERIALIZABLE: 4 },
    VarChar: () => 'varchar',
    NVarChar: () => 'nvarchar',
  };
  const env = {
    AZURE_SQL_TARGET_KIND: 'staging',
    AZURE_SQL_STAGING_SERVER: 'sql-myblog-18091996',
    AZURE_SQL_STAGING_DATABASE: 'blog-staging',
    AZURE_SQL_SERVER: 'sql-myblog-18091996.database.windows.net',
    AZURE_SQL_USERNAME: 'mock-user',
    AZURE_SQL_PASSWORD: 'mock-password',
  };
  const diagnostics = [];
  const originalError = console.error;
  console.error = (message) => diagnostics.push(message);

  try {
    await assert.rejects(
      runIdentityInsertTest(mockSql, env),
      (error) => error === expectedError,
    );
  } finally {
    console.error = originalError;
  }

  const identityBatchCalls = calls.filter(({ statement }) => (
    statement.includes('SET IDENTITY_INSERT #migration_identity_insert_probe ON;')
  ));
  assert.equal(identityBatchCalls.length, 1);
  assert.match(identityBatchCalls[0].statement, /^CREATE TABLE #migration_identity_insert_probe/);
  assert.equal(identityBatchCalls[0].parameters.id, '9007199254740993');
  assert.equal(rollbackCount, 0);
  assert.equal(closeCount, 1);
  assert.equal(
    calls.filter(({ statement }) => (
      statement.trim() === 'SET IDENTITY_INSERT #migration_identity_insert_probe OFF;'
    )).length,
    0,
  );
  assert.match(diagnostics.join('\n'), /operation=identity_insert_batch/);
  assert.match(diagnostics.join('\n'), /number=1088 state=11 class=16 lineNumber=1/);
});

test('failed identity insert gets transaction-bound OFF cleanup before rollback', async () => {
  const statements = [];
  const requests = [];
  const transaction = { session: { id: 'mock-session' } };
  const expectedError = Object.assign(new Error('mock insert error'), {
    code: 'EREQUEST',
  });
  const sql = createIdentityInsertSql(statements, requests, expectedError);
  const stateChanges = [];
  const diagnostics = [];
  const originalError = console.error;
  console.error = (message) => diagnostics.push(message);

  try {
    await assert.rejects(
      insertRows(
        transaction,
        sql,
        'blog.posts',
        buildColumns(sql).posts,
        mockDataset().posts,
        {
          identityInsert: true,
          onIdentityInsertStateChange: (enabled) => stateChanges.push(enabled),
        },
      ),
      (error) => error === expectedError,
    );
    assert.deepEqual(stateChanges, [true]);
    await setPostsIdentityInsert(transaction, sql, false);
    stateChanges.push(false);
  } finally {
    console.error = originalError;
  }

  assert.equal(statements.length, 2);
  assert.match(statements[0], /IDENTITY_INSERT blog\.posts ON/);
  assert.match(statements[0], /INSERT INTO blog\.posts/);
  assert.match(statements[0], /IDENTITY_INSERT blog\.posts OFF/);
  assert.match(statements[1], /^SET IDENTITY_INSERT blog\.posts OFF$/);
  assert.ok(requests.every((request) => request.parent === transaction));
  assert.deepEqual(stateChanges, [true, false]);
  assert.match(
    diagnostics.join('\n'),
    /operation=IDENTITY_INSERT_AND_INSERT targetTable=blog\.posts batchRange=1-1/,
  );
});

test('required target columns report aggregate null counts without row values', () => {
  assert.doesNotThrow(() => validateSourceNullability(mockDataset()));

  const data = mockDataset();
  data.posts[0].id = null;
  data.posts[0].title_vi = null;
  data.posts[0].slug = null;
  data.posts[0].lang = null;
  data.posts[0].title_en = null;
  data.posts.push({ ...data.posts[0], excerpt_vi: null });
  data.daily_metrics[0].date = null;
  data.individuals[0].id = null;
  data.families[0].id = null;
  data.family_children[0].family_id = null;
  data.family_children[1].ordinal = null;

  assert.throws(
    () => validateSourceNullability(data),
    (error) => {
      assert.equal(error.code, 'ESOURCE_NULLABILITY');
      assert.deepEqual(error.nullabilityFailures, [
        { table: 'posts', column: 'id', count: 2 },
        { table: 'posts', column: 'title_vi', count: 2 },
        { table: 'posts', column: 'slug', count: 2 },
        { table: 'posts', column: 'lang', count: 2 },
        { table: 'posts', column: 'title_en', count: 2 },
        { table: 'posts', column: 'excerpt_vi', count: 1 },
        { table: 'daily_metrics', column: 'date', count: 1 },
        { table: 'individuals', column: 'id', count: 1 },
        { table: 'families', column: 'id', count: 1 },
        { table: 'family_children', column: 'family_id', count: 1 },
        { table: 'family_children', column: 'ordinal', count: 1 },
      ]);
      assert.doesNotMatch(error.message, /Tiếng Việt|secret-row-content/);
      return true;
    },
  );
});

test('nullability diagnostics print only table, column, and aggregate counts', () => {
  const data = mockDataset();
  data.posts[0].title_en = null;
  data.posts[0].content_en = 'row-content-must-not-be-logged';
  let validationError;
  try {
    validateSourceNullability(data);
  } catch (error) {
    validationError = error;
  }
  assert.ok(validationError);

  const diagnostics = [];
  const originalError = console.error;
  console.error = (message) => diagnostics.push(message);
  try {
    logSourceNullabilityFailures(validationError);
  } finally {
    console.error = originalError;
  }

  assert.deepEqual(diagnostics, [
    'Source nullability failure: table=posts column=title_en nullCount=1.',
  ]);
  assert.doesNotMatch(diagnostics.join('\n'), /row-content-must-not-be-logged/);
});

test('dataset fingerprints are order-independent and detect row-value changes', () => {
  const original = mockDataset();
  const reordered = structuredClone(original);
  reordered.family_children.reverse();
  reordered.posts.reverse();
  assert.deepEqual(fingerprintDataset(reordered), fingerprintDataset(original));

  const changed = structuredClone(original);
  changed.posts[0].title_vi = 'Khác';
  assert.throws(
    () => assertFingerprintsEqual(
      fingerprintDataset(original),
      fingerprintDataset(changed),
      'mock snapshot',
    ),
    /data fingerprint mismatch: posts/,
  );
});

test('fingerprints preserve bigint precision, NULL, Unicode, dates, and float changes', () => {
  const baseline = fingerprintDataset(mockDataset());
  for (const mutate of [
    (data) => { data.posts[0].id = '9007199254740992'; },
    (data) => { data.posts[0].excerpt_en = ''; },
    (data) => { data.posts[0].title_vi = 'Tieng Viet'; },
    (data) => { data.posts[0].date_publish = '2026-12-08'; },
    (data) => { data.daily_metrics[0].steps_xiaomi = 1.5; },
    (data) => { data.families[0].husband_id = 'missing-person'; },
    (data) => {
      [data.family_children[0].ordinal, data.family_children[1].ordinal] = [
        data.family_children[1].ordinal,
        data.family_children[0].ordinal,
      ];
    },
  ]) {
    const changed = mockDataset();
    mutate(changed);
    assert.throws(
      () => assertFingerprintsEqual(baseline, fingerprintDataset(changed), 'mock'),
      /data fingerprint mismatch/,
    );
  }
});

test('fingerprint covers all 20 child elements and binds values to ordinals', () => {
  const data = mockDataset();
  data.family_children = Array.from({ length: 20 }, (_, index) => ({
    family_id: 'family-01',
    ordinal: index + 1,
    child_value: index === 6 ? null : `child-${index + 1}`,
  }));
  const baseline = fingerprintDataset(data);
  assert.equal(baseline.family_children.count, 20);

  const reordered = structuredClone(data);
  [reordered.family_children[0].child_value, reordered.family_children[1].child_value] = [
    reordered.family_children[1].child_value,
    reordered.family_children[0].child_value,
  ];
  assert.throws(
    () => assertFingerprintsEqual(baseline, fingerprintDataset(reordered), 'mock'),
    /data fingerprint mismatch: family_children/,
  );
});

test('datetime2 normalization retains six fractional digits without timezone conversion', () => {
  assert.equal(
    normalizeTimestamp('2026-12-09T07:24:40.1234'),
    '2026-12-09 07:24:40.123400',
  );
  assert.equal(
    normalizeTimestamp('2026-12-09 07:24:40'),
    '2026-12-09 07:24:40.000000',
  );
  assert.equal(
    normalizeTimestamp('2026-12-09 07:24:40.1234560'),
    '2026-12-09 07:24:40.123456',
  );
  assert.throws(
    () => normalizeTimestamp('2026-12-09 07:24:40.1234567'),
    /exceeds datetime2/,
  );
  assert.throws(() => normalizeTimestamp('2026-12-09T07:24:40Z'), /timezone-free/);
});

test('identity reseed uses exact bigint arithmetic and cannot collide with source IDs', () => {
  assert.deepEqual(
    calculateIdentityReseed(
      { increment_by: '1', max_value: '9223372036854775807' },
      { last_value: '4', is_called: true },
      ['9007199254740993', '9007199254740994'],
    ),
    {
      nextValue: '9007199254740995',
      reseedValue: '9007199254740994',
    },
  );
  assert.throws(
    () => calculateIdentityReseed(
      { increment_by: '1', max_value: '9223372036854775807' },
      { last_value: '9223372036854775807', is_called: true },
      ['9223372036854775807'],
    ),
    /No safe next/,
  );
});

test('IDENTITY_INSERT is turned off after an insert failure', async () => {
  const transitions = [];
  const expectedError = new Error('mock insert failure');
  await assert.rejects(
    withIdentityInsert(
      async (enabled) => transitions.push(enabled),
      async () => { throw expectedError; },
    ),
    (error) => error === expectedError,
  );
  assert.deepEqual(transitions, [true, false]);
});

test('IDENTITY_INSERT reports both insert and OFF cleanup failures', async () => {
  const insertError = new Error('insert failure');
  const cleanupError = new Error('cleanup failure');
  let offAttempts = 0;

  await assert.rejects(
    withIdentityInsert(
      async (enabled) => {
        if (!enabled) {
          offAttempts += 1;
          throw cleanupError;
        }
      },
      async () => { throw insertError; },
    ),
    (error) => {
      assert.ok(error instanceof AggregateError);
      assert.deepEqual(error.errors, [insertError, cleanupError]);
      return true;
    },
  );
  assert.equal(offAttempts, 1);
});

test('mock mssql parameters preserve bigint text, Unicode, NULL, date, timestamp, and float inputs', async () => {
  const requests = [];
  class MockRequest {
    constructor() {
      this.parameters = [];
      requests.push(this);
    }

    input(name, type, value) {
      this.parameters.push({ name, type, value });
    }

    async query(text) {
      this.queryText = text;
      return { recordset: [] };
    }
  }
  const type = (name) => (size) => ({ name, size });
  const mockSql = {
    MAX: -1,
    NVarChar: type('NVarChar'),
    VarChar: type('VarChar'),
    Int: { name: 'Int' },
    Bit: { name: 'Bit' },
    Float: { name: 'Float' },
    Request: MockRequest,
  };
  const columns = buildColumns(mockSql);
  const sample = mockDataset();

  await insertRows({}, mockSql, 'blog.posts', columns.posts, sample.posts);
  const postRequest = requests[0];
  assert.equal(postRequest.parameters[0].value, '9007199254740993');
  assert.equal(postRequest.parameters[0].type.name, 'VarChar');
  assert.equal(postRequest.parameters[0].type.size, 20);
  assert.match(postRequest.queryText, /CONVERT\(bigint, @p0\)/);
  assert.equal(postRequest.parameters[1].value, 'Tiếng Việt');
  assert.equal(postRequest.parameters[3].value, null);
  assert.equal(postRequest.parameters[6].value, '2026-12-09');
  assert.equal(postRequest.parameters[8].value, '2026-12-09 07:24:40.123456');
  assert.match(postRequest.queryText, /CONVERT\(date, @p6, 23\)/);
  assert.match(postRequest.queryText, /CONVERT\(datetime2\(6\), @p8, 121\)/);

  await insertRows(
    {},
    mockSql,
    'health.daily_metrics',
    columns.daily_metrics,
    sample.daily_metrics,
  );
  const metricRequest = requests[1];
  assert.equal(metricRequest.parameters[1].value, 1.25);
  assert.equal(metricRequest.parameters[1].type.name, 'Float');
  assert.equal(metricRequest.parameters[2].value, null);
});

test('insert failures log SQL metadata and batch context but no row values', async () => {
  const requests = [];
  const expectedError = Object.assign(
    new Error('Sensitive row value must not be logged'),
    {
      code: 'EREQUEST',
      number: 2628,
      state: 1,
      class: 16,
      lineNumber: 8,
    },
  );
  class MockRequest {
    constructor() {
      requests.push(this);
    }

    input() {}

    async query() {
      throw expectedError;
    }
  }
  const type = (name) => (size) => ({ name, size });
  const mockSql = {
    MAX: -1,
    NVarChar: type('NVarChar'),
    VarChar: type('VarChar'),
    Int: { name: 'Int' },
    Bit: { name: 'Bit' },
    Float: { name: 'Float' },
    Request: MockRequest,
  };
  const diagnostics = [];
  const originalError = console.error;
  console.error = (message) => diagnostics.push(message);

  try {
    await assert.rejects(
      insertRows(
        {},
        mockSql,
        'blog.posts',
        buildColumns(mockSql).posts,
        [mockDataset().posts[0]],
      ),
      (error) => error === expectedError,
    );
  } finally {
    console.error = originalError;
  }

  assert.equal(requests.length, 1);
  const output = diagnostics.join('\n');
  assert.match(output, /operation=INSERT/);
  assert.match(output, /targetTable=blog\.posts/);
  assert.match(output, /batchRange=1-1/);
  assert.match(output, /code=EREQUEST/);
  assert.match(output, /number=2628/);
  assert.match(output, /state=1/);
  assert.match(output, /class=16/);
  assert.match(output, /lineNumber=8/);
  assert.doesNotMatch(output, /Sensitive row value|Tiếng Việt|Unicode/);
});

test('target allowlist rejects server or database mismatches', () => {
  assert.doesNotThrow(() => assertTargetIdentity(
    { server: 'blog-staging.database.windows.net.', database: 'blogstaging' },
    { server: 'BLOG-STAGING.database.windows.net', database: 'blogstaging' },
  ));
  assert.throws(
    () => assertTargetIdentity(
      { server: 'blog-production.database.windows.net', database: 'blogstaging' },
      { server: 'blog-staging.database.windows.net', database: 'blogstaging' },
    ),
    /does not match staging allowlist/,
  );
});

test('database modes fail closed before loading drivers without explicit approvals', async () => {
  await assert.rejects(
    main(['--execute']),
    /Operation requires --confirm-source-read/,
  );
  await assert.rejects(
    main(['--verify-before-cutover']),
    /Operation requires --confirm-source-read/,
  );
});
