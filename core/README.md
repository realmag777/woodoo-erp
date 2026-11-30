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

## Custom fields without code (stage 2.5)

- Database (`supabase/migrations/20261126120000_*`): `app.core_custom_fields` (definitions in
  metadata, DIRECTRICES 11.1), audited as `core.custom_field`. RLS: read with read on the model;
  insert and update with the `custom_fields` capability and write on the model, so a field never
  opens values to anyone the model refuses. `app.can('core.custom_field', level)` follows the
  capability (allowed on keys: the MCP `custom_fields_*` tools); its `delete` level — the hard
  delete — only for a person, without key, whose role is admin. A guard keeps the identity (id,
  subject, key) fixed, refuses a type change while records hold a value and the removal or
  renaming of an option value in use, keeps a tombstone unchanged, and asks `delete` for any
  change of `deleted_at`. `app.custom_field_value_count` counts records holding a value.
- `custom-fields/` — `types.ts` (names, limits, shapes shared with the browser),
  `definition.ts` (Zod validation of a definition in its stored columns, normalisation, the
  field definition the resolver merges), `source.ts` (the Postgres `CustomFieldSource`: active
  fields read as the actor), `adapter.ts` (the internal-only `ModelAdapter` of definitions),
  `service.ts` (`previewCreate`, `previewUpdate`, `previewArchive`, `previewRestore`,
  `previewMove`, `previewDelete`, `apply`, `list`, `managedModels`, `valueCount`),
  `describe.ts` / `view.ts` / `components/` (the Settings page at /settings/custom-fields).
- Every definition change is a change set of kind `custom_field` on `core.custom_field`, built by
  the service and previewed with `changes.previewPlan` (the public `preview` refuses the kind and
  the internal-only adapter): token + exact count → apply → one operation → undo from the audit
  log. The kind carries the `custom_fields` capability instead of `bulk`.
- Values live in each model table's `custom` JSONB. Writes of `custom` are **per-key patches**
  (a key set to null is removed; `records/values.ts`), in the generated adapter's `update` and
  `restore` alike, so writes to different custom fields of a record never overwrite each other.
  Undo restores only the keys an operation changed (`customDiff` of its audit before/after), and
  the overwrite warning names custom fields as `custom.<key>`. Empty values and a custom "no"
  are stored as no key (a custom yes/no without a key reads as "no").
- Validation: the generated adapter's `prepare(tx)` loads the model's active custom fields in
  the write's transaction (as the actor); `validate` checks their values with the field type
  registry (type, required, choices), refuses archived or unknown keys, and gives new records the
  field's default. Required fields added later do not invalidate existing records; a save that
  sends the field (the form sends all) must give a value.
- Surfaces: the schema resolver merges active fields after the built-in ones (form section
  "Custom fields" in configured order — `position` orders fields only inside that section, never
  between built-in sections, list column if `show_in_list`, filter — and free-text
  search for text types — if `searchable`); CSV, the record page and `models/json-schema.ts`
  (served at `/api/models/<subject>/schema`, later OpenAPI and MCP) follow. Equality filters on
  custom choices, yes, numbers, amounts and days use `custom @> …` (the GIN index).
- Archive hides a field everywhere and keeps its values; restore brings it back. **Hard delete**
  (admin, of an archived field): one operation that tombstones the definition (`deleted_at`; the
  key is never reused) and removes the key from every record of the model, soft-deleted ones
  included, with `unset_custom` items in batches (13.3). Its undo is the ordinary undo of that
  operation: the definition's `deleted_at` and each record's removed value come back from the
  audit before-values (3.6) — no snapshot is kept anywhere else. The undo restores the definition
  first, then the values with `restore_custom` items: the only undo item that may write into a
  soft-deleted record (only `custom`, the record stays deleted), and only for the model records
  of a `custom_field` operation, which change nothing but `custom`. Every other undo leaves a
  record soft-deleted since alone (reason `deleted`). Undo of a creation archives the field
  (values written since stay).
- At most 50 definitions per model (`MAX_CUSTOM_FIELDS`; archived ones count, tombstones do
  not), checked by the service with a localized error and by the guard (`app.custom_field_limit()`,
  under a transaction advisory lock per model).
- Undo rights (all kinds, `changes/engine.ts` `checkUndoRights`): an undo needs what the operation
  it undoes needed, besides `undo` and write on every subject — the kind's capability
  (`custom_fields`, or `bulk` for more than one record) and `delete` on every subject where it
  set or cleared `deleted_at` (a soft delete; a custom field's hard delete, admin only). Checked at
  preview and again at apply, so a key or role that could not have made a change cannot undo it.

## Settings, languages, self-edit (stage 2.6a)

- Database (`supabase/migrations/20261127120000_*`): `app.core_settings` — one row (`singleton`),
  the core model `core.settings`: company data, address, currency, the language of first visits,
  the logo's object name, and the tax rates and invoice series as JSONB arrays checked by
  `app.valid_tax_rates` / `app.valid_invoice_series` (the same rules as `settings/rules.ts`).
  Every signed-in actor reads it; writing needs the `settings` capability and write on
  `core.settings` (admin), never a key (`core.settings` is refused to keys by name, like
  `core.user`). A series says how a number looks (code, prefix, padding, rectifying, active);
  its counters belong to invoicing (`app.invoicing_series_counters`, stage 6a —
  `20261206120000_core_invoice_series_counters.sql` dropped `next_number`). `app.default_language()` gives guests (role `anon`) the default language. Audited.
- `fields/tax-id.ts` — Spanish NIF / NIE / CIF format and check character (a demo validator,
  9.4); text fields take it with `format: "es_tax_id"` (validation key `invalidTaxId`, value
  stored normalised).
- Models may declare `dataColumns` (`models/types.ts`): columns that are not fields — the
  settings' JSONB lists and the logo path — validated by their own `parse` on every write,
  described in undo previews, never listed, filtered, exported or part of the generic form. And
  `selfEdit`: the fields a person may change on their own record (`core.user`: display name and
  language).
- `records/service.ts` `saveOwn` — a person changes their own record without write on the
  model: operation kind `profile_self` (`app.operation_begin` allows it on `core.user` only, for
  a person without key), audited as that person. The profile guard keeps it to display name and
  language without write on `core.user`; `app.audit_row` keeps a `profile_self` operation, and
  an undo of one, to that person's own profile row. Its author undoes it without the `undo`
  capability (it needed nothing more than being that person); `changes/engine.ts` checks the
  same (`isSelfUndo`), and a person reads the audit entries they wrote on their own profile.
- `app.actor_type()` answers `forged` when a transaction running as `authenticated` or `anon`
  claims `system`: no permission, no operation, and the audit trigger refuses the write.
- `settings/` — `model.ts` (`core.settings`), `rules.ts` (tax rates, series, invoice number
  format; shared with the browser), `service.ts` (read, `canChangeSettings`, `saveTaxRates`,
  `saveInvoiceSeries`), `logo.ts` (upload, read, the response of
  `/api/settings/logo`), `language.ts` (the default language, cached per request),
  `sections.ts` (the core's entries of the slot `settings.sections`), `view.ts` (localized
  results for the server actions) and `components/` (navigation, editors, logo card).
- `storage/` — `images.ts`: uploads checked by content (PNG, JPEG, WebP; SVG refused; markup
  next to a valid header refused; size limit) with random object names; `store.ts`: Supabase
  Storage with the secret key, only inside `withSystem` jobs listed in
  `docs/service-role-usage.md`. The bucket `company` is private, with no policy for `anon` or
  `authenticated`. Reused by product images (stage 4).
- Languages (DIRECTRICES 4.3): profile → `woodoo_locale` cookie → Settings default → `es`
  (`i18n/resolve.ts`); the Settings default is read only when the first two do not decide.
- `auth/proxy-routes.ts` — answers proxy.ts gives with a real status before anything streams: a
  guest on a protected page gets a 307 to /login (every page outside a public list since 2.7a),
  a record URL whose id is not a uuid a 404.
- `views/`: partial forms (`__fields`: a page that shows some sections saves only those),
  `buildFormData` (`record/form-data.ts`) shared by the record page and the Settings pages,
  `saveOwnRecordFromForm` (My profile), data columns in the undo preview.
- A database refusal named by constraint maps to its message (`records/db-errors.ts`): the custom
  field limit at apply time is reported as "too many fields".

## Users admin, module manager, audited permissions (stage 2.6b)

- Database (`supabase/migrations/20261128120000_*`):
  - profiles get the Settings default language (`locale` default `app.default_language()`);
    without write on `core.user` a person's own change needs a `profile_self` operation or its
    undo (`app.current_operation_is_self`, in the profile guard);
  - `app.core_profiles_deactivated` (after `is_active` goes false, any path) deletes the user's
    `auth.sessions` and sets `disabled_at` on their access keys; `app.core_profiles_last_admin`
    refuses deactivating, demoting or deleting the last active admin (constraint name
    `core_profiles_last_admin`, under a transaction lock);
  - access keys: `disabled_at`, cleared only by the owner in person (`reenableKey`); a disabled key
    is not usable (`app.access_key_lookup`, `app.can`);
  - `app.core_module_state` and `app.core_role_permissions`: uuid `id` (natural keys unique),
    `custom` + GIN, audited as `core.module_state` / `core.role_permission`, never deleted by a
    person, refused to keys by name; a role permission keeps its role and subject, and the admin
    role keeps `users` and write on `core.user` (`core_role_permissions_admin_kept`).
- Models `core.module_state` (`modules/state-model.ts`) and `core.role_permission`
  (`permissions/model.ts`): admin only, no generic create or delete, key-forbidden
  (`keyForbiddenSubjects`), covered by the generated access suite.
- `records/service.ts`: `save(…, { summary })` names the operation in history; `insertInternal`
  creates a record of a model whose generic create is off (a profile with its Auth account's id,
  a module state), for core services only. An adapter that cannot cancel a creation
  (`cancelsCreate: false`) makes the undo of that creation refused at preview.
- `users/` — `schema.ts` (create input, shared with the browser), `auth-admin.ts` (the Auth admin
  API in the system jobs `users-create`, `users-password-reset`), `service.ts` (`createUser`,
  `setUserActive`, `sendPasswordReset`, `canManageUsers`: the `users` capability and write on
  `core.user`, checked before any system job), `view.ts`, `effects.ts` (what an undo of a
  (de)activation says), `components/` (create dialog, record actions).
- `modules/` — `state-writer.ts` (a toggle through the record service: one operation, undoable),
  `state-sync.ts` (the permission sync gives each installed module its row), `manager.ts` /
  `view.ts` / `components/module-manager.tsx` (Settings > Modules), `effects.ts` (an undo of a
  toggle follows the registry rules, refused otherwise). The Postgres store forgets its cache on
  every `record.core.module_state.saved`.
- `permissions/overrides.ts` — `setRoleOverride`: one operation per change, undoable.
- Undo previews show the side effects of `changes.preview.side_effects` as notes (`notes` of
  `UndoPreviewView`); a refusal about the whole record (field `values`) is the form's message.
- `/reset-password` also takes `type=invite` (the password-setup e-mail,
  `supabase/templates/invite.html`).

## App shell, command palette, dashboard (stage 2.7a)

- Route group `app/(app)`: every signed-in page (dashboard at `/`, Settings and its sections, users,
  custom fields, profile, modules) renders inside the shell of `app/(app)/layout.tsx`, which gives
  the `<main id="content">` landmark (the skip link of the root layout targets it), the client texts
  and the shell itself. `loading.tsx`, `error.tsx` and `not-found.tsx` of the group keep the shell
  around their state; the root ones stay for the sign-in pages and unknown addresses.
- Slots: `app.menu` entries must pass `link: { href, label, section? }` (an on-site path, a label
  key also listed in `i18nKeys`); their component is the entry's icon. `menuItemsOf` (`shell/menu.ts`)
  turns the filtered entries into items, main section first; `currentHref` (`shell/paths.ts`) picks
  the current one; `breadcrumbsFor` (`shell/breadcrumbs.ts`) builds the trail from the menu,
  Settings sections and record base paths. The core registers Panel (`/`) and Settings
  (`/settings`, no permission: everyone has My profile). `dashboard.widgets` entries may pass
  `span` (3, 6 or 12 columns from 1024 px); each widget streams in its own Suspense and error
  boundary (`shell/components/dashboard-grid.tsx`).
- `shell/components/`: `ShellProvider` (drawer/palette state, theme shown, Ctrl/Cmd+K and "/"
  shortcuts, the server actions the app hands in — core never imports app code), `Sidebar` (240 px
  or a 56 px rail, cookie `woodoo_sidebar`), `MobileNav` (drawer from the left below 1024 px),
  `TopBar` (breadcrumbs or page name, search, language and theme menus from 1024 px, notifications
  placeholder, `UserMenu` — which holds language and theme below 1024 px), `CommandPalette`.
  New `ui/` parts: `menu`, `tooltip`, `command` (Dialog + Autocomplete, no cmdk), `SideDrawer`.
- Palette (`palette/`): the filter `palette.commands` (`FilterMap`) collects `PaletteCommand`s —
  id `<owner>.<name>`, label key of the owner's catalog, `run` of a known kind (navigate on-site,
  theme, language, sign out), optional `permission`. `resolvePaletteCommands` drops malformed
  and duplicate commands and those the actor may not use, and translates. The core adds theme,
  language, sign out and one command per core Settings section. Navigation commands are the
  menu items the person sees. `tests/i18n/slot-keys.test.ts` checks every command label.
- Record search: models with `paletteSearch: true` (needs `recordPath` and `search`; `core.user`
  has it) are searched by `searchPalette` — read permission checked first, the module enabled,
  the query (`data/service.ts` `searchTitles`, `titleSearchQuery`) as the actor under RLS, every
  value a parameter, 5 per model and 20 in all, rate limited per person (60 a minute). The app's
  `searchPaletteAction` (`app/_server/shell-actions.ts`) authenticates and checks the origin.
- Language switch: `preferences/language.ts` `switchLanguage` — a signed-in person's choice is
  one `profile_self` operation through `records.saveOwn` (no Undo toast: switching back is the
  same click; the operation is in the history), plus the cookie so the sign-in page keeps it;
  a guest gets the cookie only (`setLanguageAction`, and the form switch of the sign-in pages).
- Theme (`woodoo_theme`) and sidebar (`woodoo_sidebar`) cookies are set by server actions in
  `preferences/actions.ts` and read by the server when rendering: no inline script, no flash.
- Engine: `isAvailable(subject)` is public (a model of a disabled module is not searched).
- `auth/proxy-routes.ts` denies by default (since 2.7a): a guest's GET of any path outside the
  public list — `/login`, `/forgot-password`, `/reset-password` (any query), `/api` and `/api/…`
  (routes answer 401 themselves), the framework's `/_next/…` and `/__nextjs_…` — gets a 307 to
  `/login?next=…`, unknown and module paths included; exact, case-sensitive matches after dot
  segments are resolved. Signed-in people get the real 404 of an unknown path. Menu links and
  palette commands must be on-site paths, checked again after normalisation (`isOnSitePath`).
- Pure shell logic lives in `.ts` modules with unit tests: `palette/filter.ts` (accent-free
  matching, grouping), `shell/shortcuts.ts` (Ctrl/Cmd+K, "/", the ⌘K hint), `shell/initials.ts`,
  `shell/breadcrumbs.ts` (`visibleCrumbLabels`: only sections and record pages the person may
  open).

## Audit log page, date picker, density, error summary (stage 2.7b)

- Database (`supabase/migrations/20261129120000_*`): reading another person's audit entries needs the
  `audit` capability (people only) and read on the subject; without it an actor reads only its
  own entries (same user and key) on subjects it may read, plus the existing self-read of one's
  own profile. The policy checks subjects with `app.readable_audit_subjects()` once per statement
  (an InitPlan), not `app.can` per row. Undo keeps working for a colleague's operation through
  `app.operation_undo_entries` (`undo` and write on every subject the operation touched), and the
  overwrite warning through `app.operation_later_changes` (field names, never values).
  `app.audit_people()` names people for the page (only with `audit`). Indexes for newest-first and
  per-person listing.
- `audit/` — `query.ts` (the page's query in the list URL form: whitelisted filters `user`,
  `subject`, `actor`, `kind`, `operation`, `time` — days in the company time zone, 2000–2099,
  start ≤ end —; sort by time only; page sizes 25/50/100; strict or lenient; parameterised SQL),
  `service.ts` (`engine.audit`: `list`, `get`, `each` for CSV, `people`, `choices`,
  `excludedColumns`; each requires `audit` and runs as the actor), `describe.ts` (before → after
  per field: schema labels, custom fields, locale formatting; bookkeeping, excluded, secret-named
  and hidden fields never shown; unknown or removed fields by key, marked), `view.ts` (rows, chips,
  choices, the entry with "Undo operation" when `undoAvailable`), `csv.ts` (the export, escaped),
  `components/` (the list and the entry drawer). Page `/settings/audit` (Settings section and
  palette command with permission `audit`), entry in the URL (`?entry=`), CSV at `/api/audit/export`.
- Dates: `fields/dates.ts` — the locale's numeric layout from Intl ("25/11/2026" in es-ES and
  en-GB), parsing typed dates and 24-hour times, date-times read in the company time zone and stored
  as UTC instants, day starts for ranges. Form inputs of `date`/`datetime` fields take and show the
  locale's text (`fields/input.ts`); list filters send YYYY-MM-DD for dates and UTC instants for
  date-times (a date-time filter without a zone is refused). `ui/calendar.tsx` (react-day-picker,
  our labels and tokens) and `ui/date-picker.tsx` (text input + calendar popover; a hidden
  canonical input outside a `<Field>`).
- Density: `preferences/density.ts` (cookie `woodoo_density`), `setDensityAction`, `data-density` on
  `<html>`, the `compact:` variant used after `md:`, `views/list/density-toggle.tsx`.
- Forms: `fields/check-input.ts` (one field's client check, and `formIssues` of a whole form);
  `views/record/error-summary.ts` + `error-summary-view.tsx` — forms with more than 6 writable
  fields show the summary on a submit with errors; focus stays on the first invalid field
  (docs/design.md 13.5). Field containers carry `data-field-key` for the summary's links.
- Shared: `views/csv-stream.ts` (streamed CSV responses), `views/list/pagination.tsx`,
  `ui/drawer.tsx` `SheetDrawer` (from the right).

## Timeline, notes with @mentions, notifications bell (stage 2.8)

- Database (`supabase/migrations/20261130120000_*`): `app.record_readable(subject, record)` (invoker:
  `app.can` read plus the row visible under its table's RLS); the role `app_record_reader` (member
  of `authenticated`, no login, no BYPASSRLS) owns the checked readers `app.record_timeline_changes`,
  `app.record_people`, `app.mentionable_people` and `app.my_notifications`, which check the record
  under the caller's RLS and only then call internal readers no one else may execute (listed in
  `docs/service-role-usage.md`). `app.core_notes` (subject `core.note`, audited): plain text up to
  5000 characters, `mentions uuid[]` (20 at most), soft delete; RLS: read with read on the record,
  insert by a person who reads it, update by the author or an admin; the guard keeps the record
  fixed, lets only the author change the text within 15 minutes, the author (same window) or an
  admin delete, and refuses a mention of someone not mentionable (an active person whose role
  reads the subject) — except when an undo writes back the audit log's values. Refusals carry the
  constraint names `core_notes_edit_window`, `core_notes_delete_window`,
  `core_notes_mention_invalid` (`records/db-errors.ts`). `app.can('core.note', …)` is true for any
  active person, never a key. `app.core_notifications`: written only by the trigger
  `app.core_notes_notify` (one per newly mentioned person and note, never the author); only the
  owner in person reads them and sets `read_at`. Subjects with a timeline are flagged in
  `app.core_permission_subjects.timeline` (models with `recordPath`, written by the permission
  sync): only they get timelines, notes and mention lists. Record-scoped audited tables
  (`app.core_audited_tables.record_scoped`: notes) are read through another record: an audit entry
  of one, and an operation that wrote one (`app.operation_visible(op, …)`, used by the operations
  policy, undo and the overwrite warning), is visible only to its actor or to whoever may read
  every such record. An undo may write back a no-longer-mentionable mention only as the audit log
  recorded it for that note in the undone operation.
- `timeline/` — `types.ts` (limits and shapes shared with the browser), `cursor.ts` (merge of
  sources newest first, keyset cursors with microsecond UTC times), `mentions.ts` (the "@" being
  typed, inserting a name, resolving picked people still named in the text), `linkify.ts` (text,
  http(s) link and mention segments — never HTML; a link only for plain printable ASCII, so its
  text is its target), `relative-time.ts`, `module-entries.ts` (the
  filter `timeline.entries`, read with `hooks.traceFilters`: an entry's id and summary key must
  belong to the module whose callback added it, else it is dropped), `notes-adapter.ts` (internal-only adapter of `core.note`), `service.ts`
  (`engine.timeline`: `page`, `mentionable`, `createNote`, `updateNote`, `deleteNote` — notes go
  through the record service with `internal: true`, one operation each, undoable),
  `notifications.ts` (`engine.notifications`: `unreadCount`, `list`, `markRead`, `open`, each
  re-checking the record), `view.ts` (entries for the browser: actor, summary, before → after
  through `audit/describe.ts`, note segments, undo / edit / delete rights), `describe-note.ts`
  (a note's change in words: undo preview and audit page), `actions.ts` (the logic of the server
  actions, rate limits for mention search and the bell), `components/` (panel, composer with the
  "@" people picker — an ARIA combobox on the text area, written by hand: Base UI Autocomplete
  takes the arrow keys of a text area —, entry, note body, relative time).
- `RecordView` takes `timeline` (the server actions) and `tab`: from 1280 px the timeline is a
  360 px side panel; below, the last tab "History" (`?tab=activity`; "Activity" until stage 3a). Notification links lead to
  `<recordPath>/<id>?tab=activity#note-<id>`.
- `shell/components/notifications-bell.tsx` — unread count every 60 s while the tab is visible
  (and when it becomes visible), popover from 1024 px, full-height drawer below, "Mark all as read",
  opening an item re-checks the record (refused state otherwise).
- `records/service.ts` `remove(…, { internal, summary })` for internal-only adapters (notes).

## What modules need from the core (stage 3a)

Generic extension points added with the first module (crm), none of them module-specific:

- Database (`supabase/migrations/20261201120000_*`): `app.enable_soft_delete_guard(table, subject)`
  — a change of `deleted_at` needs `app.can(subject, 'delete')`, except an undo by the same actor
  (same person, same key or none) cancelling a record their own undone operation created
  (`app.undo_cancels_created`; `changes/engine.ts` `checkCancelRights` refuses another's at the
  preview, reason `changes.undo.othersCreation`, for adapters with `cancelSoftDeletes`);
  `app.subject_people(subject, ids)` — the active people whose role reads a subject, for relations
  to people (options and names), answered only for models flagged `people` in
  `app.core_permission_subjects` (a relation to `core.user`, written by the permission sync).
- Module pages without files under app/ (`modules/routes.ts` `resolveModuleRoute`, manifest
  `pages`, `views/module-page.ts` `ModulePageProps`): the app's generic routes
  (`app/(app)/[module]/[...path]`, `app/(app)/settings/[...path]`) render a model's list, record
  and new record, or a module's own page; `auth/proxy-routes.ts` lists the core's own pages
  (`corePages`, checked against the app's route files) and answers 404 — rewriting to
  `NOT_FOUND_PATH`, which no route serves — for any other path no enabled module serves; the
  proxy reads module states through `db/proxy-reads.ts` (as `anon`, its own one-connection client,
  10 s cache) and `modules/enabled.ts` `effectiveEnabled` (shared with the registry).
- `shell/early-shortcut.ts`: a Ctrl/Cmd+K pressed before the shell hydrates is kept by a tiny async
  script (served at `/api/shell/early-shortcut`, loaded with the CSP nonce) and opens the palette
  on hydration.
- Delete from a record page (3b): `RecordView` `remove` — the header's "More actions" menu, shown
  with the delete level on a model that deletes, asks first (`views/record/delete-record.tsx`), then
  `deleteRecordFromView` (a soft delete through the record service, one operation) and the list
  with `?deleted=<operation>`, whose `OperationNotice` (`views/record/operation-notice.tsx`, also
  `?created=` on a record page) offers "Undo". `ListView` `undo` passes the undo actions.
- `ModulePageProps.actions` (`views/module-page.ts`): the app's record save (a partial form names its
  fields in `__fields`), undo preview and apply, and delete, for a module's own pages.
- `modules/validate.ts` `checkUniqueness`: page addresses (`modulePaths`: record paths, their
  `/new`, manifest `pages`) are unique across modules and never the core's (`isReservedPath`:
  core pages, public pages and prefixes, core record pages) — `module_conflict` (kind `path`) and
  `module_path_reserved`.
- `modules/proxy-states.ts`: the proxy's cached view of the enabled modules; a failed read is
  logged as a warning (`log-core.ts`, the logger without the server-only marker, for proxy.ts).
- The timeline's tab and panel are "Historial" / "History", so a module's "Activities" tab never
  reads like it.
- `i18n/module-messages.ts` + `i18n/request.ts` `createRequestConfig(manifests)`: each module's
  catalogs (`messages` of its manifest) under its id in next-intl; the app's request config is
  `app/_server/i18n-request.ts`, and the shell hands the module namespaces to the browser.
- `modules/`: manifest `messages`; `ctx.emit` for a module's own declared events.
- `slots/`: `tab: { id, label }` for `record.<subject>.tabs` entries (`slot_tab_invalid`
  otherwise); `views/record/record-view.tsx` lays out their links and renders the current one's
  component (`RecordTabProps`); `views/related-list.tsx` lists the records of a model that point
  at one record (strict filter, "View all", "New" with the relation preset).
- `views/record/create-view.tsx` + `FormView` `createdBasePath` + `saveRecordFromForm` with an
  empty `__id`: the generic page of a new record (`<recordPath>/new`, presets from the query for
  relation and choice fields); after the save, the new record's page with `?created=<operation>`,
  whose `CreatedNotice` shows "Created" with "Undo" (back to the list once undone). `ListView`
  `createHref`: the "New" button and the empty state's action.
- `fields/types.ts` relation `where` (checked against the target by `validateRelationTargets`),
  `data/service.ts` `relationOptions(actor, subject)` (forms and list filters; up to 200 by title,
  under RLS; people through `app.subject_people`, which also names them in `relationTitles`).
- `models/types.ts` `constraintMessages` and `records/db-errors.ts`
  `registerConstraintMessages`: a module's named database refusals (`<module>_…`, keys of its
  catalog), under the field at fault; registered when an engine is built.
- `shell/breadcrumbs.ts`: a model's list path is named by its plural label unless a menu item or
  Settings section names it (a module's Settings section page).
- `db/transaction.ts`: system job `modules-seed` (`scripts/db/module-seeds.mts`).

## What the third module needs from the core (stage 5a)

Generic additions made with the sales module, none of them module-specific:

- `views/record/record-view.tsx`: `RecordTabProps.actions` — a module's record tab gets the page's
  record actions (save, undo, delete, `command`), like the entries of `record.<subject>.actions`.
- `modules/types.ts`: `ModuleCommandResult.data` holds plain JSON (`CommandValue`), so a command
  can answer a list (search results, the stock impact of a preview).
- Sales-source stock moves (`supabase/migrations/20261204120000_inventory_document_moves.sql`):
  `app.inventory_document_move_allowed` finds the document's table through
  `app.core_audited_tables` and asks for that row under the caller's RLS, besides write on the
  document's subject.
- Generated access suite: a `serviceWrites` model is refused the generic delete too (like its
  update); seeders for an order (its number comes from the database) and an order line (a sourced
  tax rate).

## What the fourth module needs from the core (stage 6a)

- `views/record/record-view.tsx`: a record whose model's `lockedReason` answers (an issued
  invoice, a validated delivery note) is shown read-only — no form inputs, no delete, no image
  upload — with the reason as a notice; the record service and undo refuse it anyway.
  `formLockedReason` (round 1) makes only the form read-only, with its reason: the record service
  still takes the module's own actions (a confirmed order's status), the module's guard the rest.
- Invoice numbering has one source of truth: invoicing's counters, per series code and year.
  The settings' invoice series no longer carry `next_number` (the counter guard,
  `checkCountersKept` and the "reload" of the Invoice series page are gone): removing or
  renaming a series loses no counter, and a number text already used is refused when issuing.

## Documents, a module's own filters (stage 5b)

- `pdf/` — `document.ts`: the one template of business documents (quotation/order, delivery note,
  the invoice of stage 6): company with logo (PNG/JPEG; WebP is left out), title and facts, the
  customer's tax data, a table whose first column wraps, totals, notes, "Page n of m" on every
  page. pdf-lib with the standard Helvetica fonts, on the server only; every value is drawn as
  text, a character the fonts cannot write as "?". `company.ts`: the company's name, legal name,
  tax id, address and logo, read as the person.
- `modules/documents.ts` + manifest `documents` (`ModuleDocument`): a module renders a record's
  document; the app's route `/api/documents/<module>/<name>/<id>` (signed-in, same-site) serves it
  as an attachment with the sandboxed file policy (`security/headers.ts` `servesUploadedFiles`).
  Unknown documents, disabled modules, records that do not exist and records the person may not
  read all answer the same 404 (IDOR).
- `ModuleContext.applyFilters`: a module asks its own filters (`<module id>.…`, declared in
  `hooks`) at dispatch — the extension points it offers others (sales: `sales.order.locked_reason`,
  which invoicing answers).
- `views/related-list.tsx`: a row's link keeps at least 8 rem next to long columns.

## What the second module needs from the core (stage 4a)

Generic additions made with the inventory module, none of them module-specific:

- **Stale-write check** (carried over from 3b). Every record has a version: `updated_at` in
  microseconds (`models/adapter.ts` `versionExpression`), on `AdapterRecord.version` and on the
  data service's `RecordRow.version`. `records.save(…, { id, values, expectedVersion })` refuses
  with RecordError `stale` ("changed meanwhile, reload", `errors.records.stale`) when the record
  was written since; without a version the last write wins. The generic form carries it in
  `__version` (`FormView` `version`, `saveRecordFromForm` → `formVersion`; the answer's
  `SaveFormState.version` is what the next save carries, so two saves in a row are not refused);
  a partial form does the same (the crm board's move), and the image card too. Undo writes without
  a version (it already warns about later changes, 3.6). An applied undo answers what it wrote
  with the new versions (`ApplyResult.written[].version`, `ApplyUndoState.records`); the undo
  dialog announces them in the page (`views/record/written.ts`: `announceWritten`,
  `useWrittenRecords`), so the form — and a module's own view, e.g. a board's card or a stock
  dialog — carries the new version at once, before the page's refresh lands; the undo dialog's
  `onApplied(result)` gives the same to its caller. The change-set engine uses the same version: an
  update item may carry `expectedVersion`, and a record written since is flagged
  `changedSinceLoaded` in the preview (a change set flags, a single save refuses).
- **Append-only models**: `operations.update: false` (needs `softDelete: false` and an
  `undoStrategy`): the adapter refuses `update` and `restore` (`appendOnly`), the record
  service and change-set previews refuse updates and deletes, the resolver gives no update access
  (read-only form). The table has no UPDATE/DELETE grant and the guard `app.enable_append_only`
  (migration `20261202120000_*`: `<table>_append_only`, refuses UPDATE to everyone and DELETE to
  all but system jobs, constraint `core_append_only`); `tests/security/module-tables.test.ts` and
  the generated access suite expect both. `operations.create: false` leaves creation to the
  module's service (`WriteContext.insert` with `internal`; the adapter's `creatable: false`
  refuses generic creates, previews included).
- **Undo strategies for creations**: `undoStrategy(record, before, after, { operationId, action })`
  is asked for created records too (`action: "insert"`, `before` empty); a `compensate` answer
  replaces the cancel (e.g. the opposite stock move), `refuse` refuses, `"restore"` keeps the
  default cancel. An undo's compensating creates are inserted as internal writes, under the
  operation's `compensation_subjects` (already checked by `operation_mark_undone`).
- **Writes inside an operation**: the `WriteContext` the engine builds (record service, change
  sets) has `insert(subject, values, { internal })` — validated by the model, written as the actor
  under RLS, audited under the same operation, with its own `record.<subject>.saved` — so an event
  handler or a module's public API adds records to the caller's operation (`records/context.ts`
  `createWriteContext`). `records.operation(actor, { kind, subject, summary }, fn)` runs a
  module's own write (a registered kind) as one operation around `fn(context)`.
- **Planned changes re-checked in stored form**: at apply, a planned create or update (values by
  column) is validated again with `ValidationContext.stored` — a field with its own column (a
  relation such as `contact` → `contact_id`) is read under its column. Before, such items were
  excluded at apply.
- **Choice options from the data**: a choice field may take `optionsFrom: "core.tax_rates"` (the
  company's tax rates by id, `fields/option-sources.ts`): the resolver fills the options per
  request (forms, filters, labels), the generated adapter's `prepare` loads them for validation;
  the module's guard keeps the same rule in the database.
- **Image data columns** (DIRECTRICES 14.5): `dataColumns: { image_path: imageColumn({ label,
bucket, folder, maxBytes }) }` (`storage/image-column.ts`; accepts only the upload's random
  names of its folder). `storage/record-images.ts`: `uploadRecordImage` (write on the model,
  content check, random name, system job `record-image-store`, then one undoable save),
  `readRecordImage` / `recordImageResponse` (read permission, the row read as the actor, system job
  `record-image-read`, sniffed type, nosniff, sandbox) behind `/api/images/<subject>/<id>/<column>`.
  `RecordView` shows an image card per image column (`views/record/record-image-card.tsx`, the app's
  `uploadRecordImageAction`); `list.thumbnail` shows one as a lazy 32 px thumbnail in `ListView`
  (40 px in the mobile cards). The schema lists them in `ModelSchema.images`, rows carry
  `RecordRow.images`.
- **Upload cleanup** (carried over from 2.6a): migrations register the columns that hold object
  names (`app.register_upload_column(bucket, table, column)`; the logo and product images); the
  system job `uploads-cleanup` (`storage/cleanup.ts`, `npm run storage:cleanup`) removes objects
  older than the undo window (30 days) that no current row and no audit entry of the window
  references (`app.unreferenced_uploads`).
- **Module commands**: manifest `commands: { name: () => import("./commands/x") }` (a
  `ModuleCommand` with `run({ engine, actor, context }, input)`), run through the app's one generic
  server action `runModuleCommandAction` (sign-in, same origin; `modules/commands.ts`: the
  module enabled and declaring the command, errors as localized text). Module pages get it as
  `actions.command`; entries of the slot `record.<subject>.actions` receive `RecordSlotProps`
  (`subject`, `recordId`, `actions` with `save`, `previewUndo`, `applyUndo`, `remove`,
  `command`). Entries of that slot are server components (they may render client parts).
- Operation kinds of modules are labelled from the module's catalog (`audit/view.ts` `kindLabel`:
  `<module>.kinds.<kind>`).
- Routes that serve uploaded files (`/api/settings/logo`, `/api/images/…`) keep their own policy:
  proxy.ts gives them `FILE_RESPONSE_POLICY` (`default-src 'none'; sandbox`,
  `security/headers.ts` `servesUploadedFiles`) instead of the page CSP, which would otherwise
  replace the route's header.
- Lint: only `core/logger.ts` and `proxy.ts` import `core/log-core.ts` (carried over from 3b,
  `tests/lint/log-core.test.ts`).

## The bulk editor and the data grid (stage 4b)

The core's bulk editor (DIRECTRICES 13, docs/design.md 3, 11.7) for any model; a module page
renders it with its model (inventory: `/inventory/bulk-editor` and its history).

- `changes/bulk-ops.ts` — the bulk operations on one record's canonical values: set, ± amount or
  %, round a price up to an ending (.99 / .95 / .00), copy into a compatible field (same type;
  choices with the same options or source; relations with the same target; money in the same
  currency), literal find & replace in text. Pure, shared by server and browser. The result goes
  through the model's validation in the change-set engine (a negative price excludes the record).
  A price of 0 is not rounded (a decision of stage 4b): the record is left out of the preview with
  its reason, "Precio 0, sin redondear" (`zeroPriceReason`); one cent or more rounds up as usual.
- `data/service.ts` — `matching(actor, subject, { query?, ids? }, max)`: the records a bulk change
  selects, in one query as the actor (a filter is resolved here, never from ids sent by the
  browser), and `window(actor, subject, query, offset, limit)`: a window of the list for the grid's
  virtual rows, whatever page sizes the list offers.
- `views/bulk/service.ts` — `gridRowsForView` (pages of 200 rows with versions), `previewBulkForView`
  (pending cell edits, or an operation on a selection by hand or by filter → one change set of kind
  `bulk` for the core engine: before → after per record and field with the difference, records
  changed since the grid loaded them — the version, `expectedVersion` — and excluded records with
  reasons), `applyBulkForView` (token + exact count → batches of 200 → report, partial included,
  with the written records and their versions), `bulkHistoryForView` (operations of kind `bulk` of
  the model, newest first, who through `app.operation_people`, undoable or not). Every entry —
  rows, preview, apply, history — first checks that the model has a bulk editor
  (`bulkEditorPath`), that the person reads it and holds `bulk`; rows, preview and apply also need
  write on the model. Columns the person may not see (`visibleTo`) are never described. Every
  operation parameter is checked on the server, whatever the dialog offered: the target is a
  writable field that takes the operation (round: money; ± amount or %: numbers; replace: text),
  and a copy comes from a field the person sees that is `compatible` with the target (a stock count
  never becomes a price). The app's server actions are `app/_server/bulk-actions.ts`, handed to
  module pages as `actions.bulk`.
- **Changed since the preview.** A bulk change set is `unchangedOnly` (`ChangeSetInput`, stored with
  the preview and in its hash): its values were computed from what the preview showed (+10 % of
  the price then), so the engine refuses the apply (`stale`, token spent) when any record was
  written since — checked at the claim, and again under the batch's row locks, which a concurrent
  apply of the same records waits for (rows are locked in id order, `FOR NO KEY UPDATE`: a stock
  move recorded meanwhile, whose foreign key takes `KEY SHARE`, does not wait). Exactly one of two concurrent
  applies writes; the other answers "Los registros han cambiado desde la vista previa" with a
  "Nueva vista previa" action, as does a spent or expired confirmation. Change sets without the
  flag keep the engine's rule: applied with the current values, `changedSincePreview` reported.
- **History in the viewer's language.** The operation's summary stores field keys, never labels:
  `{ key: "views.bulk.summary", fields: ["sale_price", "cost"] }` (`OperationSummary.fields`).
  The history and the audit page (`core/audit/view.ts` `summaryText` with `summaryFieldLabels`)
  name them in the viewer's language and only those the viewer may see; with none left, "fields
  you cannot see". A summary with a `fields` text parameter (older rows) is shown as stored.
- `ui/data-grid/` — `model.ts` (columns, at most 8 editable — `checkColumns` throws —, the
  keyboard map's moves, the pending changes reducer with Ctrl+Z, cell display) and `data-grid.tsx`
  (TanStack Table v9 for the column model, TanStack Virtual for the rows: fixed height, overscan 10,
  pages loaded as the rows come into view; roving tabindex; Enter/F2/typing edit, Tab/Enter commit,
  Escape cancels or leaves the grid, Space toggles a yes/no or the row's selection, Delete clears,
  Ctrl+Z reverts, Ctrl+Enter reviews; editors and validation from the field type registry, so
  custom fields work). Pending cells: `--grid-pending`, a warning bar and a dot; invalid ones
  `--danger-soft` and `aria-invalid`, which block the review.
- `views/bulk/components/` — the editor (toolbar with the selection — by hand, Shift+click range, or
  "all N matching the filter" —, the bulk action menu, columns, density, history; the pending bar;
  the result report with "Undo what was applied"; below 768 px a list of records with the same
  toolbar), the operation dialog, the preview dialog (virtualised list of every record, changed
  since loaded and excluded callouts, the count in the button and typed when more than 50, refresh
  of an expired preview), the column chooser (up to 2 custom fields, `cols` in the address), the
  history list with Undo. `views/bulk/bulk-editor-page.tsx` and `bulk-history-page.tsx` are the
  server pages a module renders.
- **Pending lock** (`ui/leave-guard.ts`, `ui/lockable-link.tsx`). While there are pending cell
  edits (`useLeaveLock`), the app's navigation — sidebar, drawer, breadcrumbs, back links, filter
  chips, the editor's History link (`LockableLink`) — the address-changing controls (search box,
  filter panel, page size, column chooser), the palette's navigation commands and the bell's
  record links are disabled (`usePendingLock`: `aria-disabled`, the progress cursor, out of the
  tab order, the reason as title; a click does nothing). The way out is Apply or Discard in the
  pending bar. The browser's Back pops a sentinel entry pushed for the same address when the
  first edit is made (the router's state copied into it), so the page stays; the sentinel is put
  back and the discard dialog asks — "Descartar y salir" goes back past it. Applying or
  discarding removes the sentinel with a quiet `history.back()`, leaving no extra entry. Signing
  out asks too (`confirmLeave`); a reload or closing the tab gets the browser's prompt.
- An applied bulk change and its undo announce what they wrote (`announceWritten`); the grid then
  loads its pages again (new values and versions), and the selection stays.
- A model may declare `bulkEditorPath`: its list's selection bar then offers "select all N matching"
  and "Edit in the bulk editor" (the page's ids, or `select=all` for the filter itself) to people
  with write and `bulk` (carried over from 2.4).
- `writeOrder` (model definition): the order an undo creates a model's records in (stock moves by
  product, `changes/undo.ts` `inWriteOrder`), so concurrent writers take per-key locks in the same
  order (carried over from 4a).

## MCP gateway and access keys page (stage 7a)

- `/api/mcp` (`app/api/mcp/route.ts` → `mcp/http.ts`): Streamable HTTP with the official SDK
  (`@modelcontextprotocol/sdk`, pinned), stateless (a new low-level `Server` and transport per
  request, JSON answers, no sessions, no SSE — GET and DELETE answer 405). `Authorization: Bearer
wd_mcp_…` → `verifyKey(…, "mcp")` → actor `agent` (key name); a missing, wrong-type, revoked,
  expired or disabled key, or one of an inactive owner, gets the same 401. Failed attempts are
  limited per client IP (20 / 5 min), requests per key (120 / min). Endpoint errors are JSON-RPC
  errors with a stable `data.code` (`unauthorized`, `rate_limited`, `method_not_allowed`,
  `internal_error`); never a stack trace.
- `mcp/toolset.ts` builds the actor's tools per request: generated model tools
  (`mcp/model-tools.ts`: `<model>_list` (≤ 50 rows, total), `_get`, and — with write / delete,
  not for `serviceWrites` models — `_create`, `_update`, `_delete`; argument schemas from the
  resolver's JSON Schema, custom fields included; `visibleTo` fields absent), the core tools
  (`mcp/core-tools.ts`: `describe`, `company_get`, `apply`, `undo`, `operations_list`;
  `mcp/write-tools.ts`: `custom_fields_list/create/update/archive`, `bulk_preview`) and module
  tools (`mcp/module-tools.ts`). A tool the key may not use is not listed and answers
  `unknown_tool` when called, like a name that does not exist. `tools/call` builds only what the
  called tool needs.
- Every write tool only previews (change-set engine or the custom field service) and answers
  `confirmation_token`, `count`, `expires_at`, before → after by field key, exclusions with
  reasons and side effects; `apply` is the only tool that writes. Tool answers (`mcp/answers.ts`)
  put record content inside `data` with a note that it is untrusted user data (14.6); tool
  descriptions and the server instructions say the same. Tool errors: `isError` with
  `{ error: { code, message, issues? } }` in English (`mcp/text.ts`: the core's and modules'
  catalogs in English, read without a request).
- Module tools: the filter `mcp.tools` takes `McpToolDefinition`s (`mcp/types.ts`: name, English
  title and description, JSON Schema arguments, optional permission, `write`, `run`). Each is
  checked against the manifest of the module whose callback first returned it (declared in its
  `mcpTools`, name without dots, not a core or generated name); others are dropped and logged. A
  key gets a module tool only when its map names it (`tools: { name: true }`,
  `app.key_tool_allowed`, migration `20261208120000_core_mcp.sql`) and the tool's permission
  holds. A write tool must answer a preview.
- `visibleTo` (carried over from 2.4): the generated adapter's `prepare` checks each guarded field
  as the writing actor (`ValidationContext.hiddenFields`); a hidden field is refused as
  `validation.notWritable` on every write path (record service, change sets, MCP, later REST).
- `serviceOnly` fields (model definition; the statuses of orders, delivery notes and invoices):
  not writable on any generic surface (forms, record service, bulk, MCP, REST); writable only by a
  save with `internal` (the module's action) or a change set of a module's own kind or an undo
  (`changes/engine.ts` `isInternalKind`, `ValidationContext.internal`).
- `operations_list` lists only the key owner's own operations (in person or with any of their
  keys); a colleague's history needs `audit`, which no key has. JSON-RPC batches, bodies that are
  not JSON and bodies over 1 MB are refused before the transport. A failed `apply` says why
  (`message`: the guard's own text).
- Keys page `/settings/access-keys?type=mcp` (`keys/view.ts`, `keys/components/`): the person's
  own MCP keys (prefix, created, last used, status), revoke with a confirmation, and "New key": a
  name, a preset (read only / read and write + undo / same as my role) and one model × level table
  plus the capabilities `custom_fields`, `bulk`, `undo`, capped at the person's own levels on
  key-usable models (checked again on the server). The plaintext is shown once with a copy button.
  Linked from the user menu and Settings.

## Module tools and the showcases (stage 7b)

- Change sets may create records with **chosen ids** (`PlannedItem` create `id`, `PlanRequest`
  create `id`): only through `changes.previewPlan`, whose requests a core service or a module
  builds itself (never taken from MCP or REST input as they are). Other items of the same set may
  point at that id, so one preview → apply holds a document and its lines (a quotation, an invoice
  from an order). Such creates are internal inserts (models whose generic create is off, e.g. a
  stock move).
- A module tool's preview may carry a `summary` (its lines, totals per rate, stock before and
  after), returned inside `data` with the preview.
- Module tools of 7b: sales `sales_quotation_create`, `sales_order_confirm`, `sales_order_cancel`;
  invoicing `invoicing_invoice_from_order`, `invoicing_payment_register` (issuing needs
  `invoicing_issue`, never on a key); inventory `inventory_stock_adjust`. The keys page offers
  them with one switch ("Acciones de los módulos", on in the read-and-write and role presets): a
  key then names every module tool whose permission its owner has.

- Carried over from the 7b review: `changes.preview` takes only the generic kinds `save` and `bulk`
  (`GENERIC_KINDS`); a module's own kind (which may write `serviceOnly` fields) goes through
  `previewPlan` only (`ServicePlanInput.unchangedOnly` added), so no MCP or REST input can pass
  one. The payment reference has the table's limit (`PAYMENT_REFERENCE_MAX`, 100) in the tool.

## REST API (stage 8a)

- `/api/v1/[...path]` (`app/api/v1/[...path]/route.ts` → `rest/http.ts`): `Authorization: Bearer
wd_rest_…` → `verifyKey(…, "rest")` → actor `integration` (key name in the audit). Any other
  credential — none, cookies only, an MCP key, a revoked, expired or disabled key — gets the same
  401 (`rest/auth.ts`); failed attempts per client IP (20 / 5 min), 600 requests per key and
  minute with `RateLimit-Limit/Remaining/Reset` on every answer and 429 past the limit
  (`rate-limit` `rateLimitState` on `app.rate_limit_take`, migration
  `20261210120000_core_rest_rate_limits.sql`: the sliding estimate moved into
  `app.rate_limit_estimate_at`, `rate_limit_hit_at` answers as before). Bodies: JSON, 1 MB.
- Generated endpoints (`rest/models.ts`) for every model a key may carry (`toolModels`, path from
  `restPath` + the definition's `plural`): list (`q`, `filter[field][op]=value` — `filter[field]`
  is the type's equality — one `sort`, `page`, `per_page` ≤ 100, `Link` header), get (`ETag` =
  version), create, update (only the fields given; `If-Match` → stale check, 409), soft delete.
  Reads through the data service, writes through the record service: **a single-record write
  applies directly as one operation** (kind `save`), undoable. A body key that is not a field the
  actor sees is refused (422); `serviceWrites` models and generic writes a model does not take
  answer 405; a collection `PATCH`/`DELETE` answers `preview_required`.
- Previewed changes (`rest/operations.ts`): `POST /bulk/preview` (`gateway/bulk.ts`, shared with
  MCP's `bulk_preview`), `POST /actions/<name>` (the module MCP tools the key names —
  `usableModuleTools`), `POST /operations/<id>/undo`; each answers `{ token, count, items,
excluded, side_effects }` (`gateway/preview.ts`, shared with MCP's answers);
  `POST /operations/apply` `{ token, count }` commits.
- Module routes (`rest/module-routes.ts`, `rest/types.ts`): the filter `rest.routes` takes
  `RestRouteDefinition`s (method, path under `/<module id>/` with `:param` segments, a key-map
  name, English description, permission, `write`, `run`), checked against the owner's manifest
  `restRoutes` (`RestRouteDeclaration`); a key uses one when its map names it. No module adds one
  yet (the fixture module does). Generated endpoints win over a module route of the same shape.
- Errors (`rest/errors.ts`): `{ error: { code, message, details? } }`, stable codes with their
  status (`restErrorStatus`), English messages from the catalogs, never SQL or a stack trace.
- OpenAPI 3.1 (`rest/openapi.ts`) at `/api/v1/openapi.json`, per request: the key's own view
  (models, fields with custom ones, actions, routes, bulk and undo when it has them) or, without a
  key, the public shape (built-in fields without `visibleTo`). `/api/docs` (`app/api/docs`, a
  public page, `rest/docs-view.ts`, `rest/components/api-docs.tsx`) renders it server-side —
  no script, no inline style — for the signed-in person or a guest.
- Keys page: `?type=rest` (tabs MCP / REST API on the same component; texts of `keys.rest.*`);
  the module actions switch also grants module REST routes.
- `gateway/`: what MCP and REST share besides the core services — `preview.ts` (the content of
  a preview), `bulk.ts` (a bulk request checked and previewed), `refusal.ts` (`ToolRefusal`).

## Webhooks (stage 8b)

- Database (`supabase/migrations/20261211120000_core_webhooks.sql`): `app.core_webhooks` (URL,
  events, the signing secret encrypted by the app, active) and `app.core_webhook_deliveries` (one
  per webhook and outbox event: status `pending` / `delivered` / `failed`, attempts, next attempt,
  last answer code, time and error code). Configuration like access keys: not operations of the
  history; RLS lets a person with `settings` (in person, never a key) manage webhooks and read the
  log; the secret column has no grant to read it; `app.webhook_delivery_retry` is the only write a
  person makes to a delivery (a failed one back to pending).
- `webhooks/` — `secret.ts` (`whsec_` secrets, AES-256-GCM with `WEBHOOK_SECRET_KEY`, the signature
  `X-WooDoo-Signature: t=<ts>,v1=<hex HMAC-SHA256 of "t.body">`), `ssrf.ts` (blocked ranges with
  `net.BlockList`, IPv4 in IPv6 included; `urlProblem`; `vettedAddresses` / `safeLookup`: every
  resolved address checked inside the HTTP agent's own lookup, so the socket connects to what was
  checked; `WEBHOOK_ALLOW_HOSTS` outside production only), `send.ts` (node http(s), 5 s, 64 KB, no
  redirects), `schedule.ts` (1 min, 5 min, 30 min, 2 h, 12 h, then failed), `deliver.ts` (system job
  `webhooks-deliver`: fan-out from the outbox to subscribed active webhooks, claim with a 10 min
  lease, sign, send, record), `http.ts` (`/api/internal/webhooks/deliver`, header
  `x-woodoo-delivery-secret` = `WEBHOOK_DELIVERY_SECRET`, off without it), `service.ts` (the page:
  list, create — URL and every address checked, events from `modules.webhookEvents()`, the secret
  answered once —, activate / deactivate, delete, retry), `components/webhooks-manager.tsx`.
- Settings section `/settings/webhooks` (`settings` capability); `npm run webhooks:deliver` runs one
  delivery locally; the pg_cron job that calls the route is stage 10.
- Module actions (carried over from 8a): `McpToolDefinition.needs` lists the rights an action needs
  besides its permission (read on products and stock moves to confirm or cancel an order); a key
  without one is refused before the preview, MCP and REST alike (`requireActionNeeds`), naming the
  model and level.

Core translations live in `messages/` at the repository root.
