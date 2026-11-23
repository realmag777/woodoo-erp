# WooDoo — Progress

Updated: 2026-11-23

## Current stage

**Stage 0 — Setup** — **paused** at Ross's request for a review of the scope additions. No code written yet (task 0.1 Develop run stopped before creating files). Review: `docs/reviews/2026-11-23-additions-review.md`. Waiting for Ross's OK before any code change.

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

## Proposed fix plan (after Ross's OK)

1. Docs fix commit (`docs: resolve contradictions after scope additions`): items C1–C13 from the review: manifest + 1.7, schema resolver in 1.6, single GIN index, user-bound access keys and permission map with delete/special tools, undo rules for stock and invoices, single history store, MCP tool names with underscores and one preview/apply/undo pattern, CSV export in 5.4, `notifications.sources` filter, demo-credentials exception, develop.md runs `npm run security`, module events declared in SPEC.
2. CLAUDE.md stage 2: split into sub-tasks 2.1–2.8, with the foundation (audit trigger + operations, change-set engine, access-key table, outbox, rate limiter, field type registry, CSV export) moved into core.
3. Apply the simplifications S1–S6 that Ross accepts.
4. Resume stage 0: task 0.1 Setup, then 0.2 Security baseline.

## Open questions for Ross

- OK to apply the fix plan above?
- Which simplifications S1–S6 to accept (S5 recommended in any case)?
- Restart the session in `D:\projects\_claude\claude-woodoo` so `develop`/`testing` become registered agents (then copy personal rules into that project's memory), or keep this session?
- Disk: free D: space by removing other projects' unused Docker images/build cache (Ross's call)?
