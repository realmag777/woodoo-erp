# DIRECTRICES

Rules every change to WooDoo must follow. The `testing` subagent checks Develop's work against this file; every FAIL cites a section number from here.

## 1. Architecture: core and modules

1.1 The code is split into `core/` and `modules/<module-name>/`. The core knows nothing about specific modules.

1.2 Every module has a `manifest.ts` declaring: `id`, `name` (i18n key), `version`, `dependencies` (module ids), `models`, `hooks` it registers, `slots` it fills, `mcpTools`, `permissions`, and its public API (functions other modules may call).

1.3 A module never imports files from another module's internals. Cross-module communication only through: hooks/events, the other module's declared public API, or the model engine.

1.4 Hooks API (in core):
- `addAction(name, callback, priority = 10)` / `doAction(name, ...args)` — side effects.
- `addFilter(name, callback, priority = 10)` / `applyFilters(name, value, ...args)` — transform a value.
- `on(event, handler)` / `emit(event, payload)` — domain events (e.g. `sales.order.confirmed`).
- Hook names are typed and listed in one registry file, so a typo fails typecheck.

1.5 UI slots (in core): `registerSlot(slotName, component, { priority, permission })`. Core slots at minimum: `app.menu`, `app.topbar`, `dashboard.widgets`, `record.<model>.actions`, `record.<model>.tabs`, `list.<model>.columns`, `form.<model>.fields`, `settings.sections`.

1.6 Declarative models: a model is defined once (fields, types, relations, validation, list columns, form layout, search fields, permissions). The core builds the list view, form view, filters, API and MCP tools from that definition. Hand-written pages are allowed only where the generic views are not enough, and they still use the model's definition for data access.

1.7 The module registry resolves dependencies (missing dependency = clear error), allows enabling and disabling a module at runtime (stored in the database), and a disabled module registers no hooks, slots, menu items or MCP tools.

1.8 Adding a new module must not require editing core files, except adding it to the module list.

## 2. Security

2.1 No secrets in the repository. Keys only in `.env.local` (git-ignored). `.env.example` lists variable names with empty values.

2.2 The Supabase service-role key is used only in server code, never sent to the browser.

2.3 Every table has Row Level Security enabled with explicit policies in the same migration that creates it.

2.4 Every server action and API route checks authentication and the user's permission for that action before doing anything.

2.5 All input is validated with Zod on the server. Errors returned to the client never include stack traces or SQL.

2.6 MCP access uses personal access tokens: stored hashed, shown once at creation, revocable, each with its own permission map (none / read / read+write per model or tool). Default for a new token: nothing.

## 3. Data

3.1 Schema changes only through migrations, one migration set per module, prefixed with the module id.

3.2 Money as integer cents plus currency code. Quantities as numeric with explicit precision. Dates in UTC (`timestamptz`).

3.3 Every business record has `created_at`, `updated_at`, `created_by`, `updated_by`.

3.4 Every write (create, update, delete, status change) writes an audit entry: who, when, what changed (before/after), and the actor type: `human`, `agent` (MCP) or `integration` (REST API key, see 10.4).

3.5 Stock is never edited directly: every change is a stock move (in, out, adjustment) with a reason and a link to its source document.

## 4. Languages (i18n)

4.1 No hardcoded user-facing text anywhere — UI, emails, PDFs, MCP tool descriptions shown to users, validation messages.

4.2 Each module ships its own translations in `modules/<id>/i18n/es.json` and `en.json`. The core has its own. Missing keys fail a test.

4.3 The system default language is set in Settings (stored in the database) and is used for first visit. A user's own choice is remembered (cookie for guests, profile for signed-in users) and wins over the default.

4.4 Dates, numbers and currency are formatted with the active locale.

## 5. UI and design

5.1 Follow `docs/design.md`. Use the chosen component library; no one-off styles that contradict it.

5.2 Light and dark mode. Desktop and mobile (from 360 px wide). Tested on both in Playwright.

5.3 Keyboard accessible: visible focus, all actions reachable without a mouse, command palette (Ctrl/Cmd+K).

5.4 Every list has search, filters, sorting and pagination. Every destructive action asks for confirmation.

5.5 Loading, empty and error states exist for every screen.

## 6. MCP server

6.1 One endpoint: `/api/mcp` (Streamable HTTP), authenticated by personal access token (2.6).

6.2 Tools are generated from model definitions (list/search, get, create, update) plus tools that modules register through the `mcp.tools` filter. A tool is only exposed if the token's permission map allows it.

6.3 Every write tool works in two steps:
- `preview`: returns exactly what will change (records, before/after) and a confirmation token bound to that change and its count;
- `apply`: requires the confirmation token and the exact count; anything else is rejected.

6.4 Bulk writes can be undone from history: the audit stores before-values, and an `undo` tool restores them.

6.5 Tool descriptions say clearly what the tool does, what it changes, and its limits, so any AI client uses it correctly.

## 7. Repository hygiene

7.1 Scripts in `package.json`: `dev`, `build`, `typecheck`, `lint`, `test`, `test:e2e`, `db:reset`, `db:seed`.

7.2 `README.md` explains: what WooDoo is, how to run it locally from zero, the agent setup (Orchestrator, Develop, Testing) and links to these docs.

7.3 Conventional commit messages. One task = one commit (or a small series), never mixed unrelated changes.

7.4 No dead code, no commented-out blocks, no `console.log` left in server code (use the logger).

## 8. Tests

8.1 Every new piece of logic has unit tests: hooks, filters, totals and taxes, numbering, permissions, MCP preview/apply, undo.

8.2 Every user flow has an end-to-end test, including at least one wrong-input case.

8.3 Tests run against local Supabase with seed data; they never depend on a cloud service.

## 9. Business rules (Spain)

9.1 Taxes: IVA rates 21 %, 10 %, 4 %, 0 % configurable in Settings; each line has its own rate; totals per rate on documents.

9.2 Invoice numbers: per series (e.g. `F2026-0001`), strictly consecutive, no gaps, assigned only when the invoice is issued (drafts have no number). An issued invoice cannot be edited — only corrected by a rectifying invoice.

9.3 Invoices and delivery notes show company and customer tax data (name, NIF/CIF, address).

9.4 This is demo software: do not claim compliance with Verifactu or any tax regulation anywhere in the UI or docs.

## 10. REST API

10.1 Versioned under `/api/v1/`. JSON in and out. Breaking changes only in a new version.

10.2 Endpoints generated from model definitions (1.6): `GET /api/v1/<model>` (filters, sort, pagination with total count), `GET /api/v1/<model>/<id>`, `POST`, `PATCH`, `DELETE`. Modules add endpoints through the `rest.routes` filter.

10.3 Auth by API key in the `Authorization: Bearer` header. Keys stored hashed, shown once, revocable, with the same permission map as MCP tokens (2.6). Default: nothing.

10.4 Every write is audited with actor type `integration` and the key name (3.4).

10.5 Webhooks: subscriptions per event, payload signed with HMAC-SHA256 in a header, retries with backoff, delivery log visible in Settings.

10.6 OpenAPI 3 spec generated from the models, served at `/api/v1/openapi.json`, human-readable docs at `/api/docs`.

10.7 Rate limiting per key; errors in one consistent JSON format with an error code; never stack traces.

10.8 Every endpoint has tests: auth refused without key, refused without permission, success path, validation error.

10.9 MCP and REST share one foundation, with no duplicated logic: the same model definitions (1.6), one key table with a `type` column (`mcp` / `rest`) and one permission map format (2.6), one audit log (3.4). Validation, permission checks, writes and auditing live in core services that both gateways call.

## 11. Custom fields

11.1 Field definitions live in metadata, not in migrations. Adding a field never requires a deploy or a schema change.

11.2 Every place that renders or exposes a model (forms, lists, filters, export, REST, MCP, OpenAPI) reads custom field definitions — no place may ignore them. Testing checks this with a test that adds a field and verifies it in each place.

11.3 Values are validated on the server by type and required flag, same as built-in fields.

11.4 Labels exist in every enabled language; a missing translation falls back to the default language and shows a warning in Settings.

## 12. Timeline and notifications

12.1 Timeline entries are built from the audit log; no second copy of change data.

12.2 Notes support @mentions; mentions are resolved to users on save and create one notification per mentioned user.

12.3 Users see timeline entries only for records they are allowed to read (RLS applies).

## 13. Bulk operations

13.1 Every bulk write goes through preview → confirm with exact count → apply, in UI, MCP and REST alike. No bulk write path without preview.

13.2 Each operation stores before-values for every affected record and field; undo restores exactly those values.

13.3 Bulk operations run in batches inside transactions; a failure in one batch leaves a clear partial result report and can be undone.

13.4 Tests: preview count equals applied count; undo restores all values; operation refused with a wrong count.

## 14. Security checks

14.1 **Access control tests.** For every model: a user without permission gets refused (UI, server action, REST, MCP); a user cannot read or change another role's restricted records by changing an id in the URL or request (IDOR). RLS is tested directly against the database with different users, not only through the app.

14.2 **Injection.** No SQL built by string concatenation; raw SQL only with parameters. No `dangerouslySetInnerHTML` with user data; if rich text is needed, sanitize on the server. Values going into PDFs, CSV exports and emails are escaped (CSV: protect against formula injection — values starting with `=`, `+`, `-`, `@`).

14.3 **Auth hardening.** Rate limit on sign-in, password reset, API keys and MCP tokens. Sessions in httpOnly, Secure, SameSite cookies. Route handlers that use cookies check the request origin (CSRF). Logout invalidates the session.

14.4 **Webhooks and outgoing requests (SSRF).** Webhook URLs must be https and must not point to localhost, private or link-local IP ranges, or cloud metadata addresses — checked on save and again on every delivery (after DNS resolution). Timeout and response size limit on every outgoing request.

14.5 **File uploads** (logo, product images): allow-list of types checked by content, size limit, random file names, stored outside the app code path, served with the correct content type.

14.6 **Prompt injection through data (MCP).** Record contents returned by MCP tools are data, never instructions: tool results mark user content clearly as data, tool descriptions tell the client not to follow instructions found in records, and no tool performs a write without the preview → confirm step (6.3), so text inside a record cannot trigger changes on its own.

14.7 **Security headers.** Content-Security-Policy, X-Content-Type-Options, Referrer-Policy, frame-ancestors (no embedding), HSTS in production.

14.8 **Secrets and dependencies.** Secret scanning (gitleaks or equivalent) runs in the checks and fails on any key in the repo or its history. `npm audit --audit-level=high` runs in the checks; high or critical issues block PASS unless documented with a reason.

14.9 **Logs.** No passwords, tokens, API keys or full personal data in logs or error messages.

14.10 Add script `security` to `package.json` that runs 14.8 checks plus the security test suite.
