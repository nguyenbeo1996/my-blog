-- Supabase SQL Editor compatible: plain PostgreSQL SQL only.
-- Run as the authorized database administrator after:
-- 1. cleanup-migration-reader-disable.sql has succeeded; and
-- 2. every session using my_blog_migration_reader has disconnected.
-- DROP ROLE uses RESTRICT semantics; unexpected dependencies stop and roll back cleanup.

BEGIN;

DO $preflight$
DECLARE
    reader_oid oid;
    source_table text;
BEGIN
    SELECT oid
    INTO reader_oid
    FROM pg_roles
    WHERE rolname = 'my_blog_migration_reader'
      AND NOT rolcanlogin
      AND NOT rolsuper
      AND NOT rolcreatedb
      AND NOT rolcreaterole
      AND NOT rolreplication
      AND NOT rolbypassrls;

    IF reader_oid IS NULL THEN
        RAISE EXCEPTION
            'Expected disabled, non-administrative migration reader was not found';
    END IF;

    IF EXISTS (
        SELECT 1
        FROM pg_stat_activity
        WHERE usename = 'my_blog_migration_reader'
    ) THEN
        RAISE EXCEPTION
            'Migration reader still has active sessions; disconnect them before cleanup';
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
        RAISE EXCEPTION 'Current role must own all source tables to remove policies';
    END IF;

    FOREACH source_table IN ARRAY ARRAY[
        'public.posts',
        'public.daily_metrics',
        'public.individuals',
        'public.families'
    ]
    LOOP
        IF NOT EXISTS (
            SELECT 1
            FROM pg_class AS c
            JOIN pg_namespace AS n ON n.oid = c.relnamespace
            JOIN pg_policy AS p ON p.polrelid = c.oid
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
            RAISE EXCEPTION
                'Refusing to remove a missing or unexpected policy on %',
                source_table;
        END IF;
    END LOOP;
END
$preflight$;

ALTER ROLE my_blog_migration_reader
    RESET default_transaction_read_only;

DROP POLICY my_blog_migration_reader_select
    ON public.posts;
DROP POLICY my_blog_migration_reader_select
    ON public.daily_metrics;
DROP POLICY my_blog_migration_reader_select
    ON public.individuals;
DROP POLICY my_blog_migration_reader_select
    ON public.families;

REVOKE SELECT ON TABLE
    public.posts,
    public.daily_metrics,
    public.individuals,
    public.families
    FROM my_blog_migration_reader;

REVOKE SELECT ON SEQUENCE public.posts_id_seq
    FROM my_blog_migration_reader;

REVOKE USAGE ON SCHEMA public
    FROM my_blog_migration_reader;

REVOKE CONNECT ON DATABASE postgres
    FROM my_blog_migration_reader;

DO $check_dependencies$
DECLARE
    reader_oid oid;
BEGIN
    SELECT oid
    INTO reader_oid
    FROM pg_roles
    WHERE rolname = 'my_blog_migration_reader';

    IF EXISTS (
        SELECT 1
        FROM pg_auth_members
        WHERE member = reader_oid OR roleid = reader_oid
    ) THEN
        RAISE EXCEPTION
            'Role membership dependencies remain; cleanup rolled back';
    END IF;

    IF EXISTS (
        SELECT 1
        FROM pg_shdepend
        WHERE refclassid = 'pg_authid'::regclass
          AND refobjid = reader_oid
    ) THEN
        RAISE EXCEPTION
            'Unexpected role dependencies remain; cleanup rolled back';
    END IF;
END
$check_dependencies$;

DROP ROLE my_blog_migration_reader;

COMMIT;
