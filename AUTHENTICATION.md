# Microsoft Personal Account authentication

Auth.js handles Microsoft sign-in through the Microsoft Entra ID OIDC provider.
The provider uses the canonical issuer for Microsoft's consumer tenant,
`https://login.microsoftonline.com/9188040d-6c67-4c5b-b112-36a304b66dad/v2.0`.
This matches the issuer advertised by Microsoft's consumer discovery document.
The account must be a Personal Microsoft Account. The app requests only
`openid profile email`; it does not call Microsoft Graph or request `User.Read`.

## Local environment

Keep values in the git-ignored `.env.local`; never use a `NEXT_PUBLIC_` prefix.

| Variable | Required | Purpose |
| --- | --- | --- |
| `AUTH_SECRET` | Yes | Random secret of at least 32 characters used to encrypt Auth.js JWT sessions |
| `AUTH_MICROSOFT_ENTRA_ID_ID` | Yes | Entra application (client) ID |
| `AUTH_MICROSOFT_ENTRA_ID_SECRET` | Yes | Entra client-secret value |
| `AUTH_ADMIN_SUBJECT` | For Admin access | Exact OIDC `sub` for the one permitted Microsoft account; unset or empty means access is denied |
| `AUTH_URL` | Required for production Admin writes | Public HTTPS base URL for this environment; optional on localhost |

Register this Web redirect URI exactly:

`http://localhost:3000/api/auth/callback/microsoft-entra-id`

The allowlist uses the provider account identifier derived from OIDC `sub`,
not email or username. `sub` is immutable for this application but is
pairwise/app-specific; replacing the Entra app registration can change it.
Until `AUTH_ADMIN_SUBJECT` is configured, Auth.js sessions receive
`user.isAdmin = false` and `getAdminSession()` returns `null`.

Auth.js uses encrypted JWT sessions and its default HTTP-only, SameSite=Lax
cookie settings. Secure cookies are enabled in production and disabled for
plain-HTTP localhost development. The Next.js proxy protects Admin page
navigation, and each Admin API performs its own server-side authorization.
Admin POST, PATCH and DELETE requests also require an `Origin` that exactly
matches the origin of `AUTH_URL`; POST and PATCH require
`Content-Type: application/json`. In production, a missing, invalid or
non-HTTPS `AUTH_URL` disables Admin writes with a 503 response. Configure it
separately for the staging and production hostnames before deploying this
change. A request through a different hostname will be rejected, even if it
reaches the same deployment. In local development, when `AUTH_URL` is unset,
the request origin is accepted only for localhost, `127.0.0.1` or `::1`.
Requests without an `Origin` are rejected. The checks do not trust forwarded
host headers; configure the public URL even when a reverse proxy is used.
The legacy Supabase migration script and unused client helpers remain separate
from the application runtime. Staging configuration must use its own
environment-specific secrets and redirect URI.
