# Carmen Ruiz (sales) — round 1

Build: WooDoo · 9a5f9d7 · Errands done: 8 of 8. Session: about 30 minutes (app clock 19:41–20:00). Video: .tmp/qa/carmen/video/

Data I left behind: customer **Suministros Benimaclet S.L.** (CIF B46972311) with contact person **Josep Ribes Navarro**; deal "Suministro de material de fontanería 2027" (4.500 €, now in Propuesta); deal "Riego por goteo para invernaderos" marked lost; order **P2026-0016** (confirmed, 359,86 €); test quote P2026-0017 (cancelled); P2026-0001 cancelled → undone → cancelled again; two call activities for 1 Dec; a note on P2026-0016 mentioning Pablo. While checking Pablo's bell I clicked his notification, so it now shows as read in his account.

Money check, done by hand, matches to the cent on screen and in both PDFs (quote and confirmed order):

| Line | Calculation | Amount |
|---|---|---|
| Atornillador inalámbrico 12 V (HER-009) | 4 × 64,90 − 10 % | 233,64 |
| Caja de herramientas metálica (HER-010) | 1 × 32,90 | 32,90 |
| Arandelas planas M8 (FIJ-006) | 5 × 2,90 | 14,50 |
| Afilado de herramientas (SRV-004), IVA 10 % | 3 × 6,00 | 18,00 |
| Base 21 % / cuota 21 % | 281,04 × 0,21 = 59,0184 | 281,04 / 59,02 |
| Base 10 % / cuota 10 % | 18,00 × 0,10 | 18,00 / 1,80 |
| Base / IVA / Total | | 299,04 / 60,82 / **359,86** |

The first version of the quote (2 screwdrivers) came to 218,51 €, and that also matched. A free-text line with `1,5` × `12,50` − `7,5 %` gives 17,34 € (IVA 3,64), which is correct. A price typed with a dot (`4.95`) was correctly read as 4,95 €.

## Findings

### 01. Contact search does not find names when you leave out the accent ("Martinez", "Raco", "Xativa")
- Severity: major
- Where: http://127.0.0.1:3300/crm/contacts and the Ctrl+K palette, 1280×800
- Steps: 1. Contactos → search box → type `Martínez`: Ana Martínez is found. 2. Type `Martinez` (the way everyone types on a keyboard, or the customer spells it on the phone). 3. Also try `Raco` (for "El Racó"), `Xativa` (Xàtiva), `martinez`, and the typo `Martines`. 4. Do the same in Ctrl+K.
- Expected: accents and case should not matter, because in Spanish and Valencian names half the people type without them. A one-letter typo would ideally still find the contact.
- Actual: 0 results for `Martinez`, `martinez`, `Raco`, `Xativa`, `Martines`, `Marinez`, and for a phone number (`600 000 101`). The palette says "Ningún resultado" and then "No hay resultados." (the same message twice). Searches that do work: the exact accented name, CIF, SKU, document number (P2026-0016, F2026-0003).
- Screenshot: img/carmen-01.png (list), img/carmen-01b.png (palette)

### 02. A confirmed order's customer can still be changed, and the change saves
- Severity: major (data saved wrong)
- Where: http://127.0.0.1:3300/sales/orders/5ab34162-… (P2026-0016, Confirmado), 1280×800
- Steps: 1. Confirm order P2026-0016 for Suministros Benimaclet (stock is reserved). 2. On the Detalles tab, open "Cliente" and pick "Viveros La Huerta S.L.". 3. Click Guardar.
- Expected: once an order is confirmed the customer is locked, like the lines are ("Este pedido ya no admite cambios en sus líneas"), or at least I get a warning.
- Actual: "Guardado". The confirmed order, with its reserved stock and its "Crear factura" button, now belongs to a different customer. The same applies to a cancelled quote: every header field stays editable and saves. I undid the change from the history.
- Screenshot: img/carmen-02.png

### 03. History and the undo preview show the customer as a long code or as "—"
- Severity: major (I cannot tell what the undo will do)
- Where: Historial panel on any order; "Deshacer cambios" dialog, 1280×800
- Steps: 1. Change the Cliente of an order (02 above, or of draft P2026-0017). 2. Look at Historial. 3. Open ⋯ → "Deshacer operación".
- Expected: "Cliente: Suministros Benimaclet S.L. → Viveros La Huerta S.L." in both places.
- Actual: History shows `Cliente: a4363ebc-bba1-408e-912a-bb813bf73f97 → 6a1f1000-0000-4000-8000-000000000007`. The undo preview shows `Cliente  —  → —`, so before I click "Deshacer en 1 registro" I can't see which customer it goes back to. (Status changes are shown nicely, e.g. "Borrador → Enviado".)
- Screenshot: img/carmen-03.png (history), img/carmen-03b.png (undo preview)

### 04. Changes to lines are not in the history, even after the quote was sent
- Severity: major
- Where: http://127.0.0.1:3300/sales/orders/5ab34162-… → Historial (Todo / Cambios), 1280×800
- Steps: 1. Create a quote and add 4 lines. 2. "Marcar como enviado". 3. Edit line 1: quantity 2 → 4 (the total goes from 218,51 € to 359,86 €). 4. Look at Historial → Cambios.
- Expected: entries such as "Añadió línea Atornillador…" and "Cantidad 2 → 4". This matters most after the quote was sent, because the customer has a PDF with different numbers.
- Actual: the history shows only "Creó el registro" and the status changes. There is no trace that the lines and the total changed after the quote went to the customer. I was also not warned when editing a sent quote.
- Screenshot: img/carmen-04.png

### 05. On the phone the date/time picker is cut off, and the hour field adds digits to "00:00"
- Severity: major (on the phone)
- Where: http://127.0.0.1:3300/crm/activities/new?contact=… at 390×844 (Vencimiento → calendar button)
- Steps: 1. On the phone, open the customer card → Actividades → Nuevo. 2. Tap the calendar button next to "Vencimiento". 3. Tap 1 December. 4. Tap the "Hora" field and type `0930`.
- Expected: the whole picker is visible, and the hour field is easy to set (a time keyboard, or the old value replaced).
- Actual: the popover is cut off at the bottom: "Hora" and "Listo" are only half visible, and the top goes under the header bar. Picking a day fills the hour with `00:00`, so typing gives `00:000930`. After "Listo" the due date is `01/12/2026 00:00`, a call at midnight, with no warning. It only worked when I cleared the field first and typed `09:30`.
- Screenshot: img/carmen-05.png (cut-off picker), img/carmen-05b.png ("00:000930")

### 06. The company card does not list its people, and the person card has no link to the company
- Severity: major (ordinary task, extra clicks every time)
- Where: http://127.0.0.1:3300/crm/contacts/a4363ebc-… (Suministros Benimaclet S.L.), 1280×800
- Steps: 1. Create the company. 2. Create the person Josep Ribes Navarro with Empresa = Suministros Benimaclet S.L. 3. Open the company card.
- Expected: a "Personas"/"Contactos" tab or block showing Josep, with a button to add another contact person from the company card.
- Actual: the tabs are Detalles, Oportunidades, Actividades, Pedidos, Facturas. Josep is not shown anywhere on the company. On Josep's card the company is only a dropdown value, not a link. To call the person in charge of a company I have to go back to the list and search.
- Screenshot: img/carmen-06.png

### 07. New opportunity: the stage list is in alphabetical order and nothing is pre-filled
- Severity: minor
- Where: http://127.0.0.1:3300/crm/deals/new, 1280×800
- Steps: 1. Embudo → "Nueva oportunidad". 2. Open "Etapa".
- Expected: stages in pipeline order (Nuevo, Calificado, Propuesta, Ganado, Perdido), with "Nuevo" already selected, and "Responsable" set to me.
- Actual: the order is Calificado, Ganado, Nuevo, Perdido, Propuesta, nothing is selected, and Responsable = "Ninguno". The board's own card menu shows the right order. "Probabilidad" has no "%" hint either.
- Screenshot: img/carmen-07.png

### 08. New activity: "Oportunidad" lists every deal of every customer, including won and lost ones
- Severity: minor
- Where: http://127.0.0.1:3300/crm/activities/new?contact=… , 1280×800
- Steps: 1. From the Benimaclet card → Actividades → Nuevo (the contact is pre-filled). 2. Open "Oportunidad".
- Expected: only this customer's open deals (here just one).
- Actual: all 18 deals of all customers, including lost and won ones, so the activity can easily be tied to another customer's deal. "Asignada a" is required but not pre-filled with me.
- Screenshot: img/carmen-08.png

### 09. Stock movement shows "Documento de origen: sales.order"
- Severity: minor (wording)
- Where: http://127.0.0.1:3300/inventory/products/7b3f…0020 → Stock tab, 1280×800
- Steps: 1. Confirm an order. 2. Open the product → Stock → Historial de movimientos.
- Expected: "Documento de origen: Pedido P2026-0016" as a link.
- Actual: `Documento de origen: sales.order`, a technical name. The reservation itself is correct (En almacén 4, Reservado 5, Disponible −1), and the confirm dialog warned me beforehand ("Atornillador inalámbrico 12 V: disponible 3 → -1 (por debajo de cero)"), which was very good.
- Screenshot: img/carmen-09.png

### 10. Pipeline at 1280 px: "Ganado" and "Perdido" are cut off
- Severity: minor
- Where: http://127.0.0.1:3300/crm/pipeline, 1280×800
- Steps: 1. Open Embudo on a normal laptop screen.
- Expected: all five stages visible, or a clear hint to scroll sideways.
- Actual: only Nuevo, Calificado and Propuesta fit. "Ganado" is cut in half and "Perdido" is off-screen, with no visible scrollbar. To drag a card to Perdido I have to find the sideways scroll (the ⋯ menu on the card is a good alternative).
- Screenshot: img/carmen-10.png

### 11. There is no "Presupuestos" in the menu; quotes are called "Pedido" everywhere
- Severity: minor (confusing)
- Where: sidebar; http://127.0.0.1:3300/sales/orders/new, 1280×800
- Steps: 1. Look for where to make a quote.
- Expected: a "Presupuestos" entry, or at least "Nuevo presupuesto" as the title and "Cancelar presupuesto" on a draft.
- Actual: the sidebar only has "Pedidos". The form is "Nuevo registro: Pedido", and a draft quote has the button "Cancelar pedido". The PDF is correctly titled "Presupuesto P2026-0016", and later "Pedido P2026-0016". All forms use the robotic title "Nuevo registro: X". "Marcar como enviado" only changes the status. There is no way to e-mail the PDF from WooDoo, so I downloaded it and would attach it by hand.
- Screenshot: img/carmen-11.png

### 12. The "Empresa" dropdown cannot be searched; "Ninguno" should be "Ninguna"
- Severity: minor
- Where: http://127.0.0.1:3300/crm/contacts/new (Tipo = Persona), 1280×800
- Steps: 1. Open "Empresa" and type `Benim`.
- Expected: the list filters to matching companies (fine with 12 companies, unusable with 300).
- Actual: typing does nothing visible, so I have to scroll the whole list. The empty value reads "Ninguno" (Empresa is feminine). The Cliente/Contacto dropdowns on orders and deals do have search.
- Screenshot: img/carmen-12.png

### 13. Amounts look inconsistent: "4500,00 €" next to "12.400,00 €"
- Severity: minor (cosmetic)
- Where: pipeline cards and column totals, company tabs ("Importe previsto: 4500,00 €"), 1280×800
- Expected: the same style everywhere; in a column of money I want 4.500,00 €.
- Actual: 4-digit amounts have no thousands dot (5400,00 €, 8100,00 €), while 5-digit ones do (12.400,00 €). The column looks misaligned.
- Screenshot: img/carmen-10.png (same screen)

### 14. Leaving a half-filled form gives no warning
- Severity: minor
- Where: http://127.0.0.1:3300/crm/contacts/new, 1280×800
- Steps: 1. Start a new contact, type a name and a phone number. 2. Click "Embudo" in the sidebar.
- Expected: "Tienes cambios sin guardar. ¿Salir?".
- Actual: it leaves silently. The browser's Back button did bring the typed values back, but someone who goes on working loses them.
- Screenshot: img/carmen-14.png

### 15. People lists: the read-only user can be assigned work, and the warehouse user can be a customer's "Responsable"
- Severity: minor
- Where: Activity "Asignada a" (img: phone) and contact "Responsable", 390×844 / 1280×800
- Actual: "Asignada a" offers Elena Navarro (read-only, she cannot mark it done). The contact's "Responsable" offers Pablo Gómez (warehouse) and Elena.
- Screenshot: img/carmen-15.png

### 16. On the phone, the customer's phone number cannot be tapped to call
- Severity: minor
- Where: http://127.0.0.1:3300/crm/contacts/a4363ebc-… at 390×844
- Expected: a tappable phone number and e-mail (tel:/mailto:) at the top of the card when I am out on a visit.
- Actual: the number is only inside the edit field "Teléfonos", halfway down the form.
- Screenshot: img/carmen-16.png

### 17. PDF: the company's country is "ES", the customer's is "España"
- Severity: minor (cosmetic)
- Where: quote and order PDF (P2026-0016.pdf)
- Actual: the header reads "Valencia, ES" and the customer block "Valencia, España". Everything else on the PDF is correct (CIF, address, lines, VAT breakdown, total).

## What worked well
- CIF/NIF check: a wrong control digit gets a clear message with an example. ` b46972311 ` pasted with spaces and in lower case was saved as `B46972311`. A double click on Guardar did not create a duplicate.
- Drag and drop on the board worked first time, with a "Movida a Calificado · Deshacer" toast. "Perdido" asks for a reason and will not accept an empty one.
- Quote lines: choosing a product fills the price and VAT, and shows "disp. 3" in the search. `12,50`, `1,5`, `7,5` and even `4.95` were all understood. A discount of 150 gets a clear error. VAT is broken down per rate on screen and on the PDF, and every figure matched my own sums.
- The confirm dialog shows the stock impact per product and warns about going below zero before I commit. Very good for a salesperson.
- @mention: typing `@Pab` offers Pablo Gómez. His bell showed "Carmen Ruiz te mencionó · P2026-0016" right away, and clicking it opened the order at the note.
- Cancelling asks first and offers "Deshacer", which shows a clear preview for status changes ("Estado Cancelado → Borrador"). Undo from the history ⋯ menu works after the toast is gone.
- Ctrl+K finds customers, orders by number (P2026-0016 or just 0016), invoices and products by SKU, and has actions like "Nuevo presupuesto".
- Pages and saves are quick: lists in about 0.7–1.7 s, saves under 1 s, a line save about 0.9–1.5 s.
- The phone layout of order lines (cards with a VAT breakdown) is clear and readable.
- Permissions feel right for sales: products are read-only, and Settings → Usuarios / Empresa / Auditoría show a polite "No tienes acceso a esto".
