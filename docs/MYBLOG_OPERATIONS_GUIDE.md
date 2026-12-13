# My Blog Operations Guide

Updated: 2026-12-13

## Architecture

Current production is Vercel plus Supabase. The approved migration target is Azure Static Web Apps Free using hybrid Next.js plus Azure SQL. The design separates:

- Next.js application and Auth.js
- Azure SQL database with `blog`, `health`, and `genealogy` schemas
- Public SQL identity reading `blog.published_posts`
- Admin SQL identity writing `blog.posts`
- Microsoft personal-account authentication with one allowlisted OIDC subject

The checked-in workflow uses `Azure/static-web-apps-deploy@v1` for the approved Static Web Apps target. Its `app_location: "/"` and empty `api_location`/`output_location` are consistent with a hybrid Next.js deployment where App Router pages and Route Handlers remain in the application. Microsoft OAuth and Admin CRUD remain server-side Next.js routes; they are not Azure Static Web Apps-managed authentication features.

## Database and permissions

Expected contained principals:

- `blog_public_reader`: public reads only
- `blog_admin_runtime`: authenticated, server-authorized admin CRUD

Run provisioning and verification only against the approved isolated staging database, with a principal that can inspect principals, memberships, objects, schemas, permissions, and `PUBLIC`. Never execute the verification scripts against production without an approved change window.

The application must enforce authorization independently of database credentials. Do not use owner, migration, or provisioning credentials at runtime.

## Authentication and admin login

Configure a Microsoft Entra application for personal Microsoft accounts and register the exact environment callback:

`/api/auth/callback/microsoft-entra-id`

Admin access is granted only when the OIDC subject equals the configured allowlist value. On a second device, use the same Microsoft account and the same environment URL; complete the OAuth flow again. Do not copy session cookies or secrets between devices.

## Posts

1. Sign in at `/login`.
2. Open `/admin`.
3. Create a draft or edit an existing post.
4. Set publication state and dates deliberately.
5. Save through the server API.
6. Confirm the public page exposes only published content.

Publishing requires the admin session and server-side authorization. Never edit production data during staging validation.

## Environment variable names

Values are intentionally omitted:

| Variable | Use |
|---|---|
| `AUTH_SECRET` | Auth.js session encryption |
| `AUTH_MICROSOFT_ENTRA_ID_ID` | Microsoft client ID |
| `AUTH_MICROSOFT_ENTRA_ID_SECRET` | Microsoft client secret |
| `AUTH_ADMIN_SUBJECT` | Exact allowlisted OIDC subject |
| `AUTH_URL` | Environment public HTTPS URL |
| `AZURE_SQL_SERVER` | Azure SQL host |
| `AZURE_SQL_DATABASE` | Runtime database |
| `AZURE_SQL_PUBLIC_USERNAME` | Must be `blog_public_reader` |
| `AZURE_SQL_PUBLIC_PASSWORD` | Public database password |
| `AZURE_SQL_ADMIN_USERNAME` | Must be `blog_admin_runtime` |
| `AZURE_SQL_ADMIN_PASSWORD` | Admin database password |
| `AZURE_SQL_TARGET_KIND` | Migration script staging guard |
| `NEXT_PUBLIC_SUPABASE_URL` | Legacy Supabase application/migration configuration |
| `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_DEFAULT_KEY` | Legacy Supabase publishable key |
| `SUPABASE_SERVICE_ROLE_KEY` | Legacy migration-only secret; never expose to the browser |

## Deployment workflow

The current GitHub Actions workflow triggers on pushes and pull requests targeting `migrate-azure` and calls the Azure Static Web Apps deploy action. It contains a deployment secret reference. This workflow must not be triggered overnight and must be reviewed before staging/production use.

Before enabling deployment:

- confirm the hosting target;
- configure environment secrets in the approved platform;
- verify build and runtime environment separation;
- test staging first;
- retain Vercel/Supabase for rollback.

## Cost monitoring

Confirm Azure free-tier eligibility, quotas, region, SQL compute/storage limits, and alert thresholds before provisioning. Set a budget and alert below the first unexpected-charge threshold. A resource being labelled “Free” is not proof that all dependent resources are free.

## Backup and recovery

Before migration, create an immutable, access-controlled backup of all source tables, including types, dates, Unicode, arrays, keys, and row counts. Record checksum, timestamp, and restore owner outside the repository. Test restoration into an isolated environment before cutover.

## Troubleshooting

- **Admin denied:** verify `AUTH_ADMIN_SUBJECT`, provider tenant, callback URL, `AUTH_URL`, and system time; do not broaden authorization to email matching.
- **SQL connection failure:** verify server/database names, contained-user credentials, firewall/network policy, TLS, and serverless resume; do not log secrets.
- **Public post missing:** verify publication state, `blog.published_posts`, public credentials, and cache headers.
- **OAuth callback failure:** verify the exact redirect URI and host-specific `AUTH_URL`; inspect only sanitized server diagnostics.
- **Deployment failure:** inspect the GitHub Actions run and build logs for non-secret errors; do not rerun against production blindly.

## Rollback

Keep the current Vercel/Supabase deployment active until Azure has passed application, data, auth, and operational checks. Roll back by restoring the prior routing/hosting configuration, disabling Azure writes, and reconciling any staged writes before retrying. Do not destroy Azure resources or source data as part of rollback.
