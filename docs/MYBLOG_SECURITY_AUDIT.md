# My Blog Security Audit

Updated: 2026-12-13

## SQL permission verification

**Status: PASS offline; NOT VERIFIED against SQL Server.**

The verification scripts now:

- Require the documented database/server target and expected staging objects.
- Fail closed when the executing principal lacks `VIEW DEFINITION`.
- Preserve existing public and runtime-user permission checks.
- Cover database permission class 4.
- Reject `PUBLIC` `IMPERSONATE` grants in grant and grant-with-option states.
- Keep runtime roles and users restricted to the approved permission classes.

Validation:

```text
node --test database/verify-runtime-permissions.test.js
12 passed
node --check database/verify-runtime-permissions.test.js
passed
git diff --check
passed
```

SQL was not executed. Live syntax, metadata visibility, and staging state remain unverified.

## Genealogy and family privacy

**Status: NOT VERIFIED; no active application surface found.**

The repository contains genealogy migration/schema planning, but no current family page, family API route, or family repository under `app/`. The future design must keep family and health records server-only, require explicit authorization, avoid public caching, and never expose private rows through a public route. Supabase RLS does not automatically transfer to Azure SQL.

No genealogy code was changed because there is no active surface to patch safely. Opening a family feature requires a separate threat model, authorization contract, tests, and approval.

## HTTP security headers

**Status: PASS static; NOT VERIFIED in a running browser or deployed response.**

`next.config.mjs` applies to every route:

- `Content-Security-Policy`
- `X-Content-Type-Options: nosniff`
- `Referrer-Policy: strict-origin-when-cross-origin`
- `X-Frame-Options: DENY`

CSP also uses `frame-ancestors 'none'`, blocks plugins, permits same-origin application traffic, and allows Microsoft OAuth form actions. It retains `unsafe-inline` for current Next.js compatibility; this is a hardening compromise, not a final CSP guarantee.

Validation:

```text
node --test next.config.test.js
2 passed
npx eslint next.config.mjs next.config.test.js
passed
git diff --check
passed
```

Remaining verification: production build, response-header smoke test, `/login`, Auth.js callback navigation, and representative browser pages.

## Known security controls

- Admin navigation and every admin API require the allowlisted Microsoft OIDC subject.
- Admin writes require an exact configured origin and JSON content type where applicable.
- Azure SQL uses separate public/admin contained users, TLS encryption, and certificate validation.
- Secrets must remain server-side and out of `NEXT_PUBLIC_*`, logs, source control, and browser requests.
