# Carmen Ruiz (sales) — round 2

Build: WooDoo · 0df17a3 · Errands done: 7 of 7, plus the re-checks. Session: about 25 minutes (app clock 02:46–03:07). Video: .tmp/qa/carmen-r2/video/

Data I left behind: company **Reformas Turianova S.L.** (CIF B97854129, second phone +34 963 000 415 added) with person **Vicent Llorens Ferrer** (NIF 24873519P); deal "Reforma de cocinas — herrajes y tornillería 2027" (8.750,50 €, Nuevo); meeting "Visita a obra…" on 3 Dec 10:30 and call "Llamar a Vicent…" on 4 Dec 11:30; order **P2026-0016** for Bar Restaurante El Racó (confirmed, 217,53 €); test quote P2026-0017 (empty, cancelled); **a draft invoice #8F7FF937 for all of P2026-0016** that I created by mistake and cannot remove (finding 02). Javier, Lucía: please cancel that draft.

Money check, done by hand, matches to the cent on screen, in the quote PDF (both versions) and on the confirmed order:

| Line | Calculation | Amount |
|---|---|---|
| Camiseta de trabajo reflectante (CAM-002) | 6 × 18,90 − 10 % (first version 4 × → 68,04) | 102,06 |
| Guía práctica de bricolaje (libro) (JAR-002), IVA 4 % | 2 × 19,90 | 39,80 |
| Clavos de acero 50 mm (FIJ-003), kg | 3,25 × 5,60 (first version 2,5 → 14,00) | 18,20 |
| Afilado de herramientas (SRV-004) | 3 × 6,00 | 18,00 |
| Cinta métrica 5 m (HER-003) | 1 × 7,90 − 7,5 % = 7,3075 | 7,31 |
| Base / cuota 21 % | 145,57 × 0,21 = 30,5697 | 145,57 / 30,57 |
| Base / cuota 4 % | 39,80 × 0,04 = 1,592 | 39,80 / 1,59 |
| Base / IVA / Total | | 185,37 / 32,16 / **217,53** |

The first version (before the customer's change) was 147,15 / 24,13 / 171,28 €, and that matched as well. `8.750,50` typed in "Importe previsto" was read correctly as 8.750,50 €. `1,5` on a T-shirt was refused with "Este producto se vende en unidades enteras: escribe una cantidad sin decimales.", while `3,25` kg of nails was accepted. That is correct.

## Re-check of round-1 findings (triage "Fix now")

| # | Finding | Status | Note |
|---|---|---|---|
| C01 | Search ignores names without accents | fixed | `Martinez`, `martinez`, `Raco`, `Xativa`, `MARTÍNEZ`, `600 000 101`, `600000101` all find the contact, in the list and in Ctrl+K. A typo (`Martines`) still finds nothing (that is "Later"). See new finding 04 for word order and double spaces. |
| C02 | Confirmed order's customer can be changed | fixed | After confirming, the header is read-only with "Este pedido ya está confirmado o anulado: sus datos ya no se pueden modificar, solo su estado." The same applies to a cancelled quote. |
| C03 | History / undo preview show codes or "— → —" | fixed | History: "Empresa: Reformas Turianova S.L. → Bar Restaurante El Racó S.L.", "Responsable: — → Carmen Ruiz". The undo preview shows a real "Valor actual → Valor restaurado" for both fields. |
| C04 | Line changes not in the order's history | fixed | "Cambió línea de pedido: Camiseta… Cantidad: 4 → 6, Importe: 68,04 € → 102,06 €, IVA de la línea…", plus "Añadió línea de pedido: …" for every line. I am still not warned when I edit a quote that is already "Enviado" (not part of the decision). |
| C05 | Phone: date picker cut off, hour field broken | fixed | At 390×844 the whole calendar, "Hora" and "Listo" are visible. "Hora" is a time field, and typing `1130` gives 11:30. Saved as 04/12/2026 11:30. See finding 09 for the 00:00 default and the typed date. |
| C06 | Company card does not list its people | fixed | The new "Personas" tab works, and its "Nuevo" pre-fills Tipo = Persona and Empresa. Smaller problems in finding 05. |
| C07 | Stages alphabetical, nothing pre-filled | fixed | Nuevo, Calificado, Propuesta, Ganado, Perdido. "Nuevo" and Responsable = me are pre-selected. |
| C08 | Activity "Oportunidad" lists every deal | partly | From a **contact** card it works: only that contact's deals. From a **deal** (today's errand 5) the contact is empty and all 17 deals are listed, and I could save a meeting for another customer (finding 01). The contact's list still includes won deals ("Mantenimiento anual", Ganado). |
| C09 | "sales.order" on stock moves | fixed | "Documento de origen: Pedido P2026-0016", as a link to the order. |
| C10 | Ganado / Perdido cut off at 1280 | fixed | All five columns fit at 1280. The cards are now very narrow, see finding 07. |
| C11 | No "Presupuestos" in the menu | partly | The menu entry exists and filters Borrador + Enviado. But the page is titled "Pedidos", both menu items are highlighted, and the form and dialogs still say "pedido". See finding 03. |
| C12 | Empresa picker cannot be searched; "Ninguno" | fixed | Empresa, Responsable, Cliente and Contacto pickers filter as I type (`raco` → Bar Restaurante El Racó S.L.). An empty picker shows "Escribe para buscar". |
| C13 | "4500,00 €" next to "12.400,00 €" | fixed | 4.200,00 €, 8.750,50 €, 43.050,50 € on the board and in the totals. |
| C14 | No warning when leaving a half-filled form | partly | A sidebar link, the breadcrumb, browser Back and reload all ask "Tienes cambios sin guardar. ¿Salir de todos modos?". If I cancel, my typing is kept. Leaving through Ctrl+K gives no warning (finding 08). |
| C16 | Phone number not tappable | fixed | `tel:` and `mailto:` buttons sit at the top of the card, on the phone too. |
| C17 | PDF "ES" vs "España" | fixed | Both the company and the customer read "España". The company phone, e-mail and website are on the PDF, with the logo. |

Summary: 13 fixed, 3 partly, 0 still broken.

## Findings

### 01. A meeting planned from a deal can be saved for another customer, and then appears on the wrong customer's card
- Severity: major
- Where: http://127.0.0.1:3300/crm/deals/f7842126-… → Actividades → Nuevo (`/crm/activities/new?deal=…`), 1280×800
- Steps: 1. Open my deal "Reforma de cocinas — herrajes y tornillería 2027" (customer Reformas Turianova S.L.) → Actividades → Nuevo. 2. Look at "Contacto" and open "Oportunidad". 3. In "Contacto", type `reformas turia` and take the first suggestion. That is "Reformas Turia S.L.", another customer with almost the same name. 4. Fill Reunión, 03/12/2026 10:30 and Guardar.
- Expected: when I start from a deal, Contacto is filled with the deal's customer. The Oportunidad list shows only that customer's deals. If contact and deal do not match, saving is refused or I get a warning.
- Actual: Contacto is empty, Oportunidad lists all 17 deals of all customers, including won and lost ones. With the wrong contact the meeting saved without a word. It shows under "Reformas Turia S.L." → Actividades, not under Reformas Turianova. The deal's Actividades tab shows it with "Contacto: Reformas Turia S.L.". I fixed it by hand afterwards.
- Screenshot: img/carmen-06.png (deal list from a deal), img/carmen-07.png (wrong contact + this deal, saved)

### 02. "Crear factura" on an order with nothing delivered bills everything in one click, and the salesperson cannot take it back
- Severity: major
- Where: http://127.0.0.1:3300/sales/orders/309d50ec-… (P2026-0016, Confirmado, nothing delivered), 1280×800
- Steps: 1. Confirm P2026-0016. 2. Click "Crear factura" (the button sits next to "Crear albarán", easy to hit). 3. Open the order's Líneas tab. 4. On the new invoice, Historial → ⋯ → "Deshacer operación".
- Expected: either the button is not offered while nothing is delivered, or it first asks "Nada entregado todavía: ¿facturar todo lo pedido?". If I made a mistake I can delete my own draft.
- Actual: no question. "Factura creada en borrador" appeared at once, and I was taken to draft "#8F7FF937" for the full 217,53 €. The order now reads Entregado 0 / Facturado 6, 2, 3,25, 3, 1 for every line. When Pablo delivers, there is nothing left to invoice "from what was delivered". The draft has no delete or cancel button for me. "Deshacer operación" is offered, but the preview only says "No tienes permiso para esta acción." The draft is still there.
- Screenshot: img/carmen-11.png (order: Entregado 0, Facturado 6), img/carmen-12.png (undo refused)

### 03. "Presupuestos" opens a page called "Pedidos", and quotes are still "pedido" everywhere
- Severity: minor
- Where: sidebar → Presupuestos (`/sales/orders?f[status][in]=draft&…`), `/sales/orders/new`, cancel dialog, 1280×800
- Steps: 1. Click "Presupuestos". 2. Click "Nuevo". 3. On a draft, click "Cancelar pedido".
- Expected: page title "Presupuestos", only that menu item highlighted, "Nuevo presupuesto", "Cancelar presupuesto".
- Actual: the title is "Pedidos 5", and both "Presupuestos" and "Pedidos" are highlighted in the sidebar. The form reads "Nuevo registro: Pedido". The dialog reads "¿Cancelar el pedido P2026-0017? El presupuesto pasa a Cancelado." (two words for one thing) with the button "Cancelar pedido". On a cancelled quote the notice says "Este pedido ya está confirmado o anulado", although the state is "Cancelado".
- Screenshot: img/carmen-03.png

### 04. Search needs the words in the exact order, side by side, with single spaces
- Severity: minor
- Where: product search in "Añadir línea", contact list search, 1280×800
- Steps: 1. In a quote line, type `camiseta reflec` for "Camiseta de trabajo reflectante". 2. In Contactos, type `martinez ana`, or paste `Ana  Martinez` (two spaces).
- Expected: every word is matched wherever it appears in the name, and extra spaces are ignored.
- Actual: no results for all three. `reflectante` alone, `Ana Martinez` and `  Ana Martinez  ` (outer spaces) do work.
- Screenshot: img/carmen-04.png (product search empty), img/carmen-02.png (double space)

### 05. Personas tab: the row shows two unlabelled dashes and no phone; the person card does not lead back to the company
- Severity: minor
- Where: http://127.0.0.1:3300/crm/contacts/a4bf269b-…?tab=people, 1280×800
- Steps: 1. Company card → Personas → Nuevo → save Vicent Llorens Ferrer. 2. Go back to the company → Personas. 3. Open Vicent's card.
- Expected: the row shows what I need to reach the person (phone, e-mail). After saving I return to the company. On Vicent's card the company name is a link.
- Actual: the row reads "Vicent Llorens Ferrer · Persona · 24873519P · — · —" (Población and Responsable without labels), with no phone or e-mail. After saving I land on Vicent's card, not on the company. On Vicent's card the company is only a value inside the editable "Empresa" picker, with no link and nothing in the header.
- Screenshot: img/carmen-01.png

### 06. "Comercial" on a confirmed order is a link to a page I may not open
- Severity: minor
- Where: P2026-0016 (Confirmado) → Detalles → Comercial "Carmen Ruiz", 1280×800
- Steps: 1. Click the blue name "Carmen Ruiz" under Comercial.
- Expected: no link for the sales role, or a link to something I can see.
- Actual: it opens `/settings/users/…` with "No tienes acceso a esto. Pide a una persona administradora que te dé permiso si lo necesitas."
- Screenshot: img/carmen-05.png

### 07. Board cards are so narrow that customers with similar names look the same
- Severity: minor
- Where: http://127.0.0.1:3300/crm/pipeline, 1280×800
- Steps: 1. Open Embudo now that all five columns fit.
- Expected: enough of the customer name, or the full name on hover, to tell customers apart.
- Actual: "Suministro para… / Reformas Tu…" (Reformas Turia) and "Reforma de cocinas —… / Reformas Tu…" (Reformas Turianova) cannot be told apart, and there is no tooltip. "Mantenimien" is cut off by the ⋯ button without an ellipsis.
- Screenshot: img/carmen-08.png

### 08. Leaving a half-filled form through Ctrl+K gives no warning
- Severity: minor
- Where: http://127.0.0.1:3300/crm/contacts/new, 1280×800
- Steps: 1. New contact: type the name "Ferran Puig" and the phone "600 000 414". 2. Ctrl+K → `Facturas` → Intro.
- Expected: the same "Tienes cambios sin guardar. ¿Salir de todos modos?" as for sidebar links.
- Actual: it goes straight to Facturas. Browser Back brought the typed values back this time.
- Screenshot: img/carmen-09.png (the half-filled form with the palette open, just before Intro)

### 09. Phone: a typed date is refused without saying the format, and picking a day sets 00:00
- Severity: minor
- Where: http://127.0.0.1:3300/crm/activities/new at 390×844
- Steps: 1. Tap "Vencimiento". The phone shows a number keypad. 2. Type `051220260945` and Guardar. 3. Separately, open the calendar and tap a day.
- Expected: the digits are formatted to 05/12/2026 09:45, or the error tells me the format. A tapped day gets a sensible hour, or "Hora" stays empty and is required.
- Actual: "Introduce una fecha válida.", although the placeholder "dd/mm/aaaa hh:mm" needs "/" and ":", which a number keypad does not always have. Tapping a day fills "Hora" with 00:00. If I tap "Listo" without looking, the call is saved for midnight. The calendar route works well when I set the hour.
- Screenshot: img/carmen-10.png

### 10. Quantities sold by weight have no unit on the quote, on the PDF or in the stock warning
- Severity: minor
- Where: order lines, quote PDF, "Confirmar" dialog, 1280×800
- Steps: 1. Add "Clavos de acero 50 mm" (sold per kg), quantity 3,25. 2. Download the PDF. 3. Confirm the order.
- Expected: "3,25 kg" on screen and on the PDF, and "36,5 kg → 33,25 kg" in the confirmation.
- Actual: "3,25" everywhere, and "Clavos de acero 50 mm: disponible 36,5 → 33,25". The customer cannot tell whether that is kilos or boxes.
- Screenshot: img/carmen-13.png

## What worked well
- Creating the company and the person took two minutes. The CIF ` b97854129 ` with spaces and in lower case was saved as `B97854129`. A double click on Guardar made only one company. Saves took about 0.2 s.
- "Personas" → Nuevo pre-fills Persona and the company. The new deal from the company card pre-fills the contact, the stage "Nuevo" and me as Responsable.
- Accent-free search now works everywhere I tried: `raco` in the customer picker, `guia practica` and `inalambrico` in the product picker, phone numbers with or without spaces.
- VAT per rate (21 % and 4 %) is right to the cent on screen and on the PDF, before and after the change. The PDF now has the logo, "España", and the company phone, e-mail and website.
- The order history now tells the full story after the quote was sent: every added line, and every quantity change with old → new amount.
- The confirm dialog still shows the stock impact per product. Once confirmed, the order header is locked, with a clear notice.
- The undo preview reads like a sentence: "Empresa: Bar Restaurante El Racó S.L. → Reformas Turianova S.L.".
- When I edited the same contact in two tabs, the second save said "Carmen Ruiz ha guardado este registro mientras lo editabas. Lo que has escrito sigue en el formulario: recarga para ver la versión actual." There was a "Recargar" button, and my typing stayed in the form.
- On the phone the date picker fits, the hour field works, and the call and e-mail buttons are at the top of the card. "Mis actividades" groups Vencidas / Hoy / Próximas clearly.
- Pages load in under 1 s (Presupuestos 0,6 s, Embudo 1,0 s, Mis actividades 1,0 s on the phone).
