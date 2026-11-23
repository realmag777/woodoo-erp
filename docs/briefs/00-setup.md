# Task brief — Stage 0: Setup

## Goal

A runnable, empty WooDoo skeleton: Next.js (App Router, TypeScript strict) with lint, format, unit and end-to-end testing, and a local Supabase stack driven by the Supabase CLI in Docker. No business features yet, no component library yet (chosen in stage 1), no i18n library yet (stage 2).

## Areas / files

- Repository root: `package.json`, `tsconfig.json`, ESLint flat config, Prettier config, `vitest.config.ts`, `playwright.config.ts`, `.gitignore`, `.nvmrc`, `.env.example`, `README.md`.
- `app/` — Next.js App Router (root layout + placeholder home page).
- `core/` and `modules/` — empty placeholders that state their purpose (a short `README.md` each), matching DIRECTRICES 1.1.
- `supabase/` — `config.toml`, `migrations/` (empty or a no-op), `seed.sql` placeholder.
- `scripts/` — helper scripts (e.g. write `.env.local` from `supabase status`).
- `e2e/` — Playwright tests. Unit tests next to code (`*.test.ts`) or in `tests/`.

## Decisions already made (do not change)

- Package manager: npm. Next.js latest stable (16.x), React 19, Tailwind CSS v4 (as create-next-app sets it up).
- Layout at repo root: `app/`, `core/`, `modules/`, `supabase/`, `e2e/` — no `src/` folder.
- Supabase CLI as a **devDependency** (`supabase` npm package), used via `npx supabase` / npm scripts. No global installs.
- Local pooler on: `[db.pooler] enabled = true`, `pool_mode = "transaction"` (DIRECTRICES 2.7 — production will connect through Supavisor in transaction mode, so local must behave the same). `env:local` writes both `DATABASE_URL` (pooler) and `DATABASE_DIRECT_URL` (direct, for migrations only).
- Supabase `project_id = "woodoo"`. Default CLI ports are fine. To save disk (Docker data disk D: has ~8 GB free), disable services we do not need yet in `config.toml`: `studio`, `analytics`, `edge_runtime`, `realtime`, and `storage.image_transformation`. Keep `db`, `api` (PostgREST + gateway), `auth`, `storage`, and the local mail catcher (`inbucket`/mailpit — needed for password reset later).
- Dev server binds to `127.0.0.1`, port `3300` (other projects on this machine use 3000). Never listen on `0.0.0.0` (a Windows firewall popup would appear on Ross's screen).
- Playwright: Chromium only, headless, two projects: `desktop` (1280×800) and `mobile` (360×740). `webServer` starts the app on 127.0.0.1:3300 and reuses an existing server.
- Node: `.nvmrc` = 22; `engines.node` `>=20.9`.

## Acceptance criteria

1. `package.json` has the scripts from DIRECTRICES 7.1: `dev`, `build`, `typecheck`, `lint`, `test`, `test:e2e`, `db:reset`, `db:seed`; plus `format`, `format:check`, `db:start`, `db:stop`, `db:status`, `env:local`. Each one works. `security` (now also in 7.1) exists in this task as `npm audit --audit-level=high` only; task 0.2 adds secret scanning and the security test suite to it.
2. `tsconfig.json` has `"strict": true` (and `noUncheckedIndexedAccess`). `npm run typecheck` passes.
3. ESLint (Next.js config + TypeScript) and Prettier are configured and do not conflict. `npm run lint` and `npm run format:check` pass. `no-console` is an error outside tests/scripts (DIRECTRICES 7.4).
4. Vitest runs with at least one real test. Include one integration test that talks to the **local** Supabase (e.g. `GET <SUPABASE_URL>/auth/v1/health` returns 200) using values from `.env.local` (DIRECTRICES 8.3). `npm test` passes with Supabase running.
5. Playwright runs headless on both projects with a smoke test: the home page renders its heading and has no console errors. Include one negative case (an unknown URL returns the Next.js not-found page with status 404). `npm run test:e2e` passes.
6. `npm run db:start` brings up local Supabase; `npm run db:reset` re-applies migrations and seed without error; `npm run db:seed` runs `supabase/seed.sql` (or equivalent) against the local DB.
7. `npm run env:local` writes `.env.local` from `supabase status` (URL, anon/publishable key, service-role/secret key, DB URL). `.env.local` is git-ignored. `.env.example` lists the same names with **empty** values (DIRECTRICES 2.1). The service-role key variable has no `NEXT_PUBLIC_` prefix (2.2).
8. `.gitignore` already exists (it ignores `CLAUDE.local.md` — keep that line). Extend it to cover `node_modules`, `.next`, `.env*.local`, `playwright-report`, `test-results`, `coverage`, `supabase/.temp`, `supabase/.branches`.
9. `README.md` skeleton per DIRECTRICES 7.2: what WooDoo is (2–3 lines, no Odoo name, no tax-compliance claims — 9.4), how to run locally from zero (prerequisites: Node 22, Docker Desktop; then the exact commands), the agent setup (Orchestrator `CLAUDE.md`, Develop and Testing in `.claude/agents/`), links to `docs/SPEC.md`, `docs/DIRECTRICES.md`, `docs/progress.md`, `docs/review-log.md`.
10. The placeholder home page shows no hardcoded user-facing text beyond the minimal heading; put that text in `messages/es.json` and `messages/en.json` (core translations folder) and read it from there, so stage 2 can plug the i18n library in without rewriting (DIRECTRICES 4.1). Keep it minimal — no i18n library yet.
11. Unit tests also pass on Linux: `npm ci && npm test` (the Supabase integration test may be skipped there only if it cannot reach the host DB — say so) inside a `node:22` container. Recipe from Git Bash: `MSYS_NO_PATHCONV=1 docker run --rm -v "D:\projects\_claude\claude-woodoo:/repo" -v /repo/node_modules -w /repo node:22 sh -c "npm ci && npx vitest run"`. Document the recipe in the README under a "Development" section.

## DIRECTRICES sections

1.1, 2.1, 2.2, 4.1, 7.1, 7.2, 7.4, 8.3, 9.4.

## Environment notes (this machine)

- Project path: `D:\projects\_claude\claude-woodoo`. Your shell may start elsewhere — always `cd` there or use absolute paths.
- Network: run network commands (`npm install`, `npx create-next-app`, `npx playwright install chromium`) through the **PowerShell** tool; child processes of Bash may get socket error 10013. Docker pulls work from either.
- Docker Desktop is running. Do **not** touch other projects' containers, images or volumes; no `docker system prune`, no `docker rm` of anything that is not this project's Supabase stack.
- Disk is tight (C: ~7 GB, D: ~8 GB free). Install only Chromium for Playwright. Delete your own temp files.
- No windows on Ross's screen: headless browsers only, never open a browser, bind to 127.0.0.1.
- Stop only processes you started, by PID.
- Do **not** commit — the Orchestrator commits after Testing PASS. Do not delete anything outside the project folder.
- Leave local Supabase running at the end (Testing needs it); stop the dev server you started.
