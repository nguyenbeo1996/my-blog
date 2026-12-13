# My Blog Cutover Plan

Updated: 2026-12-13

## Status

**NOT VERIFIED and not approved for execution.** This is a staged plan only. No live database, Azure resource, DNS, Vercel, or Supabase operation was performed.

## Preconditions

1. Confirm the approved Azure Static Web Apps Free resource, staging hostname, and environment configuration.
2. Provision an isolated staging database and verify its server/database identity.
3. Confirm source row counts, keys, nullability, Unicode, dates, arrays, and constraints.
4. Create and test a complete source backup.
5. Configure staging-only Auth.js and Azure SQL secrets.
6. Run the offline test suite, build, and browser smoke tests.
7. Execute SQL permission verification with complete metadata visibility.
8. Reconcile source and target row counts and deterministic checksums.

## Reconciliation

Compare, at minimum:

- row counts for `posts`, `daily_metrics`, `individuals`, and `families`;
- family child-array null/empty semantics and ordinals;
- primary/foreign keys and unique slugs;
- publication state and dates;
- representative Unicode and long-content samples;
- target identity next value;
- public view results versus source published rows.

Any mismatch blocks cutover. Resolve it in staging; never “fix” production by guessing.

## Cutover sequence

1. Announce a maintenance window and freeze source writes.
2. Take a final source backup and record counts/checksums.
3. Run the approved migration against staging/target using the reviewed script.
4. Run permission verification and application smoke tests.
5. Validate Microsoft login from more than one device.
6. Switch the approved hosting/routing target only after explicit approval.
7. Monitor errors, auth failures, SQL latency, and public/admin behavior.
8. Keep Vercel/Supabase available for rollback until the observation window closes.

## Rollback triggers

Rollback if any of the following occur:

- data count/checksum mismatch;
- unauthorized admin access or public private-data exposure;
- OAuth callback or admin writes fail;
- repeated SQL connection or timeout failures;
- unexpected cost or deployment behavior.

## Rollback sequence

1. Stop or disable Azure writes.
2. Restore traffic to the last known-good Vercel/Supabase deployment.
3. Preserve logs and migration artifacts without secrets.
4. Reconcile any writes made during the observation window.
5. Diagnose in staging and obtain approval before another attempt.

## Explicitly blocked overnight

- Live migration or SQL execution
- Azure provisioning or deployment
- DNS/routing changes
- Vercel/Supabase changes
- Production data access
