# Task briefs — Stage 9 (dashboard, demo data, polish) and Stage 10 (deployment readiness)


## Simplifications (Orchestrator, 2026-11-26 — these override the sections below where they conflict)

- Priority: realistic Spanish demo data and the README — that is what Ross sees.
- Screenshots: about 8 key screens, not every screen × device × theme.
- Keep the fresh-clone check in `.tmp/`.
- Carry-overs ListSkeleton density, focus to heading after save, in-shell 404, "deleted — undo" state, bulk-grid Ctrl+C/V → ROADMAP.
- **Split stage 9 into two tasks:** **9a** — dashboard widgets and the realistic demo company seed (items 1–3), extending the existing seed rather than rewriting it; **9b** — polish walk, ~8 screenshots, final README, fresh-clone check (items 4–6) and the carry-overs below.
- Stage 10: drop "measure reset timing with real SMTP"; document the remaining cloud notes one line each.

## Stage 9 — Dashboard, seed data, demo users, polish

1. **Dashboard** `/`: widgets from modules via `dashboard.widgets` — revenue this month (invoicing), unpaid and overdue (invoicing), open deals + value (crm), low stock (inventory), my overdue activities (crm), recent operations (core, incl. agent/integration actors). Responsive grid per design.md 11.6, light/dark, empty states.
2. **Realistic Spanish demo company** "Ferretería Albaida S.L." (fictional; NIF in valid demo format; Valencia address; EUR; IVA 21/10/4/0): ~20 customers (companies + people, Spanish names, cities), ~40 products in 5 categories (incl. Camisetas for the custom-field showcase, services, products below minimum), filled pipeline (≥ 15 deals across stages), orders in **every** status, deliveries, issued/paid/overdue/rectifying invoices, activities for each demo user, a few notes with mentions, a custom field example, history of operations including undo. One command `npm run db:seed` (idempotent; `db:reset` = migrations + seed). Seed text in Spanish; no real persons' data.
3. **Demo users**: one per role (exist since 2.2b) — the admin has full rights; README "Demo access" block links `docs/demo-credentials.md` (2.1). An MCP demo key is **not** committed: README explains how to create one in 30 seconds.
4. **Polish**: walk every screen on desktop/mobile light/dark (Testing produces headless screenshots into `docs/screenshots/` — committed, ≤ 300 KB each, webp/png), fix inconsistencies with design.md, loading/empty/error states everywhere (5.5), keyboard pass (5.3), i18n completeness es/en, no console errors.
5. **README** final: what WooDoo is, features, architecture (core + modules + hooks diagram), run locally from zero (prereqs, commands, URLs, demo login), MCP connection, REST + OpenAPI, webhooks, the agent team (Orchestrator/Develop/Testing) with a link to `docs/review-log.md`, quality gates (coverage, security), screenshots, author: Rostislav Sofronov (realmag777, https://realmag777.com). No tax-compliance claims (9.4), no Odoo name in the product UI.
6. Acceptance: fresh clone → `npm ci && npm run db:start && npm run env:local && npm run db:reset && npm run dev` works (Testing runs it in a clean copy of the repo inside `.tmp/`); all checks green; screenshots present; README accurate.

### Carried over from 2.7b (polish)

- `ListSkeleton` (`core/views/states.tsx`) draws 40 px bars even in compact density: follow `data-density` so nothing jumps when rows arrive.
- After a successful save that re-renders a form, focus lands on `<body>` for mouse users: move it to the page heading or the success toast region (announced), per design.md 13.6.

### Carried over from 8b review (do in 9b)

- Webhooks delivery log at 1280 px: "Respuesta" and the actions column sit past the box edge, and the `sr-only` header span adds ~56 px horizontal page scroll — fit the table (fewer/narrower columns or wrap) without page scroll.
- SSRF blocklist: add IPv4-compatible `::/96` and 6to4 `2002::/16` (defense in depth, one line each with a test).

### From 9a review (in scope of 9b)

- Demo company e-mails use realistic `.es` domains and realistic phone numbers that may belong to real businesses: switch companies to `.test`/`example.com` domains and clearly fictional numbers (no real data, item 2).
- README: say that test runs leave operations in "Operaciones recientes" and `npm run db:reset` restores the demo.

## Stage 10 — Deployment readiness (prepare and document only — no accounts, no deploy, no cloud calls)

1. `docs/deploy.md`: step-by-step for Ross — create Supabase project (region EU), enable extensions `pg_cron`, `pg_net`; create Vercel project from the repo; env vars table (names only, which are secret, where to get each: `SUPABASE_URL`, `SUPABASE_PUBLISHABLE_KEY`, `SUPABASE_SECRET_KEY`, `DATABASE_URL` = pooler transaction mode port 6543, `DATABASE_DIRECT_URL` for migrations, `WEBHOOK_SECRET_KEY`, internal delivery secret, `APP_URL`, `DATABASE_POOL_MAX`); one migration command `npm run deploy:migrate` (= `supabase db push` against the direct URL + `db:sync-permissions`); optional demo seed with `ALLOW_DEMO_SEED=1` (explicit warning); Auth settings (site URL, redirect URLs incl. `/reset-password`, SMTP, rate limits chosen deliberately, JWT expiry 600, sign-up disabled); `pg_cron` job URL update; verify checklist after deploy (login, MCP call, REST call, webhook test, headers incl. HSTS).
2. Scripts: `deploy:migrate`, `deploy:check-env` (validates required env vars without printing values), `vercel.json` only if needed (region, function max duration for webhooks/PDF). Build works with production env (no dev-only code paths: `WEBHOOK_ALLOW_HOSTS` ignored in production, demo seed refused without the flag).
3. Carry-overs from `docs/progress.md` resolved or documented (X-Forwarded-For on Vercel, reset timing with real SMTP, lockout trade-off).
4. Acceptance: `npm run build` with a production-like env file (fake values) passes; `deploy:check-env` refuses missing/invalid values; docs reviewed by Testing for completeness and correctness against the code; all checks green.

## From 9b review (do in stage 10)

- README "Environment variables" table omits `WEBHOOK_SECRET_KEY`, `WEBHOOK_DELIVERY_SECRET`, `WEBHOOK_ALLOW_HOSTS` (in `.env.example` since 8b): add them, consistent with `docs/deploy.md`.
- MCP `<model>_update` silently drops unknown keys in `values` (`nothing_to_apply`) where REST answers 422 — refuse with the same field error.

## Carried over from 3a

- Not-found for unknown or disabled-module paths renders without the shell (root not-found, light theme only). Consider an in-shell 404 with a real status code that follows the theme cookie.
