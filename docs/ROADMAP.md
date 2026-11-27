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

- Invoicing: show "to refund" when a paid invoice is rectifying (negative balance); refunds and customer credit.
