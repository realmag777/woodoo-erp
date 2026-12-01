# WooDoo — Roadmap

Planned after the first release, in this order:

0. **Custom fields: link to another record** — a custom field type that points to a record of another model (picker, filters, REST/OpenAPI references, MCP). Postponed from the first release (2026-11-23).

1. **Automations** — rules "event → condition → action" (e.g. stock below minimum → task for purchasing; invoice overdue 7 days → reminder), configurable in the UI and through MCP, built on the event bus.
2. **Customer portal** — public link for a quotation (customer accepts it online → it becomes an order) and for invoices.
3. **AI import** — upload any CSV/Excel of customers or products; the AI maps columns to fields, shows a preview with errors, then imports through the bulk engine (preview, confirm, undo).
4. **Multi-currency** — prices and documents in other currencies with exchange rates.
5. **Recurring invoices and subscriptions.**
6. **Barcodes and mobile stock count.**
7. **Email sending** of quotations and invoices.
8. **Purchases module**, then **connectors** to WooCommerce and Shopify (products, stock, orders sync) built on the REST API and webhooks.
9. **Returns of delivered goods** — a return note against a validated delivery note (stock back in, the order's delivered quantities down). Until then a validated delivery note is final and cannot be undone (stage 5b).

## From user testing (rounds 1–2, `docs/qa/`)

Smaller improvements the user testers found that did not block an ordinary working day:

- Search: tolerate typos ("Martilo") and a SKU typed without its dash ("HER001").
- Warnings for a duplicate tax id (CIF/NIF) on two customers, a duplicate product name, and a payment dated in the future; the duplicate-SKU message names the other product.
- Security page: a list of a user's active sessions, with "sign out everywhere".
- Activities: a team-wide overdue view; assignees limited to users who can act on the record.
- Documents: delivery-note PDF with SKU, unit and a signature box; invoice PDF with payment method, IBAN and order reference; the legal exemption text on 0 % VAT lines; draft invoices showing the customer's tax data and a readable draft name before issue.
- Edits: field-level merge when two people save the same record (today: the second keeps their typing and reloads); faster conflict saves; history panel refreshed after a conflict.
- Stock: a recount equal to the current stock leaves a record; the stock list shows "en almacén" next to "Disponible"; moves filter with search and a tidier layout.
- Audit: the CSV with old → new values; bulk history with the operation detail in the grid; bulk undo warning that ignores later changes already undone.
- Demo: history timestamps spread over the past days instead of the moment of the reset.
- Small polish from the final review: a draft opened from "Presupuestos" keeps that menu entry highlighted; the "Deshacer" column of the stock moves list fits at 1280 without scrolling the table; stock move quantities with their unit; the "Deshacer" column without a query per row.
