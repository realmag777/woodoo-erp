# Privileged database access (service role and `withSystem`)

Server code reaches the database as the acting user (role `authenticated` with the user's JWT
claims), so Row Level Security applies to everyone (DIRECTRICES 2.7). Two paths bypass RLS:

- `withSystem(job, fn)` from `core/db`: a transaction as the connection's own role, with actor
  type `system` and the job name in `app.system_job` (DIRECTRICES 3.4);
- the Supabase service-role (secret) key.

Both are used only for system jobs that have no acting user, and every such use is listed here.
Writes of a system job to an audited table are audited with actor type `system` and need no
operation (`operation_id` is NULL only for them, DIRECTRICES 3.4); every other actor's write
outside an operation is refused by the audit trigger.
A use that is not listed is a review failure: `tests/security/with-system-guard.test.ts` fails when
`withSystem` appears in a file that is not in this table, or when a job in `systemJobs`
(`core/db/transaction.ts`) is missing here. The raw client (`core/db/client`) and the `postgres`
driver are confined to `core/db/` as well (ESLint `no-restricted-imports`, plus the same test for
dynamic imports and `require`), so no code can open its own connection around these rules.

One more privileged writer is audited as `system` without being a job of ours: Supabase Auth's own
connection (session user `supabase_auth_admin`) when it deletes a user — the profile goes with it
through the foreign key, and `app.audit_row` records that delete with actor type `system` (stage
2.4). Any other write without actor context is still refused.

Not counted as uses: `core/db/` itself (the definition) and test code (`tests/`, `*.test.ts`), which
creates fixture users through its own connection (`tests/helpers/db.ts`) and is never shipped.

| Where (file / function) | Job | Why there is no acting user | Tables touched | Added in |
| ----------------------- | --- | --------------------------- | -------------- | -------- |
| `scripts/db/sync-permissions.mts` / `main` | `permissions-sync` | Writes the default role permissions from the core and the module manifests at reset, seed and deploy time | `app.core_role_permissions` | 2.2a |
| `core/auth/session-store.ts` / `lookupSession` | `session-lookup` | Runs inside `requireUser()` to decide whether a request has an acting user at all: after the access token's signature is verified, it checks that the token's session still exists (a signed-out session is refused at once, DIRECTRICES 14.3) and that the profile is active. `auth.sessions` is Supabase Auth's table and is not readable as `authenticated`. Reads one session, by the session id and user id of the verified token; writes nothing | reads `auth.sessions`, `auth.users`, `app.core_profiles` | 2.2b |
| `scripts/seed-users.mts` / `main` | `demo-users-seed` | Creates or updates the demo users at seed and reset time (sign-up is disabled, so no user exists to act as). Also uses the **secret (service-role) key** for the Supabase Auth admin API (`auth.admin.createUser` / `updateUserById` / `listUsers`). Refuses a non-local `SUPABASE_URL` unless `ALLOW_DEMO_SEED=1` | `auth.users` (admin API), `app.core_profiles` | 2.2b |
