# Lucía Fernández (owner, admin) — round 1

Build: WooDoo · 9a5f9d7 · Errands done: 9 of 10 fully, 1 partly (errand 3: there is no phone field to change). Session: about 25 minutes (19:41–20:05). Video: .tmp/qa/lucia/video/

Errand notes:
- 2: Marta Soler (`marta.soler@albaida.test`, Ventas) created, signed in in a second context, checked, signed out.
- 4: custom field "Sector" created, set on 4 contacts, filtered, exported.
- 5: undid Pablo's rename of product HER-011 after the preview. Afterwards I renamed it back by hand, because an undo cannot itself be undone (finding 20).
- 8: the catalogue has no ladders. The AI created "Escalera de aluminio 5 peldaños" (HER-013), then quote P2026-0018 for Hotel Mar Azul, and confirmed it.
- 9: the catalogue has no "brocas". I used the category "Pintura y droguería" instead: +5 %, round to ,95, then undo of both operations. Prices are back as they were.
- 10: key "Claude - portátil de Lucía" (Lectura y escritura + Cambios masivos) was revoked at the end.

## Findings

### 01. Logo uploaded in Settings does not appear on any PDF
- Severity: major
- Where: /settings/company → invoice/order PDFs, 1280×800
- Steps: 1. Ajustes → Empresa → Elegir archivo → a 5.8 MB, 4032×3024 phone JPEG → Subir logotipo ("Logotipo guardado", preview shown). 2. Open F2026-0001 → Descargar PDF. 3. Same for F2026-0008 and the orders P2026-0016 and P2026-0018.
- Expected: the page says "Aparece en los documentos", so the logo should be at the top of invoices and orders.
- Actual: none of the 4 PDFs has a logo. They are plain text (3.6–4.5 KB) with the company name only. Upload of the big photo itself worked fine.
- Screenshot: img/lucia-05.png (logo saved). PDFs kept in .tmp/qa/lucia/*.pdf

### 02. Company phone number cannot be changed: there is no phone field
- Severity: major
- Where: /settings/company, 1280×800
- Steps: 1. Ajustes → Empresa. 2. Look for Teléfono / Correo / Web.
- Expected: company phone (and e-mail) fields that print on quotes and invoices. My customers need a number to call.
- Actual: the only fields are Nombre comercial, Razón social, NIF/CIF, address, País and Moneda. The documents carry no phone or e-mail of the shop either.
- Screenshot: img/lucia-04.png

### 03. VAT amount on documents does not match base × rate (1 cent off)
- Severity: major
- Where: order P2026-0018 (/sales/orders/…), its PDF, and the MCP `sales_quotation_create` preview; 1280×800
- Steps: 1. Quote 10 × Tornillos para madera 4x40 (6,75 €) + 2 × Escalera de aluminio (79,90 €), all IVA 21 %. 2. Look at the totals on the screen and on the PDF.
- Expected: "Base IVA general 21 % 227,30 €", "Cuota IVA general 21 % 47,73 €" (227,30 × 0,21 = 47,733), total 275,03 €.
- Actual: "Cuota IVA general 21 % 47,74 €", total 275,04 €. The tax seems to be the sum of per-line rounded taxes (14,18 + 33,56). When I check a document by hand, the cuota printed next to its own base is wrong. A gestor will query this on invoices.
- Screenshot: img/lucia-11.png

### 04. Paid invoice shows "Pendiente de cobro −18,09 €" after a rectifying invoice
- Severity: major
- Where: /invoicing/invoices/… F2026-0003 (Ana Martínez), 1280×800; same in MCP (`amount_due: -1809`)
- Steps: 1. Javier made the rectifying invoice R2026-0002 (−18,09 €) for the already paid F2026-0003. 2. Open F2026-0003.
- Expected: a clear statement that we owe the customer 18,09 € (refund / credit), or the credit shown on the rectifying invoice.
- Actual: badge "Pagada", "Rectificada por R2026-0002", "Vence el 10 dic 2026" in the header, and "Pendiente de cobro −18,09 €". A negative "pending to collect" is confusing, and nothing says who has to pay whom. R2026-0002 itself shows 0,00 € due.
- Screenshot: img/lucia-10.png

### 05. Sales role can create invoices and rectifying invoices, and sees company revenue
- Severity: major (please confirm that this is intended)
- Where: /invoicing/invoices as Marta Soler (Ventas), 1280×800
- Steps: 1. Sign in as Marta. 2. Facturas → "Nuevo" opens a new invoice form with Guardar. 3. Open the issued F2026-0001: the "Rectificar" button opens "¿Rectificar la factura F2026-0001?" with "Crear rectificativa" (I cancelled). 4. Panel shows "Facturado este mes" and "Pendiente de cobro".
- Expected: as the owner, I would expect a new salesperson to see her customers' invoices but not to create invoices or credit notes. That should be Javier (Gerencia) or me.
- Actual: both actions are offered to the Ventas role. Users, Empresa, Auditoría and Editor masivo are correctly closed for her ("No tienes acceso a esto").
- Screenshot: img/lucia-03.png

### 06. Changes recorded under my name that I did not make (language switched to English, portrait photo uploaded as logo)
- Severity: major (needs an explanation)
- Where: /settings/audit, /settings/users/… (Lucía), 1280×800
- Steps: 1. While I was creating Marta (19:43), the next page I opened was suddenly in English. 2. My user record shows "Language: español → English" by "Lucía Fernández" at 19:43. The audit log shows "Own profile updated" and "Company settings — Logo — → Logo uploaded" by "Lucía Fernández" at 19:43. The logo was a man's portrait photo.
- Expected: I only clicked in the Users dialog. If another session (another device, a test, a colleague) uses my account, I'd like to see where a change came from, or a list of my active sessions.
- Actual: both changes are attributed to me as "Persona", with no hint of the session or device. I switched the language back with the top-bar button. My own logo upload later replaced the portrait.
- Screenshot: img/lucia-02.png (user history, English UI), img/lucia-13.png (audit detail)

### 07. Undo preview of a stock adjustment cannot be understood
- Severity: major
- Where: /settings/audit → Pablo's "Ajuste de stock de Tacos de nailon 8 mm" → Deshacer operación, 1280×800
- Steps: 1. Filter the audit log by Pablo Gómez. 2. Open the stock adjustment "Corrección: puse 50 como recuento…". 3. Click "Deshacer operación".
- Expected: a sentence like "Stock of Tacos de nailon 8 mm goes from 59 to 50 ud".
- Actual: a table with "Producto — → —", "Almacén — → —", "Tipo — → Ajuste", "Cantidad — → -9", "Anula el movimiento — → —", plus the generic warning "Deshacer sobrescribe los cambios hechos después de esta operación". I cannot tell what will happen to my stock, so I did not apply it.
- Screenshot: img/lucia-09.png

### 08. Custom field options: "Valor" is not filled automatically and fails validation
- Severity: major
- Where: /settings/custom-fields?model=crm.contact → Añadir campo, 1280×800
- Steps: 1. Etiqueta "Sector", Tipo "Opción única". 2. Type the four option texts (Construcción, Hostelería, Particular, Industria), as the form marks only the text with *. 3. Revisar cambios.
- Expected: the value is derived from the text, the same way "Clave" was filled from the label ("sector"), or the field is clearly required.
- Actual: four red errors "Usa de 1 a 40 caracteres: minúsculas, números, - o _." under the empty "Valor de la opción N" boxes, which are not marked as required. I had to invent `construccion`, `hosteleria`… by hand. The next confirmation, "Se escribirá 1 registro en una operación que podrás deshacer… Aplicar a 1 registro", is also very technical for "create a field".
- Screenshot: img/lucia-07.png

### 09. CSV export will not open properly in Spanish Excel
- Severity: major
- Where: /crm/contacts → Exportar CSV (filtered by Sector), 1280×800
- Steps: 1. Filter Sector = Construcción, Hostelería. 2. Exportar CSV. 3. Open the file.
- Expected: a file that opens in Excel (Spanish locale) in columns, and phone numbers shown as written.
- Actual: the file is UTF-8 with BOM (good, accents are fine), but it uses `,` as separator. Spanish Excel expects `;`, so everything lands in column A. Phones are written as `'+34 600 000 111`, and in a CSV the apostrophe stays visible. The file name is in English: `contacts-2026-11-30.csv`. First data row: `Empresa,Bar Restaurante El Racó S.L.,,B46890125,elraco@elracoxativa.test,'+34 600 000 111,Plaza del Mercado 3,46800,Xàtiva,Valencia,España,hostelería,,Carmen Ruiz,Tienda,Hostelería`
- Screenshot: n/a (file: .tmp/qa/lucia/contactos.csv)

### 10. MCP: invoice states are not documented, and a wrong filter value gives an error the AI cannot fix
- Severity: major
- Where: MCP `invoicing_invoice_list`
- Steps: 1. As the AI, answer "¿Qué clientes me deben dinero?" by filtering `state in ["vencida"]` (the schema only says "choices by option value" and lists no values).
- Expected: the allowed values in the schema (issued, overdue, paid, …), or an error naming the field and the valid values.
- Actual: `{"code":"invalid_query","message":"The search or the filters are not valid."}`. The AI has to list everything and guess. There are also two state-like fields, `status` (draft/issued/cancelled) and `state` (draft/issued/overdue/paid/cancelled), without explanation.
- Screenshot: n/a (MCP)

### 11. MCP: draft invoices report `amount_due` = total, so "who owes me money" comes out wrong
- Severity: major
- Where: MCP `invoicing_invoice_list`
- Steps: 1. List invoices sorted by `amount_due` desc.
- Expected: unissued drafts are not money owed (due 0, or clearly separated).
- Actual: drafts #00000004 (78,65 €) and #00000003 (61,04 €) of Talleres Ruiz have `amount_due` equal to their total. An AI summing `amount_due` says customers owe 838,83 €. The dashboard says 699,14 € (Construcciones Levante 641,30, El Racó 33,88, Instalaciones Sagunto 23,96), which is correct. I only got the right answer by also checking `status = issued`.
- Screenshot: n/a (MCP)

### 12. MCP: "+5 % and round to ,95" hides the real price increase, and "undo the last" undoes only half
- Severity: major
- Where: MCP `bulk_preview` / `operations_list` / `undo`
- Steps: 1. `bulk_preview` adjust sale_price +5 % on category Pintura y droguería → apply. 2. `bulk_preview` round sale_price to 95 → preview.
- Expected: one preview with original → final price, or at least the original price shown in the rounding preview. Rounding to the nearest ,95, not only up.
- Actual: one tool call takes only one operation, so it takes two previews and two operations. The rounding preview shows only the intermediate price: "Cinta de carrocero 305 → 395", "Masilla 620 → 695". The real change, 2,90 → 3,95 (+36 %), is not visible, and rounding always goes up. In `operations_list` both operations have the same summary "Bulk change: Sale price", so "deshaz lo último" undid only the rounding. I had to undo the +5 % separately to get the prices back (they are back now).
- Screenshot: n/a (MCP)

### 13. Audit log at 1280 px: Registro / Modelo / Acción columns are cut off
- Severity: minor
- Where: /settings/audit, 1280×800
- Steps: 1. Open Registro de auditoría.
- Expected: the record name ("which product?") visible without scrolling sideways.
- Actual: the table is 1117 px wide in a 738 px box. "Registro" shows only 4 letters ("Insta", "P20…"), and "Modelo" and "Acción" are hidden. Only the date is a link to the detail; clicking the row does nothing. A bulk change of 12 products fills 12 rows, with no grouping by operation.
- Screenshot: img/lucia-12.png

### 14. Audit detail shows internal ids and technical field names
- Severity: minor
- Where: /settings/audit?entry=502 (stock move); invoice history /invoicing/invoices/… (Historial), 1280×800
- Steps: 1. Open a stock-adjustment entry. 2. Open the history of F2026-0001.
- Expected: product and warehouse names, Spanish field labels, readable dates.
- Actual: "Producto — → 7b3f0000-0000-4000-8000-000000000006", "Almacén — → 7b1f0000-…-000000000001". The invoice history shows `issued_at: — → 2026-11-30T18:39:41.40483+00:00`, `number_seq`, `number_year` and `series` in English and raw form.
- Screenshot: img/lucia-08.png, img/lucia-01.png

### 15. Custom fields page starts on "Usuarios" and lists technical models
- Severity: minor
- Where: /settings/custom-fields, 1280×800
- Steps: 1. Ajustes → Campos personalizados.
- Expected: starts on a business model (Contactos) and lists only business models.
- Actual: model "Usuarios" is preselected. I nearly added "Sector" to users. The list also offers "Ajustes de la empresa", "Estados de módulos", "Permisos de roles", "Líneas de pedido/albarán/factura".
- Screenshot: img/lucia-06.png

### 16. MCP tool descriptions name tools that do not exist
- Severity: minor
- Where: MCP `tools/list`
- Steps: 1. Read the descriptions of `inventory_stock_move_get`, `sales_order_line_get`, `sales_delivery_line_get`, `invoicing_invoice_line_get` and `invoicing_payment_get`.
- Expected: references only to tools in the list.
- Actual: they say "pass it to inventory_stock_move_update / sales_order_line_update / sales_delivery_line_update / invoicing_invoice_line_update / invoicing_payment_update as expected_version", and none of these tools exists. `describe` also says `update: true` for "Order lines", "Delivery note lines", "Invoice lines" and "Payments", but there is no tool for it.
- Screenshot: n/a (MCP)

### 17. Quotes created by the AI have no "Válido hasta"
- Severity: minor
- Where: P2026-0018 (made through MCP) vs P2026-0016 (made in the web)
- Steps: 1. `sales_quotation_create` without `valid_until`. 2. Open the order and the PDF.
- Expected: the same default as in the web (+30 days, as on P2026-0016).
- Actual: `valid_until: null`, and the PDF has no validity date. The confirm preview also shows only "status draft → confirmed" plus stock effects, without customer or total.
- Screenshot: n/a

### 18. Undo cannot be undone, and it silently created a duplicate product name
- Severity: minor
- Where: /settings/audit, product HER-011
- Steps: 1. Undo Pablo's rename "Taladro percutor 750 W → Taladro percutor 850 W con maletín" (preview was clear and warned about the later price change). 2. Look at the products.
- Expected: a warning that another product (HER-004) already has that name, and a way to undo my undo.
- Actual: two products are now called "Taladro percutor 750 W" (HER-004 89,95 € and HER-011 59,90 €). My undo entry has no "Deshacer" button. Pablo could also create HER-011 with the same name as HER-004 without a warning. I fixed it by editing the product by hand ("69,95" with a comma saved correctly).
- Screenshot: n/a

### 19. Access keys: an existing key does not show its permissions; the demo key looks inconsistent
- Severity: minor
- Where: /settings/access-keys?type=mcp, 1280×800
- Steps: 1. Look at the key cards.
- Expected: the permissions of each key visible (I chose "Lectura y escritura" plus "Cambios masivos").
- Actual: each card shows only the prefix, creation date, last use and "Revocar". The demo key "Claude de Lucía" says "Último uso: Nunca", while the dashboard and audit show bulk changes made with it. The preset "Lectura y escritura" does not include "Cambios masivos", which I only found by reading the checkboxes.
- Screenshot: n/a

### 20. Demo catalogue has no drill bits or ladders
- Severity: minor (demo data)
- Where: Productos / MCP `inventory_product_list`
- Steps: 1. Search "broca", "escalera".
- Expected: a hardware shop's demo stock with the usual items (brocas, escaleras).
- Actual: 0 results. Errands 8 and 9 needed a new product and another category.
- Screenshot: n/a

### 21. Small wording and layout issues
- Severity: minor
- Where: various, 1280×800 and 390×844
- Actual:
  - Activity form: "Oportunidad: Ninguno" should be "Ninguna". An overdue activity's own page does not say it is overdue.
  - Addresses: issuer "Valencia, ES" vs customer "Valencia, España". On screen it reads "Calle de Colón 12 46004 Valencia Valencia, España", with no separators.
  - Labels: order PDF says "NIF", invoice PDF says "NIF/CIF". A confirmed order's PDF ("Pedido") still prints "Válido hasta".
  - Users page: a permanent yellow banner, "Editar usuarios es un derecho de administración: quien puede editar usuarios puede dar a cualquiera, incluido a sí mismo, cualquier rol.", which reads oddly to the owner. The same text appears again under the Rol field.
  - Dashboard "Operaciones recientes": entries such as "Deshacer (8 registros)" don't say what was undone. With only 5 rows, the AI's quote and confirmation dropped off within a minute.
  - Mobile invoice list cards: two dates without labels ("1 oct 2026 · 31 oct 2026").
- Screenshot: n/a

## What worked well
- Dashboard: clear and fast (about 1 s). Every tile and line links to the right filtered list or record. Marking the overdue activity as done cleared it immediately.
- Creating a user: password rules are explained, a duplicate e-mail is caught even with different capitals, and a double click does not create two users. Marta's restricted pages say "No tienes acceso a esto" nicely, and sign-out plus Back does not leak pages.
- Uploading a 5.8 MB 4032×3024 phone photo as logo worked without any error.
- The custom field appeared at once in the contact form, the list column, the filters and the CSV. Accents in the CSV are correct.
- The audit log filters by person and by "Agente (MCP)". The agent is shown as "Claude - portátil de Lucía (de Lucía Fernández) · Agente (MCP)" in the audit log, on the dashboard and in the order history.
- The undo preview for a normal record edit is excellent: it lists the later change it will overwrite ("1 registro cambió después: … Precio de venta").
- MCP: `describe`, previews with exact count, and clear refusals (`count_mismatch`, `confirmation_used`, a locked issued invoice). Stock impact on confirm ("available 0 → -2 (below zero)") is exactly what an owner needs, and undo through the AI restored every price. A revoked key is refused at once (HTTP 401).
- Phone (390×844): finding the overdue Levante invoice by search and downloading its PDF was easy, and the layout is clean.
