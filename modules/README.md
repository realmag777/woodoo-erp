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

UI slots (DIRECTRICES 1.5):

- `ctx.registerSlot(slot, component, { priority, permission, i18nKeys })` — only slots the manifest
  lists in `slots`. Entries of `settings.sections` (a module's own Settings section, next to the
  core's Company, Users, Modules…) must pass `i18nKeys`: every key the entry renders (its label,
  its description), written `<module id>.<key>` — a key of the module's own catalog
  (`modules/<id>/i18n/*.json`). `tests/i18n/slot-keys.test.ts` checks every registered entry and
  fails when a key is missing in any language. Give the entry the `permission` of the page it
  opens; the page checks it again.
- `app.menu` (the sidebar, the mobile drawer, the command palette, the breadcrumbs): the
  component is the entry's icon (e.g. a lucide icon), and the entry must pass
  `link: { href, label, section? }` — an on-site path and a label key of the module's catalog,
  also listed in `i18nKeys` — plus the `permission` of the page it opens (example below).
- `dashboard.widgets`: an async server component receiving `{ actor }`, with `span` 3 (a KPI,
  default), 6 (a list or chart) or 12; it streams on its own and fails on its own.
- Palette commands come from the filter `palette.commands` (declare it in `hooks`): append
  commands with id `<module id>.<name>`, a label key of the module's catalog, a `run` of a known
  kind (`navigate` to an on-site path, `theme`, `language`, `signOut`) and the `permission` they
  need. Malformed commands, foreign labels and off-site links are dropped; labels are checked in
  every language by the same test. A model with `paletteSearch: true` (and `recordPath`) has its
  records found by the palette, for people who may read it, under RLS.
- Timeline entries come from the filter `timeline.entries` (declare it in `hooks`): the callback
  receives `{ model, recordId }` and appends entries with id `<module id>.<name>` (unique on the
  record), `at` (an ISO instant), `kind`, a summary key of the module's catalog
  (`<module id>.…`) and optional `summaryParams` — e.g. Invoicing's "Invoice F2026-0012 created".
  The core shows them only on records the person may read; malformed entries, entries whose id or
  key is not the module's own (checked against the module that registered the callback) and
  untranslated summaries are dropped (`core/timeline/module-entries.ts`), and the summary keys are
  checked in every language by the same test. Return a new array (`[...entries, mine]`) rather
  than changing the one received, and leave other modules' entries as they are. Change data never
  goes here: the core reads the audit log itself (DIRECTRICES 12.1). Give a model `recordPath` and pass `timeline` to
  `RecordView` for its record page to show the timeline and notes.

A menu entry and a palette command of a module, in its `register(ctx)`:

```ts
ctx.registerSlot("app.menu", Users, {
  priority: 20,
  permission: { subject: "crm.contact", level: "read" },
  i18nKeys: ["crm.menu.contacts"],
  link: { href: "/crm/contacts", label: "crm.menu.contacts" },
});
ctx.addFilter("palette.commands", (commands) => [
  ...commands,
  {
    id: "crm.new-contact",
    group: "actions",
    label: "crm.palette.newContact",
    permission: { subject: "crm.contact", level: "write" },
    run: { kind: "navigate", href: "/crm/contacts/new" },
  },
]);
```

Every page path a module adds is closed to guests by default (proxy.ts sends them to sign in);
module pages need no entry anywhere in the core for that.

Turning modules on and off (DIRECTRICES 1.7): Settings > Modules lists the installed modules from
the registry, with their dependencies and dependents. A module is disabled only after the enabled
modules that need it, enabled only after its dependencies; each change is one operation (audited,
undoable). A disabled module keeps its data and registers nothing at dispatch.

Adding a module: create the folder and add its manifest to the list in `modules/index.ts`.
Nothing in the core changes. Examples: the fixture modules in `tests/fixtures/modules/`.

Planned modules: contacts / CRM, products and inventory, sales, invoicing.
