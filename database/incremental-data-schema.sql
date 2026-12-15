-- REVIEW ONLY. This is not an executable migration until independently
-- reviewed, the target identified, and the leading stop deliberately removed.
-- Existing schemas may carry permissions: audit them before creating tables.
THROW 51000, 'Review-only draft: execution is not approved.', 1;

-- After approval, require complete metadata visibility, the approved server
-- and database identity, and confirmation that these four names are absent.
-- Stop rather than change or adopt any existing object.
IF SCHEMA_ID(N'health') IS NULL OR SCHEMA_ID(N'genealogy') IS NULL
    THROW 51000, 'Required schemas are absent; review schema creation and permissions separately.', 1;

IF OBJECT_ID(N'health.daily_metrics') IS NOT NULL
    OR OBJECT_ID(N'genealogy.individuals') IS NOT NULL
    OR OBJECT_ID(N'genealogy.families') IS NOT NULL
    OR OBJECT_ID(N'genealogy.family_children') IS NOT NULL
    THROW 51000, 'A target object exists; stop and review it.', 1;

SET XACT_ABORT ON;
BEGIN TRY
    BEGIN TRANSACTION;

    CREATE TABLE health.daily_metrics (
        [date] date NOT NULL,
        steps_xiaomi float(53) NULL,
        distance_km float(53) NULL,
        hr_avg float(53) NULL,
        hr_min float(53) NULL,
        hr_max float(53) NULL,
        resting_hr float(53) NULL,
        spo2_avg float(53) NULL,
        stress_avg float(53) NULL,
        calories float(53) NULL,
        sleep_sessions float(53) NULL,
        sleep_total_hours float(53) NULL,
        longest_sleep_hours float(53) NULL,
        steps_iphone float(53) NULL,
        steps_final float(53) NULL,
        steps_source nvarchar(max) NULL,
        CONSTRAINT PK_health_daily_metrics PRIMARY KEY CLUSTERED ([date])
    );

    CREATE TABLE genealogy.individuals (
        id nvarchar(50) COLLATE Latin1_General_100_BIN2 NOT NULL,
        full_name nvarchar(max) NULL,
        given_name nvarchar(max) NULL,
        surname nvarchar(max) NULL,
        sex nvarchar(max) NULL,
        birth_year nvarchar(max) NULL,
        birth_place nvarchar(max) NULL,
        death_year nvarchar(max) NULL,
        death_place nvarchar(max) NULL,
        photo_url nvarchar(max) NULL,
        family_child nvarchar(max) NULL,
        created_at datetime2(6) NULL
            CONSTRAINT DF_genealogy_individuals_created_at DEFAULT (SYSUTCDATETIME()),
        CONSTRAINT PK_genealogy_individuals PRIMARY KEY CLUSTERED (id)
    );

    CREATE TABLE genealogy.families (
        id nvarchar(50) COLLATE Latin1_General_100_BIN2 NOT NULL,
        husband_id nvarchar(50) COLLATE Latin1_General_100_BIN2 NULL,
        wife_id nvarchar(50) COLLATE Latin1_General_100_BIN2 NULL,
        children_was_null bit NOT NULL
            CONSTRAINT DF_genealogy_families_children_was_null DEFAULT (1),
        created_at datetime2(6) NULL
            CONSTRAINT DF_genealogy_families_created_at DEFAULT (SYSUTCDATETIME()),
        CONSTRAINT PK_genealogy_families PRIMARY KEY CLUSTERED (id),
        CONSTRAINT FK_genealogy_families_husband
            FOREIGN KEY (husband_id) REFERENCES genealogy.individuals(id)
            ON DELETE NO ACTION ON UPDATE NO ACTION,
        CONSTRAINT FK_genealogy_families_wife
            FOREIGN KEY (wife_id) REFERENCES genealogy.individuals(id)
            ON DELETE NO ACTION ON UPDATE NO ACTION
    );

    CREATE TABLE genealogy.family_children (
        family_id nvarchar(50) COLLATE Latin1_General_100_BIN2 NOT NULL,
        [ordinal] int NOT NULL,
        child_value nvarchar(max) NULL,
        CONSTRAINT PK_genealogy_family_children PRIMARY KEY CLUSTERED (family_id, [ordinal]),
        CONSTRAINT CK_genealogy_family_children_ordinal CHECK ([ordinal] >= 1),
        CONSTRAINT FK_genealogy_family_children_family
            FOREIGN KEY (family_id) REFERENCES genealogy.families(id)
            ON DELETE NO ACTION ON UPDATE NO ACTION
    );

    COMMIT TRANSACTION;
END TRY
BEGIN CATCH
    IF XACT_STATE() <> 0 ROLLBACK TRANSACTION;
    THROW;
END CATCH;
