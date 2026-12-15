# Migration utilities — archival status

**NOT PRODUCTION-READY.** These migration utilities and SQL scripts are retained for review and historical context, not as instructions or approval to run a migration or change a live database. Offline tests do not establish database permissions, source-system object provenance, data integrity in a live environment, or deployment safety.

The migration-reader setup and verification scripts deliberately stop because the provenance of reachable system routines and the definitions of system views have not been independently established. Two associated tests remain TODO. Cleanup, migration, incremental loading and reconciliation also require independent review, appropriate authorization and environment-specific runtime validation before any use.

The reconciliation utility requires `AZURE_SQL_STAGING_DATABASE` to identify the target database. Its connection configuration and target-identity comparison use the same required value; the target server and user are also checked separately. Do not record configuration values or credentials in this document.

Some local migration files contain exact Health/Family count snapshots. They are not approved for a sanitized public backup as-is. Do not publish private architecture documentation, original images, secrets, environment files, personal datasets or local custom agents merely because they are present in the worktree.

The deployed website and data are outside the scope of this archival status. No migration or database operation is required to maintain this document.
