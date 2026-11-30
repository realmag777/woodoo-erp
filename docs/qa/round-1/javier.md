# Javier Moreno (manager) — round 1

Build: WooDoo · 9a5f9d7 · Errands done: 7 of 7. Session: about 25 minutes (19:41–20:06). Video: .tmp/qa/javier/video/

Money checked by hand. All of these were correct to the cent: invoice lines, VAT per rate (21 %, 10 %, exempt), totals, amounts due after each payment, the rectifying invoice, the dashboard cards ("Facturado este mes" 619,90 → 639,70 → 624,75; "Pendiente de cobro" 759,88 → 699,14), the invoice PDF and the CSV figures. The findings below are about workflow, what the screens tell me and the export format, not about arithmetic.

## Findings

### 01. Invoicing a partly delivered order bills everything ordered, without a warning
- Severity: major
- Where: /sales/orders/…0013 → "Crear factura", 1280×800
- Steps: 1. Open P2026-0013 (Instalaciones Eléctricas Sagunto, status "Entregado en parte"). Its only delivery note A2026-0006 delivered 2 × "Alicate universal 180 mm". 2. Click "Crear factura".
- Expected: the draft bills what was delivered (2 pliers, 23,96 €), or at least a warning that part of the order has not been delivered. The order's "Líneas" tab should also show delivered vs ordered quantities.
- Actual: the draft bills the whole order (4 pliers + 1 cordless screwdriver, 126,45 €). Nothing on the order or the invoice says 2 pliers and the screwdriver were never shipped. I only found out by opening the delivery note. I had to edit the quantity and delete a line by hand before issuing F2026-0009.
- Screenshot: img/javier-01.png

### 02. No "partly paid" state after a partial payment
- Severity: major
- Where: /invoicing/invoices/…0008 (F2026-0005), 1280×800
- Steps: 1. On F2026-0005 (84,70 €), "Registrar cobro" 40,50 € by transfer. 2. Look at the status badge and the list.
- Expected: a status such as "Cobrada en parte", and a matching state filter in the list, so I can see which invoices are part-paid.
- Actual: the badge still says "Emitida" (only the Cobros tab shows Cobrado 40,50 € / Pendiente 44,20 €). The list's state filter offers only Borrador / Emitida / Pagada / Vencida / Anulada, so part-paid invoices cannot be found. After the second payment (44,20 €) it correctly becomes "Pagada".
- Screenshot: img/javier-02.png

### 03. Refund owed after a rectifying invoice: shown as a negative "Pendiente", with no way to settle it
- Severity: major
- Where: /invoicing/invoices/…0001 (F2026-0003) → Cobros; R2026-0002, 1280×800
- Steps: 1. F2026-0003 (Ana Martínez, 113,85 €) was already paid by card. 2. "Rectificar" → keep one hammer at −1 → issue R2026-0002 (−18,09 €). 3. Look at both invoices and at the CSV export.
- Expected: the 18,09 € we owe Ana is shown clearly as "Pendiente de devolver", and I can record the refund ("Registrar devolución").
- Actual: F2026-0003 stays "Pagada" but shows "Pendiente −18,09 €". R2026-0002 shows "Pendiente de cobro 0,00 €". Neither invoice has a button to record the refund, and the dashboard's "Pendiente de cobro" does not show it either. In the CSV, F2026-0003 has "Pendiente de cobro" = −18.09. A negative "pending" on a paid invoice is confusing, and the refund can be forgotten.
- Screenshot: img/javier-03.png

### 04. Once an invoice has been rectified, it cannot be rectified again (second return)
- Severity: major
- Where: F2026-0003 after R2026-0002, 1280×800
- Steps: 1. Rectify one line of F2026-0003 (one hammer returned). 2. Go back to F2026-0003.
- Expected: if the customer returns the second hammer next week, I can make another partial rectifying invoice for it.
- Actual: the header now shows only "Rectificada por R2026-0002" and "Descargar PDF". The "Rectificar" button is gone, so a second partial return cannot be invoiced from the original.
- Screenshot: img/javier-03.png (header)

### 05. CSV exports will not open correctly in Spanish Excel
- Severity: major
- Where: "Exportar CSV" on /invoicing/invoices and /crm/contacts
- Steps: 1. Filter invoices (Emitida + Pagada, 01/11–30/11/2026), sort by Total, export. 2. Export contacts.
- Expected: a file that opens with a double click in a Spanish spreadsheet, with columns split and amounts as numbers (`;` separator and `217,50`, or an .xlsx).
- Actual: the file is UTF-8 with BOM (so the accents are fine: "Xàtiva", "Recomendación", "Devolución"). But it uses `,` as the separator and `.` as the decimal mark (`217.50,41.55,259.05`). Spanish Excel uses `;` and `,`, so on a double click every row lands in column A, or the amounts are read wrongly. Addresses contain line breaks inside a cell (`"Paseo Marítimo 45⏎46730 Gandía⏎Valencia, España"`), so rows look broken in simple tools. Phones are exported as `'+34 600 000 104`, and the apostrophe will show as text. Invoices: "Referencia" and "Número" are identical columns, and "Emisión" and "Estado" both say "Emitida", which is hard to read. The rows and sort order themselves matched the screen (8 rows, sorted by amount, descending).
- Screenshot: none (file excerpt above; files kept at .tmp/qa/javier/invoices.csv, contacts.csv)

### 06. Editing a product at the same time as Pablo: my typed value is thrown away
- Severity: major
- Where: /inventory/products/…0003 (Cinta métrica 5 m), two browsers, 1280×800
- Steps: 1. Javier and Pablo open the same product (price 7,95 €). 2. Pablo sets the price to 8,50 and saves. 3. Javier sets 8,25 and saves.
- Expected: a clear conflict message (this works), preferably saying who changed what ("Pablo Gómez cambió Precio de venta a 8,50 €"), and my own input kept so I can compare and save again.
- Actual: the message is clear and the overwrite is prevented: "Alguien ha cambiado este registro mientras lo editabas. Recarga la página para ver los cambios y vuelve a hacer los tuyos." But my field is reset to the old 7,95 (neither my 8,25 nor Pablo's 8,50), so my input is lost and I have to remember it. The history panel next to the form still does not show Pablo's change until I reload. The same conflict appears when we change different fields (Pablo "Stock mínimo", me "Precio de venta"). The failed save also showed the spinner for more than 2.5 s.
- Screenshot: img/javier-06.png, img/javier-06b.png

### 07. Invoice search ignores accents only one way: "Martinez" finds nothing
- Severity: major
- Where: /invoicing/invoices (search box), also /crm/contacts, 1280×800
- Steps: 1. Type "Martinez" (no accent) in the invoice search.
- Expected: Ana Martínez's invoices (F2026-0003, R2026-0002).
- Actual: "Sin resultados". "martínez" works. Same with "Raco" vs "Racó", and the contact list behaves the same way. Most people type without accents. A typo ("Levnate") also finds nothing (acceptable, but worth noting).
- Screenshot: img/javier-07.png

### 08. Record history shows technical field names and raw timestamps
- Severity: minor
- Where: history panel of any issued invoice, e.g. F2026-0001, 1280×800
- Steps: 1. Open F2026-0001 and read the "Cambió campos" entry.
- Expected: Spanish labels only.
- Actual: "issued_at: — → 2026-11-30T18:39:41.40483+00:00", "number_seq: — → 1", "number_year: — → 2026", "series: — → F" appear between the properly translated lines. The issued_at date (30 nov) also contradicts the shown "Fecha de emisión 1 oct 2026" (demo data).
- Screenshot: img/javier-08.png

### 09. Draft invoices: I cannot check the customer's tax data before issuing, and draft references are cryptic
- Severity: minor
- Where: any draft invoice (#21D5858D, #00000004), 1280×800
- Steps: 1. "Crear factura" from P2026-0013. 2. Look at "Datos fiscales del cliente".
- Expected: the NIF/CIF and address that will be printed are shown (greyed or as a preview), so the manager can check them before pressing "Emitir factura". The issue confirmation dialog should show them too.
- Actual: NIF/CIF "—" and Dirección fiscal "—" until issued. This made me think the customer had no CIF, so I went and (wrongly) retyped the customer's data (see 10). Drafts are called "#21D5858D" or "#00000004", which means nothing to a person. "Borrador — Talleres Ruiz — 78,65 €" would be clearer. The audit log keeps the draft name after issuing ("Factura creada desde el pedido P2026-0013 · #21D5858D"), so the trail to F2026-0009 is hard to follow.
- Screenshot: img/javier-09.png, img/javier-01.png

### 10. The same CIF can be saved on two different customers without a warning
- Severity: minor
- Where: /crm/contacts/…0008 (Instalaciones Eléctricas Sagunto), 1280×800
- Steps: 1. In the contact form, type CIF B46123451 (already used by Construcciones Levante S.L.) and save.
- Expected: a warning: "Este NIF/CIF ya lo tiene Construcciones Levante S.L.".
- Actual: saved silently ("Guardado"). I restored the original CIF B46789012 afterwards. Positive: a wrong control digit is rejected with a helpful message, and " b-46123451 " is normalised to "B46123451".
- Screenshot: img/javier-10.png

### 11. Audit log: hard to read for a person, and the CSV is technical
- Severity: minor
- Where: /settings/audit (filtered: Carmen Ruiz, 30/11/2026) and its CSV, 1280×800
- Steps: 1. Filter by person Carmen Ruiz and today's date. 2. Export CSV.
- Expected: readable record names and Spanish column values.
- Actual: rows for notes show a UUID as "Registro" ("Nota añadida · 7e728daf-0b37-…"). Deleting an invoice line is listed with Acción "Modificado", not "Eliminado". In the CSV, "Modelo" is "core.note" for notes, the "Campos" column lists raw English column names ("assigned_to; contact_id; custom; done; due_at…"), and times are UTC ("2026-11-30T18:55:34Z") while the screen shows 19:55, so they are one hour off from what I saw. The filter by person "Carmen Ruiz" also includes her API key "Tienda online (de Carmen Ruiz)". That is probably right, but it is not obvious. Filtering itself worked: 25 entries, matching the screen.
- Screenshot: img/javier-11.png

### 12. Demo data: the audit log says I did things at reset time that I never did
- Severity: minor
- Where: dashboard "Operaciones recientes" and /settings/audit filtered by Javier Moreno
- Steps: 1. Sign in right after the reset; look at "Operaciones recientes".
- Expected: seed data attributed to "Sistema", or dated in the past.
- Actual: "Deshacer (7 registros) — Javier Moreno — 30 nov 2026, 19:39" (undo of 7 paint products) and a "Nota añadida" by me at 19:39, before I had even signed in. The same happens for Carmen ("Registro actualizado … Herrajes para cocinas a medida", 19:39). For a manager who trusts the audit log, this is alarming in a demo.
- Screenshot: img/javier-12.png

### 13. A payment dated in the future is accepted without a question
- Severity: minor
- Where: "Registrar cobro" dialog, F2026-0005
- Steps: 1. Record the second payment with Fecha 02/12/2026 (today is 30/11/2026).
- Expected: at least a soft warning ("La fecha es posterior a hoy").
- Actual: accepted silently; the invoice becomes "Pagada" today with a payment dated 2 dic. Over-payment is correctly refused ("El cobro no puede superar lo pendiente de la factura."), and the amount is pre-filled with the remaining 44,20.
- Screenshot: img/javier-13.png

### 14. From an overdue invoice I cannot reach the customer or plan the follow-up call
- Severity: minor
- Where: /invoicing/invoices/…0005 (F2026-0001, Construcciones Levante), 1280×800
- Steps: 1. Open the overdue invoice. 2. Try to plan a "Llamada" about it.
- Expected: the customer name is a link, and there is a "Planificar actividad" action on the invoice.
- Actual: the customer name is plain text, and there is no activity action on the invoice. I had to search the contact, open "Actividades" → "Nuevo". In the new activity, "Asignada a" (required) is empty instead of defaulting to me. Writing the note with @mention on the invoice worked well (suggestion list, saved, editable for 15 minutes).
- Screenshot: img/javier-14.png

### 15. Invoice PDF: no payment details and small inconsistencies
- Severity: minor
- Where: PDF of F2026-0009 and R2026-0002
- Steps: 1. "Descargar PDF" on an issued invoice.
- Expected: how to pay (forma de pago, IBAN for transfers), the order reference, and the same country format for seller and customer.
- Actual: no payment method or IBAN, and no order number (P2026-0013). Seller address ends "Valencia, ES" while the customer's ends "Valencia, España". The content is otherwise right: issuer and customer NIF, bases and cuotas per rate, total, due date. The rectifying PDF shows "Rectifica: F2026-0003" and the reason.
- Screenshot: none (PDF text checked: .tmp/qa/javier/f9.pdf, r2.pdf)

### 16. Leaving a form with unsaved changes gives no warning
- Severity: minor
- Where: product form, 1280×800
- Steps: 1. Change "Precio de venta" to 9,10. 2. Click "Pedidos" in the sidebar.
- Expected: "Tienes cambios sin guardar. ¿Salir?"
- Actual: navigates away; the change is silently lost.
- Screenshot: none

### 17. Phone: invoice list shows two dates without labels
- Severity: minor
- Where: /invoicing/invoices, 390×844
- Steps: 1. Open the invoice list on the phone.
- Expected: "Emitida 30 nov · Vence 30 dic", or similar.
- Actual: "Instalaciones Eléctricas Sagunto S.L. 30 nov 2026 30 dic 2026 Emitida 23,96 €", so you cannot tell which date is which. Otherwise the phone layout is good (no horizontal scroll; invoice lines become readable cards).
- Screenshot: img/javier-17.png

### 18. Fiscal address printed as one run-on line on screen
- Severity: minor
- Where: invoice "Datos fiscales del cliente", e.g. F2026-0009 / F2026-0001
- Actual: "Avenida del Mediterráneo 77 46520 Puerto de Sagunto Valencia, España" and "Calle de Colón 12 46004 Valencia Valencia, España", with no commas or line breaks (the PDF uses line breaks correctly).
- Screenshot: img/javier-14.png

## What worked well
- Issuing is safe: the confirmation shows customer and total, and explains it cannot be changed afterwards. A double click on "Emitir factura" produced exactly one number (F2026-0009, no gap after F2026-0008). R series numbering continued correctly (R2026-0002).
- Line editing on drafts is pleasant: comma prices ("9,90", "40,5") are accepted, totals per VAT rate update immediately, and deleting a line asks first and offers "Deshacer".
- The rectifying invoice flow (reason required, all lines pre-filled as negatives, link both ways "Rectifica / Rectificada por") is clear, and the reason is printed on the PDF.
- Payments: pre-filled remaining amount, over-payment refused with a clear message, status goes to "Pagada" at the right moment, and the dashboard updates straight away with correct figures.
- The dashboard "Ver vencidas" link lands on the right filtered list; filters, date ranges and sort are reflected in the URL (bookmarkable); exports respect the active filters.
- The CIF/NIF validation message is excellent (it explains the control digit and gives an example).
- Conflict detection exists and its wording is clear (see 06 for what is missing).
- Pages load in about 0.5–1.3 s and saves take well under 1 s. Nothing crashed all day.
