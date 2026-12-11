-- Supabase SQL Editor compatible: plain PostgreSQL SQL only.
-- Run as the authorized database administrator after migration is complete.
-- Disconnect all migration-reader sessions after this script succeeds.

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
      AND rolcanlogin
      AND NOT rolsuper
      AND NOT rolcreatedb
      AND NOT rolcreaterole
      AND NOT rolreplication
      AND NOT rolbypassrls;

    IF reader_oid IS NULL THEN
        RAISE EXCEPTION
            'Expected enabled, non-administrative migration reader was not found';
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
        RAISE EXCEPTION 'Current role must own all source tables to verify policies';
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
                'Expected dedicated migration policy does not exactly match on %',
                source_table;
        END IF;
    END LOOP;
END
$preflight$;

ALTER ROLE my_blog_migration_reader NOLOGIN;

COMMIT;
