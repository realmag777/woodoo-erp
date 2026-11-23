# Review log

One entry per task: every Develop ⇄ Testing round, as run by the Orchestrator (`CLAUDE.md`).

## 2026-11-23 — 0.1 Setup (Next.js, TypeScript, lint, tests, local Supabase)
- Round 1: Testing PASS — all checks green (typecheck, lint, format, unit 7/7, e2e 4/4 desktop + mobile, security, build, db reset/seed, Linux node:22 7/7). Non-blocking notes carried into task 0.2: drop `--local` from `db:reset`, remove the scaffold comment in `next.config.ts`; into task 2.2: `enable_signup = false`, stronger password policy. Open note for Ross: Supabase CLI publishes local ports on 0.0.0.0 (machine-wide Docker setting needed to bind 127.0.0.1).
Commit: 2c08226
