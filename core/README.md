# core

The shared foundation of WooDoo. It knows nothing about specific modules (DIRECTRICES 1.1).

## Extension backbone (stage 2.1)

- `hooks/` — typed actions, filters and domain events (1.4). Names live in
  `hooks/registry.ts` (`ActionMap`, `FilterMap`, `EventMap`); modules add theirs by module
  augmentation in `modules/<id>/hooks.ts`, so a wrong name or payload fails typecheck. Every
  registration carries its owner module; dispatch skips disabled owners. Callbacks run in
  priority order (lower first, ties in registration order), awaited one by one; an error
  propagates to the caller. `emit` runs the handlers, then appends the event to the
  `EventOutbox` port (in-memory now, Postgres in 2.3).
- `slots/` — UI slots (1.5) with typed names, priority, a permission per entry checked through
  the `PermissionChecker` port (`permissions/types.ts`; `createPermissionChecker` in
  `permissions/` is the real one).
- `modules/` — `defineModule`, manifest validation (Zod), the module registry: dependency
  order, enable/disable with checks, the `ModuleStateStore` port (in-memory for tests, Postgres in
  `postgres-state.ts`), the module-scoped registration API and typed public APIs (`ModuleApiMap`).
- `errors.ts` — `CoreError`: a stable `code`, an i18n `messageKey` and `params`.

## Data foundation (stage 2.2a)

- `db/` — the only way to Postgres (2.7): `withActor` (role `authenticated` + the actor's claims
  and `app.*` settings, transaction-local), `withAnonymous` (role `anon`, before sign-in),
  `withSystem` (bypasses RLS; call sites listed in `docs/service-role-usage.md`). Pooler in
  transaction mode, `prepare: false`.
- `permissions/` — roles, capabilities, default matrix (`defaults.ts`, synced by
  `npm run db:sync-permissions`), `can` / `requirePermission` / `hasCapability` mirroring the
  SQL function `app.can` with a per-request cache, `createPermissionChecker` for the port.
- `keys/` — access keys for MCP and REST: format, hashing, Zod permission map,
  `createKey` / `verifyKey` / `revokeKey` / `listOwnKeys`.
- `rate-limit/` — `rateLimit(bucket, max, windowSeconds)` on `app.rate_limit_hit`.
- `modules/postgres-state.ts` — the Postgres `ModuleStateStore` (10 s read cache).

## Auth, UI foundation, languages (stage 2.2b)

- `auth/` — Supabase Auth on the server only (`@supabase/ssr`, httpOnly cookies forced by
  `cookies.ts`). `requireUser()` / `getCurrentUser()` in `session.ts`: token signature (`getClaims`),
  expiry, session still in `auth.sessions` (`session-store.ts`, system job `session-lookup`),
  active profile → `AuthContext` with the `Actor`. Flows in `flows.ts` (sign-in, password reset,
  sign-out; rate limits in `limits.ts`), server actions in `actions.ts`, forms in `components/`,
  `proxy-session.ts` refreshes the session in `proxy.ts`. `next-path.ts` keeps `?next=` on-site.
- `ui/` — shadcn/ui components on Base UI, edited to the tokens of `docs/design.md`; `lib/utils.ts`
  is `cn`. Modules use these, never `@base-ui/react` directly.
- `i18n/` — next-intl request config (language: profile → `woodoo_locale` cookie → `es`),
  locales, `createFormatters(locale)` for money, numbers, percentages and dates.
- `preferences/` — theme (`woodoo_theme` cookie, server-rendered `data-theme`) and guest language
  server actions.
- `components/` — small shared pieces (wordmark, language and theme switches).

## Writes, audit and undo (stage 2.3)

- Database (`supabase/migrations/20261124120000_*`, `…120100_*`): `app.touch_row` keeps the
  housekeeping columns; `app.core_operations` (one row per write, opened with
  `app.operation_begin` — registered kind from `app.core_operation_kinds`, write on the subject,
  for an undo the `undo` capability and write on every touched subject — closed with
  `app.operation_finish`, which counts the written records from the audit log and closes an
  undo that restored nothing as `failed`; `app.operation_resume` renews a heartbeat per batch,
  and an undo silent for 15 minutes is closed when the undo is retried; never written directly);
  `app.core_audit_log` (append-only, written by the `app.audit_row` trigger that
  `app.enable_audit` installs; refuses a non-system write outside an open operation of the same
  actor); `app.core_previews` (token hash, stored plan, 15 min, one user and key, used once);
  `app.core_event_outbox` (written only through `app.outbox_append`).
- `records/` — the `ModelAdapter` port (`adapter.ts`; the model engine of 2.4 generates
  adapters), `createRecordService` (`save` / `remove`: one operation of kind `save` each, no
  preview), operation wrappers, the write context passed to event handlers, and
  `createPostgresOutbox` (the Postgres `EventOutbox`, same transaction as the write).
- `changes/` — `createChangeEngine`: `preview` (plan, exclusions with reasons, side effects
  filter `changes.preview.side_effects`, token + exact count), `apply` (token, user, key, expiry,
  count; re-check; batches of 200 in their own transactions; `partial` with a report),
  `previewUndo` (inverse from the audit entries with each adapter's undo strategy, overwrite
  warnings; an operation is undone once, an undo is never undone).

## Model engine (stage 2.4)

- `fields/` — the field type registry (`registry.ts`: storage expressions, filter operators with
  parameterised SQL, sort, search, CSV, JSON Schema, locale formatting), value validation shared
  by server and browser (`validate.ts`, Zod Mini), form input parsing (`input.ts`), the SQL
  fragment builder (`sql.ts`: parameters, checked identifiers, trusted code text only), CSV
  escaping (`csv.ts`), and the React side: list cells and form inputs per type (`components/`).
- `models/` — `defineModel`, definition validation, the model registry, subjects
  (`<module>.<model>`), the schema resolver (code definition + custom fields from the
  `CustomFieldSource` port + the actor's access; cached per request, `invalidate` for 2.5), the
  generated `ModelAdapter`, and the core model `core.user`.
- `data/` — the generic data service: `list` (search, AND filters, sort with id tiebreak, pages
  up to 200), `get`, `exportCsv` (current filter, max 50 000 rows, streamed), all as the actor.
- `engine/` — `createEngine(manifests)`: one model registry, resolver, data service, record
  service and change engine (generated adapters of the enabled models) sharing the module hooks.
  The app keeps one per server bundle (`app/_server/engine.ts`).
- `views/` — generic list (`ListView`), record page (`RecordView`), form (`FormView`) with the
  undo dialog, screen states, slot outlets, and the server logic of the form, undo and CSV
  actions (the app wraps it in server actions and a route handler).

Planned next: custom fields,
settings and the app shell.

Core translations live in `messages/` at the repository root.
