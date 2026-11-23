# WooDoo — Progress

Updated: 2026-11-23

## Current stage

**Stage 0 — Setup** (in progress)

## Stages

| # | Stage | Status |
|---|---|---|
| 0 | Setup | in progress |
| 1 | Design research | pending |
| 2 | Core (shared foundation for UI, MCP and REST) | pending |
| 3 | Module: Contactos / CRM | pending |
| 4 | Module: Productos e Inventario | pending |
| 5 | Module: Ventas | pending |
| 6 | Module: Facturación | pending |
| 7 | MCP gateway | pending |
| 8 | REST API and webhooks | pending |
| 9 | Dashboard, seed data, demo user, polish | pending |
| 10 | Deployment readiness (prepare only, no cloud) | pending |

## Done

- Repository initialised; brief moved to `docs/` and `.claude/agents/`.
- Scope extended with REST API and webhooks (SPEC Core, DIRECTRICES 10, new stage 8). Core design requirement recorded: MCP and REST share model definitions, one key table (`type` = `mcp` / `rest`), one permission map and one audit log (DIRECTRICES 10.9). Audit actor types are now `human` / `agent` / `integration` (DIRECTRICES 3.4).

## Next

- Stage 0: Next.js + TypeScript strict, ESLint, Prettier, Vitest, Playwright, local Supabase via CLI, `.env.example`, README skeleton.

## Open questions for Ross

- None.
