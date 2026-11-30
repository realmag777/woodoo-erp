# User testing — round 1 (2026-11-30)

Four `user-tester` agents (`.claude/agents/user-tester.md`, Opus 5.5, medium effort) work at the same time
in the demo company Ferretería Albaida S.L., each in its own headless browser, on the production build at
`http://127.0.0.1:3300`. Each works through the whole day's errands and reports every problem; nobody stops
at the first one. Findings go to Develop ⇄ Testing; round 2 re-checks them.

Why this round exists: Ross opened the product page, uploaded an ordinary phone photo and got a crash page
on his first try (Server Action body limit — fixed before this round). Unit and e2e tests had passed with tiny
images. These testers look for the next problems of that kind.

## Personas and errands

### Lucía Fernández — owner, admin (`admin@woodoo.test`) — `lucia`

By hand, in the web interface:

1. Morning look at the dashboard: what is pending, overdue, low on stock; open what needs attention.
2. A new salesperson starts today: create the user "Marta Soler" (sales role) with a password, check she can sign in (in a second browser context) and sees only what sales should see; sign her out.
3. Company settings: change the phone number, upload a new logo from a big phone photo, check it on an invoice PDF.
4. Add a custom field "Sector" (choice: Construcción, Hostelería, Particular, Industria) to contacts, set it on three customers, filter the contact list by it, export the list to CSV and open the CSV.
5. Audit log: find what Pablo changed this morning, look at before → after, undo one change after the preview.
6. On the phone (390×844): find the overdue invoice of Construcciones Levante and open its PDF.

Then through her own AI (MCP), as described in `user-tester.md` → "Working through your AI":

7. Create an MCP key (a sensible preset), connect, and ask the assistant: "¿Qué clientes me deben dinero y cuánto?".
8. "Prepara un presupuesto para Hotel Mar Azul: 10 cajas de tornillos y 2 escaleras de aluminio, y confírmalo." — judge each preview before `apply`.
9. "Sube un 5 % el precio de todas las brocas y redondea a ,95." — bulk preview, apply, then "deshaz lo último" and check prices are back.
10. Check in the web interface: the new order, "Operaciones recientes" and the audit log show the agent with her key; revoke the key.

### Pablo Gómez — warehouse (`almacen@woodoo.test`) — `pablo`

1. A supplier delivery arrived: create three new products that do not exist yet (realistic tools, SKU, category, sale price, cost, minimum stock), each with a phone-size photo.
2. Book the incoming stock: +50 on the three new products and on everything listed under "Stock bajo"; check the low-stock list empties as expected.
3. Bulk editor: raise the cost of a whole category by 3 %, round sale prices to ,95, preview, apply; undo one of the two operations from history.
4. Deliver: validate the pending delivery note of a confirmed order — first a partial delivery, then the rest; check stock went down and the order status follows.
5. A customer returns a damaged item: adjust stock with a reason.
6. On the phone: look up the stock of "Martillo" products and of one SKU typed with a typo.
7. Try what he should not do: open an invoice, open Settings → Users.

### Carmen Ruiz — sales (`ventas@woodoo.test`) — `carmen`

1. New customer: a company with a valid CIF, address in Valencia, phone and e-mail, plus a contact person at that company.
2. A deal for that customer in the pipeline (4.500 €); move it through two stages by drag and drop; mark another deal as lost with a reason.
3. Quotation for the new customer with four lines (one with a 10 % discount, one with IVA 10 %), send it, open the PDF and check totals per VAT rate by hand.
4. The customer accepts but wants 2 more units of one line: change it, confirm the order, check the stock reservation shown.
5. Schedule a follow-up call for tomorrow and write a note mentioning @Pablo about the delivery; check Pablo would get the mention (bell) — open his view in a second context if needed.
6. Search contacts with and without accents ("Martinez" / "Martínez") and with a typo; search from the command palette (Ctrl+K).
7. On the phone: add an activity "Llamar a …" from the customer card.
8. Cancel an old quotation that will not happen; undo by mistake and redo.

### Javier Moreno — manager (`manager@woodoo.test`) — `javier`

1. Invoice a delivered order; check every line, VAT and the customer's tax data on the PDF; issue it.
2. Record a partial bank transfer for an invoice, then the rest two days later; check states (partly paid → paid) and the dashboard figures.
3. The overdue invoice of Construcciones Levante: look at the history, write a note, plan a call.
4. A customer returned one item of an issued invoice: make a rectifying invoice for that line only; check the numbering (R series) and the totals.
5. List views: invoices filtered by state and date range, sorted by amount; contacts list with the custom field column; export both to CSV and check the numbers and accents in the file.
6. Audit log: everything Carmen did today; export to CSV.
7. Edit the same product at the same time as Pablo (two contexts, both save) and judge the message the second one gets.

## Findings

One report per persona in this folder (`lucia.md`, `pablo.md`, `carmen.md`, `javier.md`), screenshots in
`img/`, session videos in `.tmp/qa/<persona>/video/` (not committed).
