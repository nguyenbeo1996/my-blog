# Azure SQL runtime configuration

The Azure SQL repository is server-only and uses separate contained database
users for public reads and admin writes. Do not use migration, provisioning, or
database-owner credentials for application runtime.

## Environment variables

Set these only in the server environment (for local development, use a
git-ignored local environment file):

| Variable | Purpose |
| --- | --- |
| `AZURE_SQL_SERVER` | Azure SQL server hostname, without a protocol or port |
| `AZURE_SQL_DATABASE` | Runtime database name |
| `AZURE_SQL_PUBLIC_USERNAME` | `blog_public_reader` contained user |
| `AZURE_SQL_PUBLIC_PASSWORD` | Password for the public reader |
| `AZURE_SQL_ADMIN_USERNAME` | `blog_admin_runtime` contained user |
| `AZURE_SQL_ADMIN_PASSWORD` | Password for the admin runtime user |

Both usernames and both passwords must be distinct. The connection pools use
TLS encryption and verify the server certificate (`encrypt: true`,
`trustServerCertificate: false`). Do not add any of these values to
`NEXT_PUBLIC_*` variables, client components, source control, logs, or browser
requests.

Connection and request timeouts are 120 seconds to allow for transient
connectivity delays and Azure SQL serverless resume.

The public pool reads only `blog.published_posts`; the admin pool uses
`blog.posts` for CRUD. API routes must still authenticate and authorize every
admin operation on the server before calling the admin repository methods.
Database credentials alone are not application authorization.
