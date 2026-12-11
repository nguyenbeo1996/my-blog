'use strict';

const { createHash, randomUUID } = require('node:crypto');
const fs = require('node:fs/promises');
const path = require('node:path');
const dotenv = require('dotenv');
const { getMigrationTargetConfig } = require('./azure-sql-config');
const {
  DATA_COLUMNS,
  assertFingerprintsEqual,
  assertTargetIdentity,
  calculateIdentityReseed,
  fingerprintDataset,
} = require('./migration-safety');

const MANIFEST_VERSION = 1;
const REPOSITORY_ROOT = path.resolve(__dirname, '..');
const EXPECTED_COUNTS = Object.freeze({
  posts: 4,
  daily_metrics: 2455,
  individuals: 29,
  families: 8,
  family_children: 20,
});
const EXPECTED_SOURCE_COLUMNS = Object.freeze({
  posts: [
    'id', 'title_vi', 'slug', 'excerpt_en', 'content_en', 'category',
    'date_publish', 'published', 'created_at', 'lang', 'title_en',
    'excerpt_vi', 'content_vi', 'date_update',
  ],
  daily_metrics: [
    'date', 'steps_xiaomi', 'distance_km', 'hr_avg', 'hr_min', 'hr_max',
    'resting_hr', 'spo2_avg', 'stress_avg', 'calories', 'sleep_sessions',
    'sleep_total_hours', 'longest_sleep_hours', 'steps_iphone', 'steps_final',
    'steps_source',
  ],
  individuals: [
    'id', 'full_name', 'given_name', 'surname', 'sex', 'birth_year',
    'birth_place', 'death_year', 'death_place', 'photo_url', 'family_child',
    'created_at',
  ],
  families: ['id', 'husband_id', 'wife_id', 'children', 'created_at'],
});
const EXPECTED_SOURCE_TYPES = Object.freeze({
  posts: {
    ...Object.fromEntries(
      ['title_vi', 'slug', 'excerpt_en', 'content_en', 'category', 'lang',
        'title_en', 'excerpt_vi', 'content_vi'].map((name) => [name, 'text']),
    ),
    id: 'bigint',
    date_publish: 'date',
    published: 'boolean',
    created_at: 'timestamp without time zone',
    date_update: 'date',
  },
  daily_metrics: {
    ...Object.fromEntries(
      ['steps_xiaomi', 'distance_km', 'hr_avg', 'hr_min', 'hr_max',
        'resting_hr', 'spo2_avg', 'stress_avg', 'calories', 'sleep_sessions',
        'sleep_total_hours', 'longest_sleep_hours', 'steps_iphone',
        'steps_final'].map((name) => [name, 'double precision']),
    ),
    date: 'date',
    steps_source: 'text',
  },
  individuals: {
    ...Object.fromEntries(
      ['id', 'full_name', 'given_name', 'surname', 'sex', 'birth_year',
        'birth_place', 'death_year', 'death_place', 'photo_url',
        'family_child'].map((name) => [name, 'text']),
    ),
    created_at: 'timestamp without time zone',
  },
  families: {
    id: 'text',
    husband_id: 'text',
    wife_id: 'text',
    children: 'ARRAY',
    created_at: 'timestamp without time zone',
  },
});
const REQUIRED_SOURCE_COLUMNS = Object.freeze({
  posts: ['id', 'title_vi', 'slug', 'lang', 'title_en', 'excerpt_vi'],
  daily_metrics: ['date'],
  individuals: ['id'],
  families: ['id'],
  family_children: ['family_id', 'ordinal'],
});
const loggedSqlFailures = new WeakSet();

function printPlan() {
  console.log('Plan only. No database connection was opened.');
  console.log('Source: public.posts, daily_metrics, individuals, families.');
  console.log('Target: existing empty Azure SQL staging database.');
  console.log('Expected rows:', JSON.stringify(EXPECTED_COUNTS));
  console.log('Migration and cutover verification are separate, explicitly gated operations.');
}

function requiredEnv(name) {
  const value = process.env[name];
  if (!value) {
    throw new Error(`Missing required environment variable: ${name}`);
  }
  return value;
}

function assertEqual(label, actual, expected) {
  if (String(actual) !== String(expected)) {
    throw new Error(`${label} mismatch`);
  }
}

function assertLength(label, value, maxLength) {
  if (value !== null && value !== undefined && value.length > maxLength) {
    throw new Error(`${label} exceeds the approved target length`);
  }
}

function buildColumns(sql) {
  const text = (name, get, length = sql.MAX) => ({
    name,
    type: sql.NVarChar(length),
    get,
  });
  const integer = (name, get) => ({ name, type: sql.Int, get });
  const bigInt = (name, get) => ({
    name,
    type: sql.VarChar(20),
    get,
    render: (parameter) => `CONVERT(bigint, ${parameter})`,
  });
  const bit = (name, get) => ({ name, type: sql.Bit, get });
  const float = (name, get) => ({ name, type: sql.Float, get });
  const date = (name, get) => ({
    name,
    type: sql.VarChar(10),
    get,
    render: (parameter) => `CONVERT(date, ${parameter}, 23)`,
  });
  const timestamp = (name, get) => ({
    name,
    type: sql.VarChar(32),
    get,
    render: (parameter) => `CONVERT(datetime2(6), ${parameter}, 121)`,
  });

  return {
    posts: [
      bigInt('id', (row) => row.id),
      text('title_vi', (row) => row.title_vi),
      text('slug', (row) => row.slug, 100),
      text('excerpt_en', (row) => row.excerpt_en),
      text('content_en', (row) => row.content_en),
      text('category', (row) => row.category),
      date('date_publish', (row) => row.date_publish),
      bit('published', (row) => row.published),
      timestamp('created_at', (row) => row.created_at),
      text('lang', (row) => row.lang),
      text('title_en', (row) => row.title_en),
      text('excerpt_vi', (row) => row.excerpt_vi),
      text('content_vi', (row) => row.content_vi),
      date('date_update', (row) => row.date_update),
    ],
    daily_metrics: [
      date('date', (row) => row.date),
      ...[
        'steps_xiaomi',
        'distance_km',
        'hr_avg',
        'hr_min',
        'hr_max',
        'resting_hr',
        'spo2_avg',
        'stress_avg',
        'calories',
        'sleep_sessions',
        'sleep_total_hours',
        'longest_sleep_hours',
        'steps_iphone',
        'steps_final',
      ].map((name) => float(name, (row) => row[name])),
      text('steps_source', (row) => row.steps_source),
    ],
    individuals: [
      text('id', (row) => row.id, 50),
      ...[
        'full_name',
        'given_name',
        'surname',
        'sex',
        'birth_year',
        'birth_place',
        'death_year',
        'death_place',
        'photo_url',
        'family_child',
      ].map((name) => text(name, (row) => row[name])),
      timestamp('created_at', (row) => row.created_at),
    ],
    families: [
      text('id', (row) => row.id, 50),
      text('husband_id', (row) => row.husband_id, 50),
      text('wife_id', (row) => row.wife_id, 50),
      bit('children_was_null', () => false),
      timestamp('created_at', (row) => row.created_at),
    ],
    family_children: [
      text('family_id', (row) => row.family_id, 50),
      integer('ordinal', (row) => row.ordinal),
      text('child_value', (row) => row.child_value),
    ],
  };
}

function diagnosticToken(value) {
  const token = String(value ?? '');
  return /^[A-Za-z0-9_-]{1,40}$/.test(token) ? token : 'unknown';
}

function diagnosticContextToken(value) {
  const token = String(value ?? '')
    .replace(/[^A-Za-z0-9_.-]/g, '_')
    .slice(0, 100);
  return token || 'unknown';
}

function collectErrorNodes(error, nodes = [], visited = new Set()) {
  if (!error || (typeof error !== 'object' && typeof error !== 'function')
    || visited.has(error)) {
    return nodes;
  }
  visited.add(error);
  nodes.push(error);
  collectErrorNodes(error.originalError, nodes, visited);
  collectErrorNodes(error.info, nodes, visited);
  if (Array.isArray(error.errors)) {
    for (const nestedError of error.errors) {
      collectErrorNodes(nestedError, nodes, visited);
    }
  }
  return nodes;
}

function wasSqlFailureLogged(error) {
  return collectErrorNodes(error).some((node) => loggedSqlFailures.has(node));
}

function logSqlFailure(error, { operation, targetTable = 'none', batchRange = 'none' }) {
  const nodes = collectErrorNodes(error);
  const field = (name) => {
    const node = nodes.find((candidate) => candidate[name] !== undefined
      && candidate[name] !== null);
    return diagnosticToken(node?.[name]);
  };
  console.error(
    `Azure SQL failure: operation=${diagnosticContextToken(operation)}`
    + ` targetTable=${diagnosticContextToken(targetTable)}`
    + ` batchRange=${/^\d+-\d+$/.test(batchRange) ? batchRange : 'none'}`
    + ` code=${field('code')}`
    + ` number=${field('number')}`
    + ` state=${field('state')}`
    + ` class=${field('class')}`
    + ` lineNumber=${field('lineNumber')}.`,
  );
  for (const node of nodes) {
    loggedSqlFailures.add(node);
  }
}

function buildInsertStatement(table, columnNames, values, identityInsert = false) {
  const insertStatement = `INSERT INTO ${table} (${columnNames}) VALUES ${values};`;
  if (!identityInsert) {
    return insertStatement;
  }
  // Keep the session-scoped setting with the explicit-ID insert.
  return `SET IDENTITY_INSERT ${table} ON;\n${insertStatement}\nSET IDENTITY_INSERT ${table} OFF;`;
}

async function insertRows(
  transaction,
  sql,
  table,
  columns,
  rows,
  { identityInsert = false, onIdentityInsertStateChange = () => {} } = {},
) {
  const maxParameters = 1800;
  const batchSize = Math.max(1, Math.floor(maxParameters / columns.length));
  const columnNames = columns.map((column) => `[${column.name}]`).join(', ');

  for (let offset = 0; offset < rows.length; offset += batchSize) {
    const batch = rows.slice(offset, offset + batchSize);
    try {
      const request = new sql.Request(transaction);
      let parameterIndex = 0;
      const values = batch.map((row) => {
        const parameters = columns.map((column) => {
          const parameter = `p${parameterIndex++}`;
          request.input(parameter, column.type, column.get(row));
          return column.render ? column.render(`@${parameter}`) : `@${parameter}`;
        });
        return `(${parameters.join(', ')})`;
      });
      const statement = buildInsertStatement(
        table,
        columnNames,
        values.join(', '),
        identityInsert,
      );
      if (identityInsert) {
        onIdentityInsertStateChange(true);
      }
      await request.query(
        statement,
      );
      if (identityInsert) {
        onIdentityInsertStateChange(false);
      }
    } catch (error) {
      logSqlFailure(error, {
        operation: identityInsert ? 'IDENTITY_INSERT_AND_INSERT' : 'INSERT',
        targetTable: table,
        batchRange: `${offset + 1}-${offset + batch.length}`,
      });
      throw error;
    }
  }
}

async function setPostsIdentityInsert(transaction, sql, enabled) {
  const operation = `SET_IDENTITY_INSERT_${enabled ? 'ON' : 'OFF'}`;
  try {
    await new sql.Request(transaction).query(
      `SET IDENTITY_INSERT blog.posts ${enabled ? 'ON' : 'OFF'}`,
    );
  } catch (error) {
    logSqlFailure(error, {
      operation,
      targetTable: 'blog.posts',
    });
    throw error;
  }
}

async function querySourceRows(source) {
  const posts = await source.query(`
    SELECT id, title_vi, slug, excerpt_en, content_en, category,
           date_publish::text AS date_publish, published,
           created_at::text AS created_at, lang, title_en, excerpt_vi,
           content_vi, date_update::text AS date_update
    FROM public.posts
    ORDER BY id
  `);
  const dailyMetrics = await source.query(`
    SELECT date::text AS date, steps_xiaomi, distance_km, hr_avg, hr_min,
           hr_max, resting_hr, spo2_avg, stress_avg, calories,
           sleep_sessions, sleep_total_hours, longest_sleep_hours,
           steps_iphone, steps_final, steps_source
    FROM public.daily_metrics
    ORDER BY date
  `);
  const individuals = await source.query(`
    SELECT id, full_name, given_name, surname, sex, birth_year,
           birth_place, death_year, death_place, photo_url, family_child,
           created_at::text AS created_at
    FROM public.individuals
    ORDER BY id
  `);
  const families = await source.query(`
    SELECT id, husband_id, wife_id,
           children IS NULL AS children_is_null,
           created_at::text AS created_at
    FROM public.families
    ORDER BY id
  `);
  const familyChildren = await source.query(`
    SELECT f.id AS family_id, child.ordinality::integer AS ordinal,
           child.child_value
    FROM public.families AS f
    CROSS JOIN LATERAL unnest(f.children)
      WITH ORDINALITY AS child(child_value, ordinality)
    ORDER BY f.id, child.ordinality
  `);

  return {
    posts: posts.rows,
    daily_metrics: dailyMetrics.rows,
    individuals: individuals.rows,
    families: families.rows,
    family_children: familyChildren.rows,
  };
}

function validateSourceNullability(data) {
  const failures = [];
  for (const [table, columns] of Object.entries(REQUIRED_SOURCE_COLUMNS)) {
    for (const column of columns) {
      const count = data[table].reduce(
        (total, row) => total + (row[column] === null || row[column] === undefined ? 1 : 0),
        0,
      );
      if (count > 0) {
        failures.push({ table, column, count });
      }
    }
  }
  if (failures.length > 0) {
    const error = new Error('Source contains NULLs for required target columns');
    error.code = 'ESOURCE_NULLABILITY';
    error.nullabilityFailures = failures;
    throw error;
  }
}

function logSourceNullabilityFailures(error) {
  for (const node of collectErrorNodes(error)) {
    if (node.code !== 'ESOURCE_NULLABILITY'
      || !Array.isArray(node.nullabilityFailures)) {
      continue;
    }
    for (const failure of node.nullabilityFailures) {
      console.error(
        `Source nullability failure: table=${diagnosticContextToken(failure.table)}`
        + ` column=${diagnosticContextToken(failure.column)}`
        + ` nullCount=${diagnosticToken(failure.count)}.`,
      );
    }
  }
}

function validateSourceRows(data) {
  for (const [table, expected] of Object.entries(EXPECTED_COUNTS)) {
    assertEqual(`${table} source rows`, data[table].length, expected);
  }
  validateSourceNullability(data);

  for (const post of data.posts) {
    assertLength('posts.slug', post.slug, 100);
  }
  for (const person of data.individuals) {
    assertLength('individuals.id', person.id, 50);
  }
  const individualIds = new Set(data.individuals.map((person) => person.id));
  for (const family of data.families) {
    assertLength('families.id', family.id, 50);
    assertLength('families.husband_id', family.husband_id, 50);
    assertLength('families.wife_id', family.wife_id, 50);
    for (const personId of [family.husband_id, family.wife_id]) {
      if (personId !== null && !individualIds.has(personId)) {
        throw new Error('A family foreign key has no source individual');
      }
    }
    if (family.children_is_null) {
      throw new Error('A source family has a NULL children array');
    }
  }
  for (const child of data.family_children) {
    assertLength('family_children.family_id', child.family_id, 50);
    if (!Number.isSafeInteger(child.ordinal) || child.ordinal < 1) {
      throw new Error('A child ordinal is outside the supported range');
    }
  }
  for (const row of data.daily_metrics) {
    for (const column of [
      'steps_xiaomi',
      'distance_km',
      'hr_avg',
      'hr_min',
      'hr_max',
      'resting_hr',
      'spo2_avg',
      'stress_avg',
      'calories',
      'sleep_sessions',
      'sleep_total_hours',
      'longest_sleep_hours',
      'steps_iphone',
      'steps_final',
    ]) {
      if (row[column] !== null && !Number.isFinite(row[column])) {
        throw new Error(`Unsupported floating-point value in daily_metrics.${column}`);
      }
    }
  }
}

function hashJson(value) {
  return createHash('sha256')
    .update(JSON.stringify(value), 'utf8')
    .digest('hex');
}

function sourceEndpointFingerprint(connectionString, databaseName) {
  const endpoint = new URL(connectionString);
  if (!['postgres:', 'postgresql:'].includes(endpoint.protocol)) {
    throw new Error('SUPABASE_READONLY_URL must be a PostgreSQL URL');
  }
  const identity = [
    endpoint.protocol,
    endpoint.hostname.toLowerCase(),
    endpoint.port || '5432',
    endpoint.pathname,
    databaseName,
  ].join('|');
  return hashJson(identity);
}

function validateSourceColumnNames(rows) {
  for (const [table, expected] of Object.entries(EXPECTED_SOURCE_COLUMNS)) {
    const tableRows = rows
      .filter((row) => row.table_name === table)
      .sort((left, right) => left.ordinal_position - right.ordinal_position);
    const actual = tableRows.map((row) => row.column_name);
    if (JSON.stringify(actual) !== JSON.stringify(expected)) {
      throw new Error(`Unexpected source columns in ${table}`);
    }
    for (const row of tableRows) {
      if (row.data_type !== EXPECTED_SOURCE_TYPES[table][row.column_name]) {
        throw new Error(`Unexpected source type for ${table}.${row.column_name}`);
      }
      if (table === 'families' && row.column_name === 'children' && row.udt_name !== '_text') {
        throw new Error('families.children is not the expected text array');
      }
    }
  }
}

async function readSourceSnapshot(source, sourceUrl) {
  await source.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
  try {
    const databaseResult = await source.query(
      'SELECT current_database() AS database_name',
    );
    const databaseName = databaseResult.rows[0]?.database_name;
    if (!databaseName) {
      throw new Error('Could not identify source database');
    }
    const endpointHash = sourceEndpointFingerprint(sourceUrl, databaseName);

    const schemaResult = await source.query(`
      SELECT table_name, column_name, ordinal_position, data_type, udt_name,
             is_nullable, column_default
      FROM information_schema.columns
      WHERE table_schema = 'public'
        AND table_name IN ('posts', 'daily_metrics', 'individuals', 'families')
      ORDER BY table_name, ordinal_position
    `);
    validateSourceColumnNames(schemaResult.rows);
    const schemaHash = hashJson(schemaResult.rows);

    const countsResult = await source.query(`
      SELECT
        (SELECT COUNT(*)::text FROM public.posts) AS posts,
        (SELECT COUNT(*)::text FROM public.daily_metrics) AS daily_metrics,
        (SELECT COUNT(*)::text FROM public.individuals) AS individuals,
        (SELECT COUNT(*)::text FROM public.families) AS families
    `);
    const counts = countsResult.rows[0];
    for (const [table, expected] of Object.entries({
      posts: EXPECTED_COUNTS.posts,
      daily_metrics: EXPECTED_COUNTS.daily_metrics,
      individuals: EXPECTED_COUNTS.individuals,
      families: EXPECTED_COUNTS.families,
    })) {
      assertEqual(`${table} source rows`, counts[table], expected);
    }

    const familyStatsResult = await source.query(`
      SELECT
        COUNT(*) FILTER (WHERE children IS NULL)::text AS null_arrays,
        COUNT(*) FILTER (
          WHERE children IS NOT NULL AND cardinality(children) = 0
        )::text AS empty_arrays,
        COUNT(*) FILTER (
          WHERE children IS NOT NULL AND cardinality(children) > 0
        )::text AS nonempty_arrays,
        COALESCE(SUM(cardinality(children)), 0)::text AS total_elements,
        COUNT(*) FILTER (
          WHERE cardinality(children) > 0
            AND array_ndims(children) IS DISTINCT FROM 1
        )::text AS invalid_dimensions,
        COUNT(*) FILTER (
          WHERE cardinality(children) > 0
            AND array_lower(children, 1) IS DISTINCT FROM 1
        )::text AS invalid_lower_bounds
      FROM public.families
    `);
    const familyStats = familyStatsResult.rows[0];
    assertEqual('NULL child arrays', familyStats.null_arrays, 0);
    assertEqual('empty child arrays', familyStats.empty_arrays, 1);
    assertEqual('nonempty child arrays', familyStats.nonempty_arrays, 7);
    assertEqual('child elements', familyStats.total_elements, 20);
    assertEqual('child array dimensions', familyStats.invalid_dimensions, 0);
    assertEqual('child array lower bounds', familyStats.invalid_lower_bounds, 0);

    const identityInfoResult = await source.query(`
      SELECT is_identity, identity_generation
      FROM information_schema.columns
      WHERE table_schema = 'public'
        AND table_name = 'posts'
        AND column_name = 'id'
    `);
    const identityInfo = identityInfoResult.rows[0];
    assertEqual('posts.id identity', identityInfo?.is_identity, 'YES');
    assertEqual('posts.id generation', identityInfo?.identity_generation, 'BY DEFAULT');

    const sequenceNameResult = await source.query(`
      SELECT pg_get_serial_sequence('public.posts', 'id') AS sequence_name
    `);
    assertEqual(
      'posts identity sequence',
      sequenceNameResult.rows[0]?.sequence_name,
      'public.posts_id_seq',
    );

    const sequenceResult = await source.query(`
      SELECT start_value::text, increment_by::text, min_value::text,
             max_value::text, cycle, cache_size
      FROM pg_sequences
      WHERE schemaname = 'public' AND sequencename = 'posts_id_seq'
    `);
    const sequence = sequenceResult.rows[0];
    assertEqual('identity start', sequence?.start_value, 1);
    assertEqual('identity increment', sequence?.increment_by, 1);
    assertEqual('identity minimum', sequence?.min_value, 1);
    assertEqual('identity maximum', sequence?.max_value, '9223372036854775807');
    assertEqual('identity cycle', sequence?.cycle, false);
    assertEqual('identity cache', sequence?.cache_size, 1);

    const sequenceStateResult = await source.query(`
      SELECT last_value::text, is_called FROM public.posts_id_seq
    `);
    const sequenceState = sequenceStateResult.rows[0];
    const data = await querySourceRows(source);
    validateSourceRows(data);
    const snapshot = {
      endpointHash,
      schemaHash,
      sequence: {
        ...sequence,
        last_value: String(sequenceState.last_value),
        is_called: sequenceState.is_called,
      },
      data,
      fingerprint: fingerprintDataset(data),
    };
    await source.query('COMMIT');
    return snapshot;
  } catch (error) {
    try {
      await source.query('ROLLBACK');
    } catch (rollbackError) {
      throw new AggregateError(
        [error, rollbackError],
        'Source snapshot failed and its read transaction did not roll back cleanly',
      );
    }
    throw error;
  }
}

function getManifestPath() {
  const configuredPath = requiredEnv('AZURE_MIGRATION_MANIFEST');
  if (!path.isAbsolute(configuredPath)) {
    throw new Error('AZURE_MIGRATION_MANIFEST must be an absolute path outside the repository');
  }
  const manifestPath = path.resolve(configuredPath);
  const relativePath = path.relative(REPOSITORY_ROOT, manifestPath);
  if (
    relativePath === ''
    || (!path.isAbsolute(relativePath)
      && !relativePath.startsWith(`..${path.sep}`)
      && relativePath !== '..')
  ) {
    throw new Error('AZURE_MIGRATION_MANIFEST must be an absolute path outside the repository');
  }
  return manifestPath;
}

async function readManifest(manifestPath) {
  let contents;
  try {
    contents = await fs.readFile(manifestPath, 'utf8');
  } catch (error) {
    if (error.code === 'ENOENT') {
      return null;
    }
    throw error;
  }
  const manifest = JSON.parse(contents);
  if (manifest.version !== MANIFEST_VERSION) {
    throw new Error('Unsupported migration manifest version');
  }
  return manifest;
}

async function writeManifest(manifestPath, manifest) {
  await fs.mkdir(path.dirname(manifestPath), { recursive: true });
  const temporaryPath = `${manifestPath}.${randomUUID()}.tmp`;
  try {
    await fs.writeFile(
      temporaryPath,
      `${JSON.stringify(manifest, null, 2)}\n`,
      { encoding: 'utf8', flag: 'wx', mode: 0o600 },
    );
    await fs.rename(temporaryPath, manifestPath);
  } catch (error) {
    try {
      await fs.unlink(temporaryPath);
    } catch (cleanupError) {
      if (cleanupError.code !== 'ENOENT') {
        throw new AggregateError(
          [error, cleanupError],
          'Manifest write and temporary-file cleanup failed',
        );
      }
    }
    throw error;
  }
}

function assertSameSourceSnapshot(expected, actual) {
  if (
    expected.endpointHash !== actual.endpointHash
    || expected.schemaHash !== actual.schemaHash
    || JSON.stringify(expected.sequence) !== JSON.stringify(actual.sequence)
  ) {
    throw new Error('Source identity, schema, or posts sequence changed');
  }
  assertFingerprintsEqual(
    expected.dataFingerprint,
    actual.fingerprint,
    'Source snapshot',
  );
}

async function readTargetCounts(transaction, sql) {
  const result = await new sql.Request(transaction).query(`
    SELECT
      (SELECT COUNT_BIG(*) FROM blog.posts) AS posts,
      (SELECT COUNT_BIG(*) FROM health.daily_metrics) AS daily_metrics,
      (SELECT COUNT_BIG(*) FROM genealogy.individuals) AS individuals,
      (SELECT COUNT_BIG(*) FROM genealogy.families) AS families,
      (SELECT COUNT_BIG(*) FROM genealogy.family_children) AS family_children;
  `);
  return result.recordset[0];
}

async function readTargetIdentity(connection, sql) {
  const result = await new sql.Request(connection).query(`
    SELECT DB_NAME() AS database_name,
           CONVERT(nvarchar(256), SERVERPROPERTY('ServerName')) AS server_name;
  `);
  return {
    server: result.recordset[0]?.server_name,
    database: result.recordset[0]?.database_name,
  };
}

async function readTargetData(transaction, sql) {
  const queries = {
    posts: `
      SELECT CONVERT(varchar(20), id) AS id, title_vi, slug, excerpt_en,
             content_en, category,
             CONVERT(varchar(10), date_publish, 23) AS date_publish,
             published,
             CONVERT(varchar(30), created_at, 126) AS created_at,
             lang, title_en, excerpt_vi, content_vi,
             CONVERT(varchar(10), date_update, 23) AS date_update
      FROM blog.posts
    `,
    daily_metrics: `
      SELECT CONVERT(varchar(10), [date], 23) AS date, steps_xiaomi,
             distance_km, hr_avg, hr_min, hr_max, resting_hr, spo2_avg,
             stress_avg, calories, sleep_sessions, sleep_total_hours,
             longest_sleep_hours, steps_iphone, steps_final, steps_source
      FROM health.daily_metrics
    `,
    individuals: `
      SELECT id, full_name, given_name, surname, sex, birth_year, birth_place,
             death_year, death_place, photo_url, family_child,
             CONVERT(varchar(30), created_at, 126) AS created_at
      FROM genealogy.individuals
    `,
    families: `
      SELECT id, husband_id, wife_id,
             CONVERT(int, children_was_null) AS children_is_null,
             CONVERT(varchar(30), created_at, 126) AS created_at
      FROM genealogy.families
    `,
    family_children: `
      SELECT family_id, [ordinal], child_value
      FROM genealogy.family_children
    `,
  };
  const data = {};
  for (const [table, query] of Object.entries(queries)) {
    const result = await new sql.Request(transaction).query(query);
    data[table] = result.recordset;
  }
  return data;
}

async function verifyTarget(transaction, sql, sourceData) {
  const counts = await readTargetCounts(transaction, sql);
  for (const [table, expected] of Object.entries(EXPECTED_COUNTS)) {
    assertEqual(`${table} target rows`, counts[table], expected);
  }

  const markerResult = await new sql.Request(transaction).query(`
    SELECT COUNT_BIG(*) AS total_families,
           SUM(CASE WHEN children_was_null = 0 THEN 1 ELSE 0 END) AS arrays_present,
           SUM(CASE WHEN children_was_null = 1 THEN 1 ELSE 0 END) AS null_arrays
    FROM genealogy.families;
  `);
  const markers = markerResult.recordset[0];
  assertEqual('family marker rows', markers.total_families, 8);
  assertEqual('non-NULL family arrays', markers.arrays_present, 8);
  assertEqual('NULL family arrays', markers.null_arrays, 0);

  const childGroups = await new sql.Request(transaction).query(`
    SELECT
      (SELECT COUNT_BIG(*) FROM (
        SELECT family_id FROM genealogy.family_children GROUP BY family_id
      ) AS nonempty_families) AS nonempty_families,
      (SELECT COUNT_BIG(*) FROM (
        SELECT family_id
        FROM genealogy.family_children
        GROUP BY family_id
        HAVING MIN([ordinal]) <> 1 OR MAX([ordinal]) <> COUNT_BIG(*)
      ) AS invalid_ordinal_groups) AS invalid_ordinal_groups;
  `);
  assertEqual('nonempty child arrays', childGroups.recordset[0].nonempty_families, 7);
  assertEqual('invalid child ordinal groups', childGroups.recordset[0].invalid_ordinal_groups, 0);

  const fkResult = await new sql.Request(transaction).query(`
    SELECT
      (SELECT COUNT_BIG(*) FROM genealogy.families AS f
       LEFT JOIN genealogy.individuals AS i ON i.id = f.husband_id
       WHERE f.husband_id IS NOT NULL AND i.id IS NULL) AS invalid_husbands,
      (SELECT COUNT_BIG(*) FROM genealogy.families AS f
       LEFT JOIN genealogy.individuals AS i ON i.id = f.wife_id
       WHERE f.wife_id IS NOT NULL AND i.id IS NULL) AS invalid_wives;
  `);
  assertEqual('invalid husband relationships', fkResult.recordset[0].invalid_husbands, 0);
  assertEqual('invalid wife relationships', fkResult.recordset[0].invalid_wives, 0);

  const targetData = await readTargetData(transaction, sql);
  assertFingerprintsEqual(
    fingerprintDataset(sourceData),
    fingerprintDataset(targetData),
    'Azure SQL target',
  );
  return fingerprintDataset(targetData);
}

function sourceManifestRecord(snapshot) {
  return {
    endpointHash: snapshot.endpointHash,
    schemaHash: snapshot.schemaHash,
    sequence: snapshot.sequence,
    dataFingerprint: snapshot.fingerprint,
  };
}

function makeManifest(snapshot, targetIdentity, targetFingerprint, identity) {
  return {
    version: MANIFEST_VERSION,
    status: 'commit-pending',
    snapshotAt: new Date().toISOString(),
    source: sourceManifestRecord(snapshot),
    target: {
      ...targetIdentity,
      dataFingerprint: targetFingerprint,
      identity,
    },
  };
}

async function readTargetIdentityState(transaction, sql) {
  const result = await new sql.Request(transaction).query(`
    SELECT CONVERT(varchar(20), IDENT_CURRENT(N'blog.posts')) AS current_identity,
           CONVERT(varchar(20), IDENT_SEED(N'blog.posts')) AS identity_seed,
           CONVERT(varchar(20), IDENT_INCR(N'blog.posts')) AS identity_increment,
           CONVERT(varchar(20), (SELECT MAX(id) FROM blog.posts)) AS max_id;
  `);
  return result.recordset[0];
}

function verifyTargetIdentityState(actual, expected) {
  assertEqual('posts identity seed', actual.identity_seed, 1);
  assertEqual('posts identity increment', actual.identity_increment, 1);
  assertEqual('posts identity current value', actual.current_identity, expected.reseedValue);
  const nextId = BigInt(actual.current_identity) + BigInt(actual.identity_increment);
  assertEqual('posts next identity value', nextId, expected.nextValue);
  if (nextId <= BigInt(actual.max_id)) {
    throw new Error('The next posts identity value would collide with an existing ID');
  }
}

function loadDrivers() {
  const pg = require('pg');
  const sql = require('mssql');
  pg.types.setTypeParser(20, (value) => value);
  pg.types.setTypeParser(1082, (value) => value);
  pg.types.setTypeParser(1114, (value) => value);
  return { Client: pg.Client, sql };
}

function errorCode(error) {
  if (error?.code) {
    return error.code;
  }
  if (Array.isArray(error?.errors)) {
    for (const nestedError of error.errors) {
      const code = errorCode(nestedError);
      if (code !== 'unknown') {
        return code;
      }
    }
  }
  return error?.name || 'unknown';
}

async function closeConnections(source, pool) {
  let closeFailed = false;
  if (source) {
    try {
      await source.end();
    } catch (error) {
      console.error(`Could not close source connection; code: ${errorCode(error)}.`);
      closeFailed = true;
    }
  }
  if (pool) {
    try {
      await pool.close();
    } catch (error) {
      console.error(`Could not close target connection; code: ${errorCode(error)}.`);
      closeFailed = true;
    }
  }
  if (closeFailed) {
    process.exitCode = 1;
  }
}

function requireFlags(flags, required) {
  for (const flag of required) {
    if (!flags.has(flag)) {
      throw new Error(`Operation requires ${flag}`);
    }
  }
}

function requireStagingConfiguration() {
  if (process.env.AZURE_SQL_TARGET_KIND !== 'staging') {
    throw new Error('AZURE_SQL_TARGET_KIND must be staging');
  }
  return {
    server: requiredEnv('AZURE_SQL_STAGING_SERVER'),
    database: requiredEnv('AZURE_SQL_STAGING_DATABASE'),
  };
}

async function runMigration(flags) {
  requireFlags(flags, [
    '--confirm-source-read',
    '--source-quiesced',
    '--confirm-target-write',
  ]);
  const expectedTarget = requireStagingConfiguration();
  const manifestPath = getManifestPath();
  const sourceUrl = requiredEnv('SUPABASE_READONLY_URL');
  const targetConfig = getMigrationTargetConfig(process.env);
  const { Client, sql } = loadDrivers();
  const source = new Client({
    connectionString: sourceUrl,
    ssl: { rejectUnauthorized: true },
    application_name: 'my-blog-read-only-migration',
  });
  const pool = new sql.ConnectionPool(targetConfig);
  let transaction;
  let targetTransactionOpen = false;
  let identityInsertOn = false;
  let committed = false;
  let phase = 'connect';

  try {
    await source.connect();
    phase = 'source snapshot';
    const sourceSnapshot = await readSourceSnapshot(source, sourceUrl);

    phase = 'target preflight';
    await pool.connect();
    const targetIdentity = await readTargetIdentity(pool, sql);
    assertTargetIdentity(targetIdentity, expectedTarget);
    const priorManifest = await readManifest(manifestPath);
    if (priorManifest?.status === 'imported') {
      throw new Error('An imported snapshot manifest already exists; refusing a second import');
    }
    if (priorManifest && priorManifest.status !== 'commit-pending') {
      throw new Error('Existing migration manifest requires manual recovery');
    }
    if (priorManifest) {
      assertSameSourceSnapshot(priorManifest.source, sourceSnapshot);
      assertTargetIdentity(priorManifest.target, targetIdentity);
    }

    transaction = new sql.Transaction(pool);
    await transaction.begin(sql.ISOLATION_LEVEL.SERIALIZABLE);
    targetTransactionOpen = true;
    const existingCounts = await readTargetCounts(transaction, sql);
    for (const table of Object.keys(EXPECTED_COUNTS)) {
      assertEqual(`empty staging table ${table}`, existingCounts[table], 0);
    }

    phase = 'target import';
    const columns = buildColumns(sql);
    await insertRows(
      transaction,
      sql,
      'genealogy.individuals',
      columns.individuals,
      sourceSnapshot.data.individuals,
    );
    await insertRows(
      transaction,
      sql,
      'blog.posts',
      columns.posts,
      sourceSnapshot.data.posts,
      {
        identityInsert: true,
        onIdentityInsertStateChange: (enabled) => { identityInsertOn = enabled; },
      },
    );
    await insertRows(
      transaction,
      sql,
      'health.daily_metrics',
      columns.daily_metrics,
      sourceSnapshot.data.daily_metrics,
    );
    await insertRows(
      transaction,
      sql,
      'genealogy.families',
      columns.families,
      sourceSnapshot.data.families,
    );
    await insertRows(
      transaction,
      sql,
      'genealogy.family_children',
      columns.family_children,
      sourceSnapshot.data.family_children,
    );

    phase = 'target data validation';
    const targetFingerprint = await verifyTarget(
      transaction,
      sql,
      sourceSnapshot.data,
    );

    phase = 'source change check';
    const finalSourceSnapshot = await readSourceSnapshot(source, sourceUrl);
    assertSameSourceSnapshot(
      sourceManifestRecord(sourceSnapshot),
      finalSourceSnapshot,
    );

    phase = 'identity reseed';
    const identity = calculateIdentityReseed(
      sourceSnapshot.sequence,
      sourceSnapshot.sequence,
      sourceSnapshot.data.posts.map((row) => row.id),
    );
    try {
      await new sql.Request(transaction).query(
        `DBCC CHECKIDENT (N'blog.posts', RESEED, ${identity.reseedValue})`,
      );
    } catch (error) {
      logSqlFailure(error, {
        operation: 'DBCC_CHECKIDENT_RESEED',
        targetTable: 'blog.posts',
      });
      throw error;
    }
    const identityState = await readTargetIdentityState(transaction, sql);
    verifyTargetIdentityState(identityState, identity);

    phase = 'write snapshot manifest';
    const manifest = makeManifest(
      sourceSnapshot,
      targetIdentity,
      targetFingerprint,
      identity,
    );
    await writeManifest(manifestPath, manifest);

    phase = 'commit target transaction';
    await transaction.commit();
    committed = true;
    targetTransactionOpen = false;
    manifest.status = 'imported';
    manifest.importedAt = new Date().toISOString();
    await writeManifest(manifestPath, manifest);
    console.log('Staging import committed and fully fingerprint-verified.');
    console.log('Run --verify-before-cutover after writes are frozen and before cutover.');
  } catch (error) {
    logSourceNullabilityFailures(error);
    if (!['connect', 'source snapshot', 'source change check'].includes(phase)
      && !wasSqlFailureLogged(error)) {
      logSqlFailure(error, {
        operation: phase,
        targetTable: 'none',
      });
    }
    let cleanupFailed = false;
    if (identityInsertOn && transaction) {
      try {
        await setPostsIdentityInsert(transaction, sql, false);
        identityInsertOn = false;
      } catch (cleanupError) {
        logSqlFailure(cleanupError, {
          operation: 'SET_IDENTITY_INSERT_OFF_CLEANUP',
          targetTable: 'blog.posts',
        });
        cleanupFailed = true;
      }
    }
    if (targetTransactionOpen && transaction) {
      try {
        await transaction.rollback();
        targetTransactionOpen = false;
      } catch (rollbackError) {
        logSqlFailure(rollbackError, {
          operation: 'ROLLBACK',
          targetTable: 'none',
        });
        cleanupFailed = true;
      }
    }
    console.error(`Migration stopped during ${phase}; error code: ${errorCode(error)}.`);
    console.error(
      committed
        ? 'Target commit succeeded but manifest finalization may be incomplete; use verification/recovery before retrying.'
        : 'Target transaction was not confirmed committed; inspect staging and manifest before retrying.',
    );
    if (cleanupFailed) {
      console.error('Cleanup or rollback did not complete; close the target session and inspect staging.');
    }
    process.exitCode = 1;
  } finally {
    await closeConnections(source, pool);
  }
}

async function verifyBeforeCutover(flags) {
  requireFlags(flags, [
    '--confirm-source-read',
    '--confirm-target-read',
    '--source-quiesced',
  ]);
  const expectedTarget = requireStagingConfiguration();
  const manifestPath = getManifestPath();
  const sourceUrl = requiredEnv('SUPABASE_READONLY_URL');
  const targetConnectionString = requiredEnv('AZURE_SQL_READONLY_CONNECTION_STRING');
  const manifest = await readManifest(manifestPath);
  if (!manifest || !['commit-pending', 'imported'].includes(manifest.status)) {
    throw new Error('No usable migration manifest exists for cutover verification');
  }

  const { Client, sql } = loadDrivers();
  const source = new Client({
    connectionString: sourceUrl,
    ssl: { rejectUnauthorized: true },
    application_name: 'my-blog-cutover-verification',
  });
  const pool = new sql.ConnectionPool(targetConnectionString);
  let transaction;
  let transactionOpen = false;
  let phase = 'connect';
  try {
    await source.connect();
    phase = 'verify source snapshot';
    const sourceSnapshot = await readSourceSnapshot(source, sourceUrl);
    assertSameSourceSnapshot(manifest.source, sourceSnapshot);

    phase = 'verify staging identity';
    await pool.connect();
    const targetIdentity = await readTargetIdentity(pool, sql);
    assertTargetIdentity(targetIdentity, expectedTarget);
    assertTargetIdentity(manifest.target, targetIdentity);

    transaction = new sql.Transaction(pool);
    await transaction.begin(sql.ISOLATION_LEVEL.SERIALIZABLE);
    transactionOpen = true;
    phase = 'verify target values';
    const targetFingerprint = await verifyTarget(
      transaction,
      sql,
      sourceSnapshot.data,
    );
    assertFingerprintsEqual(
      manifest.target.dataFingerprint,
      targetFingerprint,
      'Staging target',
    );

    const identityState = await readTargetIdentityState(transaction, sql);
    verifyTargetIdentityState(identityState, manifest.target.identity);
    await transaction.commit();
    transactionOpen = false;

    if (manifest.status === 'commit-pending') {
      manifest.status = 'imported';
      manifest.importedAt = new Date().toISOString();
      await writeManifest(manifestPath, manifest);
    }
    console.log('Source and staging values, identities, and schema fingerprints match.');
  } catch (error) {
    if (transactionOpen && transaction) {
      try {
        await transaction.rollback();
        transactionOpen = false;
      } catch (rollbackError) {
        logSqlFailure(rollbackError, {
          operation: 'VERIFICATION_ROLLBACK',
          targetTable: 'none',
        });
        console.error(`Verification transaction rollback failed; code: ${errorCode(rollbackError)}.`);
      }
    }
    logSourceNullabilityFailures(error);
    if (!wasSqlFailureLogged(error) && phase !== 'source snapshot') {
      logSqlFailure(error, {
        operation: `VERIFY_${phase}`,
        targetTable: 'none',
      });
    }
    console.error(`Cutover verification stopped during ${phase}; error code: ${errorCode(error)}.`);
    console.error('Do not cut over; investigate the mismatch and take a new approved snapshot if needed.');
    process.exitCode = 1;
  } finally {
    await closeConnections(source, pool);
  }
}

async function main(args = process.argv.slice(2)) {
  const flags = new Set(args);
  if (flags.has('--verify-before-cutover')) {
    await verifyBeforeCutover(flags);
  } else if (flags.has('--execute')) {
    await runMigration(flags);
  } else {
    printPlan();
  }
}

if (require.main === module) {
  dotenv.config({
    path: path.join(REPOSITORY_ROOT, '.env.local'),
    override: false,
    quiet: true,
  });
  main().catch((error) => {
    logSourceNullabilityFailures(error);
    console.error(`Migration preflight failed; error code: ${errorCode(error)}.`);
    process.exitCode = 1;
  });
}

module.exports = {
  buildColumns,
  buildInsertStatement,
  insertRows,
  main,
  querySourceRows,
  readTargetData,
  logSourceNullabilityFailures,
  setPostsIdentityInsert,
  validateSourceNullability,
  verifyTarget,
};
