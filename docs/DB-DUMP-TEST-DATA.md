# Test-data dump procedure

Status of the dump itself: `NOT_RUN`.

This procedure does not run a seed and does not touch a local database. It
stays `NOT_RUN` until Task 10 has inventoried the server and can create a
separately named non-production acceptance database and role.

## Scope

- Acceptance accounts ADMIN, TENANT and EMPLOYEE exist only in that
  acceptance database.
- They are created through `prisma:bootstrap-admin` and the admin user
  interface.
- Strong credentials are stored only in the external local test-user file
  outside Git. They are never copied into production, into this repository,
  or into transfer artifacts.
- The dump must not invent business documents, helpdesk requests or personal
  data.

## After acceptance on the inventoried server

1. Create the separately named acceptance database and role. Do not reuse the
   production database.
2. Run committed `prisma migrate deploy` only against that acceptance database.
3. Create the three acceptance accounts through bootstrap/admin interfaces.
4. Confirm schema and row counts for buildings, premises and photos against
   the approved catalog invariants (7 / 7 / 85).
5. Run `pg_dump --format=custom` against the acceptance database only.
6. Restore the dump into another disposable server database.
7. Verify schema and counts on the disposable restore target.
8. Store the dump outside Git with a SHA-256 checksum.
9. Drop the disposable restore database.

## What this file does not authorize

- Local PostgreSQL, Docker or occupied ports
- Production dump or restore
- Copying acceptance accounts into production
- Committing dumps, credentials or `TEST_USERS_LOCAL.txt`
