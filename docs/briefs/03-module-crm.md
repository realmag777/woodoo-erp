# Task brief — Stage 3: Module Contactos / CRM (`crm`)

First real module. Proves that adding a module folder + one line in `modules/index.ts` is enough (1.8). Uses only core APIs: `defineModule`, `defineModel`, record service, change sets, slots, hooks, i18n, generic list/form/record views. SPEC "Module: Contactos / CRM"; design.md 11.2–11.5 (list, record, form, kanban), 13 (patterns).

## Split (Orchestrator)

Run as two tasks, each through Develop ⇄ Testing:
- **3a** — module folder, the four models and migrations (incl. the soft-delete trigger and recipe from 2.4), permissions, generic list/form/record for contacts, deals, activities, record tabs "Deals"/"Activities", stage settings section, module i18n catalogs loaded into next-intl, routes behind the proxy, menu, palette search, public API, events, minimal seed, enable/disable (criterion 5), date-time picker e2e on activity due date. Acceptance criteria 1, 2, 4 (all except widget queries and pipeline totals), 5, 6 and the 3a parts of 3.
- **3b** — kanban `/crm/pipeline` (drag + keyboard "Move to…", lost reason, column totals), "My activities" page, dashboard widgets, the 2.8 carry-over on focus after a timeline undo (the Ctrl+K items moved into 3a round 2), a generic Delete action on record pages (preview → confirm → undo, only for users with the delete level), and the rest of criteria 3 and 4. Module pages register through the generic page slot added in 3a round 2.

## Decisions already made

1. **Folder** `modules/crm/`: `manifest.ts`, `api.ts` (public API), `hooks.ts` (type augmentation), `models/*.ts`, `ui/*`, `i18n/es.json`, `i18n/en.json`, `seed.mts` (minimal data for its own tests; stage 9 adds the realistic demo), migrations `supabase/migrations/<ts>_crm_*.sql` (3.1). Module routes under `app/(app)/crm/...` are thin wrappers that render the module's views through the registry (no business logic in `app/`).
2. **Models** (all with `custom jsonb` + GIN index, audit enabled, soft delete, RLS via `app.can`):
   - `crm.contact` — one model for companies and people: `kind` (company | person), name, company (relation to a contact of kind company, only for persons), tax id (NIF/CIF/NIE, validated with the core validator from 2.6, optional), emails (list), phones (list), address (street, postal code, city, province, country), tags, notes (long text), owner (user). Title field = name. `paletteSearch: true`.
   - `crm.stage` — configurable pipeline stages: name (per language jsonb), position, kind (open | won | lost), color token; seeded Nuevo, Calificado, Propuesta, Ganado (won), Perdido (lost). Managed in a Settings section via the `settings.sections` slot (capability `crm_pipeline`).
   - `crm.deal` — title, contact (relation), stage (relation), expected value (money), expected close date, owner (user), probability (percent, optional), lost reason (text, required when moved to a lost stage). `paletteSearch: true`.
   - `crm.activity` — kind (task | reminder | call | meeting), title, due at (datetime), assigned to (user), done (boolean), related record (subject + id: contact or deal), notes.
3. **Views**: generic list/form/record for contacts, deals, activities; record page tabs through `record.crm.contact.tabs`: "Deals", "Activities" (other modules add "Orders", "Invoices" later through the same slot); a **kanban** page `/crm/pipeline` (design.md 11.5): columns = stages, cards = open deals (title, contact, value, close date, owner avatar), drag with `@dnd-kit/core` **and** a keyboard-accessible "Move to…" menu; each move = one record-service save (one operation) with the Undo toast; moving to a lost stage asks for the lost reason; column totals (sum of expected values, formatted per locale). "My activities" page `/crm/activities/mine`: assigned to me, grouped Overdue / Today / Upcoming / Done, quick "mark done".
4. **Hooks/events** (typed via `modules/crm/hooks.ts`): emits `crm.contact.created`, `crm.deal.stage_changed`, `crm.deal.won` (all listed in `webhookEvents`); menu items via `app.menu` (Contactos, Pipeline, Actividades); dashboard widget via `dashboard.widgets`: "Open deals" (count + total value) and "My overdue activities".
5. **Public API** (`api.ts`, for `sales`/`invoicing` later): `getContactSummary(actor, id)` (name, tax id, address, email — for documents), `searchContacts(actor, q)`, `contactExists(actor, id)`.
6. **Permissions defaults** (manifest): admin delete everything; manager delete contacts/deals/activities/stages; sales write contacts/deals/activities, read stages; warehouse read contacts; readonly read all. Capability `crm_pipeline`: admin, manager.
7. **Minimal seed** (`modules/crm/seed.mts`, run by `db:seed`): 6 contacts (3 companies, 3 people), 5 deals across stages, 4 activities assigned to demo users — Spanish data, EUR. Stage 9 extends it.

## Acceptance criteria

1. Adding the module = folder + one line in `modules/index.ts`; no core file edited (1.8) — the reviewer checks the diff of `core/`.
2. Generated access suite covers all four models automatically (14.1), incl. IDOR on `/crm/contacts/<id>` and deals for a user without read.
3. E2E desktop + mobile, light + dark: create a company (wrong NIF → localized error), create a person linked to it, open the company card → Deals and Activities tabs; create a deal; on the pipeline drag it to Propuesta, then move it with the keyboard "Move to…" to Ganado → toast Undo → undo preview → applied; move another to Perdido → lost reason required; my activities as `ventas@woodoo.test` shows only theirs, mark done; palette finds a contact and a deal; contact name `<b>x</b>` renders as text; CSV export of contacts escapes `=SUM(1)`.
4. Unit/DB tests: stage rules (lost reason, won/lost kinds), pipeline totals, API functions, events emitted with payloads, widget queries; RLS directly in the DB for each table.
5. Module can be disabled in Settings → Modules: menu, pages (404/disabled state), widgets, palette results and tabs disappear; re-enable restores them (1.7) — e2e.
6. All checks green: typecheck, lint, format:check, test, test:e2e (dev + prod), security, build, Linux unit-test run.

## Carried over from 2.4 (do in this task)

- Soft delete must respect the delete level in the DB: a trigger on every module table refuses a change of `deleted_at` unless `app.can(subject, 'delete')` (today a role with write can set it under RLS). Add it to the module table recipe in `modules/README.md` and to the generated access suite.
- If any module model gets row-level RLS (e.g. "own records only"), `app.custom_field_value_count` (SECURITY DEFINER, counts every row) becomes an oracle: make it count under the caller's RLS or restrict it, with a test.
- The `core.user` e-mail search calls `app.user_email` per row: do not copy this per-row function pattern to large module tables.


## Carried over from 2.7a

- Load module i18n catalogs (`modules/<id>/i18n/{es,en}.json`) into next-intl for server and client, namespaced by module id, so `app.menu` labels, palette commands, settings sections and module pages render (today only the core catalog is loaded; `tests/i18n/slot-keys.test.ts` already checks the keys exist). Add an e2e assertion that the CRM menu label and a CRM palette command render translated in es and en.
- Module pages must sit inside the `(app)` route group and behind the deny-by-default proxy (2.7a); add a guest-307 test for a CRM path.

## Carried over from 2.7b

- The date-time picker (2.7b) has unit coverage only. The first real date-time input or filter in this module (e.g. activity due date/time) gets an e2e: pick via keyboard in es and en, saved value round-trips in UTC, filter by it.

## Carried over from 2.8

- `e2e/shell.spec.ts:149-160`: the second and third Ctrl+K openings type without waiting for the palette input to have focus — add `await expect(paletteInput(page)).toBeFocused()` before each `keyboard.type`. Also: a Ctrl+K pressed before hydration is lost on every page; either register the shortcut so an early press is not lost, or document it (decide, with a reason).
- After an undo started from a timeline entry's menu, focus falls to `<body>` when the dialog closes; return it to the menu trigger (or the entry if the trigger is gone) — design.md 13.6, with an e2e.

## Checks before each report (from stage 3 on)

- While fixing: run the fast checks (typecheck, lint, unit tests, the e2e specs of the area you touched).
- Before handing over: `db:reset`, then every check once — typecheck, lint, format:check, test:coverage, security, build, full `test:e2e` (dev + prod). The two consecutive full e2e runs and the Linux `node:22` run are done by Testing, not repeated by Develop.
- If the machine is loaded by other projects' containers (never touch them), `E2E_WORKERS=1` is acceptable; say so in the report.

## DIRECTRICES sections

1.1–1.9, 2.3–2.5, 3.1–3.4, 3.6, 4.1–4.4, 5.1–5.5, 8.1, 8.2, 11, 12, 14.1, 14.2.

## Carried over from 3a review (do in 3b)

- Log (warn) when the proxy cannot read module states (today it fails open silently; access stays safe because the page checks again).
- Manifest validation: refuse module paths (record paths, `pages`) that collide with a core page or another module's path, with a test; include core catch-all pages in the `corePages` scan.
- `restoreSharedState` (e2e): narrow it to what the specs change — modules disabled by a run-tagged spec, and the lowered level pairs only when their source is the spec (do not overwrite a deliberate admin override).
- Before the `stage-3` tag: one full e2e with the default workers on a quiet machine (no other projects' processes); if it is red, find out whether it is load or a real slowness of the app.
