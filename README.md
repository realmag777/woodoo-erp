# WooDoo

WooDoo is an AI-driven ERP for small businesses. People run the business from a modern web
interface; owners can also connect their own AI assistant (Claude or any MCP client) and run it in
plain language, with a preview and a confirmation before every change. This is demo software.

Author: Rostislav Sofronov ([realmag777](https://realmag777.com)).

## Run locally from zero

Prerequisites:

- Node.js 22.18 or newer (see `.nvmrc`; the security scripts are TypeScript run directly by Node)
- Docker Desktop, running (the local Supabase stack runs in Docker)

Commands, from the repository root:

```sh
npm ci                                       # install dependencies, including the Supabase CLI
npx playwright install --only-shell chromium # headless Chromium for the end-to-end tests
npm run db:start                             # start local Supabase (first run pulls Docker images)
npm run env:local                            # write .env.local from `supabase status`
npm run dev                                  # http://127.0.0.1:3300
```

Stop the database with `npm run db:stop`.

The app listens on `127.0.0.1:3300` only. Local Supabase uses the CLI default ports:

| Service                   | URL                                                   |
| ------------------------- | ----------------------------------------------------- |
| API gateway (REST, Auth)  | `http://127.0.0.1:54321`                              |
| Postgres (direct)         | `127.0.0.1:54322` (user and password in `.env.local`) |
| Pooler (transaction mode) | `127.0.0.1:54329`                                     |
| Mail catcher (Mailpit)    | `http://127.0.0.1:54324`                              |

Studio, Realtime, Edge Functions, Analytics and image transformation are switched off in
`supabase/config.toml` until a feature needs them.

The Supabase CLI publishes these ports on all network interfaces (a CLI limitation), so the local
stack is for local development only: never expose this machine's ports or reuse its keys anywhere.

### Environment variables

`npm run env:local` writes `.env.local` (git-ignored). `.env.example` lists the same names with
empty values:

| Variable                   | Meaning                                                            |
| -------------------------- | ------------------------------------------------------------------ |
| `SUPABASE_URL`             | Supabase API gateway                                               |
| `SUPABASE_PUBLISHABLE_KEY` | Publishable (anon) key                                             |
| `SUPABASE_SECRET_KEY`      | Secret (service-role) key — server only, never sent to the browser |
| `DATABASE_URL`             | Postgres through the pooler in transaction mode — used by the app  |
| `DATABASE_DIRECT_URL`      | Direct Postgres connection — for migrations only                   |

No variable has the `NEXT_PUBLIC_` prefix: Supabase is used only from server code.

## Development

| Script                                       | What it does                                                                                                  |
| -------------------------------------------- | ------------------------------------------------------------------------------------------------------------- |
| `npm run dev`                                | Next.js dev server on `127.0.0.1:3300`                                                                        |
| `npm run build` / `npm start`                | Production build / serve it on `127.0.0.1:3300`                                                               |
| `npm run typecheck`                          | Route types + `tsc --noEmit` (strict)                                                                         |
| `npm run lint`                               | ESLint (Next.js + TypeScript rules, Prettier-compatible)                                                      |
| `npm run format` / `npm run format:check`    | Prettier write / check                                                                                        |
| `npm test`                                   | Vitest unit and integration tests (needs local Supabase)                                                      |
| `npm run test:e2e`                           | Playwright, headless Chromium, 2 workers (`E2E_WORKERS` overrides); see [End-to-end tests](#end-to-end-tests) |
| `npm run db:start` / `db:stop` / `db:status` | Local Supabase stack                                                                                          |
| `npm run db:reset`                           | Recreate the local database: migrations, then seed                                                            |
| `npm run db:seed`                            | Run `supabase/seed.sql` against the local database                                                            |
| `npm run env:local`                          | Write `.env.local` from `supabase status`                                                                     |
| `npm run security`                           | Secret scan + dependency audit + security unit tests                                                          |

Layout:

- `app/` — Next.js App Router
- `core/` — shared foundation (hooks, slots, model engine, record service)
- `modules/` — business modules, one folder each; `modules/index.ts` is the module list
- `messages/` — core translations (`es.json`, `en.json`)
- `supabase/` — local stack config, migrations, seed
- `e2e/` — Playwright tests; unit tests sit next to the code (`*.test.ts`) or in `tests/`
- `tests/fixtures/modules/` — fixture modules used only by the module-system tests
- `scripts/` — helper scripts; `scripts/security/` holds the security checks

### End-to-end tests

`npm run test:e2e` runs three Playwright projects in one go:

| Project   | Server                                                        | Specs                          |
| --------- | ------------------------------------------------------------- | ------------------------------ |
| `desktop` | `npm run dev` on `127.0.0.1:3300` (reused if already running) | all of `e2e/`                  |
| `mobile`  | same dev server, 360 px wide                                  | all of `e2e/`                  |
| `prod`    | fresh `npm run build`, then `next start` on `127.0.0.1:3301`  | `e2e/security-headers.spec.ts` |

The `prod` project exists because `next dev` allows inline styles in the CSP and a production
build does not, so only a build catches a library that injects `<style>` or inline scripts
(`docs/design.md` section 4). Playwright starts both servers on every run, even with
`--project`, and stops them at the end; port 3301 must be free.

### Architecture boundaries

ESLint enforces the core/module boundaries (DIRECTRICES 1.1, 1.3), with rules generated from the
module folders (`scripts/eslint/module-boundaries.mjs`): `core/` imports no module and nothing from
`app/`; `app/` imports from `modules/` only `modules/index.ts`; a module imports another module
only through its `api.ts`, or its `manifest.ts` with `import type`
(`import/no-restricted-paths` zones for paths; the local rule
`woodoo/no-foreign-manifest-value-import` in `scripts/eslint/rules/` for the type-only rule, which
resolves every specifier spelling, dynamic `import()` and `require()`). A new module folder is covered automatically.
`tests/lint/module-boundaries.test.ts` proves each forbidden import fails.

### Security checks

`npm run security` runs three steps and fails on the first one that fails (DIRECTRICES 14.8, 14.10):

| Step                       | What it does                                                                                                                                                                                                                                                                                                                               |
| -------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `npm run security:secrets` | gitleaks (Docker image `zricethezav/gitleaks:v8.30.1`, nothing installed on the host) over the whole git history and over the files git would commit (git-ignored files such as `.env.local` are skipped). A self-test first commits a fake key to a throwaway clone in `.tmp/` and checks that the scan catches it. Needs Docker running. |
| `npm run security:audit`   | `npm audit` over production and dev dependencies. Fails on any high or critical advisory that is not accepted in [docs/security-exceptions.md](docs/security-exceptions.md) with a reason and a review date that has not passed.                                                                                                           |
| `npm run security:tests`   | Vitest suite in `tests/security/` (headers, logger redaction, the checks' own logic). The header checks against a running app are in `e2e/security-headers.spec.ts`.                                                                                                                                                                       |

Secrets live only in `.env.local`. `.gitleaks.toml` is generated by
`scripts/security/gitleaks-config.mts` (`npm run security:gitleaks-config`; a unit test fails when
it is out of date). Besides the default gitleaks rules it reports Supabase secret keys
(`sb_secret_…`; publishable keys are public), URLs of any scheme with a password, and values given
to secret-named variables, properties or keys (password, pass, pwd, pw, passphrase, secret, token,
credential, secret "key" compounds such as apiKey or serviceRoleKey) as a quoted literal, as an
unquoted value in env/YAML/shell/config files, or as a `??`/`||` fallback. Narrow, rule-scoped
exceptions: the local default `postgres` password on 127.0.0.1/localhost, `${…}` placeholders,
references such as `${VAR}` or `env(VAR)`, plain URLs and file paths, translation files, and
literals with entropy below 3.0 (so a weak direct value such as "changeme" is not reported; a
fallback always is). The only file allow-list is by path, for the demo seed credentials
(`supabase/seed*.sql` and [docs/demo-credentials.md](docs/demo-credentials.md)); gitleaks skips
those files entirely, so put nothing else in them. Service-role uses are listed in
[docs/service-role-usage.md](docs/service-role-usage.md).

Security headers (CSP with a per-request nonce, nosniff, Referrer-Policy, X-Frame-Options,
Permissions-Policy, HSTS in production) come from `core/security/headers.ts`, applied by `proxy.ts`
and `next.config.ts`. Because of the nonce, every page renders per request. Server code logs
through `core/logger.ts` (JSON lines, sensitive values redacted), never `console`.

### Unit tests on Linux

Production runs on Linux, so the unit tests also run in a `node:22` container. From Git Bash
(`MSYS_NO_PATHCONV=1` stops Git Bash from rewriting the `/repo` paths):

```sh
MSYS_NO_PATHCONV=1 docker run --rm \
  -v "D:\projects\_claude\claude-woodoo:/repo" -v /repo/node_modules -w /repo \
  -e SUPABASE_URL=http://host.docker.internal:54321 \
  node:22 sh -c "npm ci && npx vitest run"
```

The anonymous `/repo/node_modules` volume keeps the Linux install apart from the Windows one and
is removed with the container. `SUPABASE_URL` points the integration test at the Supabase stack on
the host; without local Supabase, pass `-e SKIP_SUPABASE_TESTS=1` instead.

## Agent setup

WooDoo is built by three Claude Code agents:

- **Orchestrator** — `CLAUDE.md`: plans stages, writes task briefs, runs the Develop ⇄ Testing loop,
  commits.
- **Develop** — `.claude/agents/develop.md`: implements one task brief with its tests.
- **Testing** — `.claude/agents/testing.md`: checks the work against the rules and returns PASS or
  a list of failures.

## Documentation

- [Demo credentials](docs/demo-credentials.md) — sign-in data of the demo users, one per role
- [Scope](docs/SPEC.md)
- [Rules for every change](docs/DIRECTRICES.md)
- [Progress](docs/progress.md)
- [Review log](docs/review-log.md)
