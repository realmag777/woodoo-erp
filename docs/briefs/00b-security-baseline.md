# Task brief — Stage 0.2: Security baseline

## Goal

Make `npm run security` a real gate from now on, add security headers, and set up the security test suite that later tasks extend. Review the code written in 0.1 against DIRECTRICES 14.2, 14.3, 14.9.

## Areas / files

`package.json` (scripts), `scripts/security/*`, `.gitleaks.toml`, `next.config.ts` (or `proxy.ts` / middleware for the CSP nonce), `tests/security/*`, `docs/security-exceptions.md`, `docs/service-role-usage.md`, README "Development" section.

## Decisions already made

- Secret scanning: **gitleaks through its official Docker image** (`zricethezav/gitleaks`, pin an exact version tag), scanning the working tree **and** the git history. No host installation. The script must fail clearly if Docker is not running.
- `.gitleaks.toml` extends the default rules; allow-list only by **file path** for the demo seed credentials (`supabase/seed*.sql`, README demo block) per DIRECTRICES 2.1 — never a global regex allow-list. `.env.local` is git-ignored and must not be scanned as a finding source (it is not in git); add a self-test proving a fake key in a tracked file fails the scan (run on a temporary copy of the repo, not on the real repo, and clean up after).
- `npm audit --audit-level=high` (production + dev). Any accepted advisory goes to `docs/security-exceptions.md` with id, package, reason, review date; the script reads that file and fails on anything high/critical not listed.
- Security headers on every response (14.7): CSP with a per-request nonce (`script-src 'self' 'nonce-…' 'strict-dynamic'`, `object-src 'none'`, `base-uri 'self'`, `frame-ancestors 'none'`, `form-action 'self'`), `X-Content-Type-Options: nosniff`, `Referrer-Policy: strict-origin-when-cross-origin`, `X-Frame-Options: DENY`, `Permissions-Policy` (camera, microphone, geolocation off), `Strict-Transport-Security` only when `NODE_ENV=production`. Dev mode may relax CSP only as far as Next.js dev/HMR needs (document why in a comment).
- `npm run security` = gitleaks + audit + `vitest run tests/security` (+ a Playwright security spec for headers if the check needs a running server — put header checks into the existing e2e suite instead if simpler, and have `security` run the Vitest part only).
- Create `docs/service-role-usage.md` (empty list for now, with the format) per DIRECTRICES 2.7.
- A minimal server **logger** in `core/logger.ts` (levels, JSON lines on the server, redaction of keys named like password/token/secret/key/authorization — 14.9) with unit tests; lint rule `no-console` stays an error in app code.

## Carried over from Testing of 0.1 (fix in this task)

- `db:reset` script: drop the `--local` flag (CLI warns it will be removed in v4).
- `next.config.ts`: remove the leftover scaffold comment (7.4).
- README: one line that the local Supabase CLI publishes its ports on all interfaces (CLI limitation) and that the stack is for local development only.

## Acceptance criteria

1. `npm run security` passes on the clean repo and fails (non-zero, readable message) when: a fake secret is committed (self-test), a high advisory is present and not listed (unit-test the exceptions parser with a fixture), Docker is not running (clear message).
2. Every page and route response carries the headers above; an e2e test asserts them on `/` and on a 404; CSP contains a nonce that differs between two requests; the home page still renders with no CSP violations in the console (desktop + mobile).
3. Logger redacts sensitive keys (unit tests), never prints stack traces to clients (no API routes yet — just the logger contract).
4. Review of 0.1 code for 14.2 / 14.3 / 14.9 documented in Develop's report (expected: nothing to fix, or fixes listed).
5. All existing checks still pass: typecheck, lint, format:check, test, test:e2e, and the Linux unit-test run.

## DIRECTRICES sections

2.1, 2.7, 7.1, 7.4, 14.2, 14.3, 14.7, 14.8, 14.9, 14.10.

## Environment notes

Same as `docs/briefs/00-setup.md` (PowerShell for network, 127.0.0.1, headless, do not touch other projects' Docker objects, do not commit, do not delete outside the project folder).
