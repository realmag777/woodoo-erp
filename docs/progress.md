# WooDoo — Progress

Updated: 2026-12-01

## Current stage

**All stages 0–10 done** (tags `stage-0` … `stage-10`), then two rounds of user testing with four `user-tester` agents and their fixes (tasks A–C after round 1, D1–D2 after round 2; `docs/qa/`). One-command demo: `npm run demo`. Deployment to Supabase Cloud + Vercel is Ross's step: follow `docs/deploy.md`.

## Stages

| # | Stage | Status |
|---|---|---|
| 0 | Setup (0.1 Setup, 0.2 Security baseline) | done |
| 1 | Design research | done |
| 2 | Core (2.1, 2.2a, 2.2b, 2.3–2.8: shared foundation for UI, MCP and REST; custom fields; timeline) | done |
| 3 | Module: Contactos / CRM | done |
| 4 | Module: Productos e Inventario (with bulk editor grid) | done |
| 5 | Module: Ventas | done |
| 6 | Module: Facturación | done |
| 7 | MCP gateway | done (`stage-7`) |
| 8 | REST API and webhooks | done (`stage-8`) |
| 9 | Dashboard, seed data, demo user, polish | done (`stage-9`) |
| 10 | Deployment readiness (prepare only, no cloud) | done (`stage-10`) |

## Done

- User testing (2026-11-30 – 2026-12-01): role `user-tester` (`.claude/agents/user-tester.md`); round 1 — 72 findings + 1 from Ross, no blockers; fixes in tasks A (money and documents), B (search and history), C (forms, warehouse, phone), each Testing PASS (A and B in round 2, C in round 2); round 2 — 48 of 53 fixes confirmed, 5 partly, 0 broken, 37 new findings, no blockers; fixes D1 (invoicing, undo, one money unit in MCP/REST) and D2 (CRM, multi-word search, phone). Reports, screenshots and triage in `docs/qa/round-1/` and `docs/qa/round-2/`; the rest in ROADMAP "From user testing".
- Image upload of phone photos (found by Ross), one-command demo (`npm run demo`, `demo:reset`, `demo:install`), isolated preview build with the version in the user menu — each Testing PASS.
- 10 Deployment readiness: `docs/deploy.md` (Supabase EU + pg_cron/pg_net, env vars, migrate, demo seed or first admin, Vercel, Auth settings, webhook delivery job via Vault, verify checklist), `deploy:check-env` / `deploy:migrate` / `deploy:seed-demo` / `deploy:storage-cleanup`, `vercel.json` (fra1); MCP create/update refuse unknown keys like REST — Testing PASS in round 1 (Option B and the pg_cron job verified on a fresh local DB). Stage 10 tagged `stage-10`.
- 9b Polish: webhooks delivery log fits at 1280, SSRF also refuses `::/96` and `2002::/16`, `npm run screenshots` (10 key screens in `docs/screenshots/`), final README (architecture, quality gates, agent team, author), demo e-mails on `.test`, read-only invoice snapshot fields — Testing PASS in round 2. Stage 9 tagged `stage-9`.
- 9a Dashboard "Operaciones recientes" widget (agent/integration actors with key names) and the demo company Ferretería Albaida S.L. (20 contacts, 16 deals, 40 products, 15 orders in every status, 11 invoices, history with MCP agent, REST integration and an undo; seed idempotent) — Testing PASS in round 1.
- 8b Webhooks: Settings page (secret once, encrypted), outbox delivery route + `npm run webhooks:deliver`, HMAC-SHA256 signature, retries 1m…12h, delivery log with retry, SSRF checks at save and in the agent lookup; module actions refuse early when a key lacks a needed model — Testing PASS in round 1. Stage 8 tagged `stage-8`.
- 8a REST API: `/api/v1` generated endpoints (single writes as one audited, undoable operation; bulk and module actions preview → apply with count), stable JSON errors, RateLimit headers, OpenAPI 3.1 per key, `/api/docs`, REST keys page — Testing PASS in round 1.
- 7b MCP module tools (quotation with lines, confirm with stock impact, cancel, invoice from order, payment, stock adjustment — preview only, `apply` commits), keys page module-tools switch, both showcases as integration + e2e tests, Camisetas seed, README "Connect your AI" — Testing PASS in round 2.
- 7a MCP gateway: /api/mcp with key auth and rate limits, tools generated within key ∩ role, preview → apply → undo, data marked as data, hidden fields and document statuses protected, MCP keys page — Testing PASS in round 2.

- 6b Invoicing payments (partial → paid, undoable), computed overdue, rectifying invoices (series R, cancel = full correction), company/customer snapshots, dashboard KPIs, customer Facturas tab — Testing PASS in round 1. Stage 6 tagged `stage-6`.

- 6a Invoicing: drafts, issue with gap-free F2026-NNNN numbering (manager/admin only), customer tax data snapshotted, issued invoices immutable, invoice from an order (locks the order), PDF — Testing PASS in round 2.

- 5b Sales delivery notes (partial and full, stock out on validation, order status follows), shared PDF template for quotation/order/delivery note, lock filter and API for invoicing — Testing PASS in round 1. Stage 5 tagged `stage-5`.

- 5a Sales quotations and orders: numbered P2026-NNNN, lines editor, totals per IVA rate, sent → confirmed (stock reserved, impact preview) → cancelled (released), CRM "Pedidos" tab — Testing PASS in round 1.

- 4b Bulk editor: spreadsheet grid with inline editing (8 editable columns), bulk set / ± / % / rounding / copy / find & replace, preview with typed count, batches of 200, history with undo, unapplied edits held by Ross's simple Back/links lock — Testing PASS in round 5. Stage 4 tagged `stage-4`.

- 4a Inventory: products with images, categories, append-only stock moves with levels computed from moves, stock adjustment with compensating undo, low-stock page/widget/event, upload cleanup job; core stale-write check ("changed meanwhile, reload") on every save — Testing PASS in round 2.

- 3b CRM pipeline board (drag by mouse, touch and keyboard, "Move to…", lost reason, totals), My activities, dashboard widgets, generic Delete with undo — Testing PASS in round 1. Stage 3 tagged `stage-3`.

- 3a CRM module base: contacts (companies and people, NIF check), deals, activities, configurable stages, record tabs, palette search, events, public API, seed; modules now need only their folder + one line (generic routes, real 404 for disabled modules); undo cannot cancel a colleague's creation without the delete level; early Ctrl+K kept — Testing PASS in round 2.

- 2.8 Record timeline on every record (changes old → new, notes, module entries; read through a checked definer function), notes with @mentions and safe links, notifications bell (popover on desktop, drawer on touch), forms keep focus after save, serial test project for company-wide settings — Testing PASS in round 5. Stage 2 tagged `stage-2`.

- 2.7b Audit log page /settings/audit (filters, CSV, before/after drawer, undo from the log; colleagues' entries need the audit capability), date/date-time picker, comfortable/compact list density, error summary on long forms, single-click Save fixed everywhere — Testing PASS in round 3.

- 2.7a App shell (sidebar/drawer from app.menu, top bar, breadcrumbs, user menu), command palette (Ctrl/⌘K: navigation, commands, permission-filtered user search), language switch (profile / guest cookie), light/dark/system theme without flash, dashboard placeholder, proxy denies guests everywhere except auth pages and /api — Testing PASS in round 2.

- 2.6b Users admin at /settings/users (create with setup e-mail or password, reset e-mail, deactivate = sessions ended + keys disabled, reactivate), last-admin guard on every path, module manager at /settings/modules (empty state until stage 3), audited module state and role overrides, sliding-window rate limiter — Testing PASS in round 3.

- 2.6a Company settings (Ferretería Albaida S.L., NIF/CIF check, EUR, IVA 21/10/4/0, series F and R), Languages page with default language (profile → cookie → default → es), logo upload to a private bucket with content sniffing, "My profile" for every role (own name and language, undoable), forged system actor refused, real 307/404 from the proxy, settings navigation from the slot with tested i18n keys — Testing PASS in round 2.

- 2.5 Custom fields without code: /settings/custom-fields, fields appear in form, list, filters, CSV, record view and JSON Schema; every change previewed and undoable, hard delete admin-only and undoable; max 50 per model — Testing PASS in round 2.

- 2.4 Model engine: defineModel, 14 field types, schema resolver, generic data service with CSV export, generic list/record/form with undo preview, `core.user` at /settings/users (admin only), generated access-control suite (every model × role × action, services + DB + HTTP) — Testing PASS in round 3.

- 2.3 Audit by triggers, operations, record service, change-set engine (preview → token + count → apply → undo) — Testing PASS in round 3.

- 2.2c Coverage gate (DIRECTRICES 8.4): 80/80/80/75 global, 60 % lines per file; coverage now ~99 % lines — Testing PASS round 1.

- 2.2b Auth (server-only httpOnly sessions, sign-in/out, password reset via Mailpit), UI foundation (shadcn/Base UI, tokens, Inter, light/dark), next-intl, demo users per role — Testing PASS in round 2. Login: http://127.0.0.1:3300/login, users and password in `docs/demo-credentials.md`.

- 2.2a DB access as acting user, roles/permissions, access keys, rate limiter — Testing PASS in round 5 (rounds 3–4 red from host load / network suspension, not code).

- 2.1 Hooks, events, slots, module registry, architecture lint — Testing PASS in round 3.

- 0.2 Security baseline: `npm run security` (generated gitleaks config + self-test, audit gate, security tests), CSP with per-request nonces, security headers, redacting server logger, sign-up disabled — Testing PASS in round 5, commit 6d0710a.
- Stage 1 Design research: `docs/design.md` (shadcn/ui on Base UI, TanStack Table v9 grid, Inter, lucide, OKLCH tokens, layouts, CSP library audit) — Testing PASS in round 2, commit 2a4b098.

- 0.1 Setup: Next.js 16 + strict TS, ESLint/Prettier, Vitest, Playwright (desktop + 360 px), local Supabase with pooler in transaction mode, env:local, README skeleton — Testing PASS round 1, commit 2c08226.

- Repository initialised; brief moved to `docs/` and `.claude/agents/`.
- Scope extended: REST API and webhooks (stage 8, DIRECTRICES 10); custom fields, record timeline, bulk editor, roadmap (ADDITIONS-1, DIRECTRICES 11–13); security rules and security review (ADDITIONS-2, DIRECTRICES 14, testing.md).
- Review of the additions (`docs/reviews/2026-11-23-additions-review.md`) and Ross's decisions applied in one docs commit:
  - 13 contradictions fixed (manifest `restRoutes`/`webhookEvents`, schema resolver + field type registry, user-bound access keys with rights = key ∩ role, DB access as the acting user through Supavisor transaction mode (2.7), audit by triggers + single operation history with undo rules (3.6), one GIN index for custom fields, MCP tool names without dots and one preview/`apply`/`undo` pattern, CSV export in lists, bell = mentions only, demo-credentials exception, develop.md runs `security`, module events declared in SPEC);
  - simplifications: link-to-record custom field → ROADMAP; single GIN index; bell for mentions only; generated access-control suite; webhooks via Postgres outbox + `pg_cron`. The bulk editor keeps the spreadsheet grid with inline editing (max 8 editable columns);
  - stage 2 split into sub-tasks 2.1–2.8 with the shared mechanisms moved into core.
- `.gitignore` ignores `CLAUDE.local.md` (Ross's personal rules, never committed).
- Docker: build cache pruned; Ross removed two WordPress images and old stands himself; Docker disk compacted (91 → 72 GB), D: has ~27 GB free.

## Ross's instructions (2026-11-23)

- Build the whole project to the end, non-stop, then show a full draft: a very short instruction how to log in and what to look at.
- At the end the Orchestrator connects to WooDoo over MCP from its own Claude session and runs the showcase scenarios.
- Demo users: one per role, including an admin with full rights; credentials documented in the README (DIRECTRICES 2.1 exception).
- Ross (2026-11-24): full process as in CLAUDE.md, quality first, no hurry.
- Ross (2026-11-23, later): away for a long time — the Orchestrator takes every decision alone; stubs are allowed where a full implementation is not essential for the localhost demo (each stub is listed below under "Stubs"). Cloud hosting and database are connected the next day together with Ross.
- No sign-up / registration system: users are created by the seed and by an admin. (Sign in, sign out and password reset stay as in SPEC.)

## Next

- 2026-12-01: release `v1.0` after two rounds of user testing; final checks all green (static, security, 2320 unit tests, full e2e on every project, Linux). Ross: `git push origin main --tags` (the GitHub sign-in expired overnight), then send the cover letter (kept outside git).
- Done 2026-11-28: the Orchestrator connected over MCP (key made on the keys page, preset "Igual que mi rol") and ran both showcases — unpaid invoices → quotation for Talleres Ruiz (5 × HER-001, 90,45 €) → confirm (available 22 → 17) → wrong count refused → undo (order cancelled, reservation released); field "Talla" + M on the 3 T-shirts, shown on the product page and in "Operaciones recientes" as Agente (MCP). DB reset to the demo afterwards. Next: Ross deploys with `docs/deploy.md` on Monday.
- Ross, on deploy day: keep the step 8 and 9 checks of `docs/deploy.md` — they cover what could not be verified offline (dashboard menu names, Vercel Deployment Protection on the production alias, `db push --remote` without an access token). Optional: `?sslmode=require` on the database URLs.
- Test hygiene note (from stage 10 review): run the Linux unit run before the full e2e or after `db:reset` — piled-up audit rows make `bulk-history-visibility` "audit CSV" test slow (~14 s per 15k-row export). Ross (2026-11-28): on Monday he publishes it himself (company's Supabase, GitHub) and sends a cover letter the Orchestrator drafts.

## Process change (2026-11-26)

Ross judged several decisions "robotic" (e.g. the 4b leave guard). An independent audit (`docs/reviews/2026-11-26-process-audit.md`) led to new rules: a strict definition of blocking, no Orchestrator items in FAIL rounds, at most 2 carry-overs per brief, one full e2e + Linux only in the final round, simple product answers first, stubs allowed. Briefs 5–10 got "Simplifications" sections. Next small chore after 4b: narrow the mobile/tablet e2e projects to layout + smoke (R9).

## Stubs (deliberate simplifications for the localhost demo)

- Webhooks 8b: `pg_cron` job prepared in stage 10 only; no test-delivery button; events are not replayed to webhooks created later; log shows the last 50; one row per webhook × event (last attempt); rotating `WEBHOOK_SECRET_KEY` makes existing secrets unreadable (recreate webhooks).
- REST 8a: one sort field per list; public OpenAPI (no key) omits custom fields and data-driven choice options; no CSV over REST; `RateLimit-Reset` approximate.
- MCP 7b: no invoice-issuing tool (issuing stays with people; keys never hold `invoicing_issue`); no delivery-note tools; `crm.deal.won` still reads the stage under the actor (a key without stage read emits none).
- MCP 7a: key creation/revocation write no audit row (the key row keeps who and when); no key expiry in the UI; no admin "all keys" view; tool answers in English.

- Invoicing 6b: overpayment refused, no customer credit; one rectifying invoice per invoice, no payments on it; rectifying a paid invoice leaves a negative balance with no "to refund" indicator (ROADMAP); no overdue event; no single-payment delete (Undo takes a payment back); no payment method on the PDF.

- Invoicing 6a: no invoice from a delivery note and no partial invoicing; manual invoice lines are free text; the series is the first active one (not chosen per invoice); issue date is always today; a sales person cannot undo "Crear factura" (a manager deletes the draft).

- Sales 5b: no undo right after creating a delivery note (cancel the draft instead); validating a note has no stock preview; delivery-note PDF has no prices; no timeline entries for deliveries; PDFs use standard fonts (Spanish characters and € print, non-Latin scripts print "?"); a crafted delivery with the same line twice can create a draft that cannot be validated (cancel it); disabling a module takes up to 10 s (module-state cache).

- Sales: a sales person cannot undo their own confirm/cancel (Cancel works; manager/admin can undo); no sales timeline entries; the confirm preview's stock figures can be stale if a line changes between preview and apply (the reservation itself is correct); a confirmed order's customer and dates stay editable in the generic form.

- Bulk editor: no single-cell Ctrl+C/V; grid pages of 200 rows; phones get a list with the toolbar, no cell editing; no per-batch progress (one call). Unapplied-edit lock: two Back presses within ~50 ms or a two-step jump from the browser history menu can leave without asking (rare).

- Shell: "My access keys" in the user menu is a disabled "Pronto" item until stage 7.
- Role overrides: service and tests only, no permissions page (not in scope; admin-equivalence is stated on the users pages).
- Settings: no "remove logo" button (upload a new one instead); old logo objects are kept for undo, cleanup comes with stage 4.
- CRM: stage names are one text field (company data, Spanish), not per language; relation pickers list at most 200 targets until a search box is added.
- A soft-deleted record opened by URL shows the generic not-found (a "deleted — undo" state could come later). Cost and other `visibleTo` fields are hidden by the app, not by DB column grants. `storage:cleanup` has no scheduler until stage 10.
- Not-found for unknown or disabled-module paths renders without the shell (real 404); a missing record inside a page renders in the shell.
- Custom fields: `position` orders fields inside the "Custom fields" form section only; placing them between built-in sections is not offered (2.5).

## Carry-overs for later tasks

- From 2.4 (in the briefs): self-edit of own profile/locale (2.6/2.7), last-admin guard and admin-equivalence note for `core.user` write (2.6), refuse forged `system` actor from user sessions (2.6), real 404/redirect status codes (2.6), date picker / density / form error summary (2.7), soft-delete guarded by the delete level in the DB (3), select-all-matching and TanStack grid (4b), `visibleTo` fields not writable via MCP/REST (7/8).
- Note: an empty stray file `D:projects_claudescr.mjs` was created outside the project by Develop in 2.4; outside-project deletes are Ross's call.

- From 2.8 (accepted, non-blocking): after a hard delete (system jobs only) a note's audit entries are hidden from everyone; disabling a module at runtime leaves its `timeline` flag in the DB (the service refuses through `isAvailable`). Into the CRM brief: palette e2e race in `shell.spec`, focus back to the menu trigger after an undo from the timeline.

- Hardening idea (non-blocking): `operation_mark_undone` could also compare restored values with the target's before-values.

- Stage 10: measure reset-request timing with real SMTP; if existing accounts answer slower, add the same response-time floor to `forgotPasswordFlow`. Document the per-account sign-in cap (10 / 15 min) and its lockout trade-off.

- Stage 10 (cloud): client IP comes from `X-Forwarded-For` — trustworthy only behind a proxy that overwrites it (Vercel does); a bare `next start` exposed directly would let clients spoof it (per-account sign-in cap limits the impact). Set Supabase Auth rate limits deliberately (raised locally for e2e), add `<app>/reset-password` to the Auth redirect allow-list, configure SMTP.

- Stage 7/8: validate `mcp.tools` / `rest.routes` filter output against the owner module's manifest (declared names only; names without dots, 6.2).
- From 8b review (notes): manager opening `/settings/webhooks` directly sees the nav item next to the denied state; `sales_order_confirm` without `sales.order_line` says "Add at least one line" instead of a `needs` refusal.
- Lint: absolute file-system import specifiers into module roots are not resolved by the manifest rule (low risk, machine-specific paths).
- Later: separate tsconfig for tests so test-only hook augmentations are not visible to app code.
- Secret scanner: name non-secret constants without secret words; tests take passwords from seed/env (see develop.md conventions).


- From 2.6a review (in the briefs): own-profile edits only under `profile_self`, new users get the default language, doc fixes (2.6b); translated file picker (2.7); unreferenced upload cleanup (4); one source of truth for invoice counters (6); company settings readable by every key as an explicit decision with a `company_get` tool (7).

## Open questions for Ross (non-blocking, for the final report)

- The local Supabase CLI publishes its ports (54321/54322/54324/54329) on 0.0.0.0; binding them to 127.0.0.1 needs the machine-wide Docker daemon setting `"ip": "127.0.0.1"` — Ross's call.
