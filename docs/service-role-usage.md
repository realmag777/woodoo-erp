# Privileged database access (service role and `withSystem`)

Server code reaches the database as the acting user (role `authenticated` with the user's JWT
claims), so Row Level Security applies to everyone (DIRECTRICES 2.7). Two paths bypass RLS:

- `withSystem(job, fn)` from `core/db`: a transaction as the connection's own role, with actor
  type `system` and the job name in `app.system_job` (DIRECTRICES 3.4);
- the Supabase service-role (secret) key.

Both are used only for system jobs that have no acting user, and every such use is listed here.
A use that is not listed is a review failure: `tests/security/with-system-guard.test.ts` fails when
`withSystem` appears in a file that is not in this table, or when a job in `systemJobs`
(`core/db/transaction.ts`) is missing here. The raw client (`core/db/client`) and the `postgres`
driver are confined to `core/db/` as well (ESLint `no-restricted-imports`, plus the same test for
dynamic imports and `require`), so no code can open its own connection around these rules.

Not counted as uses: `core/db/` itself (the definition) and test code (`tests/`, `*.test.ts`), which
creates fixture users through its own connection (`tests/helpers/db.ts`) and is never shipped.

| Where (file / function) | Job | Why there is no acting user | Tables touched | Added in |
| ----------------------- | --- | --------------------------- | -------------- | -------- |
| `scripts/db/sync-permissions.mts` / `main` | `permissions-sync` | Writes the default role permissions from the core and the module manifests at reset, seed and deploy time | `app.core_role_permissions` | 2.2a |
