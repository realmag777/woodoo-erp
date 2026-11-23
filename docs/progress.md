# WooDoo — Progress

Updated: 2026-11-23

## Current stage

**Stage 0 — Setup**: task 0.1 done (commit 2c08226), task 0.2 Security baseline in progress.

## Stages

| # | Stage | Status |
|---|---|---|
| 0 | Setup (0.1 Setup, 0.2 Security baseline) | in progress |
| 1 | Design research | pending |
| 2 | Core (2.1–2.8: shared foundation for UI, MCP and REST; custom fields; timeline) | pending |
| 3 | Module: Contactos / CRM | pending |
| 4 | Module: Productos e Inventario (with bulk editor grid) | pending |
| 5 | Module: Ventas | pending |
| 6 | Module: Facturación | pending |
| 7 | MCP gateway | pending |
| 8 | REST API and webhooks | pending |
| 9 | Dashboard, seed data, demo user, polish | pending |
| 10 | Deployment readiness (prepare only, no cloud) | pending |

## Done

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
- No sign-up / registration system: users are created by the seed and by an admin. (Sign in, sign out and password reset stay as in SPEC.)

## Next

- Task 0.2 Security baseline (`docs/briefs/00b-security-baseline.md`), then stage 1 (`docs/briefs/01-design-research.md`).

## Open questions for Ross (non-blocking, for the final report)

- The local Supabase CLI publishes its ports (54321/54322/54324/54329) on 0.0.0.0; binding them to 127.0.0.1 needs the machine-wide Docker daemon setting `"ip": "127.0.0.1"` — Ross's call.
