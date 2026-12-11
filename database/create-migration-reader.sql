-- Supabase SQL Editor compatible: plain PostgreSQL SQL only.
-- Run as the authorized database administrator in the postgres database.
-- Set the password separately with interactive psql \password; never add it here.

BEGIN;

DO $preflight$
BEGIN
    IF current_database() <> 'postgres' THEN
        RAISE EXCEPTION 'Connect to the postgres database before setup';
    END IF;

    IF EXISTS (
        SELECT 1
        FROM pg_roles
        WHERE rolname = 'my_blog_migration_reader'
    ) THEN
        RAISE EXCEPTION
            'Migration reader already exists; inspect it instead of recreating it';
    END IF;

    IF (
        SELECT COUNT(*)
        FROM pg_class AS c
        JOIN pg_namespace AS n ON n.oid = c.relnamespace
        WHERE n.nspname = 'public'
          AND c.relname IN ('posts', 'daily_metrics', 'individuals', 'families')
          AND c.relkind IN ('r', 'p')
          AND c.relrowsecurity
    ) <> 4 THEN
        RAISE EXCEPTION
            'Expected all four source tables with RLS enabled';
    END IF;

    IF EXISTS (
        SELECT 1
        FROM pg_class AS c
        JOIN pg_namespace AS n ON n.oid = c.relnamespace
        WHERE n.nspname = 'public'
          AND c.relname IN ('posts', 'daily_metrics', 'individuals', 'families')
          AND c.relkind IN ('r', 'p')
          AND c.relowner <> (SELECT oid FROM pg_roles WHERE rolname = current_user)
    ) THEN
        RAISE EXCEPTION
            'Current role must own all source tables to safely manage their policies';
    END IF;

    IF NOT EXISTS (
        SELECT 1
        FROM pg_class AS c
        JOIN pg_namespace AS n ON n.oid = c.relnamespace
        WHERE n.nspname = 'public'
          AND c.relname = 'posts_id_seq'
          AND c.relkind = 'S'
    ) THEN
        RAISE EXCEPTION 'Expected sequence public.posts_id_seq was not found';
    END IF;

    IF EXISTS (
        SELECT 1
        FROM pg_class AS c
        JOIN pg_namespace AS n ON n.oid = c.relnamespace
        CROSS JOIN LATERAL aclexplode(
            COALESCE(c.relacl, acldefault('r'::"char", c.relowner))
        ) AS acl
        WHERE n.nspname = 'public'
          AND c.relname IN ('posts', 'daily_metrics', 'individuals', 'families')
          AND c.relkind IN ('r', 'p')
          AND acl.grantee = 0
          AND acl.privilege_type IN (
              'INSERT', 'UPDATE', 'DELETE', 'TRUNCATE', 'MAINTAIN'
          )
    ) THEN
        RAISE EXCEPTION
            'PUBLIC has write or maintenance privileges on a source table';
    END IF;

    IF EXISTS (
        SELECT 1
        FROM pg_attribute AS a
        JOIN pg_class AS c ON c.oid = a.attrelid
        JOIN pg_namespace AS n ON n.oid = c.relnamespace
        CROSS JOIN LATERAL aclexplode(a.attacl) AS acl
        WHERE n.nspname = 'public'
          AND c.relname IN ('posts', 'daily_metrics', 'individuals', 'families')
          AND a.attnum > 0
          AND NOT a.attisdropped
          AND acl.grantee = 0
          AND acl.privilege_type IN ('INSERT', 'UPDATE', 'REFERENCES')
    ) THEN
        RAISE EXCEPTION
            'PUBLIC has column-level write privileges on a source table';
    END IF;

    IF EXISTS (
        SELECT 1
        FROM pg_class AS c
        JOIN pg_namespace AS n ON n.oid = c.relnamespace
        CROSS JOIN LATERAL aclexplode(
            COALESCE(c.relacl, acldefault('S'::"char", c.relowner))
        ) AS acl
        WHERE n.nspname = 'public'
          AND c.relname = 'posts_id_seq'
          AND c.relkind = 'S'
          AND acl.grantee = 0
          AND acl.privilege_type IN ('USAGE', 'UPDATE')
    ) THEN
        RAISE EXCEPTION
            'PUBLIC has write-capable privileges on posts_id_seq';
    END IF;

    IF EXISTS (
        SELECT 1
        FROM pg_namespace AS n
        CROSS JOIN LATERAL aclexplode(
            COALESCE(n.nspacl, acldefault('n'::"char", n.nspowner))
        ) AS acl
        WHERE n.nspname = 'public'
          AND acl.grantee = 0
          AND acl.privilege_type = 'CREATE'
    ) THEN
        RAISE EXCEPTION 'PUBLIC can CREATE in schema public';
    END IF;

    IF EXISTS (
        SELECT 1
        FROM pg_database AS d
        CROSS JOIN LATERAL aclexplode(
            COALESCE(d.datacl, acldefault('d'::"char", d.datdba))
        ) AS acl
        WHERE d.datname = current_database()
          AND acl.grantee = 0
          AND acl.privilege_type = 'CREATE'
    ) THEN
        RAISE EXCEPTION 'PUBLIC can CREATE databases';
    END IF;

    IF EXISTS (
        SELECT 1
        FROM pg_policy AS p
        JOIN pg_class AS c ON c.oid = p.polrelid
        JOIN pg_namespace AS n ON n.oid = c.relnamespace
        WHERE n.nspname = 'public'
          AND c.relname IN ('posts', 'daily_metrics', 'individuals', 'families')
          AND p.polname = 'my_blog_migration_reader_select'
    ) THEN
        RAISE EXCEPTION
            'A policy with the migration policy name already exists; inspect before setup';
    END IF;
END
$preflight$;

CREATE ROLE my_blog_migration_reader
    LOGIN
    NOINHERIT
    NOSUPERUSER
    NOCREATEDB
    NOCREATEROLE
    NOREPLICATION
    NOBYPASSRLS;

GRANT CONNECT ON DATABASE postgres
    TO my_blog_migration_reader;

GRANT USAGE ON SCHEMA public
    TO my_blog_migration_reader;

GRANT SELECT ON TABLE
    public.posts,
    public.daily_metrics,
    public.individuals,
    public.families
    TO my_blog_migration_reader;

-- The migration script reads last_value from this sequence.
-- SELECT does not permit nextval() or sequence updates.
GRANT SELECT ON SEQUENCE public.posts_id_seq
    TO my_blog_migration_reader;

ALTER ROLE my_blog_migration_reader
    SET default_transaction_read_only = on;

CREATE POLICY my_blog_migration_reader_select
    ON public.posts
    FOR SELECT
    TO my_blog_migration_reader
    USING (true);

CREATE POLICY my_blog_migration_reader_select
    ON public.daily_metrics
    FOR SELECT
    TO my_blog_migration_reader
    USING (true);

CREATE POLICY my_blog_migration_reader_select
    ON public.individuals
    FOR SELECT
    TO my_blog_migration_reader
    USING (true);

CREATE POLICY my_blog_migration_reader_select
    ON public.families
    FOR SELECT
    TO my_blog_migration_reader
    USING (true);

COMMENT ON POLICY my_blog_migration_reader_select ON public.posts
    IS 'my-blog migration reader temporary policy v1';
COMMENT ON POLICY my_blog_migration_reader_select ON public.daily_metrics
    IS 'my-blog migration reader temporary policy v1';
COMMENT ON POLICY my_blog_migration_reader_select ON public.individuals
    IS 'my-blog migration reader temporary policy v1';
COMMENT ON POLICY my_blog_migration_reader_select ON public.families
    IS 'my-blog migration reader temporary policy v1';

DO $verify_setup$
DECLARE
    reader_oid oid;
    source_table text;
BEGIN
    SELECT oid
    INTO reader_oid
    FROM pg_roles
    WHERE rolname = 'my_blog_migration_reader'
      AND rolcanlogin
      AND NOT rolsuper
      AND NOT rolcreatedb
      AND NOT rolcreaterole
      AND NOT rolreplication
      AND NOT rolbypassrls;

    IF reader_oid IS NULL THEN
        RAISE EXCEPTION 'Migration reader has unexpected role attributes';
    END IF;

    IF EXISTS (
        SELECT 1
        FROM pg_auth_members
        WHERE member = reader_oid
    ) THEN
        RAISE EXCEPTION 'Migration reader unexpectedly has role memberships';
    END IF;

    IF has_database_privilege(
        'my_blog_migration_reader', current_database(), 'CREATE'
    ) OR has_schema_privilege(
        'my_blog_migration_reader', 'public', 'CREATE'
    ) THEN
        RAISE EXCEPTION 'Migration reader unexpectedly has CREATE privileges';
    END IF;

    FOREACH source_table IN ARRAY ARRAY[
        'public.posts',
        'public.daily_metrics',
        'public.individuals',
        'public.families'
    ]
    LOOP
        IF NOT has_table_privilege(
            'my_blog_migration_reader', source_table, 'SELECT'
        ) THEN
            RAISE EXCEPTION 'Missing SELECT on %', source_table;
        END IF;

        IF has_table_privilege(
            'my_blog_migration_reader', source_table, 'INSERT'
        ) OR has_table_privilege(
            'my_blog_migration_reader', source_table, 'UPDATE'
        ) OR has_table_privilege(
            'my_blog_migration_reader', source_table, 'DELETE'
        ) OR has_table_privilege(
            'my_blog_migration_reader', source_table, 'TRUNCATE'
        ) OR has_table_privilege(
            'my_blog_migration_reader', source_table, 'MAINTAIN'
        ) OR has_any_column_privilege(
            'my_blog_migration_reader', source_table, 'INSERT'
        ) OR has_any_column_privilege(
            'my_blog_migration_reader', source_table, 'UPDATE'
        ) THEN
            RAISE EXCEPTION 'Unexpected write privilege on %', source_table;
        END IF;

        IF NOT EXISTS (
            SELECT 1
            FROM pg_policy AS p
            JOIN pg_class AS c ON c.oid = p.polrelid
            JOIN pg_namespace AS n ON n.oid = c.relnamespace
            WHERE n.nspname = 'public'
              AND c.relname = split_part(source_table, '.', 2)
              AND p.polname = 'my_blog_migration_reader_select'
              AND p.polcmd = 'r'
              AND p.polpermissive
              AND p.polroles = ARRAY[reader_oid]::oid[]
              AND pg_get_expr(p.polqual, p.polrelid) = 'true'
              AND p.polwithcheck IS NULL
              AND obj_description(p.oid, 'pg_policy')
                    = 'my-blog migration reader temporary policy v1'
        ) THEN
            RAISE EXCEPTION 'Missing or unexpected reader policy on %', source_table;
        END IF;
    END LOOP;

    IF NOT has_sequence_privilege(
        'my_blog_migration_reader', 'public.posts_id_seq', 'SELECT'
    ) THEN
        RAISE EXCEPTION 'Missing SELECT on public.posts_id_seq';
    END IF;

    IF has_sequence_privilege(
        'my_blog_migration_reader', 'public.posts_id_seq', 'USAGE'
    ) OR has_sequence_privilege(
        'my_blog_migration_reader', 'public.posts_id_seq', 'UPDATE'
    ) THEN
        RAISE EXCEPTION 'Unexpected write-capable privilege on posts_id_seq';
    END IF;
END
$verify_setup$;

COMMIT;
