# WooDoo

WooDoo is an AI-driven ERP for small businesses. People run the business from a modern web
interface; owners can also connect their own AI assistant (Claude or any MCP client) and run it in
plain language, with a preview and a confirmation before every change. This is demo software.

Author: Rostislav Sofronov ([realmag777](https://realmag777.com)).

## Run locally from zero

Prerequisites:

- Node.js 22 (see `.nvmrc`; `engines.node` is `>=20.9`)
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

| Script                                       | What it does                                             |
| -------------------------------------------- | -------------------------------------------------------- |
| `npm run dev`                                | Next.js dev server on `127.0.0.1:3300`                   |
| `npm run build` / `npm start`                | Production build / serve it on `127.0.0.1:3300`          |
| `npm run typecheck`                          | Route types + `tsc --noEmit` (strict)                    |
| `npm run lint`                               | ESLint (Next.js + TypeScript rules, Prettier-compatible) |
| `npm run format` / `npm run format:check`    | Prettier write / check                                   |
| `npm test`                                   | Vitest unit and integration tests (needs local Supabase) |
| `npm run test:e2e`                           | Playwright, headless Chromium, desktop and mobile        |
| `npm run db:start` / `db:stop` / `db:status` | Local Supabase stack                                     |
| `npm run db:reset`                           | Recreate the local database: migrations, then seed       |
| `npm run db:seed`                            | Run `supabase/seed.sql` against the local database       |
| `npm run env:local`                          | Write `.env.local` from `supabase status`                |
| `npm run security`                           | `npm audit --audit-level=high`                           |

Layout:

- `app/` — Next.js App Router
- `core/` — shared foundation (hooks, slots, model engine, record service)
- `modules/` — business modules, one folder each
- `messages/` — core translations (`es.json`, `en.json`)
- `supabase/` — local stack config, migrations, seed
- `e2e/` — Playwright tests; unit tests sit next to the code (`*.test.ts`) or in `tests/`
- `scripts/` — helper scripts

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

- [Scope](docs/SPEC.md)
- [Rules for every change](docs/DIRECTRICES.md)
- [Progress](docs/progress.md)
- [Review log](docs/review-log.md)
