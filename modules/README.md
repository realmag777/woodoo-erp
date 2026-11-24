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

Models (DIRECTRICES 1.6):

- Each model is one `defineModel({ subject: '<module>.<model>', table, label, fields, list, form,
search, filters, titleField, statusField?, softDelete, operations?, permissions, keyAccess?,
recordPath?, lockedReason?, undoStrategy?, dataColumns? })` from `@/core/models/define`, listed in the
  manifest's `models`. Its default role levels are its `permissions` (the manifest's
  `permissions.defaults` hold capabilities only). Field types and their behaviour come from the
  field type registry (`@/core/fields`). The core builds the list and record pages, filters, CSV
  export and the record-service adapter from it; the generated access-control suite covers it.
- Subjects are `<module>.<model>` everywhere (permissions, audit, operations, events, slots
  `list.<subject>.columns`…). MCP tool names and REST paths drop the dot: `crm_contact_list`,
  `crm/contacts` (`toolName`, `restPath` in `@/core/models/subject`).

Tables and writes (DIRECTRICES 2.3, 3.3, 3.4, 3.6):

- Every table of a module is created in the module's own migration with RLS policies that call
  `app.can('<module>.<model>', level)` (read for select, write for insert and update; no hard
  delete: models soft-delete), plus `created_at`, `created_by`, `updated_at`, `updated_by`,
  `deleted_at` and `custom jsonb not null default '{}'` with one GIN index on it (11.1):
  `create index <table>_custom_gin on app.<table> using gin (custom jsonb_path_ops);`. Custom
  fields are added to the model in Settings, without code; the generated adapter writes their
  values as per-key patches of `custom` (core/README.md, stage 2.5).
- The same migration registers it for audit:
  `select app.enable_audit('app.<table>', '<module>.<model>');`
  — this installs `app.touch_row` (housekeeping columns) and `app.audit_row` (one append-only
  entry per changed record in `app.core_audit_log`). The id column must be a `uuid`.
- Writes go through the record service (`@/core/records`, single saves) or the change-set engine
  (`@/core/changes`, preview → token + exact count → apply → undo). The database refuses an
  audited write of a person, agent or integration outside an operation.
- Operation kinds of the module (history labels besides the core's `save`, `bulk`, `undo`,
  `custom_field`) are registered in its migration:
  `insert into app.core_operation_kinds (kind, module_id) values ('sales_confirm', 'sales');`
- A model's adapter may declare `lockedReason` (e.g. an issued invoice) and `undoStrategy`
  (`restore`, `{ compensate }` for stock moves, `{ refuse }`). Events
  `record.<model>.saved` and the filter `changes.preview.side_effects` run inside the write.

Adding a module: create the folder and add its manifest to the list in `modules/index.ts`.
Nothing in the core changes. Examples: the fixture modules in `tests/fixtures/modules/`.

Planned modules: contacts / CRM, products and inventory, sales, invoicing.
