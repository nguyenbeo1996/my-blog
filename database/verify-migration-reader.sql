-- Supabase SQL Editor compatible: plain PostgreSQL SQL only.
-- Run this by connecting as my_blog_migration_reader, not as postgres.

BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY;

DO $verify$
DECLARE
    reader_oid oid;
    source_table text;
    visible_count bigint;
BEGIN
    IF current_user <> 'my_blog_migration_reader' THEN
        RAISE EXCEPTION 'Connect directly as my_blog_migration_reader';
    END IF;

    SELECT oid
    INTO reader_oid
    FROM pg_roles
    WHERE rolname = current_user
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
        RAISE EXCEPTION 'Migration reader has unexpected role memberships';
    END IF;

    IF current_setting('transaction_read_only') <> 'on' THEN
        RAISE EXCEPTION 'Verification transaction is not read-only';
    END IF;

    IF NOT has_database_privilege(
        current_user, current_database(), 'CONNECT'
    ) OR NOT has_schema_privilege(current_user, 'public', 'USAGE') THEN
        RAISE EXCEPTION 'Missing required database or schema privilege';
    END IF;

    IF has_database_privilege(
        current_user, current_database(), 'CREATE'
    ) OR has_schema_privilege(current_user, 'public', 'CREATE') THEN
        RAISE EXCEPTION 'Unexpected CREATE privilege';
    END IF;

    FOREACH source_table IN ARRAY ARRAY[
        'public.posts',
        'public.daily_metrics',
        'public.individuals',
        'public.families'
    ]
    LOOP
        IF NOT has_table_privilege(current_user, source_table, 'SELECT') THEN
            RAISE EXCEPTION 'Missing SELECT on %', source_table;
        END IF;

        IF has_table_privilege(
            current_user, source_table, 'INSERT'
        ) OR has_table_privilege(
            current_user, source_table, 'UPDATE'
        ) OR has_table_privilege(
            current_user, source_table, 'DELETE'
        ) OR has_table_privilege(
            current_user, source_table, 'TRUNCATE'
        ) OR has_table_privilege(
            current_user, source_table, 'MAINTAIN'
        ) OR has_any_column_privilege(
            current_user, source_table, 'INSERT'
        ) OR has_any_column_privilege(
            current_user, source_table, 'UPDATE'
        ) THEN
            RAISE EXCEPTION 'Unexpected write privilege on %', source_table;
        END IF;

        IF NOT EXISTS (
            SELECT 1
            FROM pg_class AS c
            JOIN pg_namespace AS n ON n.oid = c.relnamespace
            JOIN pg_policy AS p ON p.polrelid = c.oid
            WHERE n.nspname = 'public'
              AND c.relname = split_part(source_table, '.', 2)
              AND c.relrowsecurity
              AND p.polname = 'my_blog_migration_reader_select'
              AND p.polcmd = 'r'
              AND p.polpermissive
              AND p.polroles = ARRAY[reader_oid]::oid[]
              AND pg_get_expr(p.polqual, p.polrelid) = 'true'
              AND p.polwithcheck IS NULL
              AND obj_description(p.oid, 'pg_policy')
                    = 'my-blog migration reader temporary policy v1'
        ) THEN
            RAISE EXCEPTION 'RLS is disabled or reader SELECT policy is missing on %', source_table;
        END IF;
    END LOOP;

    IF NOT has_sequence_privilege(
        current_user, 'public.posts_id_seq', 'SELECT'
    ) THEN
        RAISE EXCEPTION 'Missing SELECT on public.posts_id_seq';
    END IF;

    IF has_sequence_privilege(
        current_user, 'public.posts_id_seq', 'USAGE'
    ) OR has_sequence_privilege(
        current_user, 'public.posts_id_seq', 'UPDATE'
    ) THEN
        RAISE EXCEPTION 'Unexpected write-capable sequence privilege';
    END IF;

    SELECT COUNT(*) INTO visible_count FROM public.posts;
    IF visible_count <> 4 THEN
        RAISE EXCEPTION 'posts visible count mismatch: expected 4, got %', visible_count;
    END IF;

    SELECT COUNT(*) INTO visible_count FROM public.daily_metrics;
    IF visible_count <> 2455 THEN
        RAISE EXCEPTION 'daily_metrics visible count mismatch: expected 2455, got %', visible_count;
    END IF;

    SELECT COUNT(*) INTO visible_count FROM public.individuals;
    IF visible_count <> 29 THEN
        RAISE EXCEPTION 'individuals visible count mismatch: expected 29, got %', visible_count;
    END IF;

    SELECT COUNT(*) INTO visible_count FROM public.families;
    IF visible_count <> 8 THEN
        RAISE EXCEPTION 'families visible count mismatch: expected 8, got %', visible_count;
    END IF;
END
$verify$;

SELECT
    (SELECT COUNT(*) FROM public.posts) AS posts_count,
    (SELECT COUNT(*) FROM public.daily_metrics) AS daily_metrics_count,
    (SELECT COUNT(*) FROM public.individuals) AS individuals_count,
    (SELECT COUNT(*) FROM public.families) AS families_count;

COMMIT;
