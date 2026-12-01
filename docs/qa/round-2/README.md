# User testing — round 2

The same four `user-tester` agents return after the round-1 fixes (tasks A, B and C in
`docs/qa/round-1/triage.md`, Testing PASS each). Same build for everyone, shown in the user menu; the database is
reset to the clean demo before they start.

Each tester:

1. **Re-checks every finding of their own round-1 report** that the triage put under "Fix now" (tasks A, B, C) and
   marks it `fixed` / `still broken` / `partly`, with a screenshot when not fixed. Findings under "Later" or "Not a
   bug" are not re-checked.
2. **Works a second day** with the new errands below — different from round 1, so the fixes are also tried in
   situations nobody wrote them for.
3. Reports in `docs/qa/round-2/<persona>.md` (format in `.claude/agents/user-tester.md`), screenshots in `img/`.

## New errands

### Lucía — owner (`admin@woodoo.test`)

1. Morning: the dashboard figures — check "Pendiente de cobro" against the invoice list (drafts must not count).
2. Marta Soler (round 1) leaves the company: deactivate her; check she can no longer sign in and that her past work
   still shows her name in the history.
3. Through her AI (MCP): "¿Qué presupuestos siguen abiertos y de qué clientes?", then "Factura el pedido de Hotel Mar
   Azul que está entregado" (the AI may only prepare a draft; issuing stays with people) — judge every preview.
4. Through her AI: a customer typed without accents ("Ana Martinez") — does the AI find her?
5. Audit log: export last week to CSV, open it as a Spanish spreadsheet would (`;`, decimal comma) and check that a
   person can read every row.
6. On the phone: approve nothing, just find today's overdue activities and call one customer from the card.

### Pablo — warehouse (`almacen@woodoo.test`)

1. A delivery of 24 units of an existing product and 3,5 kg… of something sold by weight, if any (otherwise note
   that the catalogue has none) — check whole-number rules per unit.
2. Create a product whose SKU already exists, on purpose; then fix the SKU without retyping the rest.
3. Add a phone photo to two products that have none — choose the file and nothing else.
4. Count the stock of three products (recount) and undo one count; read the undo preview before applying.
5. Deliver an order in two parts; check the stock move list filtered by "Tipo de origen" = Albarán.
6. On the phone: look up stock of three products by name without accents and by SKU.

### Carmen — sales (`ventas@woodoo.test`)

1. A new customer with a person at that company — from the company's "Personas" tab.
2. A quotation for a customer picked by typing part of the name without accents; lines with products picked the
   same way; check per-rate VAT on screen and PDF by hand.
3. Send it, then the customer wants a change: change quantities, check the order's history shows the line change.
4. Confirm the order; try to change its customer (must not be possible, with a reason shown).
5. Plan a meeting from the deal; the deal list in the activity must only show that customer's deals.
6. Leave a half-filled form by clicking a menu link — the warning must appear.
7. On the phone: create an activity with a date and an hour.

### Javier — manager (`manager@woodoo.test`)

1. Invoice an order that is delivered in part (only what was delivered), then the rest after Pablo delivers it.
2. A partial payment ("Pagada parcialmente" in the list filter), then the rest.
3. A paid invoice with one returned item: rectifying invoice, then record the refund; then a second returned item —
   check the totals never exceed the original and the refund settles to "Anulada" or the right state.
4. The PDF of an invoice: logo, company phone/e-mail/web, "España", per-rate VAT.
5. Export invoices and contacts to CSV and open them as a Spanish spreadsheet would.
6. Edit the same contact as Carmen at the same time (two contexts); judge the message and whether his typing is kept.
