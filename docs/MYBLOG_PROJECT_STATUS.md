# My Blog Project Status

Updated: 2026-12-13

## Current baseline

- Repository: `nguyenbeo1996/my-blog`
- Branch: `migrate-azure`
- Application: Next.js 16, React 19, Auth.js Microsoft consumer-tenant sign-in
- Current production: Vercel/Supabase
- Migration target: Azure Static Web Apps Free (hybrid Next.js) plus Azure SQL
- Worktree protection: existing SQL edits and `.github/agents/` are preserved; no commit, push, deployment, Azure operation, database execution, or production access was performed overnight.

## Milestones

| Milestone | Status | Evidence |
|---|---|---|
| SQL security verification | PASS offline / NOT VERIFIED live | Class 4 checks, PUBLIC `IMPERSONATE` detection, metadata visibility guards, and 12 focused tests |
| Genealogy privacy | NOT VERIFIED / no app surface found | No family pages or family APIs exist under `app/`; genealogy appears in migration/schema planning only |
| HTTP security headers | PASS static / NOT VERIFIED runtime | CSP, `nosniff`, referrer policy, and framing protection added; 2 focused tests pass |
| Production readiness | NOT VERIFIED | Operations, cutover, rollback, and deployment mismatch are documented below |

## Files changed overnight

- `MIGRATE-AZURE.md`
- `database/runtime-principals.sql`
- `database/verify-runtime-permissions.sql`
- `database/verify-runtime-permissions.test.js`
- `next.config.mjs`
- `next.config.test.js`
- `docs/MYBLOG_PROJECT_STATUS.md`
- `docs/MYBLOG_SECURITY_AUDIT.md`
- `docs/MYBLOG_OPERATIONS_GUIDE.md`
- `docs/MYBLOG_CUTOVER_PLAN.md`
- `docs/MYBLOG_OVERNIGHT_REPORT.md`

The existing untracked `.github/agents/` profiles were not modified.

## Approval gates

1. Confirm the Azure Static Web Apps resource, environment variables, and staging hostname.
2. Approve any live staging SQL verification and migration window.
3. Confirm the exact admin Microsoft account subject and environment-specific OAuth redirect URIs.
4. Approve the final Supabase-to-Azure reconciliation and production cutover.
