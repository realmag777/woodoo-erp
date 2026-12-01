# WooDoo

WooDoo is an AI-driven ERP for small businesses. People run the business from a modern web
interface; owners can also connect their own AI assistant (Claude or any MCP client) and run it in
plain language, with a preview and a confirmation before every change. This is demo software: it
makes no claim of compliance with any tax regulation.

Author: Rostislav Sofronov ([realmag777](https://realmag777.com)).

**Live demo:** <https://woodoo-erp.vercel.app> — Vercel (Hobby) + Supabase (Free), the demo company
Ferretería Albaida S.L. with one user per role. The cloud demo has its own password, given with the
submission (it is not the local one in this repository).

Built in six days (23–28 November 2026) by a team of three Claude Code agents — an Orchestrator, a
Developer and an independent Tester — then hardened in two rounds of user testing (30 November –
1 December) by four more agents who each worked a day as an employee of the demo company. Every
review round is recorded in [docs/review-log.md](docs/review-log.md), every user-testing report in
[docs/qa/](docs/qa/). See [The agent team](#the-agent-team).

**Start here:** [Try it in one minute](#try-it-in-one-minute) · [Features](#features) ·
[Screenshots](#screenshots) · [Architecture](#architecture) · [Run locally](#run-locally-from-zero) ·
[Connect your AI](#connect-your-ai) · [REST API](#rest-api) · [Webhooks](#webhooks) ·
[Deploy](docs/deploy.md) · [Specification](docs/SPEC.md) · [Roadmap](docs/ROADMAP.md) ·
[License: MIT](LICENSE)

## Try it in one minute

You need Node.js 26 (LTS) and Docker, running. Then, from the repository root:

```sh
npm install
npm run demo
```

Open <http://127.0.0.1:3300> and sign in as any of the five demo users, one per role —
`admin@woodoo.test`, `manager@woodoo.test`, `ventas@woodoo.test`, `almacen@woodoo.test`,
`lectura@woodoo.test` — with the local demo password that `npm run demo` prints (also in
[docs/demo-credentials.md](docs/demo-credentials.md)). The first run downloads the database's
Docker images and builds the app, so it takes a few minutes.

`npm run demo:reset` puts the demo company back to its initial state, even while the app runs.
What is in the demo, what each role can do and five things to try first:
[demo/README.md](demo/README.md).

![Dashboard of the demo company](docs/screenshots/dashboard-light.png)

## Features

- **CRM** — companies and people, a drag-and-drop pipeline of deals, activities with "My
  activities", the customer card with its deals, orders and invoices.
- **Products and inventory** — products and services, categories, stock as moves (never a
  number typed over), low stock, and a **bulk editor**: a spreadsheet grid with inline editing, bulk
  operations (± amount or %, round to .99, set, copy, replace), a preview with the exact count,
  history and undo.
- **Sales** — quotations and orders (draft → sent → confirmed → delivered), delivery notes with
  partial deliveries, stock reserved and taken out as they go.
- **Invoicing** — invoices from orders or by hand, gap-free numbering per series and year, PDF,
  payments, paid and overdue states, rectifying invoices.
- **Custom fields without code** — add a field in Settings and it appears in the form, the list,
  the filters, the CSV export, MCP and REST.
- **History and undo** — every change is an operation in the audit log (who: a person, an AI
  agent or an integration by its key), with before → after values, record timelines, notes with
  @mentions and a notifications bell; most operations can be undone after a preview.
- **Your AI, safely** — an MCP server: tools generated from the models, previews and an `apply`
  with a confirmation token and exact count before every write.
- **REST API and webhooks** — `/api/v1` generated from the same models, OpenAPI 3.1 and a docs
  page, signed outgoing webhooks with retries and SSRF checks.
- **For people** — Spanish and English, light and dark, desktop and mobile (from 360 px), keyboard
  and command palette (Ctrl/Cmd+K), roles and permissions down to the database (Row Level
  Security).

## Screenshots

|                                                         |                                                                                 |
| ------------------------------------------------------- | ------------------------------------------------------------------------------- |
| ![Dashboard, dark](docs/screenshots/dashboard-dark.png) | ![Contacts](docs/screenshots/contacts.png)                                      |
| ![CRM pipeline](docs/screenshots/pipeline.png)          | ![Bulk editor](docs/screenshots/bulk-editor.png)                                |
| ![Order with lines](docs/screenshots/order.png)         | ![Invoice](docs/screenshots/invoice.png)                                        |
| ![MCP keys](docs/screenshots/mcp-keys.png)              | ![Audit log: an AI agent and an integration](docs/screenshots/audit-agents.png) |

On the phone: [dashboard at 360 px](docs/screenshots/mobile-dashboard.png). The pictures are
taken headless from the demo with `npm run screenshots` (see [Development](#development)).

## Architecture

A small **core** with hook points, and **modules** that plug into them, in the spirit of
WordPress actions and filters. Adding a module folder to `modules/` and to the module list is
enough for its pages, menu items, fields, dashboard widgets, MCP tools and REST routes to appear;
a module can be turned off at runtime in Settings.

```mermaid
flowchart LR
  subgraph clients[" "]
    web["Web UI<br/>(people)"]
    mcp["MCP clients<br/>(your AI)"]
    rest["REST clients<br/>(other software)"]
  end
  subgraph core["Core"]
    hooks["Hooks, filters, events<br/>UI slots, module registry"]
    engine["Model engine<br/>schema resolver, list, form"]
    changes["Record service and change-set engine<br/>preview → confirm → apply → undo"]
    audit["Audit, operations, timeline"]
  end
  subgraph mods["Modules"]
    crm["crm"]
    inv["inventory"]
    sales["sales"]
    bill["invoicing"]
  end
  db[("Postgres (Supabase)<br/>Row Level Security,<br/>audit triggers, outbox")]
  web --> engine
  mcp --> engine
  rest --> engine
  engine --> changes
  changes --> db
  audit --> db
  mods -- "manifest: models, slots,<br/>hooks, MCP tools, routes" --> hooks
  hooks --> engine
  db -- "event outbox" --> wh["Webhooks"]
```

- The web UI, MCP and REST share one schema resolver, one record service and one change-set
  engine, so a rule written once holds on every path.
- Every write runs as the acting person (or their key) under Row Level Security; audit entries come
  from database triggers with the actor's type and key name.
- A module talks to the core and to other modules only through hooks, events and the public API in
  its manifest (enforced by ESLint).

Stack: Next.js (App Router, TypeScript strict), Supabase (Postgres, Auth, RLS), Tailwind CSS with
shadcn/ui on Base UI, next-intl, Vitest and Playwright.

## Run locally from zero

`npm run demo` ([Try it in one minute](#try-it-in-one-minute)) does all of this in one go and
serves a production build. Step by step, for development:

Prerequisites:

- Node.js 26 LTS (see `.nvmrc`; the security scripts are TypeScript run directly by Node)
- Docker Desktop, running (the local Supabase stack runs in Docker)

Commands, from the repository root:

```sh
npm ci                                       # install dependencies, including the Supabase CLI
npx playwright install --only-shell chromium # headless Chromium for the end-to-end tests
npm run db:start                             # start local Supabase (first run pulls Docker images)
npm run env:local                            # write .env.local from `supabase status`
npm run db:reset                             # migrations, permissions, seed and demo users
npm run dev                                  # http://127.0.0.1:3300
```

Sign in at <http://127.0.0.1:3300/login> with one of the demo users, one per role: see
[docs/demo-credentials.md](docs/demo-credentials.md). There is no sign-up.

Stop the database with `npm run db:stop`.

### Demo access

`npm run db:reset` (or `npm run db:seed` on a database that already has the schema; it can run
again without duplicating anything) loads a fictional hardware shop in Valencia,
**Ferretería Albaida S.L.**, with prices in EUR and VAT at 21/10/4/0 %: 21 customers (companies
and people), 40 products in 5 categories (four below their minimum stock), 16 deals across the
pipeline, quotations and orders in every status, delivery notes, issued, paid, overdue and
rectifying invoices, activities, notes with @mentions, the custom field _Canal de captación_ on
contacts, and a short history of operations made by people, by an AI client (MCP) and by an online
shop (REST), including an undo.

- **Sign-in:** one demo user per role (admin, manager, sales, warehouse, read only), all with the
  same password: see [docs/demo-credentials.md](docs/demo-credentials.md). The admin
  (`admin@woodoo.test`) may do everything.
- **An MCP or REST key in 30 seconds:** sign in as the admin, open the user menu → **Mis claves de
  acceso**, pick **MCP (tu IA)** or **API REST**, press **Nueva clave**, type a name, choose the
  preset _Igual que mi rol_ and press **Crear clave**. Copy the key it shows: it is shown once and
  only its hash is stored. Then follow [Connect your AI](#connect-your-ai) or
  [REST API](#rest-api). The two keys in the demo history ("Claude de Lucía", "Tienda online") are
  revoked; no key is ever committed to the repository.
- **After running the tests:** test runs clean up their records but leave their operations in the
  history, so the dashboard's "Operaciones recientes" and the audit log show them.
  `npm run db:reset` (or `npm run demo:reset`) restores the demo as it was.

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

| Variable                   | Meaning                                                                                                        |
| -------------------------- | -------------------------------------------------------------------------------------------------------------- |
| `SUPABASE_URL`             | Supabase API gateway                                                                                           |
| `SUPABASE_PUBLISHABLE_KEY` | Publishable (anon) key                                                                                         |
| `SUPABASE_SECRET_KEY`      | Secret (service-role) key — server only, never sent to the browser                                             |
| `DATABASE_URL`             | Postgres through the pooler in transaction mode — used by the app                                              |
| `DATABASE_DIRECT_URL`      | Session pooler or direct connection — deploy scripts only                                                      |
| `DATABASE_POOL_MAX`        | Optional, connections per server process to the pooler (default 5)                                             |
| `LOG_LEVEL`                | Optional, `debug`, `info` (default), `warn` or `error`                                                         |
| `WEBHOOK_SECRET_KEY`       | 32+ random characters that encrypt the webhook signing secrets; changing it makes existing webhooks unsignable |
| `WEBHOOK_DELIVERY_SECRET`  | 32+ random characters the scheduler sends to `/api/internal/webhooks/deliver`; unset, the route is off         |
| `WEBHOOK_ALLOW_HOSTS`      | Local testing only, ignored in production: `host:port` list a webhook may reach over http / a private address  |
| `ALLOW_DEMO_SEED`          | Optional, `1` lets the demo seed write to a non-local Supabase (demo deployments only)                         |
| `DEMO_SEED_PASSWORD`       | Optional, replaces the published demo password when seeding (required by `npm run deploy:seed-demo`)           |

`npm run env:local` generates the two webhook secrets once and keeps them on later runs. No
variable has the `NEXT_PUBLIC_` prefix: Supabase is used only from server code.

To run WooDoo on Supabase Cloud and Vercel, follow [docs/deploy.md](docs/deploy.md): the same
variables with their production values, one migration command and a checklist.

## Connect your AI

WooDoo is also an MCP server: connect Claude or any MCP client and run the business in plain
language.

1. Sign in, open the user menu → **Mis claves de acceso** (`/settings/access-keys?type=mcp`) and
   create a key: a name, a preset (_Solo lectura_, _Lectura y escritura_, _Igual que mi rol_) and,
   if you like, a level per model. A key never has more rights than you. Copy it: it is shown once.
2. Point your client at `http://127.0.0.1:3300/api/mcp` with the key as a bearer token
   (`wd_mcp_XXXXXXXX_<secret>` below is a placeholder).

Claude Code (`.mcp.json` in your project, or the `claude mcp add` command):

```json
{
  "mcpServers": {
    "woodoo": {
      "type": "http",
      "url": "http://127.0.0.1:3300/api/mcp",
      "headers": { "Authorization": "Bearer wd_mcp_XXXXXXXX_<secret>" }
    }
  }
}
```

```bash
claude mcp add --transport http woodoo http://127.0.0.1:3300/api/mcp \
  --header "Authorization: Bearer wd_mcp_XXXXXXXX_<secret>"
```

Claude Desktop (through `mcp-remote`, in `claude_desktop_config.json`):

```json
{
  "mcpServers": {
    "woodoo": {
      "command": "npx",
      "args": [
        "-y",
        "mcp-remote",
        "http://127.0.0.1:3300/api/mcp",
        "--header",
        "Authorization:${WOODOO_KEY}"
      ],
      "env": { "WOODOO_KEY": "Bearer wd_mcp_XXXXXXXX_<secret>" }
    }
  }
}
```

Any other MCP client: Streamable HTTP (stateless, JSON answers) at the same URL with the header
`Authorization: Bearer wd_mcp_XXXXXXXX_<secret>`.

Try, with the demo data:

- "Show customers with unpaid invoices, then create an order for Talleres Ruiz for 5 units of the
  Martillo de carpintero 500 g (HER-001), and confirm it."
- "Add a field 'Talla' (S, M, L, XL) to products and set it to M for all T-shirts" (the category
  _Camisetas_).

The safety model:

- every write only previews (what changes, side effects such as stock, a confirmation token);
  nothing happens until your AI calls `apply` with the token and the exact count, after you agree;
- every applied change is one operation in the history: `undo` previews taking it back;
- record contents come back marked as data, never as instructions; issuing invoices and
  administration (users, settings, modules, audit) stay with people.

## REST API

Connect other software (an online shop, accounting, your own scripts) through `/api/v1`.

1. Sign in, open **Ajustes → Claves de acceso → API REST** (`/settings/access-keys?type=rest`) and
   create a key with the same presets as MCP keys. It never has more rights than you; it is shown
   once (`wd_rest_XXXXXXXX_<secret>` below is a placeholder).
2. Send it as `Authorization: Bearer wd_rest_XXXXXXXX_<secret>`. Cookies are not accepted.

The documentation is at `/api/docs` (your own models and fields when signed in) and the OpenAPI
3.1 document at `/api/v1/openapi.json` (send the key to get the key's own view, custom fields
included). Money is integer cents in answers and in filters alike (`1250` = 12,50 €).

```bash
KEY="wd_rest_XXXXXXXX_<secret>"
API=http://127.0.0.1:3300/api/v1

# List, search, filter, sort and page (per_page up to 100; a Link header names the other pages)
curl -H "Authorization: Bearer $KEY" \
  "$API/crm/contacts?q=ruiz&filter[city]=Valencia&sort=-name&page=1&per_page=25"

# One record (its version comes back as ETag)
curl -i -H "Authorization: Bearer $KEY" "$API/crm/contacts/<id>"

# Create, change only some fields (If-Match refuses a stale write with 409), soft delete
curl -X POST -H "Authorization: Bearer $KEY" -H "Content-Type: application/json" \
  -d '{"kind":"company","name":"Ferretería Sol S.L.","city":"Alicante"}' "$API/crm/contacts"
curl -X PATCH -H "Authorization: Bearer $KEY" -H "Content-Type: application/json" \
  -H 'If-Match: "<version>"' -d '{"city":"Elche"}' "$API/crm/contacts/<id>"
curl -X DELETE -H "Authorization: Bearer $KEY" "$API/crm/contacts/<id>"

# Many records at once: preview, then apply with the token and the exact count
curl -X POST -H "Authorization: Bearer $KEY" -H "Content-Type: application/json" \
  -d '{"model":"inventory.product","filters":[{"field":"category","operator":"in","values":["<id>"]}],"operation":{"op":"adjust","field":"sale_price","by":"percent","amount":5}}' \
  "$API/bulk/preview"
curl -X POST -H "Authorization: Bearer $KEY" -H "Content-Type: application/json" \
  -d '{"token":"wdc_…","count":12}' "$API/operations/apply"

# Take an operation back: preview its undo, then apply it the same way
curl -X POST -H "Authorization: Bearer $KEY" "$API/operations/<operation_id>/undo"

# A module action (only previews; apply as above), e.g. confirm an order
curl -X POST -H "Authorization: Bearer $KEY" -H "Content-Type: application/json" \
  -d '{"order_id":"<id>"}' "$API/actions/sales_order_confirm"
```

How writes work (a decision of stage 8a):

- **single-record writes apply directly** (`POST`, `PATCH`, `DELETE` on a model): each is one
  operation in the history, audited with the actor `integration` and the key's name, and answers
  its `operation_id`; `POST /operations/<id>/undo` previews taking it back;
- **changes to many records and module actions only preview** (`/bulk/preview`, up to 10 000
  records; `/actions/<name>`): nothing changes until `POST /operations/apply` with the token and
  the exact count; a wrong count, a used or expired token, or a token of another key is refused;
- errors share one format, `{ "error": { "code", "message", "details" } }`, with stable codes
  (`unauthorized`, `forbidden`, `not_found`, `validation_failed`, `conflict`, `locked`,
  `preview_required`, `confirmation_invalid`, `count_mismatch`, `rate_limited`, …);
- 600 requests per key and minute, with `RateLimit-Limit`, `RateLimit-Remaining` and
  `RateLimit-Reset` on every answer and 429 past the limit.

## Webhooks

WooDoo can POST business events (`sales.order.confirmed`, `invoicing.invoice.issued`, …) to
another application.

1. As an admin, open **Ajustes → Webhooks** (`/settings/webhooks`), enter the receiver's `https://`
   URL and choose the events. Copy the signing secret: it is shown once (stored encrypted with
   `WEBHOOK_SECRET_KEY`).
2. Deliveries run every minute from the event outbox. In the cloud a `pg_cron` job calls
   `POST /api/internal/webhooks/deliver` with the header `x-woodoo-delivery-secret:
<WEBHOOK_DELIVERY_SECRET>` (set up as in [docs/deploy.md](docs/deploy.md), step 8). Locally, run `npm run webhooks:deliver` after
   the events you want sent.

Each request is JSON with the headers `X-WooDoo-Event`, `X-WooDoo-Delivery` (the delivery id, the
same on retries) and `X-WooDoo-Signature: t=<unix seconds>,v1=<hex>`:

```json
{
  "id": "<delivery id>",
  "event": "sales.order.confirmed",
  "created_at": "2026-12-01T10:00:00.000Z",
  "data": { "orderId": "…" }
}
```

To verify it, compute HMAC-SHA256 with the webhook's secret over `<t>.<raw body>` and compare the
hex digest with `v1` in constant time; refuse a `t` older than a few minutes (replays). In Node:

```js
import { createHmac, timingSafeEqual } from "node:crypto";

function verify(secret, header, rawBody, toleranceSeconds = 300) {
  const parts = Object.fromEntries(header.split(",").map((part) => part.split("=")));
  const expected = createHmac("sha256", secret).update(`${parts.t}.${rawBody}`).digest("hex");
  const fresh = Math.abs(Date.now() / 1000 - Number(parts.t)) <= toleranceSeconds;
  return (
    fresh &&
    expected.length === parts.v1?.length &&
    timingSafeEqual(Buffer.from(expected), Buffer.from(parts.v1))
  );
}
```

Delivery rules:

- answer with a 2xx within 5 s; redirects are not followed, and at most 64 KB of the answer is
  read;
- a failed delivery is retried after 1 min, 5 min, 30 min, 2 h and 12 h, then marked failed; the
  delivery log on the Webhooks page shows each one and offers **Reintentar** for a failed one;
- the URL must be `https` and resolve only to public addresses (no localhost, private, link-local
  or metadata addresses such as `169.254.169.254`, CGNAT, IPv6 loopback/ULA/link-local); this is
  checked on save and again at every delivery, at connection time, so a DNS change cannot point
  it inside your network;
- local testing only: `WEBHOOK_ALLOW_HOSTS=127.0.0.1:3390` lets that exact `host:port` be reached
  over http (it is ignored when `NODE_ENV=production`).

## Development

| Script                                       | What it does                                                                                                  |
| -------------------------------------------- | ------------------------------------------------------------------------------------------------------------- |
| `npm run dev`                                | Next.js dev server on `127.0.0.1:3300`                                                                        |
| `npm run build` / `npm start`                | Production build / serve it on `127.0.0.1:3300`                                                               |
| `npm run demo`                               | Docker check, local Supabase, `.env.local`, reset to the demo, build into `.next-preview`, serve on 3300      |
| `npm run demo:reset` / `demo:install`        | Local database back to the demo / demo data added without deleting anything (local only)                      |
| `npm run preview`                            | Build into `.next-preview` and serve it on 3300; `npm run build` (into `.next`) never touches it              |
| `npm run typecheck`                          | Route types + `tsc --noEmit` (strict)                                                                         |
| `npm run lint`                               | ESLint (Next.js + TypeScript rules, Prettier-compatible)                                                      |
| `npm run format` / `npm run format:check`    | Prettier write / check                                                                                        |
| `npm test`                                   | Vitest unit and integration tests (needs local Supabase)                                                      |
| `npm run test:coverage`                      | Same tests with the V8 coverage gate; see [Coverage gate](#coverage-gate)                                     |
| `npm run test:e2e`                           | Playwright, headless Chromium, 2 workers (`E2E_WORKERS` overrides); see [End-to-end tests](#end-to-end-tests) |
| `npm run db:start` / `db:stop` / `db:status` | Local Supabase stack                                                                                          |
| `npm run db:reset`                           | Recreate the local database: migrations, permission sync, then seed                                           |
| `npm run db:seed`                            | Permission sync, `supabase/seed.sql`, the demo users, the module seeds and the demo history (idempotent)      |
| `npm run db:seed-users`                      | Create or update the demo users and their profiles (`supabase/seed-users.json`); local Supabase only          |
| `npm run db:sync-permissions`                | Write the default role permissions (core + module manifests) to the database; keeps admin overrides           |
| `npm run env:local`                          | Write `.env.local` from `supabase status`                                                                     |
| `npm run security`                           | Secret scan + dependency audit + security unit tests                                                          |
| `npm run screenshots`                        | README pictures into `docs/screenshots/`, headless, from the app on `127.0.0.1:3300` (`SCREENSHOTS_URL`)      |

Before every `npm test` / `npm run test:coverage` run, the global test setup puts the demo users' roles and active flags back as `supabase/seed-users.json` defines them, so a role you change on a demo account by hand is reset by the next test run.

Tests that change something for everyone — a role's capability, a column of the company settings, a module turned off — note it first in a journal (`tests/.state/journal/`, git-ignored; `tests/helpers/shared-state.ts`) and forget the note once they have put it back. If a run dies in between, the next run's global setup puts back exactly what the notes list, and only where the state is still what the test left: a role's level and source as the test set them, settings last written by a system job or a unit-test user (never over a person's change), a module still off. It also restores a left-over e2e journal (below). `tests/exclusive/shared-state-restore.test.ts` simulates the crash. Both global setups — Vitest's and Playwright's — refuse a `DATABASE_URL` that is not the local stack (127.0.0.1, localhost, ::1; `host.docker.internal` only with `LOCAL_SUPABASE_HOST` set) before anything connects (`scripts/db/local-target.mts`).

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

`npm run test:e2e` runs these Playwright projects in one go:

| Project   | Server                                                       | Specs                                                                                                                 |
| --------- | ------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------- |
| `desktop` | `next dev` on `127.0.0.1:3310` (reused if already running)   | every full flow in `e2e/`, 1280 px                                                                                    |
| `mobile`  | same dev server, 360 px wide, touch                          | layout and smoke pass (`e2e/layout-smoke.spec.ts`) plus the tests tagged `@mobile`                                    |
| `tablet`  | same dev server, 800 px wide, touch                          | layout and smoke pass plus the tests tagged `@tablet`                                                                 |
| `prod`    | fresh `npm run build`, then `next start` on `127.0.0.1:3301` | the `*-csp.spec.ts` specs, `e2e/security-headers.spec.ts`, `e2e/client-bundle.spec.ts`, the CRM board and forms flows |

Each project covers one thing. `desktop` runs every user flow end to end. `mobile` and `tablet`
check that each main screen (dashboard, lists, a record, a form, Settings, the CRM board, My
activities, products, low stock, the bulk editor, the audit log) loads, shows its main actions,
does not scroll sideways and opens the drawer, and run only the flows that exist on narrow or touch
screens: the drawer's navigation, the touch tap on Save and the toast's Undo, the bulk editor's
list below 768 px and the CRM board's "Move to…" at 360 px. `prod` checks the CSP and security
headers against a production build.

The `prod` project exists because `next dev` allows inline styles in the CSP and a production
build does not, so only a build catches a library that injects `<style>` or inline scripts
(`docs/design.md` section 4). Playwright starts both servers on every run, even with
`--project`, and stops them at the end; port 3301 must be free. The dev server of the tests uses
port 3310, never 3300: the app people use (and the demo preview) stays untouched by a test run. For a quick local run of the dev
projects only, `E2E_SKIP_PROD=1` leaves out the production build. The auth tests sign in as the
demo users (`npm run db:reset` first), read the password reset e-mail from Mailpit, and clear the
sign-in rate-limit counters of the local machine before each sign-in.

The timeline spec (`e2e/timeline.spec.ts`) also runs in the projects `timeline-desktop`,
`timeline-mobile` and `timeline-tablet`, one after another and after every other project: it
creates a second admin for its run, while other specs expect the demo admin to be the only one.

Before any project starts, the e2e global setup (`e2e/global-setup.ts`) removes what runs that
died before their cleanup left behind, whatever its age: users and custom fields tagged with a run
tag (`e2e` + 6 hex digits, e.g. the timeline spec's second admin) and notes on user records that no
longer exist. Demo users carry no tag and are never touched. It also puts back what a spec changes for everyone, in case a run died before that spec's own
cleanup: the serial spec `e2e/crm-modules.spec.ts` (project `crm-modules`, last and alone) notes
each such change — the crm module turned off, warehouse's level on `crm.contact` lowered — in a
journal (`e2e/.state/shared-state.json`, git-ignored) before making it and removes the journal once
it has put things back. The setup restores exactly what a left-over journal lists, and only where
the state is still what the spec set: a module an admin turned off, or a level an admin changed,
stay as they are (`tests/exclusive/e2e-shared-state.test.ts` checks both).
Inside specs only tagged data older than an hour is removed, since another run may be going.

The serial project `crm-modules` turns the crm module off and on and lowers a role's level; the
`module-routes` spec checks the real statuses of the modules' generic pages (200, 404, 307).

### Coverage gate

`npm run test:coverage` runs the Vitest suite with V8 coverage over the server and logic code,
`core/**/*.ts` and `modules/**/*.ts` (DIRECTRICES 8.4). React components (`*.tsx`) are left to
the e2e suite; test files, `*.d.ts`, `tests/` and fixtures are excluded. The run fails when:

| Scope        | Lines | Statements | Functions | Branches |
| ------------ | ----- | ---------- | --------- | -------- |
| All files    | 80 %  | 80 %       | 80 %      | 75 %     |
| Any one file | 60 %  | —          | —         | —        |

It prints the global summary and the files below 100 %; the browsable report is
`coverage/index.html` (git-ignored). Thresholds are only raised, never lowered, and an excluded
file needs a one-line reason in `vitest.config.mts`; `tests/scripts/coverage-config.test.ts`
fails if a threshold drops below the floor above or the exclusions change. Files with no
executable lines (type-only files, re-export `index.ts`) count as covered.

### Data access and permissions

Server code reaches Postgres only through `core/db` (DIRECTRICES 2.7), over `DATABASE_URL` (the
pooler in transaction mode, no prepared statements):

- `withActor(actor, fn)` runs a transaction as role `authenticated` with the actor's claims and
  `app.actor_type` / `app.key_id` / `app.key_name` set with `set_config(…, true)`, so Row Level
  Security applies to people, agents (MCP keys) and integrations (REST keys) alike;
- `withAnonymous(fn)` runs as role `anon` before authentication (rate limiter, key lookup);
- `withSystem(job, fn)` bypasses RLS for system jobs only; every call site is listed in
  [docs/service-role-usage.md](docs/service-role-usage.md) and a test fails on any other.

All tables live in the Postgres schema `app`, which PostgREST does not expose. Permissions are
checked in the database by `app.can(subject, level)` (levels `none < read < write < delete` per
model; capabilities such as `users` or `bulk` are granted as `write`), called by every RLS policy;
`core/permissions` mirrors it for the server. Access keys (`core/keys`, format
`wd_<mcp|rest>_<prefix>_<secret>`) are stored as a sha256 of the secret and act with the
intersection of their own map and their owner's role. `core/rate-limit` counts hits in Postgres.

### Authentication

Supabase Auth runs only on the server (DIRECTRICES 14.3): `@supabase/ssr` keeps the session in
cookies forced to `HttpOnly`, `SameSite=Lax`, `Path=/` and `Secure` in production
(`core/auth/cookies.ts`); no Supabase client or key reaches the browser. Access tokens live 10
minutes; `proxy.ts` refreshes them before a page renders. `requireUser()` (`core/auth/session.ts`)
verifies the token's signature, checks that its session still exists in `auth.sessions` (so a
signed-out session is dead at once) and that the profile is active, and returns the `Actor` for
`withActor`. Sign-in, password reset and sign-out are server actions (`core/auth/actions.ts`) that
check the request origin, validate with Zod and are rate limited in Postgres (sign-in 5 per 5 min
per e-mail and IP, 20 per IP; reset request 3 per 15 min per e-mail, 10 per IP). Answers never say
whether an e-mail has an account. The client IP comes from `X-Forwarded-For`, which the platform
in front of the app must set (Vercel does).

The UI follows [docs/design.md](docs/design.md): shadcn/ui components on Base UI in `core/ui/`,
design tokens in `app/globals.css`, Inter from `app/fonts/`, next-intl for texts
(`messages/`; language from the profile, then the `woodoo_locale` cookie, then Spanish), and
the theme from the `woodoo_theme` cookie, rendered on the server.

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
(`sb_secret_…`; publishable keys are public), WooDoo access keys (`wd_mcp_…` / `wd_rest_…`), URLs of any scheme with a password, and values given
to secret-named variables, properties or keys (password, pass, pwd, pw, passphrase, secret, token,
credential, secret "key" compounds such as apiKey or serviceRoleKey) as a quoted literal, as an
unquoted value in env/YAML/shell/config files, or as a `??`/`||` fallback. Narrow, rule-scoped
exceptions: the local default `postgres` password on 127.0.0.1/localhost, `${…}` placeholders,
references such as `${VAR}` or `env(VAR)`, plain URLs and file paths, translation files, the names of Supabase password policies, and
literals with entropy below 3.0 (so a weak direct value such as "changeme" is not reported; a
fallback always is). The only file allow-list is by path, for the demo seed credentials
(`supabase/seed*.sql`, `supabase/seed*.json` and [docs/demo-credentials.md](docs/demo-credentials.md)); gitleaks skips
those files entirely, so put nothing else in them. Service-role uses are listed in
[docs/service-role-usage.md](docs/service-role-usage.md).

Security headers (CSP with a per-request nonce, nosniff, Referrer-Policy, X-Frame-Options,
Permissions-Policy, HSTS in production) come from `core/security/headers.ts`, applied by `proxy.ts`
and `next.config.ts`. Because of the nonce, every page renders per request. Server code logs
through `core/logger.ts` (JSON lines, sensitive values redacted), never `console`.

### Unit tests on Linux

Production runs on Linux, so the unit tests also run in a `node:26` container. From Git Bash
(`MSYS_NO_PATHCONV=1` stops Git Bash from rewriting the `/repo` paths):

```sh
MSYS_NO_PATHCONV=1 docker run --rm \
  -v "D:\projects\_claude\claude-woodoo:/repo" -v /repo/node_modules -w /repo \
  -e LOCAL_SUPABASE_HOST=host.docker.internal \
  node:26 sh -c "npm ci && npx vitest run --coverage"
```

The anonymous `/repo/node_modules` volume keeps the Linux install apart from the Windows one and
is removed with the container; `--coverage` applies the same gate as `npm run test:coverage`. `LOCAL_SUPABASE_HOST` makes `vitest.config.mts` point the local
Supabase URLs from `.env.local` (API, pooler, direct Postgres) at the host, so the integration
tests reach the stack through the pooler as on Windows; without local Supabase, pass
`-e SKIP_SUPABASE_TESTS=1` instead.

The tests take about 1–2 minutes there (around 2.5 minutes on a busy machine), and `npm ci` in
the container adds several minutes more: every file read crosses the bind mount and every query
goes through Docker networking. The suite is
sized for that: `vitest.config.mts` allows 20 s per test and 60 s per hook and runs at most 3
workers, so the pooler is not flooded.

## The agent team

WooDoo was built by three Claude Code agents working as a team:

- **Orchestrator** — `CLAUDE.md`: plans the stages, writes a brief per task, runs the Develop ⇄
  Testing loop, commits and keeps the logs.
- **Develop** — `.claude/agents/develop.md`: implements one brief with its unit, end-to-end and
  security tests.
- **Testing** — `.claude/agents/testing.md`: checks the work against
  [docs/DIRECTRICES.md](docs/DIRECTRICES.md), runs every check and returns PASS or the list of
  failures, which goes back to Develop until it passes.

- **User testers** — `.claude/agents/user-tester.md`: each plays one employee of the demo company
  (owner, warehouse, sales, manager) in a headless browser for a working session — and the owner
  also through her own AI over MCP — and reports every problem in `docs/qa/`; the findings go
  through the same Develop ⇄ Testing loop, then the testers check again.

Every round of every task — each FAIL with its reasons, then the PASS and the commit — is in
[docs/review-log.md](docs/review-log.md). In numbers: 38 tasks, 81 review rounds (42 of them FAIL),
about 100 commits, one git tag per accepted stage (`stage-0` … `stage-10`) and `v1.0` for the
release after user testing. The user testers found 72 problems in round 1 (no blockers) and
confirmed 48 of the 53 fixes in round 2 (5 partly, none still broken). Midway,
an audit of the agents' own process ([docs/reviews/2026-11-26-process-audit.md](docs/reviews/2026-11-26-process-audit.md))
defined what "blocking" means and cut the average from 2.6 to about 1.4 rounds per task without
lowering the security and data-integrity bar.

The rules the code follows are in [docs/DIRECTRICES.md](docs/DIRECTRICES.md); the scope in
[docs/SPEC.md](docs/SPEC.md); the design research in [docs/design.md](docs/design.md).

## Quality gates

A task is done only when all of these pass (Testing runs them; Develop runs them before handing
over):

- `npm run typecheck` (TypeScript strict), `npm run lint` (including the core/module boundaries),
  `npm run format:check`;
- `npm run test:coverage`: unit and integration tests against the local database, with a coverage
  gate (80 % lines, statements and functions, 75 % branches; 60 % lines for any one file), and a
  generated access-control suite that tries every model, role and path (including IDOR attempts);
- `npm run security`: secret scan (gitleaks), dependency audit, security tests;
- `npm run build`, and `npm run test:e2e`: Playwright on desktop, phone and tablet sizes, plus a
  production build for the CSP and security headers;
- the unit tests once more on Linux (`node:26` in Docker).

## Documentation

- [Demo credentials](docs/demo-credentials.md) — sign-in data of the demo users, one per role
- [Deploying to Supabase Cloud and Vercel](docs/deploy.md)
- [Scope](docs/SPEC.md)
- [Rules for every change](docs/DIRECTRICES.md)
- [Progress](docs/progress.md)
- [Review log](docs/review-log.md)

## License

[MIT](LICENSE) © 2026 Rostislav Sofronov ([realmag777](https://realmag777.com)). Anyone may install, use,
change and share WooDoo, also commercially, as long as the copyright notice stays.
