# WooDoo demo

One command puts a complete, realistic company on your machine, so you can try WooDoo without
typing any data. Everything runs locally: the app on `http://127.0.0.1:3300`, the database in
Docker.

## Commands

You need **Node.js 26 (LTS)** and **Docker** (Docker Desktop on Windows and macOS), running.

```sh
npm install
npm run demo          # start everything and open the demo company (first run: a few minutes)
```

`npm run demo` checks that Docker answers, starts the local Supabase stack if needed, writes
`.env.local` if it is missing, resets the local database to the demo (migrations, the five demo
users, the data of every module and the history), builds the app into its own folder
(`.next-preview`) and serves it on <http://127.0.0.1:3300>. It prints the URL and the logins.
Stop it with Ctrl+C; running it again starts from a fresh demo.

| Command                | What it does                                                                                    |
| ---------------------- | ----------------------------------------------------------------------------------------------- |
| `npm run demo`         | Everything above: reset the data, build, serve on `127.0.0.1:3300`                              |
| `npm run demo:reset`   | Put the local database back to the initial demo state (works while the app runs)                |
| `npm run demo:install` | Add the demo company, users and history to the current local database without deleting anything |
| `npm run preview`      | Build the current code into `.next-preview` and serve it on 3300 (no data changes)              |
| `npm run db:stop`      | Stop the local Supabase stack when you are done                                                 |

The demo commands work on the **local** database only. If `SUPABASE_URL`, `DATABASE_URL` or
`DATABASE_DIRECT_URL` point anywhere else, they refuse and point you to
[docs/deploy.md](../docs/deploy.md) step 5 (`npm run deploy:seed-demo`), the deliberate way to put
the demo on a cloud project. They never wipe a cloud database.

## The demo company

**Ferretería Albaida S.L.**, a fictional hardware shop in Valencia. Prices in EUR, VAT at
21 / 10 / 4 / 0 %, all text in Spanish (switch to English from the top bar or the user menu).

| Area         | What is there                                                                                                    |
| ------------ | ---------------------------------------------------------------------------------------------------------------- |
| CRM          | 21 customers (companies and people), 16 deals across the pipeline, activities with due dates                     |
| Products     | 40 products and services in 5 categories, stock as moves, four products below their minimum stock                |
| Sales        | 15 quotations and orders in every status (draft, sent, confirmed, delivered), 6 delivery notes, one partial      |
| Invoicing    | 11 invoices: issued, paid (card, transfer), overdue, a rectifying invoice; gap-free numbers per series           |
| Custom field | _Canal de captación_ on contacts, added in Settings without code, filled in by an AI client                      |
| History      | notes with @mentions, a deal moved on the board, a bulk change by an AI (MCP) and its undo, a customer from REST |

## The five users

All share the local demo password from `supabase/seed-users.json` (also listed in
[docs/demo-credentials.md](../docs/demo-credentials.md) and printed by `npm run demo`). It is
public on purpose and only for this local demo.

| E-mail                | Name            | Role      | What they can do                                                 |
| --------------------- | --------------- | --------- | ---------------------------------------------------------------- |
| `admin@woodoo.test`   | Lucía Fernández | admin     | Everything, including users, settings, modules and the audit log |
| `manager@woodoo.test` | Javier Moreno   | manager   | Business data, audit log, custom fields, bulk edits and undo     |
| `ventas@woodoo.test`  | Carmen Ruiz     | sales     | Contacts, pipeline, quotations, orders, invoices; undo           |
| `almacen@woodoo.test` | Pablo Gómez     | warehouse | Products, stock, delivery notes, bulk edits                      |
| `lectura@woodoo.test` | Elena Navarro   | read only | Reads what the role may see, changes nothing                     |

Sign in as different people in two browsers (or a private window) to see how the screens change
per role.

## Five things to try in the first ten minutes

1. **The bulk editor** (as `almacen@` or `admin@`): **Inventario → Editor masivo de productos**.
   Edit prices right in the grid, or select the paint category and raise prices by 5 % rounded to
   .99. The preview shows exactly how many products change; apply, then undo it from the history.
2. **The pipeline** (as `ventas@`): **CRM → Embudo**. Drag a deal to the next stage; open it to
   see its timeline, add a note and @mention a colleague (they get a notification in the bell).
3. **An invoice PDF** (as `admin@`): **Facturación → Facturas**, open an issued invoice and press
   **Descargar PDF**. Or confirm an order in **Ventas → Pedidos** and invoice it.
4. **The audit log** (as `admin@` or `manager@`): **Ajustes → Registro de auditoría**. Every change
   with its author — a person, an AI agent (by its key's name) or an integration — and before →
   after values. Filter by person or actor type, export to CSV, undo an operation.
5. **Connect your AI over MCP** (as `admin@`): user menu → **Mis claves de acceso** → **Nueva
   clave**, preset _Igual que mi rol_. Point Claude (or any MCP client) at
   `http://127.0.0.1:3300/api/mcp` with the key as a bearer token (see
   [Connect your AI](../README.md#connect-your-ai)) and ask: "Which customers have overdue
   invoices?" Every write comes back as a preview first and needs your confirmation.

Made a mess? `npm run demo:reset` puts everything back, and the app keeps running.

The user menu shows which build you are on, e.g. `WooDoo · 8c81f02`.
