'use strict';

const { createHash } = require('node:crypto');

const DATA_COLUMNS = Object.freeze({
  posts: [
    ['id', 'bigint'],
    ['title_vi', 'text'],
    ['slug', 'text'],
    ['excerpt_en', 'text'],
    ['content_en', 'text'],
    ['category', 'text'],
    ['date_publish', 'date'],
    ['published', 'boolean'],
    ['created_at', 'timestamp'],
    ['lang', 'text'],
    ['title_en', 'text'],
    ['excerpt_vi', 'text'],
    ['content_vi', 'text'],
    ['date_update', 'date'],
  ],
  daily_metrics: [
    ['date', 'date'],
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
    ].map((name) => [name, 'float']),
    ['steps_source', 'text'],
  ],
  individuals: [
    ...[
      'id',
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
    ].map((name) => [name, 'text']),
    ['created_at', 'timestamp'],
  ],
  families: [
    ['id', 'text'],
    ['husband_id', 'text'],
    ['wife_id', 'text'],
    ['children_is_null', 'boolean'],
    ['created_at', 'timestamp'],
  ],
  family_children: [
    ['family_id', 'text'],
    ['ordinal', 'integer'],
    ['child_value', 'text'],
  ],
});

function normalizeTimestamp(value) {
  if (typeof value !== 'string') {
    throw new TypeError('Timestamp value must be text or NULL');
  }
  const match = /^(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2}:\d{2})(?:\.(\d{1,7}))?$/.exec(value);
  if (!match) {
    throw new TypeError('Timestamp is not a timezone-free datetime2(6) value');
  }
  const fraction = match[3] || '';
  if (fraction.length === 7 && fraction[6] !== '0') {
    throw new TypeError('Timestamp precision exceeds datetime2(6)');
  }
  return `${match[1]} ${match[2]}.${fraction.slice(0, 6).padEnd(6, '0')}`;
}

function canonicalCell(kind, value) {
  if (value === null) {
    return null;
  }

  switch (kind) {
    case 'bigint':
      if (typeof value !== 'string' && typeof value !== 'bigint') {
        throw new TypeError('BIGINT values must remain decimal strings or BigInt');
      }
      if (!/^-?\d+$/.test(String(value))) {
        throw new TypeError('Invalid BIGINT value');
      }
      return BigInt(value).toString();
    case 'integer':
      if (!Number.isSafeInteger(Number(value))) {
        throw new TypeError('Invalid integer value');
      }
      return String(Number(value));
    case 'float':
      if (typeof value !== 'number' || !Number.isFinite(value)) {
        throw new TypeError('FLOAT values must be finite JavaScript numbers');
      }
      return Object.is(value, -0) ? '-0' : value;
    case 'boolean':
      if (value === true || value === 1) {
        return true;
      }
      if (value === false || value === 0) {
        return false;
      }
      throw new TypeError('Invalid boolean value');
    case 'date':
      if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
        throw new TypeError('Date values must use YYYY-MM-DD text');
      }
      return value;
    case 'timestamp':
      return normalizeTimestamp(value);
    case 'text':
      if (typeof value !== 'string') {
        throw new TypeError('Text values must remain strings or NULL');
      }
      return value;
    default:
      throw new TypeError(`Unsupported fingerprint type: ${kind}`);
  }
}

function compareRows(table, left, right) {
  const compareText = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
  switch (table) {
    case 'posts': {
      const a = BigInt(left.id);
      const b = BigInt(right.id);
      return a < b ? -1 : a > b ? 1 : 0;
    }
    case 'daily_metrics':
      return compareText(left.date, right.date);
    case 'individuals':
    case 'families':
      return compareText(left.id, right.id);
    case 'family_children':
      return compareText(left.family_id, right.family_id)
        || Number(left.ordinal) - Number(right.ordinal);
    default:
      throw new TypeError(`Unsupported table: ${table}`);
  }
}

function fingerprintTable(table, rows) {
  const columns = DATA_COLUMNS[table];
  if (!columns || !Array.isArray(rows)) {
    throw new TypeError(`Invalid rows for ${table}`);
  }
  const canonicalRows = [...rows]
    .sort((left, right) => compareRows(table, left, right))
    .map((row) => columns.map(([name, kind]) => canonicalCell(kind, row[name])));
  const sha256 = createHash('sha256')
    .update(JSON.stringify(canonicalRows), 'utf8')
    .digest('hex');
  return { count: rows.length, sha256 };
}

function fingerprintDataset(data) {
  return Object.fromEntries(
    Object.keys(DATA_COLUMNS).map((table) => [
      table,
      fingerprintTable(table, data[table]),
    ]),
  );
}

function assertFingerprintsEqual(expected, actual, context) {
  for (const table of Object.keys(DATA_COLUMNS)) {
    const expectedTable = expected?.[table];
    const actualTable = actual?.[table];
    if (
      !expectedTable
      || !actualTable
      || expectedTable.count !== actualTable.count
      || expectedTable.sha256 !== actualTable.sha256
    ) {
      throw new Error(`${context} data fingerprint mismatch: ${table}`);
    }
  }
}

function calculateIdentityReseed(sequence, state, postIds) {
  if (!postIds.length) {
    throw new Error('Cannot calculate identity state without post IDs');
  }
  const increment = BigInt(sequence.increment_by);
  if (increment <= 0n) {
    throw new Error('Only positive posts identity increments are supported');
  }

  const lastValue = BigInt(state.last_value);
  const sourceNext = state.is_called ? lastValue + increment : lastValue;
  const maxId = postIds.reduce((max, id) => {
    const value = BigInt(id);
    return value > max ? value : max;
  }, BigInt(postIds[0]));
  const nextValue = sourceNext > maxId + increment
    ? sourceNext
    : maxId + increment;
  const maxValue = BigInt(sequence.max_value);
  if (nextValue > maxValue) {
    throw new Error('No safe next posts.id value remains');
  }
  return {
    nextValue: nextValue.toString(),
    reseedValue: (nextValue - increment).toString(),
  };
}

async function withIdentityInsert(setIdentityInsert, insert, onStateChange = () => {}) {
  await setIdentityInsert(true);
  onStateChange(true);

  let result;
  let insertError;
  try {
    result = await insert();
  } catch (error) {
    insertError = error;
  }

  try {
    await setIdentityInsert(false);
    onStateChange(false);
  } catch (cleanupError) {
    if (insertError) {
      throw new AggregateError(
        [insertError, cleanupError],
        'Insert and IDENTITY_INSERT cleanup both failed',
      );
    }
    throw cleanupError;
  }

  if (insertError) {
    throw insertError;
  }
  return result;
}

function normalizeServerName(value) {
  if (typeof value !== 'string' || !value.trim()) {
    throw new Error('Azure SQL server identity is missing');
  }
  return value.trim().replace(/\.$/, '').toLowerCase();
}

function assertTargetIdentity(actual, expected) {
  if (
    normalizeServerName(actual.server) !== normalizeServerName(expected.server)
    || actual.database !== expected.database
  ) {
    throw new Error('Connected Azure SQL server/database does not match staging allowlist');
  }
}

module.exports = {
  DATA_COLUMNS,
  assertFingerprintsEqual,
  assertTargetIdentity,
  calculateIdentityReseed,
  fingerprintDataset,
  normalizeTimestamp,
  withIdentityInsert,
};
