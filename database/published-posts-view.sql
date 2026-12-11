-- Review-only Azure SQL script.
-- Adds a published-only view; it does not alter tables or data.
-- Run against sql-myblog-18091996 / blog-staging only.

SET ANSI_NULLS ON;
SET QUOTED_IDENTIFIER ON;

IF DB_NAME() <> N'blog-staging'
    OR CONVERT(nvarchar(256), SERVERPROPERTY('ServerName')) <> N'sql-myblog-18091996'
    THROW 51000, 'Wrong SQL Server or database; expected sql-myblog-18091996/blog-staging.', 1;

IF SCHEMA_ID(N'blog') IS NULL
    THROW 51000, 'Expected blog schema is missing.', 1;

IF OBJECT_ID(N'[blog].[posts]', N'U') IS NULL
    THROW 51000, 'Expected blog.posts table is missing.', 1;

IF OBJECT_ID(N'[blog].[published_posts]') IS NOT NULL
    THROW 51000, 'blog.published_posts already exists; inspect it before proceeding.', 1;

DECLARE @postsOwnerId int;
DECLARE @blogSchemaOwnerId int;

SELECT
    @postsOwnerId = COALESCE(posts.principal_id, blog_schema.principal_id),
    @blogSchemaOwnerId = blog_schema.principal_id
FROM sys.objects AS posts
JOIN sys.schemas AS blog_schema
  ON blog_schema.schema_id = posts.schema_id
WHERE posts.object_id = OBJECT_ID(N'[blog].[posts]');

IF @postsOwnerId IS NULL
    OR @postsOwnerId <> @blogSchemaOwnerId
    THROW 51000, 'blog.posts has a different owner from the blog schema; review ownership chaining before creating the view.', 1;

-- CREATE VIEW must be the first statement in its batch. Execute this one
-- statement as a separate dynamic batch so the safety checks remain in-script.
EXEC sys.sp_executesql N'
CREATE VIEW [blog].[published_posts]
AS
SELECT
    [id],
    [slug],
    [title_en],
    [title_vi],
    [excerpt_en],
    [excerpt_vi],
    [content_en],
    [content_vi],
    [category],
    [date_publish],
    [date_update],
    [lang]
FROM [blog].[posts]
WHERE [published] = CONVERT(bit, 1);';
