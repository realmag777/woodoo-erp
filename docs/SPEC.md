# WooDoo — Scope

AI-driven ERP for small businesses. Feature set inspired by Odoo (functional reference only). Run by people through the web UI and by AI through MCP.

## Core

- **Auth**: sign in with email + password (Supabase Auth), sign out, password reset.
- **Users and roles**: Admin, Manager, Sales, Warehouse, Read-only. Permissions per model and action, extendable by modules.
- **Module manager** (Settings): list of modules with version, dependencies, enabled/disabled switch.
- **Settings**: company data (name, NIF/CIF, address, logo), default language, currency, tax rates, invoice series.
- **Audit log**: searchable list of every change, filter by user, model, actor type (human / agent / integration).
- **App shell**: sidebar menu built from module slots, top bar with search, command palette (Ctrl/Cmd+K), language switch, light/dark switch, user menu.
- **Dashboard**: widgets from modules (revenue this month, open deals, low stock, unpaid invoices).
- **Languages**: Spanish and English at launch; adding a language = adding translation files.
- **MCP**: personal access tokens page (create, set permissions, revoke), endpoint `/api/mcp`.
- **REST API** for integrations (like the WooCommerce and Shopify REST APIs): versioned `/api/v1/...`, endpoints generated from model definitions (list with filters, sorting and pagination; get; create; update; delete) plus module endpoints. API keys page (create, permissions, revoke). Outgoing webhooks: subscribe a URL to events (e.g. `sales.order.confirmed`, `invoicing.invoice.paid`), signed with HMAC. Auto-generated OpenAPI spec and a docs page at `/api/docs`.
- **One foundation for MCP and REST**: both are generated from the same model definitions, share one permission system (one key table with type `mcp` / `rest`, same permission map) and write to the same audit log.

## Module: Contactos / CRM (`crm`)

- Companies and people (a person can belong to a company). Tax ID, emails, phones, addresses, tags, notes.
- Customer card with history: deals, orders, invoices (filled by other modules through `record.contact.tabs`).
- Deals pipeline as a kanban: stages (Nuevo, Calificado, Propuesta, Ganado, Perdido) configurable; drag between stages; expected value and close date.
- Activities: tasks and reminders with due dates, assigned user; "my activities" view.

## Module: Productos e Inventario (`inventory`)

- Products and services: SKU, name, category, unit, sale price, cost, tax rate, active flag, image.
- Stock per product (one warehouse at launch; data model ready for more).
- Stock moves: in, out, adjustment, each with reason and source document; full history per product.
- Minimum stock per product; low-stock list and dashboard widget.

Depends on: — (none)

## Module: Ventas (`sales`)

- Quotation → confirmed sales order. Lines: product, quantity, price, discount, tax rate. Totals per tax rate.
- On confirm: emits `sales.order.confirmed`; inventory reserves stock through a hook.
- Delivery note (albarán) from the order: on validation, stock moves out (inventory listens to `sales.delivery.validated`), order status updates.
- Statuses: draft, sent, confirmed, partially delivered, delivered, cancelled.
- PDF of quotation and delivery note.

Depends on: `crm`, `inventory`

## Module: Facturación (`invoicing`)

- Invoice from an order or a delivery note; also manual invoices.
- Series and numbering per DIRECTRICES 9.2. Rectifying invoices.
- Statuses: draft, issued, paid, overdue (by due date), cancelled. Register payment (date, amount, method).
- PDF in the active language with company and customer tax data.
- Dashboard widget: unpaid and overdue totals.

Depends on: `sales`

## MCP showcase scenario (must work end to end)

In an MCP client: "Show customers with unpaid invoices, then create an order for Acme for 5 units of Product X."
1. The agent lists customers with unpaid invoices (read tool).
2. It previews the new order (lines, totals, stock impact) — nothing written yet.
3. After confirmation, the order is created; the audit shows actor = agent.
4. The user can undo it from history.

## Demo data

Spanish demo company with ~20 customers, ~40 products, a filled pipeline, orders in every status, issued and paid invoices. One demo user per role. The demo admin login is documented in the README for reviewers.

## Out of scope for now

Accounting (journal entries, tax filings), purchases, HR, projects, multi-company, multi-warehouse UI, payment gateways.
