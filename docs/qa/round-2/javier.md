# Javier Moreno (manager) — round 2

Build: WooDoo · 0df17a3 · Errands done: 6 of 6. Session: about 20 minutes (02:47–03:07, 1 dic 2026). Video: .tmp/qa/javier-r2/video/

Money checked by hand. All of these were right to the cent: F2026-0009 (2 × 9,90 = 19,80 + 4,16 = 23,96), the partial payment (23,96 − 10,50 = 13,46 pre-filled), both rectifying invoices (−9,90 − 2,08 = −11,98 each), the refunds, F2026-0010 for the rest (84,70 + 17,79 = 102,49), F2026-0005 paid 50,00 then rectified 1 × 35,00 (−42,35), so 7,65 owed back, and the dashboard ("Pendiente de cobro" 759,88 → 773,34 → 759,88 → 675,18, plus "A devolver a clientes: 7,65 €"; "Facturado este mes" 227,80 → 192,80 after the December rectification of a November invoice). The F2026-0003 PDF with three rates was also right: 29,90 × 21 % = 6,28; 29,70 × 10 % = 2,97; exempt 45,00; total 113,85. The invoice CSV totals match the screen, and the sum of "Pendiente de cobro" is 759,88.

Note on errand 1: Pablo delivered P2026-0009 and P2026-0004 but not P2026-0013 while I was working. So I created and validated the second delivery note for P2026-0013 myself (A2026-0009), standing in for the warehouse, and then invoiced the rest.

## Re-check of round-1 findings (triage "Fix now")

| # | Finding | Result |
|---|---|---|
| J01 | Partly delivered order billed in full | **fixed**: the draft from P2026-0013 billed only the 2 delivered pliers (23,96 €). The order lines show Cantidad / Entregado / Facturado, "Crear factura" disappears while nothing is left to bill, and after the rest was delivered it billed exactly 2 pliers + 1 screwdriver (F2026-0010). |
| J02 | No "partly paid" state | **fixed**: badge "Pagada parcialmente", list filter "Pagada parcialmente" finds it, and it becomes "Pagada" after the rest. |
| J03 | Negative "Pendiente" after a rectifying invoice, refund cannot be recorded | **fixed**: the header says "A devolver al cliente 11,98 €", state "A devolver", "Registrar devolución" is pre-filled, over-refund is refused ("La devolución no puede superar lo que hay que devolver al cliente."), and there is a list filter "A devolver". A double click recorded one refund only. |
| J04 | Second partial rectification impossible | **fixed**: R2026-0002 then R2026-0003 on F2026-0009. The second draft was pre-filled with only the remaining −1, and "Rectificar" disappears once everything has been rectified. After both refunds the original reads "Anulada", Cobrado 0,00. |
| J05 | CSV does not open in Spanish Excel | **fixed**: `;` separator, decimal comma (`-9,90;-2,08;-11,98`), UTF-8 BOM, addresses on one line ("Avenida del Mediterráneo 77, 46520 Puerto de Sagunto, Valencia, España"), and every row has the same number of columns. Small leftovers are in finding 05. |
| J06 | Concurrent edit throws away my typing | **fixed**: "Carmen Ruiz ha guardado este registro mientras lo editabas. Lo que has escrito sigue en el formulario: recarga para ver la versión actual." with a "Recargar" button. After "Recargar" my notes and e-mail were still in the form and Carmen's "Población" was merged in. See finding 04 for the slow save. |
| J07 | "Martinez" finds nothing | **fixed**: "Martinez", "raco", "SAGUNTO", "ibanez", "600 000 111" and "600000111" all find the right rows (invoices and contacts). |
| J08 | History shows technical field names and raw timestamps | **fixed**: "Fecha de emisión: — → 1 dic 2026", "Emitida el: — → 1 dic 2026, 2:49", "NIF del emisor", and so on, all in Spanish. |
| J11 | Audit log hard to read, CSV technical | **partly**: notes now show their text, and the CSV has Spanish field names and local time (02:57:24 = 2:57 on screen). But a payment or refund recorded without a "Referencia" still shows a UUID as "Registro" (finding 01). |
| J14 | Customer on an invoice is not a link; "Asignada a" empty | **fixed**: the customer is a link, and a new activity from the contact has "Asignada a: Javier Moreno" and the contact filled in. (There is still no "plan an activity" action on the invoice itself, which was not in the decision.) |
| J15 | PDF "ES" vs "España" | **fixed**: "España" for both seller and customer, on screen and on the PDF. |
| J16 | No warning when leaving a half-filled form | **fixed**: a sidebar click on a half-filled activity gives "Tienes cambios sin guardar. ¿Salir de todos modos?", and on cancel the text stays. |
| J17 | Phone invoice list: dates without labels | **fixed**: "Fecha de emisión: 1 dic 2026 · Vencimiento: 31 dic 2026 · Total: 23,96 €", and no horizontal scroll at 390 px. |
| J18 | Fiscal address on one line | **fixed**: street / postcode city / province, country on separate lines. |

Summary: 13 fixed, 1 partly (J11), 0 still broken.

## Findings

### 01. Audit log: payments and refunds without a reference show a UUID
- Severity: minor
- Where: /settings/audit filtered by Javier Moreno, 1280×800
- Steps: 1. Record a payment or a refund and leave "Referencia" empty (the default). 2. Open the audit log.
- Expected: something readable, e.g. "Devolución 7,65 € · F2026-0005" or "Cobro 13,46 € · F2026-0009".
- Actual: "Registro" = "411f2478-66ed-4e2…", "11dc3571-b604-444…" (on screen and in the CSV). Payments with a reference show the reference ("Entrega a cuenta Talleres Ruiz"). Most payments are recorded without one.
- Screenshot: img/javier-01.png

### 02. The reason for a rectifying invoice is not shown on its page
- Severity: minor
- Where: /invoicing/invoices/… (R2026-0002, R2026-0003), 1280×800
- Steps: 1. "Rectificar" on F2026-0009, Motivo "Devolución de 1 alicate universal (defectuoso)". 2. Issue it and open R2026-0002.
- Expected: "Motivo de la rectificación" visible in the details, as it is on the PDF ("Notas — Motivo de la rectificación: …") and in the CSV.
- Actual: the page shows "Notas —" and no reason anywhere. To see why we rectified, I have to download the PDF.
- Screenshot: img/javier-02.png

### 03. A rectifying line can be set to more than is left; the refusal only comes at issue and does not say what is wrong
- Severity: minor
- Where: rectifying draft of F2026-0009 (second return), "Líneas" → "Editar línea", 1280×800
- Steps: 1. F2026-0009 already has R2026-0002 for 1 of 2 pliers. 2. "Rectificar" again; the draft correctly offers −1. 3. Change the quantity to −2 ("Línea guardada"). 4. "Emitir factura".
- Expected: the line editor says "Solo queda 1 sin rectificar en esta línea" when I save −2.
- Actual: −2 is saved without a word and totals show −23,96 €. Only the issue dialog refuses: "La rectificativa debe restar algo y nunca más de lo que queda sin rectificar de cada línea de la factura original." It names neither the line nor how much is left. The money is safe (it cannot be issued), but with several lines I would have to guess which one is wrong.
- Screenshot: img/javier-03.png

### 04. A save that hits a conflict takes 2.5 s; the history does not show the other person's change
- Severity: minor
- Where: /crm/contacts/… (Viveros La Huerta S.L.), two browsers (Javier, Carmen), 1280×800
- Steps: 1. Both open the contact. 2. Carmen changes "Teléfonos" (then "Población") and saves. 3. I add a note and a second e-mail and press "Guardar".
- Expected: the conflict message within a second, and Carmen's change visible in the "Historial" panel next to the form.
- Actual: the message appears after 2.55 s both times (a normal save takes 0.15 s), and pressing "Guardar" again gives the same 2.5 s wait. The history panel beside the form still shows only older entries until "Recargar". The message and keeping my typing are good. After "Recargar" I could not tell which fields were mine and which were Carmen's, but the merge was right.
- Screenshot: img/javier-04.png

### 05. CSV leftovers: postcodes lose their leading zero; duplicate columns in invoices
- Severity: minor
- Where: "Exportar CSV" on /crm/contacts and /invoicing/invoices
- Steps: 1. Export contacts and open the file in a spreadsheet. 2. Export invoices.
- Expected: postcode "03114" stays "03114", and each invoice column means something different.
- Actual: contacts: `Talleres Ruiz S.L.;…;Polígono Las Atalayas, nave 7;03114;Alicante;…`. The value is unquoted, so a spreadsheet turns it into 3114 (all Alicante 03xxx postcodes). Invoices: "Referencia" and "Número" are still identical columns, and "Emisión" and "Estado" both hold the state ("Anulada;Anulada"). The header "Emisión" for a state is confusing; the record history also uses "Emisión: Borrador → Emitida".
- Screenshot: none (files: .tmp/qa/javier-r2/contacts.csv, invoices.csv)

### 06. The order does not reflect returns: "Facturado 4" and a link to a cancelled invoice
- Severity: minor
- Where: /sales/orders/…0013 (P2026-0013), "Líneas" tab, 1280×800
- Steps: 1. Invoice 2 pliers (F2026-0009), then rectify both (R2026-0002, R2026-0003, refunded; F2026-0009 now "Anulada"). 2. Deliver and invoice the rest (F2026-0010, 2 pliers + screwdriver).
- Expected: the order shows that F2026-0009 was cancelled (e.g. "Factura F2026-0009 · Anulada"), and/or Facturado nets out the rectifications.
- Actual: header links "Factura F2026-0009" and "Factura F2026-0010" with no state, and lines say "Alicate universal 180 mm 4 / Entregado 4 / Facturado 4" although 2 of the 4 were returned and credited. To find what was really billed, I have to open each invoice.
- Screenshot: img/javier-06.png

### 07. Invoice PDF: an exempt line gives no exemption reason
- Severity: minor
- Where: PDF of F2026-0003 (Ana Martínez), line "Curso de bricolaje básico"
- Steps: 1. "Descargar PDF" on an invoice with an exempt line.
- Expected: Spanish invoices with exempt lines must name the legal ground (e.g. "Operación exenta según art. 20 Ley 37/1992 del IVA").
- Actual: only "IVA 0 %" on the line and "Base Exento 0 % 45,00 € / Cuota Exento 0 % 0,00 €" in the totals, with no reason. Otherwise the PDF meets errand 4: logo (ALBAIDA), "+34 963 00 00 00 · hola@ferreteriaalbaida.test · www.ferreteriaalbaida.test", "España" for both parties, and per-rate bases and cuotas, all correct.
- Screenshot: img/javier-07.png

## What worked well
- The whole money cycle (partial invoice → partial payment → two partial rectifications → refunds → "Anulada") now works without workarounds, and every amount and state was right.
- Pre-filled amounts everywhere (remaining to collect, remaining to refund, remaining to rectify), with clear refusals when I typed too much.
- The dashboard follows immediately, including a new "A devolver a clientes" line.
- Search without accents, by phone with or without spaces: everything I tried found the record.
- The concurrent-edit message names the colleague ("Carmen Ruiz ha guardado…") and keeps my typing; "Recargar" merges her change without losing mine.
- The audit log and record history read like Spanish prose; the CSV is in local time with Spanish column names.
- Phone: the invoice list has labelled dates, and the payment dialog fits at 390 px with large buttons.
- Speed: pages load in about 1–1.3 s, saves take about 0.15 s, PDFs about 0.35 s. A double click on "Emitir factura", "Crear factura" or "Registrar devolución" never produced duplicates.
