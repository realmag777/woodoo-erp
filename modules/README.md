# modules

Business modules, one folder each: `modules/<module-id>/` with its own `manifest.ts`,
migrations, translations (`i18n/es.json`, `i18n/en.json`) and tests (DIRECTRICES 1.1–1.3, 1.8).

A module talks to the core and to other modules only through hooks, events, the model engine and
the public API declared in a manifest — never by importing another module's internal files.
Lint enforces it: from another module only `api.ts` may be imported, and `manifest.ts` only with
`import type`.

Files of a module:

- `manifest.ts` — `defineModule({ id, name, version, messages, dependencies, models, hooks,
slots, mcpTools, restRoutes, webhookEvents, permissions, api, register })` from `@/core/modules`.
  `register(ctx)` receives registration tagged with the module id (`ctx.addAction`,
  `ctx.addFilter`, `ctx.on`, `ctx.registerSlot`, `ctx.getModuleApi`, `ctx.emit`); it may only use
  the hooks and slots the manifest lists, and only the APIs of its dependencies. Registration calls
  work only while `register` runs; `ctx.getModuleApi` and `ctx.emit` stay usable in callbacks.
  `ctx.emit` emits only the module's own events (`<module id>.…`) that `hooks` lists — e.g. from
  the handler of `record.<subject>.saved`, passing on the write context it received, so the event
  reaches the outbox in the write's transaction.
  The manifest is also read by `proxy.ts` (record paths): load database code and React on first
  use (`{ lazy: () => import("./ui/…") }` slot components, dynamic imports in handlers and in the
  API's functions), never at the top of the manifest.
- `messages` — the module's catalogs, `{ es, en }` imported from `i18n/es.json` and
  `i18n/en.json`. The core loads them into next-intl under the module's id, on the server and in
  the browser (`core/i18n/module-messages.ts`): the key `crm.menu.contacts` is `menu.contacts` in
  modules/crm/i18n/*.json.
- `hooks.ts` — the module's hook and event names, added to `@/core/hooks/registry` by module
  augmentation.
- `api.ts` — the public API, its type added to `ModuleApiMap` in `@/core/modules/types`.
  Every function takes the actor and runs as it (`withActor`, read permission first): another
  module never gets more than its caller may see.
- `commands` (optional, in the manifest) — server-side commands by name, loaded on first use
  (`ModuleCommand`, core/README.md stage 4a): what the module's pages and its entries of
  `record.<subject>.actions` run through `actions.command({ module, command, input })`; the command
  validates its input (Zod), checks permissions and writes through `engine.records.operation`.
- `seed.mts` (optional) — `export async function seed(tx, { users })`: the minimal data the
  module's own tests and a first look need (DIRECTRICES 8.3), idempotent (fixed ids, `on conflict
do nothing`). `npm run db:seed-modules` (part of `db:seed` and `db:reset`, after the demo users)
  runs it in a system transaction; `users` maps the demo users' e-mails to their ids.
- `tests/` — the module's own tests (Vitest), next to its code.

Models (DIRECTRICES 1.6):

- Each model is one `defineModel({ subject: '<module>.<model>', table, label, fields, list, form,
search, filters, titleField, statusField?, softDelete, operations?, permissions, keyAccess?,
recordPath?, lockedReason?, undoStrategy?, dataColumns? })` from `@/core/models/define`, listed in the
  manifest's `models`. Its default role levels are its `permissions` (the manifest's
  `permissions.defaults` hold capabilities only). Field types and their behaviour come from the
  field type registry (`@/core/fields`). The core builds the list and record pages, filters, CSV
  export and the record-service adapter from it; the generated access-control suite covers it.
- A relation field may narrow what forms and filters offer with `where` (equality on stored
  choice or text fields of the target: a person's company `{ kind: "company" }`); the database keeps
  the rule. A relation to people (`target: "core.user"`, an owner, an assignee) offers — and names
  — the active people whose role reads the model (`app.subject_people`), since only the admin
  reads `core.user`.
- Rules the definition cannot express live in the module's migration as guards that raise with
  `constraint = '<module>_…'` (a check violation); the definition maps each name to a key of the
  module's catalog and, when one field is at fault, the field: `constraintMessages:
{ crm_deals_lost_reason: { messageKey: "crm.errors.lostReason", field: "lost_reason" } }`. Forms,
  MCP and REST then show the message under that field.
- Subjects are `<module>.<model>` everywhere (permissions, audit, operations, events, slots
  `list.<subject>.columns`…). MCP tool names and REST paths drop the dot: `crm_contact_list`,
  `crm/contacts` (`toolName`, `restPath` in `@/core/models/subject`).
- Every model gets its MCP tools generated (`<model>_list/_get/_create/_update/_delete`, stage
  7a). A module adds its own tools through the filter `mcp.tools` with an `McpToolDefinition`
  (`@/core/mcp/types`: English name, title, description, JSON Schema arguments, optional
  `permission`, `write`, `run`) and declares each name in its manifest's `mcpTools`; an undeclared
  or dotted name is dropped. A write tool never writes: it answers `{ kind: "preview", preview }`
  from the change-set engine and the client commits it with `apply`. Keys get a module tool by
  name in their map (`tools`). A document with its lines is one change set built with
  `engine.changes.previewPlan` (creates with chosen ids, a module kind registered in the module's
  migration); the tool may add a `summary` (lines, totals) to its preview. Examples:
  `modules/sales/mcp.ts`, `modules/invoicing/mcp.ts`, `modules/inventory/mcp.ts`.
- A status that only the module's actions may move (their checks and stock effects) is marked
  `serviceOnly: true` on the field; the action saves with `{ internal: true }` or previews a change
  set of the module's own kind.

Tables and writes (DIRECTRICES 2.3, 3.3, 3.4, 3.6):

- Every table of a module is created in the module's own migration with RLS policies that call
  `app.can('<module>.<model>', level)` (read for select, write for insert and update; no hard
  delete: models soft-delete), plus `created_at`, `created_by`, `updated_at`, `updated_by`,
  `deleted_at` and `custom jsonb not null default '{}'` with one GIN index on it (11.1):
  `create index <table>_custom_gin on app.<table> using gin (custom jsonb_path_ops);`. Custom
  fields are added to the model in Settings, without code; the generated adapter writes their
  values as per-key patches of `custom` (core/README.md, stage 2.5).
- The same migration registers it for audit and guards its soft delete:
  `select app.enable_audit('app.<table>', '<module>.<model>');`
  `select app.enable_soft_delete_guard('app.<table>', '<module>.<model>');`
  — the first installs `app.touch_row` (housekeeping columns) and `app.audit_row` (one
  append-only entry per changed record in `app.core_audit_log`); the id column must be a `uuid`.
  The second refuses any change of `deleted_at` (a soft delete or a restore) without
  `app.can('<module>.<model>', 'delete')` — RLS alone lets anyone with write set it — except an
  undo by the same actor (same person and same access key, or both without one) cancelling a
  record its own undone operation created: whoever created a record may take their own creation
  back; undoing someone else's creation needs `delete` (the change-set engine refuses it at the
  preview with that reason, `changes.undo.othersCreation`).
  System jobs are exempt. `tests/security/module-tables.test.ts` checks every step of this recipe
  for every model of the module list, and the generated access suite checks the soft delete per
  role.
- Writes go through the record service (`@/core/records`, single saves) or the change-set engine
  (`@/core/changes`, preview → token + exact count → apply → undo). The database refuses an
  audited write of a person, agent or integration outside an operation.
- Operation kinds of the module (history labels besides the core's `save`, `bulk`, `undo`,
  `custom_field`) are registered in its migration:
  `insert into app.core_operation_kinds (kind, module_id) values ('sales_confirm', 'sales');`
- `formLockedReason` (round 1): the record page shows the form read-only with the reason while the
  module's own actions still move the record (a confirmed order: only its status changes); the
  module's database guard refuses every other write path.
- A model's adapter may declare `lockedReason` (e.g. an issued invoice) and `undoStrategy`
  (`restore`, `{ compensate }` for stock moves, `{ refuse }`), asked for created records too
  (`context.action` "insert"). Events `record.<model>.saved` and the filter
  `changes.preview.side_effects` run inside the write; their write context's `insert` adds records
  to the same operation (a module's own model with `operations.create: false` needs
  `{ internal: true }`).
- Append-only models (`operations: { update: false }`, e.g. `inventory.stock_move`): the
  migration grants only SELECT and INSERT, has no update policy, and installs
  `select app.enable_append_only('app.<table>');` (no `deleted_at`, no soft-delete guard); the
  model has `softDelete: false` and an `undoStrategy` that compensates.
- Columns holding uploaded files: an image data column (`imageColumn` of
  `@/core/storage/image-column`; `list.thumbnail` shows it in the list) in a private bucket the
  migration creates, registered for the cleanup job:
  `select app.register_upload_column('<bucket>', 'app.<table>', '<column>');`.
- A choice field may take its options from the company's data: `optionsFrom: "core.tax_rates"`
  (with `options: []`), plus a guard in the migration that keeps the same rule.
- Stale writes: every record has a version; the generic form and a module's partial form send it
  as `__version`, so a record changed meanwhile is refused ("changed meanwhile, reload"). A
  module's own command that writes from what a person saw carries its own version and refuses with
  `checkVersion` of `@/core/records` (e.g. a stock adjustment: the number of moves).

UI slots (DIRECTRICES 1.5):

- `ctx.registerSlot(slot, component, { priority, permission, i18nKeys })` — only slots the manifest
  lists in `slots`. Entries of `settings.sections` (a module's own Settings section, next to the
  core's Company, Users, Modules…) must pass `i18nKeys`: every key the entry renders (its label,
  its description), written `<module id>.<key>` — a key of the module's own catalog
  (`modules/<id>/i18n/*.json`). `tests/i18n/slot-keys.test.ts` checks every registered entry and
  fails when a key is missing in any language. Give the entry the `permission` of the page it
  opens; the page checks it again.
- `record.<subject>.tabs` (a record page's tabs, after "Details"): the entry must pass
  `tab: { id, label }` — an id (`^[a-z][a-z0-9-]{0,39}$`, not `details` or `activity`) and a label
  key also listed in `i18nKeys`. The core lays out the link (`?tab=<id>`) and renders the entry's
  component as the tab's content when it is the current one, with `RecordTabProps` (`engine`,
  `actor`, `subject`, `recordId`, `context`); `RelatedList` (`@/core/views/related-list`)
  lists another model's records that point at it (e.g. a contact's deals). Give the entry the
  read permission of what it shows.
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

Pages — no file under `app/` per module: a model with `recordPath` (two segments or more,
`/crm/contacts`, `/settings/crm-stages`) gets its list, record and new-record pages
(`<recordPath>`, `<recordPath>/<uuid>`, `<recordPath>/new`), and a module's own pages (a kanban,
"my activities") are manifest entries: `pages: [{ path: "/crm/pipeline", title:
"crm.pipeline.title", permission?, component: () => import("./ui/pipeline-page") }]` — a static
path of two segments or more, a title key of the module's catalog, a component receiving
`ModulePageProps` (`@/core/views/module-page`: engine, actor, view context, query, and the app's record actions: save — a partial form names its fields in `__fields` —, undo, delete). The app's
generic routes (`app/(app)/[module]/[...path]`, and `app/(app)/settings/[...path]` inside the
Settings layout) render them (`app/_server/model-pages.tsx`), and proxy.ts answers before
anything streams: a real 404 for a path no enabled module serves (`core/modules/routes.ts`) —
every page of a disabled module included — and a 307 to sign in for a guest. A module's addresses must not
be another module's or the core's (pages, public pages, `/api`, core record pages): the registry refuses
them when it is built (`module_conflict`, `module_path_reserved`).

Turning modules on and off (DIRECTRICES 1.7): Settings > Modules lists the installed modules from
the registry, with their dependencies and dependents. A module is disabled only after the enabled
modules that need it, enabled only after its dependencies; each change is one operation (audited,
undoable). A disabled module keeps its data and registers nothing at dispatch.

Adding a module: create the folder and add its manifest to the list in `modules/index.ts`. Nothing
in the core or the app changes. Examples:
`crm/` (the first real module) and the fixture modules in `tests/fixtures/modules/`.

A bulk editor for a model is one module page rendering the core's `BulkEditorPage` (subject,
identity columns, up to 8 editable columns, read-only context columns) and one rendering
`BulkHistoryPage`; give the model `bulkEditorPath` so its list opens selections there — and so
the core answers its bulk rows, previews and history at all (a model without it has no bulk
editor). Both pages take the page permission `{ subject: "bulk", level: "write" }`.

Modules: `crm` (contacts, pipeline stages, deals, activities — stage 3), `inventory` (categories,
products and services, warehouses, append-only stock moves, stock adjustment, low stock — stage
4a; the products' bulk editor — stage 4b), `sales` (quotations and orders with their lines,
totals per tax rate, draft → sent → confirmed → cancelled with stock reserved and released through
inventory's events, the lines editor, the customer's "Pedidos" tab — stage 5a; delivery notes
(partial, validated → stock out, the order partially delivered / delivered), PDFs of quotations,
orders and delivery notes, the filter `sales.order.locked_reason` and the public API for invoicing —
stage 5b; depends on crm and inventory), `invoicing` (invoices from a sales order — all its lines,
one per order, the order then locked — or by hand; their lines with the sales totals through its
public API; the issue with the `invoicing_issue` capability: gap-free numbers per series and year
from `app.invoicing_series_counters` taken FOR UPDATE, issue and due dates, the customer's tax data
snapshotted; an issued invoice locked by a trigger, `lockedReason` and undo; the invoice PDF; the
event `invoicing.invoice.issued` — stage 6a; payments (managers; never beyond what is due, undoable,
`invoicing.invoice.paid`), the paid / overdue state computed on read, rectifying invoices in their own
series (a negative copy; the original cancelled once rectified to zero), the company's tax data
snapshotted on issue, the dashboard widgets and the customer's "Facturas" tab — stage 6b; depends on
sales).

A module's record tab (`record.<subject>.tabs`) receives the page's record actions too
(`RecordTabProps.actions`), so a tab can run the module's commands (the order's lines editor).
Commands may answer plain JSON in `data` (`CommandValue`: lists and objects, e.g. search results).
A model written only through its module's service (`serviceWrites`, e.g. order lines, whose amounts
the service computes) is written by the service with `records.insertInternal`, `records.save(…, {
internal: true })` and `records.remove(…, { internal: true })`; the generic form, change sets, REST
and MCP refuse it. Tests that need an engine of several modules (sales needs crm and inventory) live
in `tests/integration/`, which may import the module list.

A module's documents (a record's PDF) are manifest `documents` (`ModuleDocument`), served at
`/api/documents/<module>/<name>/<record id>` on the core's template (`core/pdf`). A module offers
other modules an extension point as a filter of its own namespace, declared in its `hooks.ts` and
`hooks`, and asks it with `ctx.applyFilters` (sales: `sales.order.locked_reason`).

Events of another module that does not exist yet: the listening module declares their payloads
in its own `hooks.ts` (the contract it needs, exported from its `api.ts`) and registers its
handlers with `on()`; the emitting module, which depends on it, emits exactly those types and does
not declare the names again (e.g. inventory listens to `sales.order.confirmed`).
