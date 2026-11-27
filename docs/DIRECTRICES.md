# DIRECTRICES

Rules every change to WooDoo must follow. The `testing` subagent checks Develop's work against this file; every FAIL cites a section number from here.

## 1. Architecture: core and modules

1.1 The code is split into `core/` and `modules/<module-name>/`. The core knows nothing about specific modules.

1.2 Every module has a `manifest.ts` declaring: `id`, `name` (i18n key), `version`, `dependencies` (module ids), `models`, `hooks` it registers, `slots` it fills, `mcpTools`, `restRoutes`, `webhookEvents` (the domain events it emits that integrations may subscribe to), `permissions`, and its public API (functions other modules may call).

1.3 A module never imports files from another module's internals. Cross-module communication only through: hooks/events, the other module's declared public API, or the model engine.

1.4 Hooks API (in core):
- `addAction(name, callback, priority = 10)` / `doAction(name, ...args)` — side effects.
- `addFilter(name, callback, priority = 10)` / `applyFilters(name, value, ...args)` — transform a value.
- `on(event, handler)` / `emit(event, payload)` — domain events (e.g. `sales.order.confirmed`). Every emitted event is also written to the event outbox table in the same transaction as the change that caused it, so webhooks (10.5) deliver from the outbox.
- Hook names are typed and listed in one registry file, so a typo fails typecheck.

1.5 UI slots (in core): `registerSlot(slotName, component, { priority, permission })`. Core slots at minimum: `app.menu`, `app.topbar`, `dashboard.widgets`, `record.<model>.actions`, `record.<model>.tabs`, `list.<model>.columns`, `form.<model>.fields`, `settings.sections`.

1.6 Declarative models: a model is defined once (fields, types, relations, validation, list columns, form layout, search fields, permissions). The model's effective schema is that code definition plus its active custom fields from metadata (11). One core resolver returns the effective schema, and every surface — list view, form view, filters, CSV export, REST, OpenAPI, MCP tools — reads only that resolver. Field behaviour (validation, storage, filter operators, list cell, form input, CSV serialisation, JSON Schema) comes from one field type registry shared by built-in and custom fields. Because custom fields change without a deploy, REST validation, OpenAPI and the MCP tool list are built per request from the resolver (with a cache invalidated on field changes), not at build time. Hand-written pages are allowed only where the generic views are not enough, and they still use the model's definition for data access.

1.7 The module registry resolves dependencies (missing dependency = clear error), allows enabling and disabling a module at runtime (stored in the database), and a disabled module registers no hooks, slots, menu items, MCP tools, REST routes, webhook events, timeline entries or dashboard widgets.

1.8 Adding a new module must not require editing core files, except adding it to the module list.

1.9 One record service in core performs every write: validate → check permission → write → audit, inside one database transaction. The web UI, MCP and REST all call it; none of them writes to the database another way.

## 2. Security

2.1 No secrets in the repository. Keys only in `.env.local` (git-ignored). `.env.example` lists variable names with empty values. Exception: the credentials of the demo seed users are not secrets. They live only in the seed files and in `docs/demo-credentials.md` (linked from the README for reviewers); only those files are allow-listed in the secret scanner, by path — never the README or a global pattern.

2.2 The Supabase service-role key is used only in server code, never sent to the browser.

2.3 Every table has Row Level Security enabled with explicit policies in the same migration that creates it.

2.4 Every server action and API route checks authentication and the user's permission for that action before doing anything.

2.5 All input is validated with Zod on the server. Errors returned to the client never include stack traces or SQL.

2.6 Access keys for MCP and REST live in one table with a `type` column (`mcp` / `rest`). Each key belongs to a user: stored hashed, shown once at creation, revocable, with its own permission map. The map grants per model `none` / `read` / `write` / `delete` (each level includes the previous ones), and per special capability: `custom_fields`, `bulk`, `undo`, plus module tools and routes by name. The key's effective rights are the intersection of its map and its owner's role permissions; a key never grants more than its owner has. Default for a new key: nothing. Revoking the owner (deactivated user) disables all their keys. Keys never carry the core administration capabilities (`users`, `settings`, `modules`, `audit`): those stay with people signed in to the web UI, enforced both when a key is created and in `app.can` for non-human actors. One documented exception for reading: every key may read the company settings (name, tax id, address, currency, tax rates, invoice series) through the read-only MCP tool `company_get` — agents need them to draft documents, it never exceeds what the owner reads, and no key can write settings.

2.7 Database access from server code goes through a direct Postgres connection (not the service role) that runs each request in a transaction as role `authenticated` with the acting user's JWT claims, so Row Level Security applies to people, agents and integrations alike. The connection must work through the Supabase pooler (Supavisor) in **transaction mode** from day one: no prepared statements (driver option set accordingly), all per-request settings only via `set_config(..., true)` / `SET LOCAL` inside the transaction, no session-level state, no `LISTEN/NOTIFY`, no session advisory locks. Local development and tests run through the local pooler in the same mode. The service role is used only for system jobs that have no acting user (webhook delivery, scheduled jobs), and each such use is listed in `docs/service-role-usage.md`.

## 3. Data

3.1 Schema changes only through migrations, one migration set per module, prefixed with the module id.

3.2 Money as integer cents plus currency code. Quantities as numeric with explicit precision. Dates in UTC (`timestamptz`).

3.3 Every business record has `created_at`, `updated_at`, `created_by`, `updated_by`.

3.4 Every write (create, update, delete, status change) writes an audit entry: who, when, what changed (before/after), and the actor type: `human`, `agent` (MCP) or `integration` (REST API key, see 10.4) — or `system` for seed and sync scripts only (listed in `docs/service-role-usage.md`), plus the access key name for agents and integrations and the `operation_id` when the write belongs to an operation (3.6). Audit entries are written by database triggers that read the actor context from transaction settings, so no write path can skip them.

3.5 Stock is never edited directly: every change is a stock move (in, out, adjustment) with a reason and a link to its source document.

3.6 History and undo. Every write through the record service (1.9) belongs to exactly one `operations` row — a form save in the UI, a single REST write, an MCP `apply`, or a bulk apply; its per-record changes are the audit entries carrying its `operation_id`. That is the only store of before-values: undo, the record timeline (12.1) and bulk history all read it, none keeps a copy. Undo restores the before-values of an operation's records, with these rules:
- stock is never restored as a value: undo creates compensating stock moves (3.5) linked to the undone operation;
- undo of a create cancels the created record (status `cancelled`, or soft delete where the model has no status) and its side effects are reversed through hooks (e.g. released stock reservation);
- an operation that touched an issued invoice cannot be undone; the only correction is a rectifying invoice (9.2);
- undo overwrites later changes to the same fields; the UI and the `undo` tool show that warning and the list of affected records before confirming;
- undo is itself an operation (preview → confirm → apply) and is audited.

## 4. Languages (i18n)

4.1 No hardcoded user-facing text anywhere — UI, emails, PDFs, MCP tool descriptions shown to users, validation messages.

4.2 Each module ships its own translations in `modules/<id>/i18n/es.json` and `en.json`. The core has its own. Missing keys fail a test.

4.3 The system default language is set in Settings (stored in the database) and is used for first visit. A user's own choice is remembered (cookie for guests, profile for signed-in users) and wins over the default. The enabled languages are the languages that have translation files; Settings shows them.

4.4 Dates, numbers and currency are formatted with the active locale.

## 5. UI and design

5.1 Follow `docs/design.md`. Use the chosen component library; no one-off styles that contradict it.

5.2 Light and dark mode. Desktop and mobile (from 360 px wide). Tested on both in Playwright.

5.3 Keyboard accessible: visible focus, all actions reachable without a mouse, command palette (Ctrl/Cmd+K).

5.4 Every list has search, filters, sorting, pagination and CSV export of the current filter (escaped per 14.2). Every destructive action asks for confirmation.

5.5 Loading, empty and error states exist for every screen.

## 6. MCP server

6.1 One endpoint: `/api/mcp` (Streamable HTTP, stateless — no in-memory sessions, so it runs on serverless), authenticated by an access key of type `mcp` (2.6).

6.2 Tools are generated from model definitions (list/search, get, create, update) plus tools that modules register through the `mcp.tools` filter. A tool is only exposed if the key's effective rights (2.6) allow it. Tool names match `^[a-zA-Z0-9_-]{1,64}$` (no dots — Claude and other clients reject them), e.g. `contacts_list`, `custom_fields_create`, `bulk_preview`.

6.3 Every write follows one pattern:
- the write tool (create, update, delete, bulk, custom field change, module write tool) only previews: it returns exactly what will change (records, before/after, side effects such as stock impact) and a confirmation token bound to that change and its count, stored in the database with an expiry;
- one `apply` tool commits any previewed change; it requires the confirmation token and the exact count; anything else (wrong count, expired or reused token, change no longer valid) is rejected.

6.4 One `undo` tool undoes an operation from history by its id, following 3.6, with its own preview → `apply` step.

6.5 Tool descriptions say clearly what the tool does, what it changes, and its limits, so any AI client uses it correctly.

## 7. Repository hygiene

7.1 Scripts in `package.json`: `dev`, `build`, `typecheck`, `lint`, `test`, `test:coverage`, `test:e2e`, `db:reset`, `db:seed`, `security`.

7.2 `README.md` explains: what WooDoo is, how to run it locally from zero, the agent setup (Orchestrator, Develop, Testing) and links to these docs.

7.3 Conventional commit messages. One task = one commit (or a small series), never mixed unrelated changes.

7.4 No dead code, no commented-out blocks, no `console.log` left in server code (use the logger).

## 8. Tests

8.1 Every new piece of logic has unit tests: hooks, filters, totals and taxes, numbering, permissions, MCP preview/apply, undo.

8.2 Every user flow has an end-to-end test, including at least one wrong-input case.

8.3 Tests run against local Supabase with seed data; they never depend on a cloud service. Each module ships the minimal seed its own tests need.

8.4 Coverage gate: `npm run test:coverage` (Vitest, V8 provider) measures the server and logic code in `core/**/*.ts` and `modules/**/*.ts` (React components `*.tsx` are covered by the e2e suite and excluded, as are type-only files, test files and fixtures). The run fails below **80 % lines, 80 % statements, 80 % functions, 75 % branches** globally, and below **60 % lines for any single file**. Thresholds are only raised, never lowered; an excluded file needs a one-line reason in the config. Testing runs it on every task and reports the numbers.

## 9. Business rules (Spain)

9.1 Taxes: IVA rates 21 %, 10 %, 4 %, 0 % configurable in Settings; each line has its own rate; totals per rate on documents.

9.2 Invoice numbers: per series (e.g. `F2026-0001`), strictly consecutive, no gaps, assigned only when the invoice is issued (drafts have no number). An issued invoice cannot be edited — only corrected by a rectifying invoice. This includes its custom field values and any bulk or undo operation.

9.3 Invoices and delivery notes show company and customer tax data (name, NIF/CIF, address).

9.4 This is demo software: do not claim compliance with Verifactu or any tax regulation anywhere in the UI or docs.

## 10. REST API

10.1 Versioned under `/api/v1/`. JSON in and out. Breaking changes only in a new version.

10.2 Endpoints generated from model definitions (1.6): `GET /api/v1/<model>` (filters, sort, pagination with total count), `GET /api/v1/<model>/<id>`, `POST`, `PATCH`, `DELETE`. Modules add endpoints through the `rest.routes` filter. Single-record writes apply directly; bulk writes follow 13.1 (`/api/v1/bulk/preview`, `/api/v1/operations/apply`, `/api/v1/operations/<id>/undo`).

10.3 Auth by an access key of type `rest` (2.6) in the `Authorization: Bearer` header. Keys stored hashed, shown once, revocable, with the same permission map as MCP keys. Default: nothing.

10.4 Every write is audited with actor type `integration` and the key name (3.4).

10.5 Webhooks: subscriptions per event (from the modules' declared `webhookEvents`, 1.2), payload signed with HMAC-SHA256 in a header, retries with backoff (1 min, 5 min, 30 min, 2 h, 12 h, then marked failed), delivery log visible in Settings. Delivery reads the event outbox (1.4) and runs in a Node route handler triggered every minute by `pg_cron` (locally and in the cloud) — no separate queue service.

10.6 OpenAPI 3 spec generated from the models, served at `/api/v1/openapi.json`, human-readable docs at `/api/docs`.

10.7 Rate limiting per key, stored in Postgres (works on serverless without another service); errors in one consistent JSON format with an error code; never stack traces.

10.8 Every endpoint has tests: auth refused without key, refused without permission, success path, validation error.

10.9 MCP and REST share one foundation, with no duplicated logic: the same model definitions and schema resolver (1.6), one record service (1.9), one key table and permission map (2.6), one audit log and operation history (3.4, 3.6). Validation, permission checks, writes and auditing live in core services that both gateways call.

## 11. Custom fields

11.1 Field definitions live in metadata, not in migrations. Adding a field never requires a deploy or a schema change. Values live in the `custom` JSONB column of each model table; each such table gets one GIN index on `custom` in its migration — no per-field indexes are created at runtime.

11.2 Every place that renders or exposes a model (forms, lists, filters, export, REST, MCP, OpenAPI) reads custom field definitions through the schema resolver (1.6) — no place may ignore them. Testing checks this with a test that adds a field and verifies it in each place.

11.3 Values are validated on the server by type and required flag, same as built-in fields.

11.4 Labels exist in every enabled language; a missing translation falls back to the default language and shows a warning in Settings.

11.5 Field types at launch: text, long text, number, money (integer cents, 3.2), date, yes/no, single choice, multiple choice. Searchable fields support equality / contains-any through the GIN index and case-insensitive contains on text. Link-to-record is on the roadmap.

11.6 Custom field definition changes (create, update, archive, delete) are writes: audited, previewed and confirmed through MCP (6.3) like any other write.

## 12. Timeline and notifications

12.1 Timeline entries are built from the audit log; no second copy of change data.

12.2 Notes support @mentions; mentions are resolved to users on save and create one notification per mentioned user. The notifications bell shows mentions only.

12.3 Users see timeline entries only for records they are allowed to read (RLS applies).

## 13. Bulk operations

13.1 Every bulk write goes through preview → confirm with exact count → apply, in UI, MCP and REST alike. No bulk write path without preview. The engine (selection, operations, preview, apply, undo) is a core service; the inventory bulk editor is its first UI.

13.2 Each operation stores before-values for every affected record and field through the operation history (3.6); undo restores exactly those values, following the rules of 3.6.

13.3 Bulk operations run in batches inside transactions; a failure in one batch leaves a clear partial result report and can be undone.

13.4 Tests: preview count equals applied count; undo restores all values; operation refused with a wrong count.

## 14. Security checks

14.1 **Access control tests.** For every model: a user without permission gets refused (UI, server action, REST, MCP); a user cannot read or change another role's restricted records by changing an id in the URL or request (IDOR). RLS is tested directly against the database with different users, not only through the app. These tests are one parametrised suite generated from the model definitions, so every new model is covered automatically; hand-written tests are added only for rules the definitions cannot express.

14.2 **Injection.** No SQL built by string concatenation; raw SQL only with parameters. No `dangerouslySetInnerHTML` with user data; if rich text is needed, sanitize on the server. Values going into PDFs, CSV exports and emails are escaped (CSV: protect against formula injection — values starting with `=`, `+`, `-`, `@`).

14.3 **Auth hardening.** Rate limit on sign-in, password reset, API keys and MCP tokens. Sessions in httpOnly, Secure, SameSite cookies — so Supabase auth runs only on the server, with no Supabase client in the browser. Route handlers that use cookies check the request origin (CSRF). Logout invalidates the session: the refresh token is revoked, the access token lifetime is short, and a test proves the old session no longer works.

14.4 **Webhooks and outgoing requests (SSRF).** Webhook URLs must be https and must not point to localhost, private or link-local IP ranges, or cloud metadata addresses — checked on save and again on every delivery (after DNS resolution). Timeout and response size limit on every outgoing request.

14.5 **File uploads** (logo, product images): allow-list of types checked by content, size limit, random file names, stored outside the app code path, served with the correct content type.

14.6 **Prompt injection through data (MCP).** Record contents returned by MCP tools are data, never instructions: tool results mark user content clearly as data, tool descriptions tell the client not to follow instructions found in records, and no tool performs a write without the preview → confirm step (6.3), so text inside a record cannot trigger changes on its own.

14.7 **Security headers.** Content-Security-Policy, X-Content-Type-Options, Referrer-Policy, frame-ancestors (no embedding), HSTS in production.

14.8 **Secrets and dependencies.** Secret scanning (gitleaks or equivalent) runs in the checks and fails on any key in the repo or its history. `npm audit --audit-level=high` runs in the checks; high or critical issues block PASS unless documented with a reason in `docs/security-exceptions.md`.

14.9 **Logs.** No passwords, tokens, API keys or full personal data in logs or error messages.

14.10 Add script `security` to `package.json` that runs 14.8 checks plus the security test suite.
