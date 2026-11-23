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
  the `PermissionChecker` port (`permissions/types.ts`; the real checker comes in 2.2).
- `modules/` — `defineModule`, manifest validation (Zod), the module registry: dependency
  order, enable/disable with checks, the `ModuleStateStore` port (in-memory now, Postgres in
  2.2), the module-scoped registration API and typed public APIs (`ModuleApiMap`).
- `errors.ts` — `CoreError`: a stable `code`, an i18n `messageKey` and `params`.

Planned next: database access as the acting user, auth, roles and permissions, access keys,
the record service with audit and operation history, the model engine (schema resolver and
field type registry), custom fields, settings and the app shell.

Core translations live in `messages/` at the repository root.
