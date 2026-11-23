# modules

Business modules, one folder each: `modules/<module-id>/` with its own `manifest.ts`,
migrations, translations (`i18n/es.json`, `i18n/en.json`) and tests (DIRECTRICES 1.1–1.3, 1.8).

A module talks to the core and to other modules only through hooks, events, the model engine and
the public API declared in a manifest — never by importing another module's internal files.
Lint enforces it: from another module only `api.ts` may be imported, and `manifest.ts` only with
`import type`.

Files of a module:

- `manifest.ts` — `defineModule({ id, name, version, dependencies, models, hooks, slots,
mcpTools, restRoutes, webhookEvents, permissions, api, register })` from `@/core/modules`.
  `register(ctx)` receives registration tagged with the module id (`ctx.addAction`,
  `ctx.addFilter`, `ctx.on`, `ctx.registerSlot`, `ctx.getModuleApi`); it may only use the hooks
  and slots the manifest lists, and only the APIs of its dependencies. Registration calls work
  only while `register` runs; `ctx.getModuleApi` stays usable in callbacks.
- `hooks.ts` — the module's hook and event names, added to `@/core/hooks/registry` by module
  augmentation.
- `api.ts` — the public API, its type added to `ModuleApiMap` in `@/core/modules/types`.

Adding a module: create the folder and add its manifest to the list in `modules/index.ts`.
Nothing in the core changes. Examples: the fixture modules in `tests/fixtures/modules/`.

Planned modules: contacts / CRM, products and inventory, sales, invoicing.
