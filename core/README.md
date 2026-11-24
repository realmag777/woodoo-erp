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

Planned next: auth, the record service with audit and operation history, the model engine
(schema resolver and field type registry), custom fields, settings and the app shell.

Core translations live in `messages/` at the repository root.
