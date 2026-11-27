# Task brief — Stage 6: Module Facturación (`invoicing`)

Depends on `sales` (and through it `crm`, `inventory`). SPEC "Module: Facturación"; DIRECTRICES 9.1–9.4 (numbering, locked issued invoices, tax data, no compliance claims), 3.6 (no undo of issued invoices).


## Simplifications (Orchestrator, 2026-11-26 — these override the sections below where they conflict)

- Counters: `app.invoicing_series_counters` under `FOR UPDATE` (gap-free), `next_number` removed from settings. No alternatives to weigh.
- Rectifying invoice: a copy of the original with negative quantities, lines editable until issued.
- Invoice from an order: all remaining lines, one invoice per order. Invoicing from a delivery note / partial invoicing is a stub if it costs time.
- `invoicing.invoice.overdue`: status computed on read; the event is a stub (or emitted by a daily job in stage 8). Drop "emitted when first detected on read/scan".
- Keep: the 20-parallel-issue numbering test and the issued-invoice lock trigger.
- Reuse the stage-5 PDF template. Full e2e on desktop; mobile/tablet layout + smoke.
- **Split into two tasks:** **6a** — invoice + lines models, counters and gap-free numbering on issue (`invoicing_issue` capability), customer snapshot, issued-invoice lock (trigger + `lockedReason` + undo refused), invoice from an order (+ `sales.order.locked_reason`), manual invoices, PDF, events `issued`, list/record UI, the 2.6a counter carry-over. **6b** — payments (partial → paid), computed overdue, rectifying invoice (series R, negative copy), dashboard widget, customer tab "Facturas", timeline entry if cheap, seed, the e2e flow end to end.

## Decisions already made

1. **Models**: `invoicing.invoice` (series (from Settings series, 2.6), number null while draft, assigned **only on issue**, format `F2026-0001`; kind normal | rectifying (rectifies invoice id, reason, own series `R`); customer (crm contact, tax data **snapshotted** at issue: name, NIF/CIF, address — 9.3); source (order and/or delivery ids) or manual; dates (issue date, due date = issue + payment terms days); status draft | issued | paid | overdue | cancelled; totals cached as in sales); `invoicing.invoice_line` (same shape as order lines, reusing the sales totals library through `sales/api.ts`); `invoicing.payment` (invoice, date, amount (money), method: transfer | card | cash | direct debit, reference).
2. **Numbering (9.2)**: table `app.invoicing_series_counters(series, year, last_number)`; issuing takes `SELECT … FOR UPDATE` on the counter row inside the issue transaction, so numbers are strictly consecutive with **no gaps** even under concurrency (a failed issue rolls back the increment). Drafts have no number. Test with parallel issues (e.g. 20 concurrent) → numbers 1..20 without gaps or duplicates.
3. **Locking**: an issued invoice cannot be edited or deleted (DB trigger refusing updates except status/payment fields + RLS; `lockedReason` in the model adapter → UI shows read-only, record service refuses, undo refuses — 3.6, 9.2). Corrections only through a **rectifying invoice** (negative or replacing lines, references the original). "Cancel" of an issued invoice = issue a rectifying invoice for the full amount (no deletion).
4. **Status**: paid when payments ≥ total; overdue computed (issued, unpaid, due date < today) — a nightly-safe computed status at read time (no job needed). Register payment = operation (undoable while the invoice stays consistent). Undo of issuing is refused (9.2).
5. **From sales**: "Create invoice" on an order or delivery (lines from it, remaining uninvoiced quantities); sales order gets a `lockedReason` once invoiced via the `sales.order.locked_reason` filter (stage 5). Manual invoices too.
6. **PDF** in the active language with company + customer tax data (snapshot), lines, totals per tax rate, due date, payment method info; rectifying invoices show the reference and reason; **no compliance claims** (no "Verifactu", no "factura electrónica conforme…" — 9.4); authenticated download route.
7. **Dashboard widget**: unpaid and overdue totals (count + amount) and revenue this month (issued, net of rectifying). Customer card tab "Facturas".
8. **Events** (`webhookEvents`): `invoicing.invoice.issued`, `invoicing.invoice.paid`, `invoicing.invoice.overdue` (emitted when first detected on read/scan; keep simple and idempotent). Timeline entries ("Invoice F2026-0012 created" on the order and customer).
9. **Permissions**: admin/manager delete drafts; sales write drafts; **issuing requires capability `invoicing_issue`** (admin, manager); payments: manager/admin; readonly read.
10. **Seed** (minimal): 4 issued invoices (2 paid, 1 overdue, 1 unpaid), 1 draft, 1 rectifying.

## Acceptance criteria

1. Unit/DB: numbering consecutive under concurrency (no gaps/duplicates), drafts unnumbered, issued immutable (direct SQL update refused, record service refused, undo refused), rectifying invoice flow, paid/overdue computation, totals per tax rate equal to the source order's, RLS + generated access suite + IDOR.
2. E2E desktop + mobile: from a delivered order create an invoice → preview → issue (gets `F2026-000N`) → PDF (contains company and customer NIF, totals per rate, no compliance wording) → register a partial payment → status stays issued → second payment → paid; issued invoice has no edit controls and a direct POST of an edit is refused; create a rectifying invoice; dashboard widget numbers match; sales user cannot issue (no `invoicing_issue`).
3. Grep of UI/docs/PDF templates: no tax-compliance claims (9.4).
4. All checks green (typecheck, lint, format:check, test, test:e2e dev + prod, security, build, Linux).

## Carried over from 6a review (do in 6b)

- A draft created from an order lets the customer be changed in the generic form (invoice for order X billed to Y): refuse a customer different from the order's when `order_id` is set (guard or read-only field).
- Snapshot the company's tax data (name, legal name, NIF, address) on issue too, so an old invoice's PDF does not change when Settings change.

## Carried over from 2.6a

- Invoice counters: 2.6a keeps `next_number` inside `core_settings.invoice_series` (never writable by the record service; the DB guard refuses lowering it). Pick **one** source of truth for numbering: either advance `core_settings.invoice_series[].next_number` from a `withSystem` invoicing job under a row lock, or keep a separate `app.invoicing_series_counters` table and drop `next_number` from settings (migration + the counter guard and `checkCountersKept` adjusted). No two places.

## DIRECTRICES sections

1.1–1.9, 2.3–2.5, 3.1–3.6, 4.1–4.4, 5.1–5.5, 9.1–9.4, 12, 14.1, 14.2.
