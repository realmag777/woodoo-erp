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
- **MCP**: access keys page for MCP (create, set permissions, revoke; each key belongs to a user and never has more rights than that user), endpoint `/api/mcp`.
- **REST API** for integrations (like the WooCommerce and Shopify REST APIs): versioned `/api/v1/...`, endpoints generated from model definitions (list with filters, sorting and pagination; get; create; update; delete) plus module endpoints. API keys page (create, permissions, revoke; same rules as MCP keys). Outgoing webhooks: subscribe a URL to events (e.g. `sales.order.confirmed`, `invoicing.invoice.paid`), signed with HMAC. Auto-generated OpenAPI spec and a docs page at `/api/docs`.
- **One foundation for MCP and REST**: both are generated from the same model definitions, share one permission system (one key table with type `mcp` / `rest`, same permission map, effective rights = key map ∩ owner's role) and write to the same audit log and operation history.

### Custom fields without code

The business owner, or their AI through MCP, can add fields to any model at runtime, without code and without a deploy.

- Field types: text, long text, number, money, date, yes/no, single choice, multiple choice. (Link to another record: see `docs/ROADMAP.md`.)
- Per field: label (in every enabled language), required yes/no, default value, help text, visible in list yes/no, searchable yes/no, position in the form.
- A new field appears automatically everywhere the model appears: form, list (if enabled), filters, CSV export, REST API, MCP tools, OpenAPI spec.
- Settings page "Custom fields": per model, add / edit / reorder / archive fields. Archiving hides a field but keeps its data; hard delete only by Admin, with a confirmation that shows how many records hold a value.
- MCP tools: `custom_fields_list`, `custom_fields_create`, `custom_fields_update`, `custom_fields_archive` — writes only preview and are committed with `apply` (DIRECTRICES 6.3), like every other write.
- Storage: field definitions in a metadata table; values in a `custom` JSONB column on each model table, with one GIN index per table (no per-field indexes).
- Showcase: in an MCP client, "Add a field 'Talla' (S, M, L, XL) to products and set it to M for all T-shirts" — preview, confirm, field appears in the UI immediately.

### Record timeline

Every record page (contact, deal, product, order, delivery note, invoice) has a timeline panel:

- Automatic entries from the audit log: created, field changed (old → new), status changed, document created from it (e.g. "Invoice F2026-0012 created"), with actor (person, agent or integration) and time.
- Notes written by users, with @mentions of other users; a mention creates a notification for that user.
- Filter the timeline: all / notes only / changes only.
- Modules add their own entries through the `timeline.entries` filter (e.g. Sales adds "Quotation sent").
- Notifications bell in the top bar: mentions. (Activities assigned to me stay in CRM's "my activities" view.)

## Module: Contactos / CRM (`crm`)

- Companies and people (a person can belong to a company). Tax ID, emails, phones, addresses, tags, notes.
- Customer card with history: deals, orders, invoices (filled by other modules through `record.contact.tabs`).
- Deals pipeline as a kanban: stages (Nuevo, Calificado, Propuesta, Ganado, Perdido) configurable; drag between stages; expected value and close date.
- Activities: tasks and reminders with due dates, assigned user; "my activities" view.

Events (`webhookEvents`): `crm.contact.created`, `crm.deal.stage_changed`, `crm.deal.won`.

## Module: Productos e Inventario (`inventory`)

- Products and services: SKU, name, category, unit, sale price, cost, tax rate, active flag, image.
- Stock per product (one warehouse at launch; data model ready for more).
- Stock moves: in, out, adjustment, each with reason and source document; full history per product.
- Minimum stock per product; low-stock list and dashboard widget.

Events (`webhookEvents`): `inventory.stock.moved`, `inventory.stock.low`.

### Bulk editor with preview and rollback

A spreadsheet-style editor for products — a key part of the demo. It is the first UI on the core bulk engine (DIRECTRICES 13.1), and the grid component is reusable for any model later.

- Grid with inline editing in cells, limited to 8 editable columns: sale price, cost, tax rate, category, minimum stock, active flag, plus up to 2 custom fields chosen by the user. Cell edits are collected as pending changes and go through the same preview → confirm → apply as bulk operations.
- Select rows by filter or by hand; bulk operations: set value, increase/decrease by amount or percent, round prices (e.g. to .99), copy one field to another, find and replace in text.
- Before applying: preview with before → after for every affected record and the exact count; apply requires confirmation of that count.
- History: every bulk operation saved with all before-values (operation history, DIRECTRICES 3.6); "Undo" restores them for all its records at any time later (overwrites later changes — show this warning).
- Same engine available through MCP (`bulk_preview`, then the common `apply` and `undo` tools) and REST.
- Audit: one entry per operation plus per-record changes, actor human / agent / integration.

Depends on: — (none)

## Module: Ventas (`sales`)

- Quotation → confirmed sales order. Lines: product, quantity, price, discount, tax rate. Totals per tax rate.
- On confirm: emits `sales.order.confirmed`; inventory reserves stock through a hook.
- Delivery note (albarán) from the order: on validation, stock moves out (inventory listens to `sales.delivery.validated`), order status updates.
- Statuses: draft, sent, confirmed, partially delivered, delivered, cancelled.
- PDF of quotation and delivery note.

Events (`webhookEvents`): `sales.quotation.sent`, `sales.order.confirmed`, `sales.order.cancelled`, `sales.delivery.validated`.

Depends on: `crm`, `inventory`

## Module: Facturación (`invoicing`)

- Invoice from an order or a delivery note; also manual invoices.
- Series and numbering per DIRECTRICES 9.2. Rectifying invoices.
- Statuses: draft, issued, paid, overdue (by due date), cancelled. Register payment (date, amount, method).
- PDF in the active language with company and customer tax data.
- Dashboard widget: unpaid and overdue totals.

Events (`webhookEvents`): `invoicing.invoice.issued`, `invoicing.invoice.paid`, `invoicing.invoice.overdue`.

Depends on: `sales`

## MCP showcase scenario (must work end to end)

In an MCP client: "Show customers with unpaid invoices, then create an order for Acme for 5 units of Product X."
1. The agent lists customers with unpaid invoices (read tool).
2. It previews the new order (lines, totals, stock impact) — nothing written yet.
3. After confirmation, the order is created; the audit shows actor = agent.
4. The user can undo it from history: the order is cancelled and its stock reservation released (DIRECTRICES 3.6). Undo is refused once an invoice has been issued from the order.

## Demo data

Spanish demo company with ~20 customers, ~40 products, a filled pipeline, orders in every status, issued and paid invoices. One demo user per role. The demo admin login is documented in the README for reviewers.

## Out of scope for now

Accounting (journal entries, tax filings), purchases, HR, projects, multi-company, multi-warehouse UI, payment gateways.
