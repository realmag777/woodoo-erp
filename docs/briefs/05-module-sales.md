# Task brief — Stage 5: Module Ventas (`sales`)

Depends on `crm` and `inventory` (manifest dependencies). Talks to them only through their `api.ts`, events and the model engine (1.3). SPEC "Module: Ventas"; DIRECTRICES 3.2, 3.5, 9.1, 9.3, 14.2; design.md record page with lines editor, PDF rules.


## Simplifications (Orchestrator, 2026-11-26 — these override the sections below where they conflict)

- Undo only where SPEC and the showcase need it: undo of creating/confirming an order (releases the reservation); refused when an invoice exists. A validated delivery note cannot be undone (`lockedReason`); returns go to ROADMAP.
- Sales-source stock moves (carry-over from 4a): one RLS check is enough — the actor may write **that** order/delivery row, and only `reservation`/`release`/`out` kinds. Quantity-vs-lines matching stays in server code, not SQL.
- Partial deliveries stay (SPEC status "partially delivered"); one e2e path for them.
- One shared PDF document template for quote, delivery note and (stage 6) invoice.
- Full e2e flows on desktop; mobile/tablet layout + smoke only.
- **Split into two tasks:** **5a** — models, numbering, totals/taxes, lines editor, quotation → sent → confirm → cancel with stock reservation/release (incl. the stock-impact preview), order list/record, customer tab "Pedidos", palette, events, the sales-source RLS check, permissions, seed (orders only). **5b** — delivery notes (create from order, partial, validate → out moves, order status), the shared PDF template (quotation/order + delivery note), undo rules incl. the `sales.order.locked_reason` filter, the public API for invoicing, seed deliveries. Acceptance criteria are split accordingly.

## Decisions already made

1. **Models** (custom jsonb + GIN, audited, soft delete via cancel, RLS): `sales.order` (number `P2026-0001` per year assigned at creation of the quotation — quotation and order are the same document in different statuses; customer (crm contact), dates (quotation date, valid until, confirmed at), status: draft | sent | confirmed | partially_delivered | delivered | cancelled, notes, salesperson, currency EUR from settings, totals cached (subtotal, tax per rate, total) recomputed server-side on every line change); `sales.order_line` (product (inventory api) or free text line, description, quantity numeric(12,3), unit price (money), discount % (0–100), tax rate id; line totals computed server-side); `sales.delivery` (number `A2026-0001`, order, status draft | validated | cancelled, validated at); `sales.delivery_line` (order line, quantity to deliver ≤ remaining).
2. **Totals and taxes** in `modules/sales/lib/totals.ts`: integer-cent arithmetic, per-line rounding to cents (half up), totals per tax rate (base + tax per rate, 9.1), discount applied before tax. Unit-tested thoroughly incl. rounding edge cases and 0 % / 4 % / 10 % / 21 %.
3. **Flow**: draft → sent ("Mark as sent" + PDF) → confirm → emits `sales.order.confirmed` (inventory reserves) → create delivery note from the order (remaining quantities) → validate delivery → emits `sales.delivery.validated` (inventory: out moves, release) → order status updates to partially_delivered / delivered automatically. Cancel order → `sales.order.cancelled` (inventory releases). Confirmed orders cannot change lines (only cancel); a delivered order cannot be cancelled. Every transition is one operation (record service) → Undo where 3.6 allows (undo of confirm = cancel with release; undo of a validated delivery = compensating stock moves and order status back; refused once an invoice exists — the invoicing module provides `lockedReason` through a filter `sales.order.locked_reason`).
4. **Preview of stock impact**: the change-set preview for confirm/validate includes stock side effects via the `changes.preview.side_effects` filter implemented by inventory (2.3) — "available after: 3 → −2" with a warning when negative (allowed, flagged).
5. **UI**: order list (filters status, customer, date, salesperson), record page with a **lines editor** (add product with search, quantity, price, discount, tax; live totals computed by a server action; keyboard accessible), status bar with actions; customer card tab "Pedidos" via `record.crm.contact.tabs`; deliveries list and record; palette search for orders by number/customer.
6. **PDF** of quotation/order and delivery note (`@react-pdf/renderer` or similar server-side, no browser): company data + logo + customer tax data (9.3), lines, totals per tax rate, in the active language (4.1, 4.4); values escaped (14.2); downloaded through an authenticated route handler with `Content-Disposition`. No compliance claims (9.4).
7. **Events** (`webhookEvents`): `sales.quotation.sent`, `sales.order.confirmed`, `sales.order.cancelled`, `sales.delivery.validated`. Timeline entries via `timeline.entries` ("Quotation sent", "Delivery A2026-0003 validated").
8. **Public API** for invoicing: `getOrderForInvoice(actor, id)`, `getDeliveryForInvoice(actor, id)`, `markInvoiced(…)`.
9. **Permissions**: admin/manager delete; sales write orders/deliveries; warehouse read orders, write deliveries (validate); readonly read.
10. **Seed** (minimal): 6 orders across all statuses, 3 deliveries.

## Acceptance criteria

1. Unit: totals/taxes/rounding/discounts table-driven; status machine (allowed/refused transitions); numbering per year, consecutive.
2. DB/integration: confirm reserves stock (inventory moves), validate delivers (out + release), cancel releases, undo rules (incl. refusal with an invoice via the filter — fixture), RLS + generated access suite + IDOR.
3. E2E desktop + mobile: create quotation for a CRM customer with 3 lines (one 21 %, one 10 %, one with discount) → totals per rate match → PDF downloads (non-empty, contains customer NIF) → mark sent → confirm (preview shows stock impact) → partial delivery → order "partially delivered" → second delivery → "delivered"; wrong input (quantity 0, discount 120 %) → localized errors; sales user can create, readonly cannot; `<script>` in a line description renders as text in UI and PDF.
4. All checks green (typecheck, lint, format:check, test, test:e2e dev + prod, security, build, Linux).

## Carried over from 4a review

- **Sales-source stock moves**: since 4a the DB lets `sales.order` / `sales.delivery` sources write reservation/release/out moves for a person with write on that document (`app.inventory_document_move_allowed`). Today it is inert (no `sales.*` subject). With sales in place it must check that the source document exists, that the actor may write **that** document (row, not just subject), that the move is written inside the current operation on that document, and that quantities match the document's lines — with DB tests for forged/nonexistent/foreign `source_id`.
- Undoing a sales confirmation needs write on stock moves today (core undo checks every touched subject): apply the same document rule so a sales person can undo their own confirmation.
- Use the `sales.*` payload types exported by `modules/inventory/api.ts`; do not redeclare the event names.

## Carried over from 5a review (do in 5b)

- The line guard (`supabase/migrations/20261204130000_sales_schema.sql` ~279) reads the order status without a lock: a line saved within milliseconds of a confirm can land on a confirmed order unreserved. Lock the order row (`for share` in the line guard or `for update` in confirm) — deliveries rely on lines and reservations matching.

## DIRECTRICES sections

1.1–1.9, 2.3–2.5, 3.1–3.6, 4.1–4.4, 5.1–5.5, 8, 9.1, 9.3, 9.4, 12, 14.1, 14.2.
