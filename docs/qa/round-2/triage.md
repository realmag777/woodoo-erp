# Round 2 — triage (Orchestrator)

Build `0df17a3`. Re-checks of the round-1 "Fix now" findings: **48 fixed, 5 partly, 0 still broken**
(Lucía 11/12, Pablo 11/11, Carmen 13/16, Javier 13/14). New findings: 37 (Lucía 12, Pablo 8, Carmen 10,
Javier 7), no blockers. Money matched hand sums to the cent everywhere (21 %, 10 %, 4 %, kg quantities, refunds,
rectifications, dashboard, CSV).

IDs: L/P/C/J + number in each round-2 report.

## Fix now — two Develop tasks

### Task D1 — invoicing, undo and the AI

| # | Finding | Decision |
|---|---|---|
| L top1, C top2 | Undo of "invoice from order" fails (web says "only part undone" while nothing was undone; MCP "batch failed"); a wrong draft invoice cannot be removed | "Eliminar borrador" on draft invoices (its creator and invoicing managers); undo of invoice-from-order works, or is not offered; the "partly undone" message only when something was undone |
| C top2 | "Crear factura" bills an order with nothing delivered in one click | Confirmation dialog that says what will be invoiced and that nothing was delivered yet |
| L top2 | Undo preview of created records shows empty tables | "Se eliminará: <title>" per created record |
| L top3 | MCP list answers give money in cents while filters take euros; an AI misreads 168,24 € as 16.824 € | One unit everywhere in MCP: say it in every money answer and tool description, and filters take the same unit as the answers |
| L top3 | `crm_activity_create` requires `assigned_to` and points to a tool that does not exist | Assigned to the key's owner by default; descriptions name only tools that exist |
| J partly, L | Audit shows payments/refunds without a reference by UUID; "Tipo de IVA (puntos básicos)" in line detail | "Pago 84,70 € · F2026-0005" / "Devolución …"; internal columns hidden |
| J | A rectifying line can be saved above what is left; the refusal at issue names nothing | Refused on the line with "Quedan 1 ud por rectificar" |
| J | Rectification reason only on the PDF | Shown on the rectifying invoice page |
| J | Order shows "Facturado 4" after 2 were credited; link to a cancelled invoice not marked | Facturado net of rectifications; invoice links show their state |
| J | CSV: postcodes lose the leading zero; duplicate column pairs in the invoice CSV | Postcodes and similar codes as text; each column once with a clear name |
| L | "A devolver 0,00 €" on every invoice; Ventas told to "haz una factura rectificativa" | Shown only when there is something to give back; wording per role |
| L | CSV file names in English; 969 KB one-page PDF (full-size logo) | Spanish file names in the Spanish UI; logo scaled down for PDFs |

### Task D2 — CRM, search, forms and the phone

| # | Finding | Decision |
|---|---|---|
| C top1 | A meeting planned from a deal starts with no contact and all deals; saved for the wrong customer without a warning | From a deal: deal and its contact preset; choosing a deal fills its contact; the server refuses a deal that does not belong to the contact |
| P01, C | Search needs the exact word order ("martillo carpintero", "martinez ana", double spaces) | Every word must match, in any order |
| P02 | Undoing a stock count is hard to find once the toast is gone | "Deshacer" on adjustment rows of the product's Stock tab and the moves list (when allowed) |
| C partly, L | "Presupuestos" opens a page titled "Pedidos"; "Nuevo registro: Pedido" | Title, new button and dialogs say "presupuesto" in that view |
| C partly | No leave warning when leaving a half-filled form through Ctrl+K | Same warning for the palette |
| L | Phone: a call activity has no link to the contact or the number and no overdue mark | Contact link, tel: button and "Vencida" on activity cards |
| L | Due-date filter rejects a date without an hour | A date alone filters the whole day |
| C | Phone date field opens a number keypad; error does not say the format; picking a day sets 00:00 | Format hint; picking a day keeps the hour or sets a sensible default (09:00) |
| C, P | Units missing for weight products (lines, PDF, confirm dialog) and on the product form | Unit after every quantity |
| C | Personas tab rows show "— —"; after saving a person you land on the person; no link back | Phone and e-mail columns; back to the company after "Nuevo" from its tab; company link on the person |
| C | "Comercial" links to a users page the sales role cannot open | No link without access |
| C | Pipeline cards cut names (Turia / Turianova look the same) | Full name in a tooltip |
| L | "español" lower case in the Users list | Capitalised everywhere |
| L | Wrong password also shows "Escribe tu contraseña" | Only the real error |
| L | "Restablecer contraseña" sends at the first click; e-mail from "Admin <admin@email.com>" mixing languages | Confirm before sending; Spanish templates and a WooDoo sender name (local config; cloud steps in docs/deploy.md) |

## Later (ROADMAP / backlog)

Legal exemption text on 0 % VAT lines (J); audit CSV with old → new values (L); a team-wide overdue activities view
(L); edit-conflict save takes ~2.5 s and the history panel refreshes only after "Recargar" (J); a recount equal to
the current stock leaves no record (P); the stock list shows only "Disponible" while a recount asks for "en almacén"
(P); duplicate-SKU message naming the other product (P); moves filter layout and search (P); bulk undo warning about
an already undone later change (L).
