-- Review-only Azure SQL script.
-- The contained SQL users are provisioned separately with locally prompted
-- passwords; no password or password placeholder belongs in this file.
-- This script creates narrowly scoped roles and grants only.
-- Run against sql-myblog-18091996 / blog-staging as a database security
-- administrator with complete visibility of database principals, role
-- memberships, objects, schemas and permissions (including PUBLIC).
-- Insufficient metadata visibility can cause security checks to miss grants.

IF DB_NAME() <> N'blog-staging'
    OR CONVERT(nvarchar(256), SERVERPROPERTY('ServerName')) <> N'sql-myblog-18091996'
    THROW 51000, 'Wrong SQL Server or database; expected sql-myblog-18091996/blog-staging.', 1;

IF USER_NAME() IN (N'blog_public_reader', N'blog_admin_runtime')
    THROW 51000, 'Run this script as a database security administrator, not a runtime user.', 1;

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
    THROW 51000, 'blog.published_posts and blog.posts do not have the same effective owner; review view ownership chaining before granting access.', 1;

IF NOT EXISTS (
    SELECT 1
    FROM sys.database_principals
    WHERE name = N'blog_public_reader'
      AND type = 'S'
      AND authentication_type_desc = N'DATABASE'
)
    THROW 51000, 'Provision contained SQL user blog_public_reader securely before assigning permissions.', 1;

IF NOT EXISTS (
    SELECT 1
    FROM sys.database_principals
    WHERE name = N'blog_admin_runtime'
      AND type = 'S'
      AND authentication_type_desc = N'DATABASE'
)
    THROW 51000, 'Provision contained SQL user blog_admin_runtime securely before assigning permissions.', 1;

IF DATABASE_PRINCIPAL_ID(N'blog_public_reader_role') IS NOT NULL
    OR DATABASE_PRINCIPAL_ID(N'blog_admin_runtime_role') IS NOT NULL
    THROW 51000, 'A runtime role already exists; inspect its membership and permissions before proceeding.', 1;

DECLARE @publicPrincipalId int = DATABASE_PRINCIPAL_ID(N'public');
DECLARE @readerPrincipalId int = DATABASE_PRINCIPAL_ID(N'blog_public_reader');
DECLARE @adminPrincipalId int = DATABASE_PRINCIPAL_ID(N'blog_admin_runtime');

IF HAS_PERMS_BY_NAME(DB_NAME(), N'DATABASE', N'VIEW DEFINITION') IS NULL
    OR HAS_PERMS_BY_NAME(DB_NAME(), N'DATABASE', N'VIEW DEFINITION') <> 1
    THROW 51000, 'Complete database metadata visibility is required; grant VIEW DEFINITION or run as a principal with equivalent visibility.', 1;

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
    THROW 51000, 'PUBLIC has database permissions beyond CONNECT or permissions on user-defined schemas/objects; review inherited access before proceeding.', 1;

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
    THROW 51000, 'A runtime user has an unexpected direct permission; only a plain database CONNECT grant is allowed before role assignment.', 1;

IF EXISTS (
    SELECT 1
    FROM sys.database_role_members AS role_member
    JOIN sys.database_principals AS role_principal
      ON role_principal.principal_id = role_member.role_principal_id
    WHERE role_member.member_principal_id IN (
        @readerPrincipalId,
        @adminPrincipalId
    )
      AND role_principal.name <> N'public'
)
    THROW 51000, 'A runtime user already belongs to a database role; review inherited permissions before proceeding.', 1;

BEGIN TRY
    BEGIN TRANSACTION;

    CREATE ROLE [blog_public_reader_role] AUTHORIZATION [dbo];
    CREATE ROLE [blog_admin_runtime_role] AUTHORIZATION [dbo];

    ALTER ROLE [blog_public_reader_role] ADD MEMBER [blog_public_reader];
    ALTER ROLE [blog_admin_runtime_role] ADD MEMBER [blog_admin_runtime];

    GRANT CONNECT TO [blog_public_reader_role];
    GRANT CONNECT TO [blog_admin_runtime_role];

    GRANT SELECT
        ON OBJECT::[blog].[published_posts]
        TO [blog_public_reader_role];

    GRANT SELECT, INSERT, UPDATE, DELETE
        ON OBJECT::[blog].[posts]
        TO [blog_admin_runtime_role];

    COMMIT TRANSACTION;
END TRY
BEGIN CATCH
    IF XACT_STATE() <> 0
        ROLLBACK TRANSACTION;
    THROW;
END CATCH;
