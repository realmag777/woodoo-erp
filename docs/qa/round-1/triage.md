# Round 1 — triage (Orchestrator)

Build `9a5f9d7`. 73 findings: Lucía 21, Pablo 16, Carmen 17, Javier 18, Ross 1. No blockers. Money arithmetic
on screen, PDFs and CSV matched hand sums everywhere except the 1-cent VAT rounding (L-IVA). Permissions for the
warehouse role are right.

Rule used: "would a real user hit this within a month?" — then the simplest product answer. IDs: L = Lucía,
P = Pablo, C = Carmen, J = Javier, R = Ross (numbers as in each report).

## Fix now — three Develop tasks, one after another

### Task A — money and documents

| # | Finding | Decision |
|---|---|---|
| J01 | "Crear factura" on a partly delivered order bills everything ordered | Invoice what was delivered and not yet invoiced; order lines show delivered / invoiced quantities |
| L (VAT) | VAT 1 cent off (sum of per-line rounded taxes) | VAT per rate = base of that rate × rate, rounded once (on screen, PDF, MCP, REST) |
| J02 | No "partly paid" state, cannot filter | State "Pagada parcialmente" + list filter |
| J03, L | Paid invoice shows "Pendiente −18,09 €" after a rectifying invoice; refund cannot be recorded | Show "A devolver al cliente 18,09 €"; record the refund as a payment out on it; states follow |
| J04 | Second partial rectification impossible | Allow more rectifications up to what is still not rectified |
| C02 | A confirmed order's customer (and header fields of cancelled ones) can be changed | Header read-only once confirmed / cancelled (same as lines) |
| L | Sales role can create invoices and rectifying invoices | Rectifying and issuing: manager/admin only; sales keeps invoice drafts |
| L01 | Uploaded logo never appears on PDFs | Logo on every PDF (quotation, order, delivery note, invoice) |
| L (MCP) | Draft invoices count as amount due ("who owes me" 838,83 € instead of 699,14 €) | Drafts are not owed: amount due 0 until issued, everywhere |
| L (MCP) | Invoice state values undocumented; wrong filter value → generic error | Enum values in the tool schema; the error names the field and the allowed values |
| L | Company settings have no phone | Company phone, e-mail, website; shown on PDFs |
| C17, J15 | PDF "ES" vs "España" | One form ("España") |
| J18 | Fiscal address runs together on one line | Formatted address (street, postcode city, province, country) |

### Task B — finding things and understanding history

| # | Finding | Decision |
|---|---|---|
| C01, J07 | Search ignores names typed without accents (lists, Ctrl+K); phones not found | Accent- and case-insensitive search; phone digits searchable |
| C03, J08, J11, L (undo) | History / audit / undo preview show UUIDs, raw field names, ISO dates, "— → —" | Labels for fields, names for related records, formatted dates and money, real before → after in undo previews |
| C04 | Changes of order lines after "sent" leave no entry in the order's history | The order's timeline shows its lines' changes |
| C09, P | "sales.order" / "sales.delivery" on stock moves | "Pedido P2026-0016" / "Albarán A2026-0008" as links |
| J05, L | CSV opens badly in Spanish Excel (comma separator, dot decimals, line breaks in cells) | Spanish UI: `;` separator and decimal comma; no line breaks inside cells; keep the formula-injection guard |
| C13 | "4500,00 €" next to "12.400,00 €" | Always group thousands |
| R01 | "español" in lower case in the language menu | Capitalised language names ("Español") |
| L (MCP) | "+5 %" then "round to ,95" look identical in history; undo-last undid half | Each operation's summary says what it did ("Precio +5 %", "Precio redondeado a ,95") |
| Testing (task A) | REST answers 500 when a database guard refuses a write (e.g. PATCH a locked order); MCP says only "the batch failed" | The guard's reason as a 409/422 JSON error (REST) and a clear refusal (MCP) |
| Testing (task A) | Issued invoice page still shows "Valencia, ES" | "España" as on the PDFs |

### Task C — everyday forms, warehouse and the phone

| # | Finding | Decision |
|---|---|---|
| P01 | Stock of a product counted in "ud" accepts 1,5; hint suggests decimals | Whole numbers for "ud"; hint follows the unit |
| P02 | Duplicate SKU: unclear error and the whole form is wiped | Keep everything typed; error on the field ("Este SKU ya existe") — for every unique field |
| P03 | Chosen photo lost when pressing "Guardar" instead of "Subir imagen" | Upload as soon as a photo is chosen (no second button) |
| P04 | Phone product list shows a bare "22" | "22 ud" with a label |
| P | "Ajustar stock" starts in "Nueva cantidad (recuento)"; receipts show as "Ajuste" | Default "Entrada / salida (±)"; a received delivery reads "Entrada" |
| P | New products start inactive; "Ninguno" for category / VAT | Active by default; VAT general by default; "Ninguna" |
| P | Draft delivery note's "Pedido" looks editable, save refused | Read-only |
| P | Double click on "Validar" opens and closes the dialog | Ignore the second click |
| J06 | Concurrent edit: the conflict message resets what I typed | Keep my typed values in the form, say someone else saved meanwhile, offer reload |
| C05 | Phone: date picker cut off, hour field broken | Fit at 390 px; hour field works |
| C06 | Company card does not list its people | "Personas" section on the company |
| C07 | Stages in alphabetical order; new deal has no stage | Pipeline order; first stage by default |
| C08 | Activity "Oportunidad" lists every customer's deals | Only the chosen contact's deals |
| C10 | "Ganado / Perdido" cut off on the board at 1280 | Fit at 1280 |
| C11 | No "Presupuestos" in the menu | Menu entry = orders list filtered to quotations |
| C12 | Empresa / customer pickers cannot be searched | Searchable relation pickers |
| C14, J16 | No warning when leaving a half-filled form | Browser "leave page?" warning while a form has unsaved changes |
| C16 | Phone number cannot be tapped to call | `tel:` / `mailto:` links |
| J14 | Customer on an invoice is not a link; new activity "Asignada a" empty | Link; assigned to me by default |
| J17 | Phone invoice list: two dates without labels | Labels |
| L | Choice field: option value not filled from the text | Value generated from the text, editable |
| P | Phone search palette shows keyboard hints | Hidden on touch |
| Testing (task B) | Stock moves list lost its filter by document type (source) | Filter back, with readable values ("Pedido", "Albarán", "Ajuste") |
| Testing (task B) | Order timeline shows line entries raw if a role cannot read order lines | Leave out child entries the user cannot read |

## Later (ROADMAP / backlog)

Typo-tolerant search and SKU without the dash (C01/P); a list of active sessions per user (L); duplicate CIF and
duplicate product name warnings (J10, P); a warning for a payment dated in the future (J13); assignees limited to
users who can act (C15); bulk history with the operation detail in the grid's history (P); delivery-note PDF with
SKU, unit and a signature box (P); field-level merge for concurrent edits (J06); invoice drafts showing the
customer's tax data before issue and a readable draft name (J09); PDF with payment method, IBAN and order
reference (J15); demo history timestamps spread over the past days (J12).

## Not a bug / by design

- L: "changes I did not make under my name at 19:43" (language → English, a portrait as logo) — Ross was signed in
  as the admin at that time testing the language menu and the image upload.
- P: sidebar links do nothing while the bulk editor has unapplied edits — Ross's design (disabled with tooltip;
  Apply / Discard is the way out). Back shows the dialog.
- J05: phones exported as `'+34…` — the formula-injection guard (a leading `+` is a formula in spreadsheets); kept.
- L: rounding "to ,95" goes up to the next ,95 (2,90 +5 % → 3,05 → 3,95) — standard retail rounding; the preview
  shows both steps once the summaries are distinct (Task B).

Added to task C from task B review: after confirming an order the sales role is offered "Deshacer" but the undo
preview says "No tienes permiso" (offer undo only when the user may undo it); the order-confirmation undo preview
shows "Tipo de documento de origen: sales.order", "Documento de origen: —" and "Se restaurarán 2 registros" for a
compensating move (use the readable source and the "se añadirá" wording).
