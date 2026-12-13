-- Read-only permission verification for the two runtime users.
-- Uses a local temporary table and EXECUTE AS; it does not read post contents
-- or modify persistent schemas, tables, rows, users, roles, or permissions.
-- Run against sql-myblog-18091996 / blog-staging as a principal allowed to
-- impersonate both contained users, with complete visibility of database
-- principals, role memberships, objects, schemas and permissions (including
-- PUBLIC). Insufficient metadata visibility can cause checks to miss grants.

IF DB_NAME() <> N'blog-staging'
    OR CONVERT(nvarchar(256), SERVERPROPERTY('ServerName')) <> N'sql-myblog-18091996'
    THROW 51000, 'Wrong SQL Server or database; expected sql-myblog-18091996/blog-staging.', 1;

IF USER_NAME() IN (N'blog_public_reader', N'blog_admin_runtime')
    THROW 51000, 'Run verification as a database administrator, not a runtime user.', 1;

IF DATABASE_PRINCIPAL_ID(N'blog_public_reader') IS NULL
    OR DATABASE_PRINCIPAL_ID(N'blog_admin_runtime') IS NULL
    OR DATABASE_PRINCIPAL_ID(N'blog_public_reader_role') IS NULL
    OR DATABASE_PRINCIPAL_ID(N'blog_admin_runtime_role') IS NULL
    THROW 51000, 'Runtime users or roles are missing.', 1;

IF OBJECT_ID(N'[blog].[posts]', N'U') IS NULL
    OR OBJECT_ID(N'[blog].[published_posts]', N'V') IS NULL
    OR OBJECT_ID(N'[health].[daily_metrics]', N'U') IS NULL
    OR OBJECT_ID(N'[genealogy].[individuals]', N'U') IS NULL
    OR OBJECT_ID(N'[genealogy].[families]', N'U') IS NULL
    OR OBJECT_ID(N'[genealogy].[family_children]', N'U') IS NULL
    THROW 51000, 'One or more expected staging objects are missing.', 1;

IF EXISTS (
    SELECT 1
    FROM sys.objects AS posts
    JOIN sys.schemas AS posts_schema
      ON posts_schema.schema_id = posts.schema_id
    JOIN sys.objects AS published_posts
      ON published_posts.object_id = OBJECT_ID(N'[blog].[published_posts]')
    JOIN sys.schemas AS published_schema
      ON published_schema.schema_id = published_posts.schema_id
    WHERE posts.object_id = OBJECT_ID(N'[blog].[posts]')
      AND (
          COALESCE(posts.principal_id, posts_schema.principal_id) IS NULL
          OR COALESCE(published_posts.principal_id, published_schema.principal_id) IS NULL
          OR COALESCE(posts.principal_id, posts_schema.principal_id)
             <> COALESCE(published_posts.principal_id, published_schema.principal_id)
      )
)
    THROW 51000, 'blog.published_posts and blog.posts do not have the same effective owner; published-view ownership chaining is unsafe.', 1;

DECLARE @readerPrincipalId int = DATABASE_PRINCIPAL_ID(N'blog_public_reader');
DECLARE @adminPrincipalId int = DATABASE_PRINCIPAL_ID(N'blog_admin_runtime');
DECLARE @readerRoleId int = DATABASE_PRINCIPAL_ID(N'blog_public_reader_role');
DECLARE @adminRoleId int = DATABASE_PRINCIPAL_ID(N'blog_admin_runtime_role');
DECLARE @publicPrincipalId int = DATABASE_PRINCIPAL_ID(N'public');

IF HAS_PERMS_BY_NAME(DB_NAME(), N'DATABASE', N'VIEW DEFINITION') IS NULL
    OR HAS_PERMS_BY_NAME(DB_NAME(), N'DATABASE', N'VIEW DEFINITION') <> 1
    THROW 51000, 'Complete database metadata visibility is required; grant VIEW DEFINITION or run as a principal with equivalent visibility.', 1;

IF NOT EXISTS (
    SELECT 1
    FROM sys.database_role_members
    WHERE member_principal_id = @readerPrincipalId
      AND role_principal_id = @readerRoleId
)
    OR NOT EXISTS (
        SELECT 1
        FROM sys.database_role_members
        WHERE member_principal_id = @adminPrincipalId
          AND role_principal_id = @adminRoleId
    )
    THROW 51000, 'Expected runtime role membership is missing.', 1;

IF OBJECT_ID(N'tempdb..#RuntimeRoleClosure') IS NOT NULL
    DROP TABLE #RuntimeRoleClosure;

;WITH RuntimeRoleClosure AS (
    SELECT
        role_member.member_principal_id,
        role_member.role_principal_id
    FROM sys.database_role_members AS role_member
    WHERE role_member.member_principal_id IN (
        @readerPrincipalId,
        @adminPrincipalId
    )

    UNION ALL

    SELECT
        membership.member_principal_id,
        parent_role.role_principal_id
    FROM RuntimeRoleClosure AS membership
    JOIN sys.database_role_members AS parent_role
      ON parent_role.member_principal_id = membership.role_principal_id
)
SELECT DISTINCT
    member_principal_id,
    role_principal_id
INTO #RuntimeRoleClosure
FROM RuntimeRoleClosure
OPTION (MAXRECURSION 100);

IF EXISTS (
    SELECT 1
    FROM #RuntimeRoleClosure AS membership
    JOIN sys.database_principals AS role_principal
      ON role_principal.principal_id = membership.role_principal_id
    WHERE (
        membership.member_principal_id = @readerPrincipalId
        AND role_principal.name NOT IN (
            N'public',
            N'blog_public_reader_role'
        )
    )
    OR (
        membership.member_principal_id = @adminPrincipalId
        AND role_principal.name NOT IN (
            N'public',
            N'blog_admin_runtime_role'
        )
    )
)
    THROW 51000, 'A runtime user has unexpected direct or inherited database-role membership.', 1;

IF EXISTS (
    SELECT 1
    FROM sys.database_permissions AS permission_entry
    WHERE permission_entry.grantee_principal_id IN (
        @readerPrincipalId,
        @adminPrincipalId
    )
      AND permission_entry.state IN ('G', 'W', 'D')
      AND NOT (
          permission_entry.class = 0
          AND permission_entry.major_id = 0
          AND permission_entry.permission_name = N'CONNECT'
          AND permission_entry.state = 'G'
      )
)
    THROW 51000, 'A runtime user has an unexpected direct permission; only a plain database CONNECT grant is allowed.', 1;

IF EXISTS (
    SELECT 1
    FROM sys.database_permissions AS permission_entry
    WHERE permission_entry.grantee_principal_id IN (
        @readerRoleId,
        @adminRoleId
    )
          AND NOT (
              (
                  permission_entry.grantee_principal_id = @readerRoleId
                  AND permission_entry.class = 0
                  AND permission_entry.major_id = 0
                  AND permission_entry.permission_name = N'CONNECT'
                  AND permission_entry.state = 'G'
              )
              OR (
                  permission_entry.grantee_principal_id = @readerRoleId
                  AND permission_entry.class = 1
                  AND permission_entry.major_id = OBJECT_ID(N'[blog].[published_posts]')
                  AND permission_entry.minor_id = 0
                  AND permission_entry.permission_name = N'SELECT'
                  AND permission_entry.state = 'G'
              )
              OR (
                  permission_entry.grantee_principal_id = @adminRoleId
                  AND permission_entry.class = 0
                  AND permission_entry.major_id = 0
                  AND permission_entry.permission_name = N'CONNECT'
                  AND permission_entry.state = 'G'
              )
              OR (
                  permission_entry.grantee_principal_id = @adminRoleId
                  AND permission_entry.class = 1
                  AND permission_entry.major_id = OBJECT_ID(N'[blog].[posts]')
                  AND permission_entry.minor_id = 0
                  AND permission_entry.permission_name IN (
                      N'SELECT',
                      N'INSERT',
                      N'UPDATE',
                      N'DELETE'
                  )
                  AND permission_entry.state = 'G'
              )
          )
    )
        THROW 51000, 'A runtime role has an unexpected direct permission or grant option.', 1;

    IF NOT EXISTS (
        SELECT 1
        FROM sys.database_permissions
        WHERE grantee_principal_id = @readerRoleId
          AND class = 0
          AND major_id = 0
          AND permission_name = N'CONNECT'
          AND state = 'G'
    )
        OR NOT EXISTS (
            SELECT 1
            FROM sys.database_permissions
            WHERE grantee_principal_id = @readerRoleId
              AND class = 1
              AND major_id = OBJECT_ID(N'[blog].[published_posts]')
              AND minor_id = 0
              AND permission_name = N'SELECT'
              AND state = 'G'
        )
        OR NOT EXISTS (
            SELECT 1
            FROM sys.database_permissions
            WHERE grantee_principal_id = @adminRoleId
              AND class = 0
              AND major_id = 0
              AND permission_name = N'CONNECT'
              AND state = 'G'
        )
        OR EXISTS (
            SELECT expected_permission.permission_name
            FROM (VALUES
                (N'SELECT'),
                (N'INSERT'),
                (N'UPDATE'),
                (N'DELETE')
            ) AS expected_permission(permission_name)
            WHERE NOT EXISTS (
                SELECT 1
                FROM sys.database_permissions AS permission_entry
                WHERE permission_entry.grantee_principal_id = @adminRoleId
                  AND permission_entry.class = 1
                  AND permission_entry.major_id = OBJECT_ID(N'[blog].[posts]')
                  AND permission_entry.minor_id = 0
                  AND permission_entry.permission_name = expected_permission.permission_name
                  AND permission_entry.state = 'G'
            )
        )
        THROW 51000, 'One or more required runtime role grants are missing.', 1;

IF EXISTS (
    SELECT 1
    FROM sys.database_permissions AS permission_entry
    WHERE permission_entry.grantee_principal_id = @publicPrincipalId
      AND permission_entry.class = 4
      AND permission_entry.permission_name = N'IMPERSONATE'
      AND permission_entry.state IN ('G', 'W')
)
    THROW 51000, 'PUBLIC has an unexpected IMPERSONATE grant on a database principal.', 1;

IF EXISTS (
    SELECT 1
    FROM sys.database_permissions AS permission_entry
    LEFT JOIN sys.objects AS user_object
      ON permission_entry.class = 1
     AND user_object.object_id = permission_entry.major_id
    LEFT JOIN sys.schemas AS user_schema
      ON permission_entry.class = 3
     AND user_schema.schema_id = permission_entry.major_id
    WHERE permission_entry.grantee_principal_id = @publicPrincipalId
      AND (
          (
              permission_entry.class = 0
              AND (
                  permission_entry.permission_name <> N'CONNECT'
                  OR permission_entry.state <> 'G'
              )
          )
          OR (
              permission_entry.class = 3
              AND user_schema.name NOT IN (N'sys', N'information_schema')
              AND permission_entry.state IN ('G', 'W', 'D')
          )
          OR (
              permission_entry.class = 1
              AND user_object.is_ms_shipped = 0
              AND permission_entry.state IN ('G', 'W', 'D')
          )
      )
)
    THROW 51000, 'PUBLIC has database permissions beyond CONNECT or permissions on user-defined schemas/objects.', 1;

IF OBJECT_ID(N'tempdb..#PermissionChecks') IS NOT NULL
    DROP TABLE #PermissionChecks;

CREATE TABLE #PermissionChecks (
    principal_name sysname NOT NULL,
    securable_name sysname NOT NULL,
    securable_class nvarchar(60) NOT NULL,
    permission_name sysname NOT NULL,
    expected_permission int NOT NULL,
    actual_permission int NULL
);

BEGIN TRY
    EXECUTE AS USER = N'blog_public_reader';

    INSERT INTO #PermissionChecks (
        principal_name,
        securable_name,
        securable_class,
        permission_name,
        expected_permission,
        actual_permission
    )
    SELECT
        N'blog_public_reader',
        checks.securable_name,
        checks.securable_class,
        checks.permission_name,
        checks.expected_permission,
        HAS_PERMS_BY_NAME(
            checks.securable_name,
            checks.securable_class,
            checks.permission_name
        )
    FROM (VALUES
        (DB_NAME(), N'DATABASE', N'CONNECT', 1),
        (DB_NAME(), N'DATABASE', N'CONTROL', 0),
        (DB_NAME(), N'DATABASE', N'ALTER ANY USER', 0),
        (DB_NAME(), N'DATABASE', N'ALTER ANY ROLE', 0),
        (DB_NAME(), N'DATABASE', N'ALTER ANY SCHEMA', 0),
        (DB_NAME(), N'DATABASE', N'CREATE TABLE', 0),
        (DB_NAME(), N'DATABASE', N'CREATE VIEW', 0),
        (N'blog', N'SCHEMA', N'SELECT', 0),
        (N'blog', N'SCHEMA', N'INSERT', 0),
        (N'blog', N'SCHEMA', N'UPDATE', 0),
        (N'blog', N'SCHEMA', N'DELETE', 0),
        (N'blog', N'SCHEMA', N'ALTER', 0),
        (N'blog', N'SCHEMA', N'CONTROL', 0),
        (N'blog', N'SCHEMA', N'TAKE OWNERSHIP', 0),
        (N'health', N'SCHEMA', N'SELECT', 0),
        (N'health', N'SCHEMA', N'INSERT', 0),
        (N'health', N'SCHEMA', N'UPDATE', 0),
        (N'health', N'SCHEMA', N'DELETE', 0),
        (N'health', N'SCHEMA', N'ALTER', 0),
        (N'health', N'SCHEMA', N'CONTROL', 0),
        (N'health', N'SCHEMA', N'TAKE OWNERSHIP', 0),
        (N'genealogy', N'SCHEMA', N'SELECT', 0),
        (N'genealogy', N'SCHEMA', N'INSERT', 0),
        (N'genealogy', N'SCHEMA', N'UPDATE', 0),
        (N'genealogy', N'SCHEMA', N'DELETE', 0),
        (N'genealogy', N'SCHEMA', N'ALTER', 0),
        (N'genealogy', N'SCHEMA', N'CONTROL', 0),
        (N'genealogy', N'SCHEMA', N'TAKE OWNERSHIP', 0),
        (N'blog.published_posts', N'OBJECT', N'SELECT', 1),
        (N'blog.published_posts', N'OBJECT', N'INSERT', 0),
        (N'blog.published_posts', N'OBJECT', N'UPDATE', 0),
        (N'blog.published_posts', N'OBJECT', N'DELETE', 0),
        (N'blog.published_posts', N'OBJECT', N'ALTER', 0),
        (N'blog.published_posts', N'OBJECT', N'CONTROL', 0),
        (N'blog.published_posts', N'OBJECT', N'TAKE OWNERSHIP', 0),
        (N'blog.posts', N'OBJECT', N'SELECT', 0),
        (N'blog.posts', N'OBJECT', N'INSERT', 0),
        (N'blog.posts', N'OBJECT', N'UPDATE', 0),
        (N'blog.posts', N'OBJECT', N'DELETE', 0),
        (N'blog.posts', N'OBJECT', N'ALTER', 0),
        (N'blog.posts', N'OBJECT', N'CONTROL', 0),
        (N'blog.posts', N'OBJECT', N'TAKE OWNERSHIP', 0),
        (N'health.daily_metrics', N'OBJECT', N'SELECT', 0),
        (N'health.daily_metrics', N'OBJECT', N'INSERT', 0),
        (N'health.daily_metrics', N'OBJECT', N'UPDATE', 0),
        (N'health.daily_metrics', N'OBJECT', N'DELETE', 0),
        (N'health.daily_metrics', N'OBJECT', N'ALTER', 0),
        (N'health.daily_metrics', N'OBJECT', N'CONTROL', 0),
        (N'health.daily_metrics', N'OBJECT', N'TAKE OWNERSHIP', 0),
        (N'genealogy.individuals', N'OBJECT', N'SELECT', 0),
        (N'genealogy.individuals', N'OBJECT', N'INSERT', 0),
        (N'genealogy.individuals', N'OBJECT', N'UPDATE', 0),
        (N'genealogy.individuals', N'OBJECT', N'DELETE', 0),
        (N'genealogy.individuals', N'OBJECT', N'ALTER', 0),
        (N'genealogy.individuals', N'OBJECT', N'CONTROL', 0),
        (N'genealogy.individuals', N'OBJECT', N'TAKE OWNERSHIP', 0),
        (N'genealogy.families', N'OBJECT', N'SELECT', 0),
        (N'genealogy.families', N'OBJECT', N'INSERT', 0),
        (N'genealogy.families', N'OBJECT', N'UPDATE', 0),
        (N'genealogy.families', N'OBJECT', N'DELETE', 0),
        (N'genealogy.families', N'OBJECT', N'ALTER', 0),
        (N'genealogy.families', N'OBJECT', N'CONTROL', 0),
        (N'genealogy.families', N'OBJECT', N'TAKE OWNERSHIP', 0),
        (N'genealogy.family_children', N'OBJECT', N'SELECT', 0),
        (N'genealogy.family_children', N'OBJECT', N'INSERT', 0),
        (N'genealogy.family_children', N'OBJECT', N'UPDATE', 0),
        (N'genealogy.family_children', N'OBJECT', N'DELETE', 0),
        (N'genealogy.family_children', N'OBJECT', N'ALTER', 0),
        (N'genealogy.family_children', N'OBJECT', N'CONTROL', 0),
        (N'genealogy.family_children', N'OBJECT', N'TAKE OWNERSHIP', 0)
    ) AS checks (
        securable_name,
        securable_class,
        permission_name,
        expected_permission
    );

    REVERT;
END TRY
BEGIN CATCH
    IF USER_NAME() = N'blog_public_reader'
        REVERT;
    THROW;
END CATCH;

BEGIN TRY
    EXECUTE AS USER = N'blog_admin_runtime';

    INSERT INTO #PermissionChecks (
        principal_name,
        securable_name,
        securable_class,
        permission_name,
        expected_permission,
        actual_permission
    )
    SELECT
        N'blog_admin_runtime',
        checks.securable_name,
        checks.securable_class,
        checks.permission_name,
        checks.expected_permission,
        HAS_PERMS_BY_NAME(
            checks.securable_name,
            checks.securable_class,
            checks.permission_name
        )
    FROM (VALUES
        (DB_NAME(), N'DATABASE', N'CONNECT', 1),
        (DB_NAME(), N'DATABASE', N'CONTROL', 0),
        (DB_NAME(), N'DATABASE', N'ALTER ANY USER', 0),
        (DB_NAME(), N'DATABASE', N'ALTER ANY ROLE', 0),
        (DB_NAME(), N'DATABASE', N'ALTER ANY SCHEMA', 0),
        (DB_NAME(), N'DATABASE', N'CREATE TABLE', 0),
        (DB_NAME(), N'DATABASE', N'CREATE VIEW', 0),
        (N'blog', N'SCHEMA', N'SELECT', 0),
        (N'blog', N'SCHEMA', N'INSERT', 0),
        (N'blog', N'SCHEMA', N'UPDATE', 0),
        (N'blog', N'SCHEMA', N'DELETE', 0),
        (N'blog', N'SCHEMA', N'ALTER', 0),
        (N'blog', N'SCHEMA', N'CONTROL', 0),
        (N'blog', N'SCHEMA', N'TAKE OWNERSHIP', 0),
        (N'health', N'SCHEMA', N'SELECT', 0),
        (N'health', N'SCHEMA', N'INSERT', 0),
        (N'health', N'SCHEMA', N'UPDATE', 0),
        (N'health', N'SCHEMA', N'DELETE', 0),
        (N'health', N'SCHEMA', N'ALTER', 0),
        (N'health', N'SCHEMA', N'CONTROL', 0),
        (N'health', N'SCHEMA', N'TAKE OWNERSHIP', 0),
        (N'genealogy', N'SCHEMA', N'SELECT', 0),
        (N'genealogy', N'SCHEMA', N'INSERT', 0),
        (N'genealogy', N'SCHEMA', N'UPDATE', 0),
        (N'genealogy', N'SCHEMA', N'DELETE', 0),
        (N'genealogy', N'SCHEMA', N'ALTER', 0),
        (N'genealogy', N'SCHEMA', N'CONTROL', 0),
        (N'genealogy', N'SCHEMA', N'TAKE OWNERSHIP', 0),
        (N'blog.posts', N'OBJECT', N'SELECT', 1),
        (N'blog.posts', N'OBJECT', N'INSERT', 1),
        (N'blog.posts', N'OBJECT', N'UPDATE', 1),
        (N'blog.posts', N'OBJECT', N'DELETE', 1),
        (N'blog.posts', N'OBJECT', N'ALTER', 0),
        (N'blog.posts', N'OBJECT', N'CONTROL', 0),
        (N'blog.posts', N'OBJECT', N'TAKE OWNERSHIP', 0),
        (N'blog.published_posts', N'OBJECT', N'SELECT', 0),
        (N'blog.published_posts', N'OBJECT', N'INSERT', 0),
        (N'blog.published_posts', N'OBJECT', N'UPDATE', 0),
        (N'blog.published_posts', N'OBJECT', N'DELETE', 0),
        (N'blog.published_posts', N'OBJECT', N'ALTER', 0),
        (N'blog.published_posts', N'OBJECT', N'CONTROL', 0),
        (N'blog.published_posts', N'OBJECT', N'TAKE OWNERSHIP', 0),
        (N'health.daily_metrics', N'OBJECT', N'SELECT', 0),
        (N'health.daily_metrics', N'OBJECT', N'INSERT', 0),
        (N'health.daily_metrics', N'OBJECT', N'UPDATE', 0),
        (N'health.daily_metrics', N'OBJECT', N'DELETE', 0),
        (N'health.daily_metrics', N'OBJECT', N'ALTER', 0),
        (N'health.daily_metrics', N'OBJECT', N'CONTROL', 0),
        (N'health.daily_metrics', N'OBJECT', N'TAKE OWNERSHIP', 0),
        (N'genealogy.individuals', N'OBJECT', N'SELECT', 0),
        (N'genealogy.individuals', N'OBJECT', N'INSERT', 0),
        (N'genealogy.individuals', N'OBJECT', N'UPDATE', 0),
        (N'genealogy.individuals', N'OBJECT', N'DELETE', 0),
        (N'genealogy.individuals', N'OBJECT', N'ALTER', 0),
        (N'genealogy.individuals', N'OBJECT', N'CONTROL', 0),
        (N'genealogy.individuals', N'OBJECT', N'TAKE OWNERSHIP', 0),
        (N'genealogy.families', N'OBJECT', N'SELECT', 0),
        (N'genealogy.families', N'OBJECT', N'INSERT', 0),
        (N'genealogy.families', N'OBJECT', N'UPDATE', 0),
        (N'genealogy.families', N'OBJECT', N'DELETE', 0),
        (N'genealogy.families', N'OBJECT', N'ALTER', 0),
        (N'genealogy.families', N'OBJECT', N'CONTROL', 0),
        (N'genealogy.families', N'OBJECT', N'TAKE OWNERSHIP', 0),
        (N'genealogy.family_children', N'OBJECT', N'SELECT', 0),
        (N'genealogy.family_children', N'OBJECT', N'INSERT', 0),
        (N'genealogy.family_children', N'OBJECT', N'UPDATE', 0),
        (N'genealogy.family_children', N'OBJECT', N'DELETE', 0),
        (N'genealogy.family_children', N'OBJECT', N'ALTER', 0),
        (N'genealogy.family_children', N'OBJECT', N'CONTROL', 0),
        (N'genealogy.family_children', N'OBJECT', N'TAKE OWNERSHIP', 0)
    ) AS checks (
        securable_name,
        securable_class,
        permission_name,
        expected_permission
    );

    REVERT;
END TRY
BEGIN CATCH
    IF USER_NAME() = N'blog_admin_runtime'
        REVERT;
    THROW;
END CATCH;

IF EXISTS (
    SELECT 1
    FROM #PermissionChecks
    WHERE actual_permission IS NULL
       OR actual_permission <> expected_permission
)
BEGIN
    SELECT
        principal_name,
        securable_name,
        securable_class,
        permission_name,
        expected_permission,
        actual_permission
    FROM #PermissionChecks
    WHERE actual_permission IS NULL
       OR actual_permission <> expected_permission
    ORDER BY principal_name, securable_name, permission_name;

    THROW 51000, 'Effective runtime permissions do not match the approved design.', 1;
END;

SELECT
    principal_name,
    securable_name,
    securable_class,
    permission_name,
    actual_permission
FROM #PermissionChecks
ORDER BY principal_name, securable_name, permission_name;

PRINT 'PASS: public reader can select only the published-posts view; admin runtime has CRUD only on blog.posts; neither can access health or genealogy objects.';
