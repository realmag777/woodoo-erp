# Review log

One entry per task: every Develop ⇄ Testing round, as run by the Orchestrator (`CLAUDE.md`).

## 2026-11-23 — 0.1 Setup (Next.js, TypeScript, lint, tests, local Supabase)
- Round 1: Testing PASS — all checks green (typecheck, lint, format, unit 7/7, e2e 4/4 desktop + mobile, security, build, db reset/seed, Linux node:22 7/7). Non-blocking notes carried into task 0.2: drop `--local` from `db:reset`, remove the scaffold comment in `next.config.ts`; into task 2.2: `enable_signup = false`, stronger password policy. Open note for Ross: Supabase CLI publishes local ports on 0.0.0.0 (machine-wide Docker setting needed to bind 127.0.0.1).
Commit: 2c08226

## 2026-11-23 — Stage 1 Design research (`docs/design.md`)
- Round 1: Testing FAIL — single-save undo still "to be decided" although DIRECTRICES 3.6 requires one operation per write; contradictory rule for the exact apply count (conflicted vs skipped records); react-day-picker version claimed 9 while 10 would be installed.
- Round 2: Testing PASS — undo for every single save, unambiguous count rule (conflicted included and flagged, invalid excluded and listed), versions verified on npm; also fixed breakpoints, sRGB gamut, es-ES money format, CSP rules for shadcn/Base UI.
Commit: 2a4b098

## 2026-11-23 — 0.2 Security baseline (secret scanning, audit gate, CSP and headers, logger)
- Round 1: Testing FAIL — gitleaks missed the project's own secret formats (`sb_secret_…`, Postgres URLs with passwords); logger leaked passwords inside JSON strings, `sb_secret_` keys, quoted values with spaces, `?key=`.
- Round 2: Testing FAIL — template-literal fallback inside a Postgres URL and upper-case scheme not reported; logger leaked double-encoded JSON and `Authorization` with non-Bearer schemes. Orchestrator switched the logger to structural redaction (parse JSON-looking strings, redact whole header values).
- Round 3: Testing FAIL — `??`/`||` hardcoded fallbacks on secret-named variables not reported. Orchestrator narrowed the "key" match so ordinary names (`sortKey`) stay allowed.
- Round 4: Testing FAIL — `pass` as a name segment (nodemailer `auth.pass`, `SMTP_PASS`) not reported. Orchestrator asked Develop to close the whole class: generated gitleaks config, whole-segment secret names in every file type, credential URLs for any scheme, 77-shape sweep.
- Round 5: Testing PASS — 29 self-test cases, 173 security tests, all checks green on dev, production build and Linux. Documented limits: low-entropy placeholders, bare `key:` literals, deliberate obfuscation.
Commit: 6d0710a

## 2026-11-23 — 2.1 Hooks, events, UI slots, module registry
- Round 1: Testing FAIL — registry build crashed when a dependency was disabled at boot and a module read its API in `register` (serverless cold start would fail); lint allowed value imports of another module's manifest.
- Round 2: Testing FAIL — boot fixed; manifest value imports still possible through other specifier spellings (`./`, `//`, `.js`) and dynamic `import()`. Orchestrator decided on a local ESLint rule that checks resolved paths.
- Round 3: Testing PASS — every spelling and import form caught (35 lint tests), all checks green incl. production-build CSP project and Linux.
Commit: f98d65c

## 2026-11-24 — 2.2a DB access layer, roles and permissions, access keys, rate limiter
- Round 1: Testing FAIL — an agent/integration with an empty key (or an inactive user) could edit the owner's profile. Orchestrator made a Testing note blocking: keys must never carry core admin capabilities (DIRECTRICES 2.6 updated).
- Round 2: Testing FAIL — an admin override could flip a subject's kind and give an agent `users` through a model-level key map.
- Round 3: Testing FAIL — all security items verified fixed; Linux run timed out under heavy host load (no assertion failed). Tests hardened: explicit DB timeouts, worker cap, DB-clock-aligned rate-limit windows.
- Round 4: Testing FAIL — only e2e red: Chromium `net::ERR_NETWORK_IO_SUSPENDED` from the host power state; code unchanged.
- Round 5: Testing PASS — after a machine reboot every check green (474 unit/integration, 231 security, e2e 29/2 skipped, Linux 474).
Commit: 76ed3d5

## 2026-11-24 — 2.2b Auth with httpOnly sessions, UI foundation, demo users
- Round 1: Testing FAIL — open redirect through dot segments (`/.//evil.test` after normalisation, signed-in GET /login); password-reset request revealed existing accounts through Supabase Auth's own 429; sign-in timing revealed existing accounts (151 vs 109 ms); reset could not be retried after a same/weak password error (token already spent).
- Round 2: Testing PASS — redirect output re-checked after normalisation (14 payloads), Auth 429 answered like success, refusals padded to a fixed floor (medians 510 vs 512 ms), password validated before the token is spent with a clear "link used" state; per-account sign-in cap added; all checks green incl. prod build and Linux.
Commit: 901a621

## 2026-11-24 — 2.2c Coverage gate (Ross's request)
- Round 1: Testing PASS — gate proven with Testing's own global and per-file probes; added tests judged meaningful; coverage L 99.03 % / S 97.79 % / F 97.94 % / B 92.28 %; all checks green incl. Linux with coverage.
Commit: c7b1abd

## 2026-11-24 — 2.3 Audit, operations, record service, change-set engine
- Round 1: Testing FAIL — an agent key with an empty map could read its owner's operations; SECURITY DEFINER operation functions had no rights checks (a read-only user could mark someone else's operation undone without restoring anything, or fake history).
- Round 2: Testing FAIL — an undo whose restores all became no-ops between preview and apply crashed with the wrong error and left its operation stuck in `applying`.
- Round 3: Testing PASS — operations always closed with a DB-computed status, typed `stale` refusal; undo may touch only the target's records plus declared compensation inserts; heartbeat-based cleanup; all attacks refused; all checks green (931 tests, coverage L 98.2 %).
Commit: 6608c02

## 2026-11-24 — 2.4 Model engine, field types, generic list and form, generated access suite
- Round 1: Testing FAIL — write on `core.user` is admin-equivalent but keys were kept off it only by a row flag, not by name; the new audit exception for Auth admin user deletion had no test; a page past the end of a list showed the empty state and a wrong range ("24951–5 de 5").
- Round 2: Testing FAIL — the 2.2b sign-in rate-limit e2e test raced the busy submit button under the full suite; in URL (lenient) mode one invalid query part (e.g. `page=0`) discarded the search and filters too.
- Round 3: Testing PASS — fixes probed (key maps with `core.user` refused in DB and TS, per-part query repair, full e2e twice in a row 148/148); `Error: aborted` in the dev log reproduced as Next.js client-disconnect noise; access suite proven non-vacuous by weakening a real RLS policy; all checks green (1087 tests, coverage L 97.6 %, Linux).
Commit: 5b0279b

## 2026-11-24 — 2.5 Custom fields without code
- Round 1: Testing FAIL — any custom-only undo could write into a soft-deleted record (a write-level user changed a record deleted by the manager); an admin's MCP key could undo a hard delete and bring values back under a tombstoned key (partial undo); the Undo toast covered the last row's actions at 360 px; no test for undoing a field creation. Orchestrator added a cap of 50 fields per model.
- Round 2: Testing PASS — dedicated `restore_custom` op only for custom_field undos; undo now needs the original operation's rights (capability, `bulk` for multi-record, `delete` for soft/hard deletes — two more gaps of the same kind closed); definition restored before values; cap held under concurrent creates; all checks green, e2e twice in a row (163/163), 1150 tests, Linux.
Commit: f2c7c2a

## 2026-11-24 — 2.6a Company settings, languages, logo upload, own profile
- Round 1: Testing FAIL — Settings section labels/descriptions were built as runtime keys behind an `as never` cast, so a missing translation passed typecheck and every test (DIRECTRICES 4.2). Orchestrator also asked for two hardening items from the notes: invoice counters (`next_number`) must not be settable through the generic record path, and the Zod label rule must have the same 10-language cap as SQL.
- Round 2: Testing PASS — slot entries carry typed `i18nKeys`, a generic test reads every registered entry (core and module namespaces, probed with a temporary module); counters checked by the model with the stored value on every save path; storage, self-edit, forged-system and settings RLS attacks all refused; all checks green, e2e twice in a row (184 passed), 1270 tests, Linux.
Commit: 30548de

## 2026-11-25 — 2.6b Users admin, last-admin guard, module manager
- Round 1: Testing FAIL — e2e not deterministic: the sign-in rate-limit test failed when its attempts crossed the fixed 5-minute window (reproduced at epoch mod 300 = 295), and focusing the first invalid field after a server error raced React's commit (`requestAnimationFrame`); the admin role could remove its own write on `core.role_permission` and lock itself out for good (its undo refused too). Orchestrator also asked: service-only writes for module state / role overrides, a real two-connection last-admin race test, docs for `current_operation_is_self`, duplicate invites mapped to `emailTaken`.
- Round 2: Testing FAIL — all round-1 items fixed (sliding-window limiter with injectable instant, focus after commit in every form, admin keeps `core.role_permission`; Develop also found and fixed a concurrent-invite path that could delete the winner's account), but the new race test deactivated the real demo admin on every unit run, ending their sessions and disabling their keys.
- Round 3: Testing PASS — real admins step aside by role only, global setup restores demo users after a crash (simulated), a regression test proves the demo admin's session and key survive; all checks green, e2e three times (round 2) and twice (round 3) in a row, 1330 tests, Linux.
Commit: c784459

## 2026-11-25 — 2.7a App shell, command palette, language and theme switches
- Round 1: Testing FAIL — the proxy still protected only `/` and `/settings/*` (a guest got 404 instead of the sign-in redirect on `/crm/contacts` and any unknown path; Orchestrator decision: deny by default before stage 3); pure palette/shortcut/initials logic lived in `.tsx` files outside the coverage gate with no unit tests. Notes fixed in the same round: dot-segment menu links, breadcrumb labels filtered by permission, ⌘K hint on Apple, two doc fixes.
- Round 2: Testing PASS — guest reproduction over 30 paths incl. encoded and dot-segment variants, `/api/settings/logo` still 401, 12 hostile `next` values all stay on-site; helpers moved to gated `.ts` modules; demo admin session and key survive unit runs; all checks green, e2e twice in a row (236 passed), 1429 tests, Linux.
Commit: f8829ce

## 2026-11-25 — 2.7b Audit log page, date picker, list density, form error summary
- Round 1: Testing FAIL — the three new SECURITY DEFINER functions (`operation_undo_entries`, `operation_later_changes`, `audit_people`) were not listed in `docs/service-role-usage.md`; on desktop and tablet the first Save click after editing an invalid field was swallowed (blur validation moved the button between mousedown and mouseup), hidden by an e2e that blurred first. Orchestrator added: invalid typed filter date dropped silently, long values cut off at 360 px, duplicated actor label on mobile cards, literal page sizes, hidden field names in the CSV.
- Round 2: Testing FAIL — every round-1 item fixed (`keepFocusOnPress` on submit buttons, judged safe for touch, screen readers, dialogs and busy buttons), except the undo dialog: no fixed table layout, so at 360 px a long value split the field label mid-word.
- Round 3: Testing PASS — fixed-layout change tables in the undo dialog and drawer with an e2e on both paths at three widths; touch tap blurs only after a valid submit inside the same form; density never renders a wrong row height; all checks green, e2e twice in a row (280 passed), 1509 tests, Linux.
Commit: aa1d0ff

## 2026-11-25 — 2.8 Record timeline, notes with @mentions, notifications bell
- Round 1: Testing FAIL — IDOR and visibility gaps in the first read path (a user could see operation and undo entries of notes on records they cannot read), refusals not logged/tested, plus UI and doc items.
- Round 2: Testing FAIL — the bell drawer below 1024 px closed on any tap inside it (an open Popover without content dismissed it); a right-to-left override in a note disguised a link's text; e2e global setup did not remove crashed-run temp admins and reset every role override; a note could be written inside another subject's operation; `traceFilters` credited entries to the wrong module.
- Round 3: Testing FAIL — all five fixed (plain bell button, Popover only from 1024 px, bidi controls stripped and links in `<bdi dir="ltr">`, notes only in `core.note` operations, filter snapshots); one real flake: `profile-self` test followed the company default language changed in parallel by the settings test.
- Round 4: Testing FAIL — flake fixed (explicit test locale, settings tests in the serial exclusive project), but the column-default test became vacuous, and a mouse Save lost focus 25 of 25 times (the whole form was keyed on its values since 2.4 and remounted on refresh).
- Round 5: Testing PASS — column default proven in both projects; the form remounts only changed inputs and keeps focus (dirty edits kept, Cancel resets, touch Save still releases focus); a users.spec undo failure judged load, not form code (stress 20/20 + 20/20); all checks green, e2e twice in a row (299 passed), 1575 tests, Linux.
Commit: 9914453

## 2026-11-25 — 3a CRM module base (contacts, deals, activities, stages)
- Round 1: Testing FAIL — security: a role without the delete level could soft-delete a colleague's record by undoing the operation that created it (reproduced in SQL, engine and UI); per-module route files in `app/` broke "folder + one line" and still answered 200 for a disabled module; the serial `crm-modules` spec restored shared state only in `afterAll` (a crash left the module off); a Ctrl+K pressed before hydration was lost (two red e2e). Non-blocking hardening added by the Orchestrator: `crm_person_allowed` grant, `subject_people` scope, confusing "Actividad" tab.
- Round 2: Testing PASS — undo cancels only the same actor's creations (same user and key) without delete level, refusal shown in the dialog; generic module routes with real 404/307 from the proxy (checked against every core page); global setup restores module states and lowered levels (crash simulated); early Ctrl+K kept by a tiny nonce'd script; all checks green, e2e twice in a row (329 passed, one worker — three default-worker runs timed out in unrelated specs under machine load), 1652 tests, Linux.
Commit: 3a86863

## 2026-11-26 — 3b CRM pipeline board, My activities, widgets, generic Delete
- Round 1: Testing PASS — board moves (mouse, touch, keyboard, menu) one undoable save each, lost reason enforced, IDOR refused on the save and delete paths, widgets permission-aware without N+1, generic Delete only with the delete level, focus back to the timeline entry after an undo, module path collisions refused, shared-state journal restores only what a crashed spec changed; the retried date-picker click checked on throttled prod builds (no product cause); all checks green, e2e twice in a row with the default 2 workers on a quiet machine (339 passed, ~14 min), 1669 tests, Linux.
Commit: 9767587

## 2026-11-26 — 4a Products, categories, stock moves, low stock (+ core stale-write check)
- Round 1: Testing FAIL — after a toast Undo the CRM board kept the card's old column and version until the refresh, so the next move was refused as "changed meanwhile" (and a keyboard drag started from the wrong column) — reproduced with delayed refreshes; the board spec failed once in a 40× stress (focus race between the closing menu and the remounted card); `timeline.test` matched "1599" inside microsecond timestamps on Linux. Orchestrator added: per-product lock on compensating stock moves (a "set to X" racing an undo could end wrong), low-stock test independent of demo data, tax rate shown by name in history, strict CSP on file routes.
- Round 2: Testing PASS — applied undos announce new versions to the page (board, form, stock dialog), deterministic focus after moves (bounded re-take, never steals a chosen focus), server board held during a drag; lock proven by concurrency tests (200 inserts +15 ms); all checks green, e2e twice in a row with the default 2 workers (363 passed), board stress 160/160, 1763 tests, Linux (one unrelated rate-limit timeout, carried over).
Commit: 188f883

## 2026-11-26 — 4b Bulk editor (grid, bulk operations, preview, history, undo)
- Round 1: Testing FAIL — a filter/search/column change silently dropped pending cell edits; history summaries stored labels in the applier's language (and named hidden "Coste"); grid rows answered without the `bulk` capability; the server did not enforce copy compatibility (stock count copied into a price).
- Round 2: Testing FAIL — all four fixed (plus: a second concurrent apply no longer overwrites the first — `unchangedOnly`); browser Back still dropped edits; a new exclusive test was not crash-safe.
- Round 3: Testing FAIL — Back/Forward to another page (hidden route under `cacheComponents`) was not guarded; the shared-state restore did not refuse a non-local database.
- Round 4 (after Ross's simplification and the process audit): the complex leave guard was replaced by Ross's scheme — one sentinel history entry holds Back with a confirm, navigation links disabled with a progress cursor while edits are pending, `beforeunload`; Testing FAIL only on a unit test that was red in the Linux container.
- Round 5: Testing PASS — one-line test fix; Linux and coverage green (1840 tests); round-4 e2e green on re-run under heavy machine load.
Commit: a7c1f37

## 2026-11-26 — Chore: phone/tablet e2e as layout smoke (process rule R9)
- Round 1: Testing PASS — mobile 154 → 9 tests, tablet 27 → 7 (full flows on desktop and prod), every main screen loads at 360/800 px without overflow; phone-only list branches checked by hand (cards, filter sheets, audit drawer); bulk-editor history test no longer order-sensitive.
Commit: c514fd7

## 2026-11-27 — 5a Sales quotations and orders (lines, totals, confirm/cancel with stock reservation)
- Round 1: Testing PASS — per-rate totals match a hand calculation, crafted amounts refused, 8 parallel orders numbered consecutively, parallel confirms/cancels reserve and release once, IDOR and crafted command calls refused, forged/foreign stock-move sources refused; all checks green, one full e2e (one load failure outside sales passed on re-run), 1949 tests, Linux. (An earlier attempt was interrupted by a machine reboot before a verdict.)
Commit: 6e3ce28

## 2026-11-27 — 5b Sales delivery notes, PDF documents, invoicing API
- Round 1: Testing PASS — parallel validations never over-deliver, stock and order statuses consistent through partial delivery, cancel, undo and final delivery; PDF totals equal the UI per rate, NIFs and Spanish characters correct, values printed as text; document route refuses guests, cross-site requests and unreadable records (same 404); all checks green, one full e2e (232 passed), 1978 tests, Linux. (Review restarted once after a machine reboot.)
Commit: 80a0df0

## 2026-11-27 — 6a Invoicing: issue, gap-free numbering, lock, invoice from order, PDF
- Round 1: Testing FAIL — test runs used up the demo's invoice numbers (counter at 51 after the checks while only F2026-0001/0002 existed), so the next real invoice would leave a gap. Everything else verified: two series under concurrency with rollbacks, the issued lock on every path, no issue bypass, totals equal to the order, PDF from the snapshot, no compliance wording, IDOR on the document route.
- Round 2: Testing PASS — cleanups reset counters to the highest issued number; the counter stays at 2 after coverage, e2e (desktop + prod) and Linux.
Commit: f7eb7a1

## 2026-11-27 — 6b Invoicing: payments, overdue, rectifying invoices, widgets
- Round 1: Testing PASS — parallel payments (service and raw SQL) never overpay, undo of a payment consistent, rectifying invoices partial/full/over-limit/wrong-sign checked, R numbering gap-free under 8 parallel issues with rollbacks, the lock relaxation lets nothing else change, widget sums equal SQL, PDF uses both snapshots, counters untouched by test runs; the repeated stale-write failure proven to be load (passes alone with 2 workers and inside the full run); all checks green, 2017 tests, Linux.
Commit: 107abd5

## 2026-11-27 — 7a MCP gateway (endpoint, generated tools, preview/apply/undo, keys page)
- Round 1: Testing FAIL — over real HTTP, `sales_order_update {status:"cancelled"}` cancelled an invoiced order and released its stock (bypassing the lock filter). Orchestrator answer to Testing's question: `operations_list` showing colleagues' operations contradicts the 2.7b audit rule → fix. Everything else held: auth failures, key caps, token rules, IDOR, hidden cost, injection wrapping, rate limits, no secrets in logs.
- Round 2: Testing PASS — document statuses are `serviceOnly` (also closed generic invoice issue and delivery validation), `operations_list` scoped to the owner, batches refused; UI status flows and undo re-checked on a prod build; all checks green, one full e2e (239 passed, 0 failed), 2056 tests, Linux.
Commit: 076c716

## 2026-11-28 — 7b MCP module tools, showcases, Connect your AI
- Round 1: Testing FAIL — `sales_quotation_create` and `invoicing_invoice_from_order` demanded the `bulk` capability (document + lines = several records), so a sales key or any "Lectura y escritura" key was refused although the key listed the tools (tests passed only because their key had `bulk`); the showcase tests left orders, a draft invoice and stock reservations on the demo customer. All checks otherwise green (2063 tests, 240 e2e, Linux). (A first attempt was stopped by machine load from another project and a pause.)
- Round 2: Testing PASS — sales and manager keys made with the page presets, none with `bulk`, create, confirm, invoice and undo over HTTP on a prod build; generic multi-record saves still need `bulk`; demo counts identical before and after the test file and the Linux run; one full e2e (240 passed), Linux (one flake passed on re-run).
Commit: 7489773

## 2026-11-28 — 8a REST API (generated endpoints, bulk, OpenAPI, docs, REST keys)
- Round 1: Testing PASS — over real HTTP on a prod build: identical 401 for every bad key (incl. MCP keys and session cookies), per-IP and per-key 429 with headers, key ∩ role, IDOR 404s, hidden `cost` absent everywhere, document statuses and issued invoices not writable through PATCH/DELETE, one error format, single writes audited as `integration` and undoable, bulk preview → count → apply → undo, module actions with preview, OpenAPI 3.1 valid for public and per-key views, docs page under the nonce CSP; README curl examples verified; demo data unchanged; all checks green, one full e2e (243 passed), 2116 tests, Linux.
Commit: d1c976c

## 2026-11-28 — 8b Webhooks (signed delivery, retries, SSRF checks, Settings page)
- Round 1: Testing PASS — every SSRF form refused at save (IPv4 encodings, v4-mapped/NAT64/ULA/link-local IPv6, `localhost.`, credentials in URL) and at connection (private answer, mixed answer, DNS rebinding — 0 hits on the receiver); redirect to 169.254.169.254 not followed; allow-list dropped in production; README `verify()` snippet verifies every delivery; secret absent from page, logs and SQL reads; delivery route refuses without the exact secret; only admins in person manage webhooks; retry gaps 60/300/1800/7200/43200 s then failed; `needs` refusal clear while the role preset still confirms; demo data unchanged; all checks green, one full e2e (244 passed), 2182 tests, Linux.
Commit: 715e5ad

## 2026-11-28 — 9a Dashboard and demo company (Ferretería Albaida S.L.)
- Round 1: Testing PASS — company settings, NIF control digit, Valencia address, EUR and IVA rates correct; Spanish data in every module, invoice numbers gap-free and in date order, PDFs carry company and customer tax data; dashboard checked as admin/sales/warehouse/readonly at 1280 and 360 in light and dark (no console errors, widgets per rights, KPI figures equal to SQL); seed idempotent and unchanged by test runs; the three adjusted tests still assert their intent; all checks green, one full e2e (one pipeline flake passed on re-run), 2194 tests, Linux.
Commit: 35ce089

## 2026-11-28 — 9b Polish, screenshots, final README
- Round 1: Testing FAIL — webhooks delivery-log table wider than its box at 1280 (Reintentar cut off with a failed delivery and a long URL)
- Round 2: Testing PASS — table fits at 1280 in light and dark (738/738 px, no page overflow, retry works), scrolls inside its box at 360; new e2e assertion for the fit; demo data counts unchanged after the runs; all checks green, one full e2e (248 passed, 0 failed), 2200 tests, coverage 96.8 % lines, security, Linux node:22.
Commit: 6440570

## 2026-11-28 — 10 Deployment readiness (deploy guide, env check, migrate and seed scripts)
- Round 1: Testing PASS — every `process.env` read listed in `docs/deploy.md` with the right name; `deploy:migrate -- --dry-run` against the local DB up to date; "first admin by hand" (Option B) on a fresh DB, then sign-in and main pages at 1280/360 on a production build; documented pg_cron + pg_net job with Vault secrets ran on its own and got 200 from the delivery route (401 with a wrong secret); Auth steps, headers (HSTS, nonce CSP) and demo-seed guards match the code; `deploy:check-env` never prints values; production build with fake env, no secrets in `.next`; MCP unknown-key refusal equals REST; all checks green, one full e2e (248 passed), 2210 tests, Linux node:22 (green after `db:reset`; the earlier red was a slow audit-CSV test on piled-up test data, not stage 10).
Commit: 77ce61f

## 2026-11-30 — Fix: phone photos crash the product and logo upload (found by Ross)
- Round 1: Testing PASS — 7.5 MB and 5.5 MB 4000×3000 JPEGs saved as 2000×1500 WebP (~1 MB) at 360 and 1280; text-as-.jpg and SVG refused inline; client bypassed with a rewritten request body: SVG with script, fake 3.5 MB PNG and PNG with script all refused, nothing stored; limits consistent (3 MB app = bucket < 4 MiB body < Vercel 4.5 MB); checks green, image/inventory/settings e2e on prod, Linux node:22 (one unrelated slow audit-CSV test on a 27k-row audit log, green with a longer timeout).
Commit: 1af5726

## 2026-11-30 — One-command demo, demo reset, isolated preview, build version (Ross's request)
- Round 1: Testing PASS — fresh clone: `npm install` → `npm run demo` reset the DB to the full demo and served it, all five demo users signed in; `demo:install` idempotent (same row counts), `demo:reset` back to the initial demo while serving; cloud SUPABASE_URL / DATABASE_URL / DATABASE_DIRECT_URL refused (even with ALLOW_DEMO_SEED=1) without printing them; `npm run build` and the Playwright prod build under a signed-in poller: 110 page loads, 0 failures; version line in the menu; checks green, shell/layout e2e, Linux node:22.
Commit: 0dc027e

## 2026-11-30 — User testing round 1, task A: money and documents
- Round 1: Testing FAIL — partial rectifications could add up to 1 cent more than the original invoice (12,50 € + 7,50 € at 21 % rectified line by line → "A devolver al cliente 0,01 €" on an unpaid invoice; 24,21 € refundable on a 24,20 € paid one)
- Round 2: Testing PASS — the last part takes exactly what is left; the repros give 0 and exactly 24,20 € (24,21 € refused); screen, PDF, MCP and REST agree to the cent on the 1-cent VAT invoice, an old per-line invoice and all 11 rectifying invoices; no regressions in invoicing; checks green, invoicing e2e, Linux node:22.
Commit: ab06d1b

## 2026-12-01 — User testing round 1, task B: search and history
- Round 1: Testing FAIL — stock adjustment undo preview still showed "— → —" instead of the stock effect; audit CSV "Campos" listed raw column names for notes and custom fields
- Round 2: Testing PASS — undo of a 9 → 50 count reads "50 → 9 ud" in the toast, the audit log and MCP, and applying it restores 9; CSV labels "Texto, Menciones" / "Clave, Etiqueta, Opciones…"; search without accents and by phone digits in lists, Ctrl+K, REST and MCP with no hidden-field leaks; REST 422 with the guard's reason in the prod build; checks green, touched e2e on 3310/3301, Linux node:22.
Commit: 99b1005

## 2026-12-01 — User testing round 1, task C: forms, warehouse and the phone
- Round 1: Testing FAIL — two tests red twice in the full parallel Linux run (a new stage-order assertion broken by other files' temporary stages; an MCP showcase test that, since accent-insensitive search, picked another test's "Talleres Ruiz" record); every product criterion passed, the new relation-search action leaked nothing to the warehouse or read-only roles
- Round 2: Testing PASS — both tests isolated (own ids, own customer and products), full Linux run green (one unrelated DB connection timeout, green on re-run); whole-unit check, confirmation wording verified in the browser; checks green.
Commit: 4522338

## 2026-12-01 — User testing round 2, task D1: invoicing, undo and the AI
- Round 1: Testing FAIL — bulk preview money filters (MCP and REST) still took euros while lists took cents, so "the same" filter selected different records
- Round 2: Testing PASS — list and bulk preview select the same record ids in MCP and REST for gte/lt/gt filters; euros refused with 422 / invalid_query; draft deletion and restore safe under a concurrent invoice (one live invoice, nothing invoiced twice); sales cannot delete others' drafts or issued invoices by any path; checks green, e2e on 3310 and the prod build, Linux node:22.
Commit: b9d3acc

## 2026-12-01 — User testing round 2, task D2: CRM, search, forms and the phone (final round)
- Round 1: Testing FAIL — layout-smoke still expected the old "Nuevo" / "Nuevo registro: Pedido" on the quotations view; `npm audit` red on a new critical advisory in cross-spawn 7.0.6 (via the MCP SDK and ESLint). Pipeline drag verified working in the prod build by hand; its e2e failed only because the card was below the viewport
- Round 2: Testing FAIL — final full e2e 273 passed, 1 failed: the module-switch specs expected the palette's old empty text (the palette now says "Ningún resultado" once, correct behaviour)
- Round 3: Testing PASS — module-switch projects 5/5. Final: typecheck, lint, format, security (0 vulnerabilities, cross-spawn 7.1.2), 2320 unit tests (coverage 96.9 % lines), full e2e (desktop 186, mobile 17, tablet 9, prod 49, timeline 12, module switches 5; 0 failed), Linux node:22 2320/2320.
Commit: bdb90a0
