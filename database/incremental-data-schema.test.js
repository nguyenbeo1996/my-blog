'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const draft = fs.readFileSync(path.join(__dirname, 'incremental-data-schema.sql'), 'utf8');
const baseline = fs.readFileSync(path.join(__dirname, 'schema.sql'), 'utf8');
const withoutComments = (sql) => sql.replace(/--.*$/gm, '').trim();
const statements = withoutComments(draft);

test('draft stays stopped and creates only the four planned tables', () => {
  assert.match(statements, /^THROW 51000, 'Review-only draft: execution is not approved\.', 1;/);
  const tables = [...statements.matchAll(/CREATE TABLE\s+([\w.]+)/gi)].map((match) => match[1]);
  assert.deepEqual(tables, [
    'health.daily_metrics', 'genealogy.individuals',
    'genealogy.families', 'genealogy.family_children',
  ]);
  assert.doesNotMatch(statements, /\b(?:ALTER|DROP|TRUNCATE|INSERT|UPDATE|DELETE)\s+(?:TABLE|INTO|FROM|blog\.)/i);
  assert.doesNotMatch(statements, /\bblog\.posts\b/i);
});

test('the proposed tables match the existing reviewed schema', () => {
  for (const table of [
    'health.daily_metrics', 'genealogy.individuals',
    'genealogy.families', 'genealogy.family_children',
  ]) {
    const tablePattern = new RegExp(
      `CREATE TABLE ${table.replace('.', '\\.')}\\s*\\(([\\s\\S]*?)\\n\\s*\\);`,
      'i',
    );
    const canonical = (sql) => {
      const body = tablePattern.exec(sql)?.[1];
      assert.ok(body, `Missing ${table}`);
      return body.replace(/\s+/g, ' ').trim().toLowerCase();
    };
    assert.equal(canonical(draft), canonical(baseline), table);
  }
});

test('draft guards existing objects and rolls back transactional DDL on errors', () => {
  for (const table of [
    'health.daily_metrics', 'genealogy.individuals',
    'genealogy.families', 'genealogy.family_children',
  ]) {
    assert.ok(statements.includes(`OBJECT_ID(N'${table}') IS NOT NULL`));
  }
  assert.match(statements, /BEGIN TRANSACTION;[\s\S]+COMMIT TRANSACTION;/);
  assert.match(statements, /IF XACT_STATE\(\) <> 0 ROLLBACK TRANSACTION;\s*THROW;/);
});
