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

The demo seed `supabase/seed.sql` (run by `npm run db:seed` through the Supabase CLI as the
database owner, local only; on a cloud demo by `npm run deploy:seed-demo`, which refuses without
`ALLOW_DEMO_SEED=1` and `DEMO_SEED_PASSWORD`, docs/deploy.md) writes the demo company into `app.core_settings` with actor type
`system` (stage 2.6a). A transaction running as `authenticated` or `anon` can no longer claim actor
type `system`: `app.actor_type()` answers `forged` for it, which every check refuses (2.6a).

Two database functions act beyond the acting user's own rights, on every path that deactivates a
profile (stage 2.6b), and are listed here for the same reason: `app.core_profiles_deactivated`
(an `AFTER UPDATE` trigger of `app.core_profiles`, `SECURITY DEFINER`) deletes the user's rows
in `auth.sessions` — their refresh tokens go with them — so their next request is signed out, and
sets `disabled_at` on their access keys; `app.core_profiles_last_admin` reads every profile to
keep one active admin. Both run inside the administrator's own audited operation; they write
nothing else. One more `SECURITY DEFINER` function is granted to `authenticated` for the profile
guard: `app.current_operation_is_self(target)` reads the operation open in the caller's own
transaction (`app.operation_id`) and its undone operation, and answers only whether it is limited
to `target`'s profile (a `profile_self` operation or its undo); it returns a boolean and writes
nothing. A caller can put any id in that setting, so at most it tells whether a given operation id
(a random uuid) is a profile change of a given person; writing still needs the operation to be open
for that caller (app.audit_row).

Three more `SECURITY DEFINER` functions, granted to `authenticated` for the audit page and undo
(stage 2.7b, `supabase/migrations/20261129120000_core_audit_page.sql`), read the audit log past its
policy (another person's entries need the `audit` capability since 2.7b). None of them writes
anything; each returns nothing when its guard fails:

- `app.operation_undo_entries(op)` reads `app.core_audit_log` (the entries of operation `op`) and
  `app.core_operations` (that operation). Callers: the change engine's undo preview and apply
  (`core/changes/undo.ts` `readAuditEntries`), as the person, agent or integration undoing. Guard:
  the operation is visible to the caller (`app.operation_visible`), the caller holds `undo`, and
  holds write on **every** subject the operation touched — what applying the undo needs anyway.
  At most it reveals the before/after values of one operation the caller could already undo, i.e.
  of records the caller may write.
- `app.operation_later_changes(op)` reads `app.core_audit_log` (entries after operation `op` on
  the records it wrote, by any actor) and `app.core_operations` (that operation). Callers: the undo
  preview's overwrite warning (`core/changes/undo.ts` `findOverwrites`). Guard: the operation is
  visible to the caller (`app.operation_visible`), and only entries of subjects the caller may read
  (`app.can(subject, 'read')`) are returned. At most it reveals which columns (and which custom
  field keys) of those records changed later and the ids of the operations that changed them —
  names, never values, never who.
- `app.audit_people()` reads `app.core_profiles` (user id and display name of every profile,
  active or not). Callers: the audit page's actor column, person filter and search
  (`core/audit/service.ts` `people`, `core/audit/query.ts` search). Guard: the caller holds the
  `audit` capability (`app.can('audit', 'write')`: people only, never a key or a non-human actor).
  At most it reveals the names of the company's people to an auditor — no e-mail, role or state.

`app.readable_audit_subjects()`, used by the audit log policy, is not `SECURITY DEFINER`: it runs
`app.can` as the caller over the subjects listed in `app.core_audited_tables`.

The record timeline, the mention picker and the notifications bell (stage 2.8,
`supabase/migrations/20261130120000_core_timeline_notes.sql`) read past two policies — another
person's audit entries (2.7b) and other people's profiles — but only after checking one record
**under the caller's own RLS**. A `SECURITY DEFINER` function owned by the migration owner would
read that record past its table's policy, so the checked functions are owned by a dedicated role,
`app_record_reader`: `NOLOGIN`, no `BYPASSRLS`, owner of no table, a member of `authenticated`.
Inside them the record tables' `to authenticated` policies apply exactly as for the caller
(`auth.uid()`, `app.can` and the key come from the same transaction settings), through
`app.record_readable(subject, record)` — `SECURITY INVOKER`: `app.can(subject, 'read')` (keys:
key ∩ role) and the row visible in the subject's audited table. What they read past a policy comes
only from internal functions owned by the migration owner that only `app_record_reader` may
execute (`app.timeline_changes_internal`, `app.record_people_internal`, `app.mentionable_internal`,
`app.notifications_internal`, `app.operation_scoped_records_internal`). After the migration no
connection may `SET ROLE` to the reader: the migration owner keeps a membership without the SET and
INHERIT options, plus the ADMIN option it got implicitly by creating the role (PostgreSQL 16+). That
ADMIN option lets it administer the role (a later migration grants itself SET again to hand over a
new function); it grants no reading it does not have already — the migration owner has BYPASSRLS.
The reader's functions are read-only by rule: all `STABLE` (PostgreSQL refuses writes in them),
none writes anything (checked by `tests/security/rls-timeline.test.ts`); and the guards that tell
system jobs from people by `current_user` (previews, access keys, profiles) treat
`app_record_reader` as a person too, should one of its functions ever write. Each returns nothing
(or false) when its check fails. Only subjects with a timeline — models with a record page, flagged
`timeline` in `app.core_permission_subjects` by the permission sync — are answered by the first
three; company settings, module states and role permissions have no timeline:

- `app.record_timeline_changes(subject, record, before_at, before_key, limit)` reads
  `app.core_audit_log` (the record's entries, newest first, one page) and `app.core_operations`
  (each entry's operation kind, status, summary, undone). Callers: the timeline
  (`core/timeline/service.ts` `page`), as the person, agent or integration reading the record.
  Guard: a subject with a timeline, and the record is readable by the caller (above). At most it
  reveals the before/after values
  of a record the caller may read — the app then removes bookkeeping, excluded, secret-named and
  `visibleTo`-hidden fields with `core/audit/describe.ts` before anything reaches the browser.
- `app.record_people(subject, record)` reads `app.core_profiles` (user id and display name of the
  record's audit actors, note authors and mentioned people). Callers: the timeline's actor and
  mention names (`core/timeline/service.ts` `page`). Guard: a subject with a timeline, and the
  record is readable by the caller.
  At most it reveals the names of the people who changed or discussed a record the caller may read.
- `app.mentionable_people(subject, record, query, ids, limit)` reads `app.core_profiles` and
  `app.core_role_permissions` (active people whose role reads the subject; ids and names only, at
  most 20). Callers: the mention picker and the server-side resolution of a note's mentions
  (`core/timeline/service.ts` `mentionable`, `createNote`, `updateNote`). Guard: the caller may
  write a note (`app.can('core.note', 'write')`: a person, never a key), the subject has a
  timeline, and the record is readable by the caller. At most it reveals which colleagues can read a model the caller reads.
- `app.my_notifications(unread_only, limit)` reads `app.core_notifications` (the caller's own),
  `app.core_notes` (the note's text, whether it is deleted, whether it still mentions the caller)
  and `app.core_profiles` (the author's name). Callers: the bell (`core/timeline/notifications.ts`
  `unreadCount`, `list`). Guard: own rows only (`auth.uid()`, a person without key); each row says
  whether its record is readable now (`app.record_readable`), and the note's text is returned only
  when it is. At most it reveals that a person who mentioned the caller wrote a note on a record
  the caller can no longer read — never its text, title or address.
- `app.operation_records_readable(op)` reads, through `app.operation_scoped_records_internal`,
  which records of a record-scoped table (`app.core_audited_tables.record_scoped`: notes) operation
  `op` wrote in `app.core_audit_log`, and answers whether there is at least one and the caller may
  read every one of them (`app.record_readable`; a note is readable only with read on its own
  record). Callers: `app.operation_visible(op, user, key, subject)` — the policy of
  `app.core_operations` and the gates of `app.operation_begin` (undo), `app.operation_audit_subjects`,
  `app.operation_later_changes` and `app.operation_undo_entries` — for operations of a
  record-scoped subject that are not the caller's own. Before this, read on `core.note` (true for
  every person) made any note operation, and its entries through `app.operation_undo_entries`,
  visible to anyone with `undo`, whether or not they could read the note's record; the old
  three-argument `app.operation_visible` is dropped. At most it reveals whether the caller may read
  records it could read anyway — a boolean.

Three more `SECURITY DEFINER` functions of the same migration act beyond the caller's rights on
notes, inside the caller's own operation: the trigger `app.core_notes_guard` (reads the current
operation, for an undo the mentions the audit log recorded for that same note in the undone
operation — the only mentions an undo may write back without being mentionable now; never on a new
note —, and whether a mentioned person is mentionable — active, with read on the subject through
`app.mentionable_user`, which reads `app.core_profiles` and `app.core_role_permissions`),
the trigger `app.core_notes_notify` (writes `app.core_notifications`: one row per newly mentioned
person, never the author; nobody else may insert there), and `app.is_admin_person()` (whether the
caller is an active admin acting in person, for the notes policy). None of them is callable to read
data: the triggers run only on writes to `app.core_notes`, and `app.mentionable_user` is not
granted to anyone.

Module tables (stage 3a, `supabase/migrations/20261201120000_core_module_tables.sql` and the
modules' own migrations) add these `SECURITY DEFINER` functions, each answering only what its
caller may know:

- `app.subject_people(subject, ids)` reads `app.core_profiles`, `app.core_role_permissions`
  and `app.core_permission_subjects`: the active people whose role reads `subject` (ids and display
  names, at most 500), or those of `ids`. Callers: the generic data service (`core/data/service.ts`:
  the options and the titles of a relation to `core.user`, e.g. a deal's owner). Guard: `subject`
  is a model flagged `people` (it has a relation to people; the permission sync sets the flag —
  company settings, which every role reads, answer nothing) and `app.can(subject, 'read')` (keys:
  key ∩ role). At most it reveals which colleagues can read such a model the caller reads — the
  same as the mention list.
- `app.undo_cancels_created(subject, record)` reads `app.core_operations` and
  `app.core_audit_log`: whether the transaction's own operation is an undo, still applying, run by
  the caller (`auth.uid()` and the same key, or both without one), of an operation of that same
  actor — same user AND same key; another key of the same person, or no key against a key, is
  another actor — that created `record`. Caller: the soft-delete guard (`app.soft_delete_guard`,
  a trigger on every module table): whoever created a record may cancel their own creation by undo
  without the delete level (DIRECTRICES 3.6); cancelling someone else's needs `delete`. A boolean
  about the caller's own running operation.
- `app.crm_person_allowed(subject, user)` reads `app.core_profiles` and
  `app.core_role_permissions`: whether `user` is an active person whose role reads `subject`.
  Callers: only the crm guards (`app.crm_contacts_guard`, `app.crm_deals_guard`,
  `app.crm_activities_guard`, SECURITY DEFINER) on an owner or assignee change; not granted to
  anyone else (`authenticated` gets permission denied). A boolean.

Stage 4b (`supabase/migrations/20261203120000_core_operation_people.sql`) adds one
`SECURITY DEFINER` function for the bulk editor's history:

- `app.operation_people(ops uuid[])` reads `app.core_operations` and `app.core_profiles`: the
  display name of the person behind each of at most 200 bulk operations (kind `bulk`) the caller
  may see (`app.operation_visible`: their own, or any on a model they read). Callers: the history
  page of the bulk editor (`core/views/bulk/service.ts` `bulkHistoryForView`, after its own check
  of `bulk` and read on the model), as the person. Guards: a caller without the `bulk` capability
  (`app.can('bulk', 'write')`) gets nothing; an operation of another kind, or one the caller may
  not see, answers nothing. Names only (no e-mail, role or state), writes
  nothing. At most it reveals which colleagues changed a model the caller reads — what the record
  timeline already shows per record.

proxy.ts reads the module states before a page renders (`core/db/proxy-reads.ts`: its own
one-connection client, `set local role anon`, `app.module_states()` — the function the registry
already calls as `anon`). Not a system job and not privileged: no RLS is bypassed.
- The crm guards themselves (triggers) read the stage of a deal, the company of a contact and the
  deal of an activity past RLS, to keep their rules whatever the writer may read; they never
  return data, only refuse a write by constraint name.

Stage 4a (`supabase/migrations/20261202120000_core_append_only_uploads.sql`,
`supabase/migrations/20261202130000_inventory_schema.sql`):

- The inventory guards (triggers, `SECURITY DEFINER`) read past RLS to keep their rules whatever
  the writer may read, and never return data — they only refuse a write by constraint name:
  `app.inventory_products_guard` reads `app.core_settings` (the tax rate is one of the company's),
  `app.inventory_categories` (an active category) and `app.inventory_stock_moves` (a product with
  moves keeps its kind); `app.inventory_categories_guard` reads `app.inventory_products` and
  `app.inventory_categories` (a category in use is not deleted; a parent is active and not a
  descendant); `app.inventory_stock_moves_guard` reads `app.inventory_products`,
  `app.inventory_warehouses` and `app.inventory_stock_moves` (an active product and warehouse; a
  reversal is the exact opposite of its move).
- `app.inventory_document_move_allowed(kind, source_subject, source_id)` is not `SECURITY DEFINER`:
  used by the insert policy of `app.inventory_stock_moves`, it runs `app.can` as the caller and
  lets a sales document (an order or a delivery note, with write on it) reserve, release or issue
  stock without write on stock moves.
- `app.unreferenced_uploads(window_days, limit)` (not `SECURITY DEFINER`, no grant to anyone but
  its owner) reads `storage.objects`, the columns registered in `app.core_upload_columns` and
  `app.core_audit_log`: executed only by the system job `uploads-cleanup` below. It returns object
  names and writes nothing.

Not counted as uses: `core/db/` itself (the definition) and test code (`tests/`, `*.test.ts`), which
creates fixture users through its own connection (`tests/helpers/db.ts`) and is never shipped.

| Where (file / function) | Job | Why there is no acting user | Tables touched | Added in |
| ----------------------- | --- | --------------------------- | -------------- | -------- |
| `scripts/db/sync-permissions.mts` / `main` | `permissions-sync` | Writes the default role permissions from the core and the module manifests at reset, seed and deploy time; since 2.6b also gives every installed module its state row (enabled, existing rows untouched) and runs as actor type `system` on these audited tables | `app.core_permission_subjects`, `app.core_role_permissions`, `app.core_module_state` | 2.2a |
| `core/auth/session-store.ts` / `lookupSession` | `session-lookup` | Runs inside `requireUser()` to decide whether a request has an acting user at all: after the access token's signature is verified, it checks that the token's session still exists (a signed-out session is refused at once, DIRECTRICES 14.3) and that the profile is active. `auth.sessions` is Supabase Auth's table and is not readable as `authenticated`. Reads one session, by the session id and user id of the verified token; writes nothing | reads `auth.sessions`, `auth.users`, `app.core_profiles` | 2.2b |
| `scripts/seed-users.mts` / `main` | `demo-users-seed` | Creates or updates the demo users at seed and reset time (sign-up is disabled, so no user exists to act as). Also uses the **secret (service-role) key** for the Supabase Auth admin API (`auth.admin.createUser` / `updateUserById` / `listUsers`). Refuses a non-local `SUPABASE_URL` unless `ALLOW_DEMO_SEED=1` | `auth.users` (admin API), `app.core_profiles` | 2.2b |
| `scripts/db/module-seeds.mts` / `runModuleSeeds` | `modules-seed` | Runs each installed module's seed (`modules/<id>/seed.mts`, DIRECTRICES 8.3; called by `scripts/db/seed-modules.mts` and the seed idempotency test) at seed and reset time, after the demo users (records are assigned to them); no acting user exists yet. One transaction per module, actor type `system`, so the module's audited tables record the writes as `system` and its guards skip the checks meant for people (owners, assignees). Reads the demo users' ids and display names by e-mail (`auth.users` joined to `app.core_profiles`), for the seeds and for the demo history that follows (`scripts/db/demo-history.mts`, which writes through the engine as those people and their keys, not as the system). The entry script refuses a non-local database unless `ALLOW_DEMO_SEED=1` | the module's own tables (stage 3: `app.crm_contacts`, `app.crm_deals`, `app.crm_activities`); reads `auth.users`, `app.core_profiles` | 3a |
| `core/storage/store.ts` / `storeObject`, `removeObject` | `company-logo-store` | Supabase Storage has no acting user of ours: the bucket `company` is private with no policy for `anon` or `authenticated` (DIRECTRICES 14.5). Called only by `core/settings/logo.ts` `uploadLogo` **after** the app checks the `settings` capability and write on `core.settings` and the file's content (PNG / JPEG / WebP, 512 KB, no markup); the object gets a random name. Uses the **secret (service-role) key** for the Storage API. The settings row itself is then written as the person, through the record service (audited, undoable); `removeObject` only removes an object just stored when that write failed | Storage objects of bucket `company` (`logos/…`) | 2.6a |
| `core/storage/store.ts` / `readObject` | `company-logo-read` | Serves the logo through `/api/settings/logo`, which first requires a signed-in person (`getCurrentUser`) and reads the logo's object name from the settings row **as that person**; the transaction checks that the object exists in `storage.objects`, then downloads it with the **secret key**. Reads one object; writes nothing | reads `storage.objects`; Storage object of bucket `company` | 2.6a |
| `core/users/auth-admin.ts` / `createAccount`, `removeAccount` | `users-create` | Supabase Auth has no acting user of ours: accounts are created only with the **secret (service-role) key** through the Auth admin API (`auth.admin.createUser` with a password, or `auth.admin.inviteUserByEmail`, which sends the password-setup e-mail), sign-up being off. Called only by `core/users/service.ts` `createUser` **after** the app checks, as the signed-in administrator, the `users` capability and write on `core.user`, and validates the input (Zod). The profile is then written as the administrator through the record service (one audited operation); `removeAccount` (`auth.admin.deleteUser`) only removes an account just created when that write failed. Before creating, the transaction reads whether an account with that e-mail exists (an invitation to an existing account would re-send its e-mail and hand it back) | reads one row of `auth.users` by e-mail; `auth.users` (admin API) | 2.6b |
| `core/users/auth-admin.ts` / `sendRecoveryEmail` | `users-password-reset` | Sends the password reset e-mail of another person: called only by `core/users/service.ts` `sendPasswordReset` **after** the same checks, for an active user whose e-mail the administrator reads as themselves; rate-limited per administrator and per user. Uses the **secret key** client (`auth.resetPasswordForEmail`, implicit flow: the link's token hash is verified on our server) | Supabase Auth recovery e-mail (no table written by us) | 2.6b |
| `core/storage/store.ts` / `storeObject`, `removeObject` (via `core/storage/record-images.ts` `uploadRecordImage`) | `record-image-store` | Images of records (stage 4a: product images, bucket `inventory`, private with no policy for `anon` or `authenticated`, DIRECTRICES 14.5). Called only **after** the app checks write on the record's model (its schema's update access, as the person) and the file's content (PNG / JPEG / WebP, the column's limit — 3 MB for products —, no markup); the object gets a random name in the column's folder. Uses the **secret key** for the Storage API. The record is then written as the person through the record service (audited, undoable); `removeObject` only removes an object just stored when that write failed | Storage objects of the image columns' buckets (`inventory/products/…`) | 4a |
| `core/storage/store.ts` / `readObject` (via `core/storage/record-images.ts` `readRecordImage`) | `record-image-read` | Serves record images through `/api/images/<subject>/<id>/<column>`, which first requires a signed-in person, read on the model, and reads the object name from the record **as that person** (RLS: an id the person cannot see answers 404); the transaction checks that the object exists in `storage.objects`, then downloads it with the **secret key**. Reads one object; writes nothing | reads `storage.objects`; Storage objects of the image columns' buckets | 4a |
| `core/storage/cleanup.ts` / `cleanupUnreferencedUploads` (`scripts/storage/cleanup-uploads.mts`, `npm run storage:cleanup`) | `uploads-cleanup` | A scheduled job with no acting user (carried over from 2.6a): uploads are never deleted when a row gets a new one, so an undo can put the old one back. It lists, with `app.unreferenced_uploads`, the objects of the registered buckets (`app.core_upload_columns`: `company` logo, `inventory` product images) older than the undo window (30 days) that no current row and no audit entry of the window references, and removes them with the **secret key** (`removeObjects`, batches of 100). Logs bucket and count only | reads `storage.objects`, the registered tables, `app.core_audit_log`; removes Storage objects of the registered buckets | 4a |
| `core/webhooks/deliver.ts` / `deliverWebhooks` (`app/api/internal/webhooks/deliver/route.ts`, `scripts/webhooks/deliver.mts`, `npm run webhooks:deliver`) | `webhooks-deliver` | A scheduled job with no acting user (DIRECTRICES 10.5): every minute (pg_cron in the cloud, stage 10; by hand locally) it hands each new deliverable outbox event to the active webhooks subscribed to it (one delivery row each), claims the due deliveries, decrypts each webhook's signing secret (AES-256-GCM, `WEBHOOK_SECRET_KEY`), POSTs the signed event and records the result. The outbox and the secret column are readable by no API role. The route runs it only with the shared secret header (`WEBHOOK_DELIVERY_SECRET`). Logs counts only, never a URL, payload or secret | reads `app.core_event_outbox`, `app.core_webhooks`; writes `app.core_event_outbox.delivered_at`, `app.core_webhook_deliveries` | 8b |
