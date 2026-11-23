# WooDoo — Progress

Updated: 2026-11-23

## Current stage

**Stage 0 — Setup** (in progress)

## Stages

| # | Stage | Status |
|---|---|---|
| 0 | Setup | in progress |
| 1 | Design research | pending |
| 2 | Core (shared foundation for UI, MCP and REST; custom fields; record timeline) | pending |
| 3 | Module: Contactos / CRM | pending |
| 4 | Module: Productos e Inventario (with bulk editor) | pending |
| 5 | Module: Ventas | pending |
| 6 | Module: Facturación | pending |
| 7 | MCP gateway | pending |
| 8 | REST API and webhooks | pending |
| 9 | Dashboard, seed data, demo user, polish | pending |
| 10 | Deployment readiness (prepare only, no cloud) | pending |

## Done

- Repository initialised; brief moved to `docs/` and `.claude/agents/`.
- Scope extended with REST API and webhooks (SPEC Core, DIRECTRICES 10, new stage 8). Core design requirement recorded: MCP and REST share model definitions, one key table (`type` = `mcp` / `rest`), one permission map and one audit log (DIRECTRICES 10.9). Audit actor types are now `human` / `agent` / `integration` (DIRECTRICES 3.4).
- Scope extended (ADDITIONS-1): custom fields without code and record timeline go into stage 2 Core; bulk editor with preview and undo goes into stage 4 Inventory; DIRECTRICES 11–13; post-release plan in `docs/ROADMAP.md`. Nothing built yet conflicts with it.
- Security rules added (ADDITIONS-2): DIRECTRICES 14, "Security review" part in `.claude/agents/testing.md`; `npm run security` becomes part of every Testing round.

## Next

- Stage 0, task 0.1 Setup: Next.js + TypeScript strict, ESLint, Prettier, Vitest, Playwright, local Supabase via CLI, `.env.example`, README skeleton.
- Stage 0, task 0.2 Security baseline (ADDITIONS-2 part C): `npm run security` (gitleaks through its Docker image — no host install — plus `npm audit --audit-level=high` plus the security test suite), security headers (14.7), review of existing code for 14.2/14.3/14.9. Access control / IDOR tests start with the first model in stage 2; from then on Testing requires them for every new model.

## Open questions for Ross

- None.
