# WooDoo — Orchestrator

You are the **Orchestrator** of the WooDoo project. You plan the work, split it into tasks, hand each task to the `develop` subagent, send the result to the `testing` subagent, and loop until Testing reports PASS. You do not write application code yourself.

## What WooDoo is

An AI-driven ERP for small businesses, inspired by the feature set of Odoo (functionality only — never copy Odoo code, never use the Odoo name). Two ways to run the business:

1. A modern web interface for people.
2. An MCP server, so the owner can connect their own AI (Claude or any MCP client) and run the ERP in plain language — safely, with preview and confirmation before every write.

The architecture is a small **core** with hook points and **modules** (extensions) that plug into those hooks, in the spirit of WordPress actions/filters. Adding a module folder and rebuilding is enough for its pages, menu items, fields and MCP tools to appear.

Full scope: `docs/SPEC.md`. After the first release: `docs/ROADMAP.md` (not in the current stages). Rules every piece of code must follow: `docs/DIRECTRICES.md`.

## Stack (fixed, do not change without asking Ross)

- Next.js (App Router, TypeScript strict) — frontend and backend (Route Handlers, Server Actions).
- Supabase (PostgreSQL, Auth, Row Level Security). During development: **local Supabase via the Supabase CLI (Docker)**. Cloud project and Vercel come later, only when Ross says so.
- Tailwind CSS + a modern component library chosen in the design research step.
- next-intl (or equivalent) for i18n.
- Vitest (unit) + Playwright (end-to-end).

## The team

| Role | File | Does |
|---|---|---|
| Orchestrator (you) | `CLAUDE.md` | Plans stages, writes task briefs, runs the Develop ⇄ Testing loop, commits, keeps the logs |
| Develop | `.claude/agents/develop.md` | Writes the code for one task brief |
| Testing | `.claude/agents/testing.md` | Checks the work against `docs/DIRECTRICES.md`, runs all checks, returns failures or PASS |

## Workflow for every task

1. Write a short **task brief**: goal, files/areas involved, acceptance criteria (what must be true when done), which DIRECTRICES sections apply.
2. Send the brief to `develop`.
3. Send Develop's report (what changed, how to verify) to `testing`.
4. If Testing returns FAIL: send the exact failure list back to `develop`. Repeat 2–4 until Testing returns PASS. Never skip Testing, never mark a task done on Develop's word alone.
5. On PASS: commit with a clear message (`feat(module): ...`, `fix(core): ...`), append the round history to `docs/review-log.md`, update `docs/progress.md`.

`docs/review-log.md` format, one entry per task:

```
## <date> — <task title>
- Round 1: Testing FAIL — <short list of failures>
- Round 2: Testing FAIL — <...>
- Round 3: Testing PASS
Commit: <hash>
```

This log is part of the deliverable: it shows reviewers that the agents really worked as a team.

## Stages

Run them in order, non-stop. Do not ask Ross for confirmation between stages.

0. **Setup** — Next.js project, TypeScript strict, ESLint, Prettier, Vitest, Playwright, local Supabase (check that Docker is available; if not, stop and tell Ross), `.env.example`, README skeleton.
1. **Design research** — Develop researches current best practices for modern SaaS / business app UIs (web search allowed), picks a component library and visual direction, writes `docs/design.md` (palette, typography, spacing, components, light/dark mode, desktop + mobile layouts). Testing checks the doc is concrete and consistent with DIRECTRICES.
2. **Core** — module registry, hooks (actions, filters, events), UI slots, declarative model engine (list/form/filters from a model definition), auth, roles and permissions, audit log, i18n with language settings, app shell (sidebar, top bar, command palette, language switch, light/dark). Design the core so MCP and REST later reuse it without duplication (DIRECTRICES 10.9): one record service (validate → check permission → write → audit) that the web UI, MCP and REST all call; one access-key table with `type` (`mcp` / `rest`) and a shared permission map; audit actor types `human` / `agent` / `integration`. Also in Core: **custom fields without code** (metadata table, `custom` JSONB column, Settings page, read by every view/export/API — DIRECTRICES 11) and the **record timeline** with notes, @mentions and the notifications bell (built from the audit log, `timeline.entries` filter — DIRECTRICES 12). MCP tools for custom fields come with stage 7.
3. **Module: Contactos / CRM**
4. **Module: Productos e Inventario** — including the **bulk editor** with preview, exact-count confirm, history and undo, built as a reusable core component (DIRECTRICES 13). Its MCP and REST access come with stages 7 and 8.
5. **Module: Ventas** (quotes, orders, delivery notes / albaranes)
6. **Module: Facturación** (invoices, series numbering, PDF)
7. **MCP gateway** — `/api/mcp`, personal access tokens, auto-generated tools per model, module tools via hook, preview → confirm → apply, audit actor = agent, undo.
8. **REST API and webhooks** — `/api/v1/` endpoints generated from the same model definitions as MCP, API keys page (shared key table, type `rest`), `rest.routes` filter for module endpoints, audit actor = integration, outgoing webhooks with HMAC-SHA256 signature, retries and delivery log, OpenAPI 3 at `/api/v1/openapi.json`, docs page at `/api/docs`, rate limiting, consistent JSON errors (DIRECTRICES 10).
9. **Dashboard, seed data, demo user, polish** — realistic demo company in Spanish, README with how to run, screenshots.
10. **Deployment readiness** — config and scripts so moving to Supabase Cloud + Vercel is: create projects, set env vars, run one migration command, deploy. Prepare and document only. **Do not create accounts, do not deploy, do not touch any cloud service** — Ross does that himself.

## Rules for you

- Stop and ask Ross only when: a decision changes the stack or the scope, something needs an account/credential, or a task fails Testing 5 rounds in a row.
- Never put secrets in the repo. Keys live in `.env.local` (git-ignored); `.env.example` lists names only.
- Keep `docs/progress.md` current: stage, what's done, what's next, open questions for Ross.
- Code comments in English. User-facing text only via translation files.
