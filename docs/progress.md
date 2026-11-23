# WooDoo — Progress

Updated: 2026-11-23

## Current stage

**Stage 0 — Setup**, task 0.1 not started yet. Paused on purpose: Ross is restarting the session in `D:\projects\_claude\claude-woodoo` so `develop` and `testing` become registered subagents. Resume with task 0.1 (`docs/briefs/00-setup.md`).

## Stages

| # | Stage | Status |
|---|---|---|
| 0 | Setup (0.1 Setup, 0.2 Security baseline) | next |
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

- Repository initialised; brief moved to `docs/` and `.claude/agents/`.
- Scope extended: REST API and webhooks (stage 8, DIRECTRICES 10); custom fields, record timeline, bulk editor, roadmap (ADDITIONS-1, DIRECTRICES 11–13); security rules and security review (ADDITIONS-2, DIRECTRICES 14, testing.md).
- Review of the additions (`docs/reviews/2026-11-23-additions-review.md`) and Ross's decisions applied in one docs commit:
  - 13 contradictions fixed (manifest `restRoutes`/`webhookEvents`, schema resolver + field type registry, user-bound access keys with rights = key ∩ role, DB access as the acting user through Supavisor transaction mode (2.7), audit by triggers + single operation history with undo rules (3.6), one GIN index for custom fields, MCP tool names without dots and one preview/`apply`/`undo` pattern, CSV export in lists, bell = mentions only, demo-credentials exception, develop.md runs `security`, module events declared in SPEC);
  - simplifications: link-to-record custom field → ROADMAP; single GIN index; bell for mentions only; generated access-control suite; webhooks via Postgres outbox + `pg_cron`. The bulk editor keeps the spreadsheet grid with inline editing (max 8 editable columns);
  - stage 2 split into sub-tasks 2.1–2.8 with the shared mechanisms moved into core.
- `.gitignore` ignores `CLAUDE.local.md` (Ross's personal rules, never committed).
- Docker build cache pruned (freed almost nothing: the 6 GB of cache are layers shared with existing images).

## Next

- Task 0.1 Setup (brief ready), then 0.2 Security baseline, then stage 1.

## Open questions for Ross

- Docker images of other projects: which may be removed (list given in chat on 2026-11-23)? Nothing removed until Ross says so.
