# Lucía Fernández (owner, admin) — round 2

Build: WooDoo · 0df17a3 · Errands done: 6 of 6 (errand 3 partly: the demo has no delivered order for Hotel Mar Azul, so the AI invoiced Reformas Turia's delivered order P2026-0009 instead; errand 6 took a detour through search). Session: about 23 minutes (02:47–03:10). Video: .tmp/qa/lucia-r2/video/

Errand notes:
- 1: The dashboard matched the invoice list three times during the day (morning 759,88 €, midday 675,18 €, end of day 777,67 €). Each time it was the sum of the issued unpaid invoices. Drafts were never counted. "Facturado este mes" (192,80 € → 277,50 €) also matched the bases of the month's issued invoices, rectifying ones included, by hand.
- 2: I recreated Marta Soler (Ventas). She set her password from the e-mail link, added a note and changed the notes of Hotel Mar Azul. I deactivated her (with a clear confirmation dialog). Her open session ended at once, and her sign-in is refused. Her name still shows in the contact's history, in the audit log and in the audit person filter.
- 3: The AI answered with 5 open quotes (Colegio Santa Bárbara 168,24 €, Las Palmeras 627,36 € enviado, Rosa Martí 86,52 €, Construcciones Levante 111,22 € enviado, Hotel Mar Azul 146,41 €) plus Carmen's two empty drafts in progress. This matches the web "Presupuestos" list. Hotel Mar Azul has only a draft quote, so the AI said so and did not invent anything. For Reformas Turia (P2026-0009, delivered by Pablo in two parts) the preview showed lines, discount, base per rate, VAT and total (106,50 €). I said yes, and a draft was created. Issuing is not possible through the AI (the field is refused: "This field cannot be changed.").
- 4: "Ana Martinez", "martinez", "600 000 104" and "600000104" all find Ana Martínez (also in invoices and orders). "ana martines" (typo) finds nothing (known, Later).
- 5: I exported the audit log for 24/11–01/12 (611 rows). Each row is readable, see finding 08.
- 6: Phone 390×844: I found the 5 overdue activities of the team and called Ana from her contact card (tel: link). See findings 05 and 06 for the detour.
- MCP key: I created "Claude - portátil de Lucía" with preset "Lectura y escritura". My own click on the "Acciones de los módulos" label switched the module actions off, so I revoked that key and made "(2)" with them on. Both keys are revoked; the key answers 401 afterwards.

## Re-check of round-1 findings (Fix now)

| # | Round-1 finding | Result | Notes |
|---|---|---|---|
| 01 | Logo never appears on PDFs | fixed | 5,8 MB phone photo uploaded in 1,5 s. F2026-0006 PDF now has the image. The PDF is 969 KB instead of 4 KB, which is big for a one-page invoice. |
| 02 | No company phone field | fixed | Teléfono / Correo / Web exist and print on the PDF ("+34 963 00 00 00 · hola@… · www…"). |
| 03 | VAT 1 cent off | fixed | F2026-0006: 36,80 × 21 % = 7,73, 7,00 × 10 % = 0,70 on screen and PDF. MCP quotation preview with 2 × 2,50 €: tax 1,05 (per-line sum would be 1,06). |
| 04 | "Pendiente de cobro −18,09 €" after rectification | fixed | "A devolver al cliente" line, refunds as payments "(devolución)". F2026-0009 ends "Anulada" with 0,00 / 0,00 and F2026-0005 "Pagada" with refund 7,65 €. Both are consistent. |
| 05 | Ventas can create rectifying / issue invoices | fixed | Marta sees no "Rectificar" on F2026-0001 and no "Emitir factura" on a draft. The wording on the issued invoice still tells her to "haz una factura rectificativa" (finding 12). |
| 07 | Stock-adjustment undo preview unreadable | fixed | "Stock de Tacos de nailon 8 mm (bolsa de 100): 11 → 9 ud" plus the opposite move with real names. Undo previews of *creations* are still empty (finding 02). |
| 08 | Option value not filled from text | fixed | "Pagaré a 60 días" → `pagare_a_60_dias`, "Efectivo / tarjeta en tienda" → `efectivo_tarjeta_en_tienda`. |
| 09 | CSV unusable in Spanish Excel | fixed | Contacts, products, invoices, audit: UTF-8 BOM, `;`, decimal comma ("-42,35"), CRLF, no line breaks in cells. File names are still English (`contacts-`, `products-`, `invoices-`, `audit-2026-12-01.csv`). |
| 10 | MCP invoice states undocumented, generic error | fixed | Schema lists `draft, issued, partly_paid, paid, overdue, refund_due, cancelled`. Error: `Filter "state" does not accept "vencida". Allowed values: …`. |
| 11 | MCP drafts count as amount due | fixed | Drafts have `amount_due: 0`. Sum of `amount_due` = 759,88 € = dashboard. |
| 12 | "+5 %" and "round to ,95" look the same, undo-last undid half | fixed | History / dashboard / audit: "Precio de venta +5 %" and "Precio de venta redondeado a ,95". Both undone separately, prices back to 3,50 / 2,90 / 45,90… |
| 14 | Audit/history show UUIDs and raw fields | partly | Invoice history now reads "Fecha de emisión: — → 1 dic 2026", products and warehouses by name. Still left: payments without a reference show a UUID as the record ("411f2478-66ed-…", finding 07), and the line detail shows "Tipo de IVA (puntos básicos) 2.100". Screenshot img/lucia-06.png |
| 21 (parts in triage) | "ES" vs "España"; phone invoice cards without labels | fixed | Issuer address "Avenida del Puerto 123, 46023 Valencia, Valencia, España"; phone cards say "Fecha de emisión: … Vencimiento: …". Keyboard hints are hidden in the phone search (touch device). |

## Findings

### 01. Undo of the AI's "invoice from order" fails, says "only a part" though nothing was undone, and the draft cannot be removed
- Severity: major
- Where: /settings/audit (entry of "Factura creada desde el pedido P2026-0009"), MCP `undo` + `apply`, 1280×800
- Steps: 1. Through the AI: `invoicing_invoice_from_order` for P2026-0009 → apply (draft #5C71E310, 4 records). 2. In the web: Registro de auditoría → filter "Agente (MCP)" → open the entry → "Deshacer operación" → "Deshacer en 4 registros". 3. Try the same through MCP `undo` → `apply`.
- Expected: the AI's draft invoice and its 3 lines are removed, or a clear reason why not.
- Actual: web: red box "Solo se pudo deshacer una parte. Revisa el historial." The invoice and all 3 lines are still there (106,50 €), so nothing was undone, not "a part". MCP: `"status": "failed", "applied": 0`, each record "Not applied: the batch with this record failed.", with no reason an AI could act on. `operations_list` shows the undo as `failed, records 0`. The draft page has no "Eliminar / Descartar" either (buttons: Emitir factura, Guardar, Cancelar). A wrong draft made by the AI stays in the invoice list for good, next to the two old seed drafts #00000003 / #00000004. Undo of a simple AI-created activity worked.
- Screenshot: img/lucia-01.png, img/lucia-03.png (draft without delete)

### 02. Undo preview of a creation shows empty tables and says "restaurar"
- Severity: major
- Where: undo dialog from /settings/audit (invoice from order; activity created by the AI), 1280×800
- Steps: 1. Open an entry whose action is "Creado" (the AI's invoice, or the AI's activity "Llamar a Reformas Turia…"). 2. "Deshacer operación".
- Expected: "Se eliminará el borrador de factura #5C71E310 (Reformas Turia, 106,50 €) y sus 3 líneas."
- Actual: "Se restaurarán 4 registros a sus valores anteriores." Then 4 headers, each with an empty table "Campo | Valor actual | Valor restaurado". The owner cannot tell that pressing the button deletes something, or what. The stock undo (Pablo's adjustment) is now very clear, so this is only the "created" case.
- Screenshot: img/lucia-02.png

### 03. MCP: amounts in list answers are cents without saying so, while filters take euros
- Severity: major
- Where: MCP `sales_order_list`, `invoicing_invoice_list` (and their `get`)
- Steps: 1. `sales_order_list` with `amount_total gt "150"` → P2026-0015 and P2026-0008. 2. Read the answer.
- Expected: the same unit in and out, or the unit stated next to the amounts (as `invoicing_invoice_from_order` does with `"amounts_in": "cents"`).
- Actual: the filter takes euros ("money in units ("12.50")"), but the records come back as `"amount_total": 16824`. The list tool descriptions and the answer never say "cents". An AI that has not seen the other tools can tell me that the Colegio Santa Bárbara quote is 16.824 €. Only the module tools and the create schemas mention cents.
- Screenshot: n/a (MCP)

### 04. MCP: an activity cannot be created; the description points to a tool that does not exist
- Severity: major
- Where: MCP `crm_activity_create`
- Steps: 1. Ask the AI to "pon una llamada mañana a las 9:30 con Reformas Turia". 2. `crm_activity_create` without `assigned_to` → `"assigned_to": "This field is required."` 3. The schema says "Id of a core.user record (find it with core_user_list)". 4. Call `core_user_list`.
- Expected: either `assigned_to` defaults to the key owner (as in the web form, which pre-fills "Lucía Fernández"), or a user list tool.
- Actual: `core_user_list` → "Unknown tool, or this access key may not use it." I only got my user id by digging it out of `related_titles` of `crm_activity_list`, which a normal AI would not think of. The preview then shows only UUIDs for `contact` and `assigned_to` (no names), so I could not judge it as the owner without trusting the AI. The same kind of dead reference still exists from round 1: `sales_order_line_get` says "pass it to sales_order_line_update", and that tool is not in the list.
- Screenshot: n/a (MCP)

### 05. A call activity gives no way to call: the contact is only a picker, there is no number and no overdue mark
- Severity: major
- Where: /crm/activities/… ("Llamar a Ana para revisar el presupuesto"), 390×844
- Steps: 1. On the phone, open an overdue "Llamada" activity. 2. Look for the customer's phone.
- Expected: the contact as a link (or the number as a tap-to-call link) on the activity, and a note that it is overdue (30 nov).
- Actual: the activity is a plain edit form. "Contacto: Ana Martínez" is a combobox with ×, not a link, and there is no phone number. The "⋯" menu only has "Eliminar". Nothing says it is overdue. I had to open the search, type "ana martinez", open the contact, and then tap "+34 600 000 104" (that link works well).
- Screenshot: img/lucia-05.png

### 06. Finding the team's overdue activities: no "Vencidas" view for everyone, and the date filter refuses a date without an hour
- Severity: major
- Where: /crm/activities, 390×844 and 1280×800
- Steps: 1. Actividades (phone opens "Mis actividades", which has a "Vencidas" section with only my own). 2. "Todas las actividades": 15 cards, none marked overdue. 3. Filtros → Vencimiento Hasta "01/12/2026" → Aplicar.
- Expected: an overdue section, badge or filter for everyone, as in "Mis actividades". A date alone should be accepted as "until the end of that day".
- Actual: "Introduce una fecha válida." The field wants "dd/mm/aaaa hh:mm", and only "01/12/2026 23:59" works. The audit log's date filter accepts a date alone, so the two filters behave differently. On the phone, the filter sheet first lists every contact (23) and every deal (17) as checkboxes before "Hecha", so it is a long scroll. With "Hasta 01/12/2026 03:05" + "Hecha: No" I finally got the 5 overdue ones.
- Screenshot: img/lucia-04.png

### 07. Audit: payments without a reference are shown by UUID (screen) or empty (CSV)
- Severity: minor
- Where: /settings/audit filtered by Modelo = Cobro; audit CSV
- Steps: 1. Filter the audit log by "Cobro". 2. Export.
- Expected: "Devolución 7,65 € — F2026-0005" or similar.
- Actual: Registro "411f2478-66ed-4e2b-b14d-c03b46bf4e52", "f9faba2d-…", "6c2f0000-0000-4000-8000-000000000004". The CSV has an empty "Registro" for the same rows. Payments with a reference ("Transf. parcial Sagunto") read fine.
- Screenshot: img/lucia-06.png

### 08. Audit CSV: readable, but it cannot answer "what was changed"
- Severity: minor
- Where: /settings/audit → Exportar CSV (24/11–01/12, 611 rows)
- Steps: 1. Filter dates, export, open with `;`.
- Expected: for a gestor or for me, the old → new values (e.g. "Precio de venta 3,68 € → 3,95 €").
- Actual: the columns are Fecha y hora; Tipo de autor; Autor; Clave; Operación; Modelo; Registro; ID del registro; Acción; Campos. "Campos" is only a list of field names ("Precio de venta"; for an invoice line "Importe, IVA de la línea, Campos personalizados, …, Tipo de IVA (puntos básicos), …"). Undo rows say "Deshacer (7 registros)" without saying which operation was undone. A note is cut ("…antes del vie…") and starts with the formula guard `'@Pablo`. Format is good: BOM, `;`, CRLF, one line per row (one note with a `;` inside is correctly quoted).
- Screenshot: n/a (file .tmp/qa/lucia-r2/audit-2026-12-01.csv)

### 09. "Restablecer contraseña" sends the e-mail at the first click, and the e-mail says the person asked for it
- Severity: minor
- Where: /settings/users/… (Marta Soler), 1280×800
- Steps: 1. (I had created Marta with "Enviar un correo…" by mistake, because "Poner una contraseña ahora" is the second option.) 2. On her user page click "Restablecer contraseña".
- Expected: a confirmation ("¿Enviar a marta.soler@… un enlace…?"), or a choice to set the password myself as when creating. The e-mail should say "Lucía Fernández te ha enviado…".
- Actual: the toast "Correo para restablecer la contraseña enviado." appears at once. The e-mail says "Has pedido restablecer la contraseña de WooDoo… Si no lo has pedido tú, ignora este correo", so Marta would think it is phishing. The sender is "Admin <admin@email.com>", and the subject and body are in Spanish and English ("Restablecer la contraseña de WooDoo · Reset your WooDoo password"). The reset is not in her user history.
- Screenshot: img/lucia-08.png

### 10. Login after a wrong password: the field is cleared and also marked "Escribe tu contraseña."
- Severity: minor
- Where: /login, 1280×800
- Steps: 1. Sign in as the deactivated Marta (or with any wrong password).
- Expected: one message.
- Actual: "El correo o la contraseña no son correctos." at the top, plus the password field in red with "Escribe tu contraseña." as if I had left it empty. (For an inactive user, the generic message is fine.)
- Screenshot: img/lucia-07.png

### 11. Bulk undo warns about later changes that were already undone
- Severity: minor
- Where: /inventory/bulk-editor/history, 1280×800
- Steps: 1. "+5 %" on Pintura y droguería, then "redondeado a ,95". 2. Undo the rounding. 3. Undo the "+5 %".
- Expected: no warning, because the later change has already been undone.
- Actual: "7 registros cambiaron después: Brocha plana 50 mm: Precio de venta, …" for all 7 products. The values shown were right (7,25 € → 6,90 €). In the stock undo, "No se borra nada: se añadirá 1 registro opuesto…" is followed by the generic "Deshacer sobrescribe los cambios hechos después", which does not fit a compensating move.
- Screenshot: img/lucia-11.png (stock wording); bulk text captured in the session log

### 12. Small wording issues
- Severity: minor
- Where: various, 1280×800
- Actual:
  - Menu "Presupuestos" opens a page titled "Pedidos" (breadcrumb "Pedidos"), and both menu items are highlighted (img/lucia-12.png).
  - The issued invoice seen by Ventas says "Para corregirla, haz una factura rectificativa.", but Ventas cannot (img/lucia-10.png).
  - The Users list shows the language as "español" in lower case (img/lucia-09.png). The yellow admin banner is still on the list page and on each user, with the same text again under "Rol".
  - Every invoice, drafts included, shows "A devolver al cliente 0,00 €" under "Pendiente de cobro 0,00 €". It only matters when it is not zero.
  - MCP `invoicing_invoice_from_order` preview: the customer is a UUID in `records`, and the summary has the order number but not "Reformas Turia S.L.".
  - MCP quotation preview: `"available_now": "31.000"` (text with three decimals for "31 ud").
- Screenshot: img/lucia-09.png, img/lucia-10.png, img/lucia-12.png

## What worked well
- The money is right everywhere I checked by hand: dashboard vs invoice list (three times), VAT per rate on screen, PDF and MCP, bulk +5 % (4,50 → 4,73; 45,90 → 48,20), refunds (84,70 − 42,35 − 50,00 paid → 7,65 € refunded).
- Deactivating a user is exemplary: a clear dialog about sessions and keys, the session cut at once, sign-in refused, and her history kept with her name.
- Logo, company phone, e-mail and web are on the PDF. Upload of a 5,8 MB photo is instant, without a second button.
- MCP: allowed values in the schema and errors that name the field and list the valid values. Drafts are not owed. `invoicing_invoice_from_order` refuses clearly when nothing is left to invoice. The from-order preview has lines, base and VAT per rate. Issuing is impossible for the AI. The agent is shown as "Claude - portátil de Lucía (2) (de Lucía Fernández) · Agente (MCP)" on the dashboard, in the audit log and in the invoice history. A revoked key answers 401 at once.
- Accent-free search works everywhere: lists, Ctrl K on the phone, MCP (also phone digits with or without spaces).
- The bulk editor's history now names each operation, and its undo previews show current → restored prices per product.
- Spanish CSV exports open correctly (`;`, decimal comma, BOM).
- Every page and save took about 1 s or less.
