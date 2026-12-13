import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";

const scripts = await Promise.all(
  ["verify-runtime-permissions.sql", "runtime-principals.sql"].map(
    async (name) => ({
      name,
      sql: (await readFile(new URL(`./${name}`, import.meta.url), "utf8"))
        .replace(/\r\n/g, "\n"),
    })
  )
);
const sql = scripts[0].sql;

function section(source, start, end) {
  const first = source.indexOf(start);
  const last = source.indexOf(end, first + start.length);
  assert.notEqual(first, -1, `Missing start: ${start}`);
  assert.notEqual(last, -1, `Missing end: ${end}`);
  return source.slice(first, last);
}

function normalized(statement) {
  return statement.replace(/\s+/g, " ").trim();
}

for (const script of scripts) {
  test(`${script.name} documents metadata visibility without requiring dbo`, () => {
    const preflight = section(
      script.sql,
      "IF USER_NAME() IN",
      "DECLARE @publicPrincipalId"
    );
    assert.doesNotMatch(preflight, /USER_NAME\(\).*<> N'dbo'/);
    const header = normalized(script.sql.split("\n\n", 1)[0].replace(/^-- ?/gm, ""));
    assert.match(header, /complete visibility of database principals, role memberships, objects, schemas and permissions/);
  });

  test(`${script.name} fails closed without database metadata visibility`, () => {
    assert.match(
      script.sql,
      /IF HAS_PERMS_BY_NAME\(DB_NAME\(\), N'DATABASE', N'VIEW DEFINITION'\) IS NULL\s+OR HAS_PERMS_BY_NAME\(DB_NAME\(\), N'DATABASE', N'VIEW DEFINITION'\) <> 1\s+THROW 51000, 'Complete database metadata visibility is required;/
    );
  });

  test(`${script.name} explicitly rejects PUBLIC principal impersonation`, () => {
    const impersonation = section(
      script.sql,
      "WHERE permission_entry.grantee_principal_id = @publicPrincipalId\n      AND permission_entry.class = 4",
      "PUBLIC has an unexpected IMPERSONATE grant on a database principal."
    );
    assert.equal(normalized(impersonation), normalized(`
      WHERE permission_entry.grantee_principal_id = @publicPrincipalId
      AND permission_entry.class = 4
      AND permission_entry.permission_name = N'IMPERSONATE'
      AND permission_entry.state IN ('G', 'W')
      ) THROW 51000, '
    `));
  });

  test(`${script.name} preserves the original PUBLIC permission check`, () => {
    const publicCheck = section(
      script.sql,
      "LEFT JOIN sys.objects AS user_object",
      "PUBLIC has database permissions beyond CONNECT or permissions on user-defined schemas/objects"
    );
    assert.equal(normalized(publicCheck), normalized(`
      LEFT JOIN sys.objects AS user_object
        ON permission_entry.class = 1
       AND user_object.object_id = permission_entry.major_id
      LEFT JOIN sys.schemas AS user_schema
        ON permission_entry.class = 3
       AND user_schema.schema_id = permission_entry.major_id
      WHERE permission_entry.grantee_principal_id = @publicPrincipalId
        AND (
          ( permission_entry.class = 0
            AND ( permission_entry.permission_name <> N'CONNECT'
              OR permission_entry.state <> 'G' ) )
          OR ( permission_entry.class = 3
            AND user_schema.name NOT IN (N'sys', N'information_schema')
            AND permission_entry.state IN ('G', 'W', 'D') )
          OR ( permission_entry.class = 1 AND user_object.is_ms_shipped = 0
            AND permission_entry.state IN ('G', 'W', 'D') )
        )
      ) THROW 51000, '
    `));
  });

  test(`${script.name} rejects class 4 permissions granted directly to runtime users`, () => {
    const directCheck = section(
      script.sql,
      "WHERE permission_entry.grantee_principal_id IN (\n        @readerPrincipalId",
      "A runtime user has an unexpected direct permission"
    );
    assert.match(
      normalized(directCheck),
      /^WHERE permission_entry\.grantee_principal_id IN \( @readerPrincipalId, @adminPrincipalId \) AND permission_entry\.state IN \('G', 'W', 'D'\) AND NOT \( permission_entry\.class = 0 AND permission_entry\.major_id = 0 AND permission_entry\.permission_name = N'CONNECT' AND permission_entry\.state = 'G' \) \) THROW 51000, '$/
    );
  });
}

test("runtime role permission allowlist excludes class 4", () => {
  const roleCheck = section(
    sql,
    "WHERE permission_entry.grantee_principal_id IN (\n        @readerRoleId",
    "A runtime role has an unexpected direct permission or grant option"
  );
  assert.equal(normalized(roleCheck), normalized(`
    WHERE permission_entry.grantee_principal_id IN ( @readerRoleId, @adminRoleId )
    AND NOT (
      ( permission_entry.grantee_principal_id = @readerRoleId
        AND permission_entry.class = 0 AND permission_entry.major_id = 0
        AND permission_entry.permission_name = N'CONNECT' AND permission_entry.state = 'G' )
      OR ( permission_entry.grantee_principal_id = @readerRoleId
        AND permission_entry.class = 1
        AND permission_entry.major_id = OBJECT_ID(N'[blog].[published_posts]')
        AND permission_entry.minor_id = 0 AND permission_entry.permission_name = N'SELECT'
        AND permission_entry.state = 'G' )
      OR ( permission_entry.grantee_principal_id = @adminRoleId
        AND permission_entry.class = 0 AND permission_entry.major_id = 0
        AND permission_entry.permission_name = N'CONNECT' AND permission_entry.state = 'G' )
      OR ( permission_entry.grantee_principal_id = @adminRoleId
        AND permission_entry.class = 1
        AND permission_entry.major_id = OBJECT_ID(N'[blog].[posts]')
        AND permission_entry.minor_id = 0
        AND permission_entry.permission_name IN ( N'SELECT', N'INSERT', N'UPDATE', N'DELETE' )
        AND permission_entry.state = 'G' )
    ) ) THROW 51000, '
  `));
});

test("runtime role verification follows inherited role membership", () => {
  assert.match(sql, /JOIN sys\.database_role_members AS parent_role/);
  assert.doesNotMatch(sql, /An unexpected principal or role belongs to an elevated fixed database role/);
});
