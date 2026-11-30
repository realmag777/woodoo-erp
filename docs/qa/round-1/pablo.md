# Pablo Gómez (warehouse, `almacen@woodoo.test`) — round 1

Build: `WooDoo · 9a5f9d7` (from the user menu) · Errands done: 7 of 7. Session: about 25 minutes (19:41–20:05). Video: `.tmp/qa/pablo/video/`

Data I left behind (for whoever checks after me): new products HER-011 "Taladro percutor 850 W con maletín", HER-012 "Sierra de calar 650 W", PIN-008 "Pistola de silicona profesional", each with a 4000×3000 JPEG of about 5 MB; +50 booked on those and on the low-stock items; bulk changes on Herramientas (cost +3 % undone, sale prices rounded to ,95 still applied); delivery notes A2026-0007 (partial) and A2026-0008 (the rest) for P2026-0009; a +1/−1 return on Martillo de carpintero; Destornillador plano 6 mm went to 57,5 and was corrected back to 57.

## Findings

### 01. A duplicate SKU wipes the whole new-product form, and the error doesn't name the field
- Severity: major
- Where: `/inventory/products/new`, 1280×800
- Steps: 1. Productos → Nuevo. 2. Fill SKU `FIJ-009` (it already exists: "Taco químico"), name, category, type, unit, sale price `6,95`, cost `3,10`, minimum stock `20` and a description. 3. Guardar.
- Expected: the form keeps what I typed, and the error points at the SKU field ("Ya existe un producto con el SKU FIJ-009").
- Actual: the red box at the top says "Otro registro ya usa alguno de estos valores." SKU, Nombre, prices, Stock mínimo and Descripción are all empty again (only the selects keep their values), so I have to type everything a second time. The message doesn't say which value is the problem.
- Screenshot: img/pablo-01.png

### 02. If I choose a photo and press "Guardar", the app says "Guardado" but the photo is thrown away
- Severity: major
- Where: product page, e.g. `/inventory/products/<id>` (Sierra de calar 650 W), 1280×800
- Steps: 1. Open a product that has no image. 2. "Elegir archivo" → pick a phone photo; the file name shows next to the button. 3. Change Stock mínimo and press the form's "Guardar" button at the bottom (not "Subir imagen"). 4. Reload.
- Expected: the photo is saved along with the form, or at least I get a warning that it has not been uploaded yet.
- Actual: the toast says "Guardado", the file name is still shown, but the image is never uploaded. After a reload it shows "Sin imagen" again. On a busy day I would walk away thinking the photo was saved. (When I do press "Subir imagen", a 5 MB 4000×3000 JPEG uploads fine in about 1.5 s.)
- Screenshot: img/pablo-02.png

### 03. Stock of a product counted in "ud" accepts fractions: 57,5 screwdrivers
- Severity: major (wrong stock saved)
- Where: product → "Ajustar stock" dialog, 1280×800
- Steps: 1. Destornillador plano 6 mm (unit `ud`) → Ajustar stock → "Sumar o restar". 2. Type `1,5` (I meant 15), reason "Recuento caja abierta". 3. Ajustar.
- Expected: for a unit product, the dialog refuses decimals ("Este producto se cuenta en unidades enteras").
- Actual: accepted. Stock is now "En almacén 57,5 ud / Disponible 57,5 ud". The dialog's own hint even says "Por ejemplo 5 o -2,5", whatever the unit. I corrected it with −0,5. Selling or delivering half a screwdriver should be impossible.
- Screenshot: img/pablo-06.png

### 04. On the phone, the product list shows the stock number with no label
- Severity: major (it's the one thing I look up on the phone)
- Where: `/inventory/products?q=martillo`, 390×844
- Steps: 1. On the phone, ☰ → Productos. 2. Search "martillo".
- Expected: "Disponible: 22 ud" (and ideally En almacén) clearly labelled on the card.
- Actual: the card reads "HER-001 Herramientas Producto 14,95 € / 22 Sí". "22" and "Sí" have no label, so a new colleague can't tell that 22 is the stock and "Sí" means active. Screen readers do get labels ("Disponible: 22"), but they are not visible.
- Screenshot: img/pablo-07.png

### 05. New products start as "Activo: off"
- Severity: minor
- Where: `/inventory/products/new`, 1280×800
- Steps: Productos → Nuevo and look at the "Activo" switch.
- Expected: a new product is active by default (I'm creating it because it just arrived and will be sold).
- Actual: the switch is off. I turned it on every time. Someone who doesn't notice creates products that sales can't find. Also, Tipo and Unidad start empty although nearly everything is "Producto" / "ud".
- Screenshot: img/pablo-09.png

### 06. "Tipo de IVA: Ninguno" on new products, shown differently in each screen
- Severity: minor (confusing; I don't know if the product will be invoiced with VAT)
- Where: product form and `/inventory/bulk-editor`
- Steps: 1. Create a product and leave Tipo de IVA as it is. 2. Look at it in the Editor masivo.
- Expected: the same wording everywhere, e.g. "Por defecto de la empresa (IVA general 21 %)".
- Actual: the form shows "Ninguno" (which reads like "no VAT"), with the small hint "Vacío: el tipo por defecto de la empresa". The bulk-editor "Tipo de IVA" column is blank for my 3 new products, while all the seed products show "IVA general". Also "Categoría: Ninguno" should be "Ninguna" (categoría is feminine).
- Screenshot: img/pablo-10.png (HER-011 and HER-012 rows have an empty IVA cell)

### 07. No warning when I create a second product with exactly the same name
- Severity: minor
- Where: `/inventory/products/new`
- Steps: Create "Taladro percutor 750 W" with a new SKU HER-011 (I didn't know HER-004 already had that name).
- Expected: a hint like "Ya existe un producto con este nombre (HER-004)".
- Actual: saved without comment. The list then shows two identical "Taladro percutor 750 W" lines with different prices and stock. I renamed mine to "Taladro percutor 850 W con maletín".
- Screenshot: img/pablo-11.png

### 08. Search doesn't tolerate a typo or a missing dash in the SKU
- Severity: minor
- Where: `/inventory/products`, 390×844 (the same happens on desktop and in the Ctrl K palette)
- Steps: search `Martilo`, `HER001`, `HER 001`.
- Expected: Martillo de carpintero / HER-001 are found (the SKU without a dash is how people read it off a label).
- Actual: "Sin resultados" for all three. `her-001` (lower case) and `martillo` do work.
- Screenshot: img/pablo-12.png

### 09. "Ajustar stock" starts in "Nueva cantidad (recuento)": typing the delivered quantity overwrites the stock
- Severity: minor
- Where: product → Ajustar stock
- Steps: 1. Tacos de nailon (9 in stock) → Ajustar stock. 2. Type `50` (the quantity that arrived) without noticing the radio buttons. 3. Ajustar.
- Expected: when goods arrive, the obvious action is "add". Either default to "Sumar o restar" or show "9 → 50" before applying.
- Actual: the stock became 50 instead of 59. To be fair, the toast says "Stock ajustado: de 9 a 50 ud" with "Deshacer", so I noticed. But it applies straight away with no preview. There is also no "Entrada / recepción" type for supplier deliveries: everything I booked appears as "Ajuste" in the history (only the seed's "Inventario inicial" is "Entrada"). A stock adjustment also doesn't appear in the product's "Historial" on the right (only on the Stock tab).
- Screenshot: img/pablo-14.png

### 10. Technical names "sales.order" / "sales.delivery" in the stock history
- Severity: minor
- Where: product → Stock tab (phone and desktop), `/inventory/moves` column "Documento de origen"
- Expected: "Pedido" / "Albarán" (or the document number as a link).
- Actual: "sales.order", "sales.delivery".
- Screenshot: img/pablo-08.png

### 11. A double click on "Validar" opens the confirmation and closes it again at once
- Severity: minor
- Where: `/sales/deliveries/<id>` (draft albarán), 1280×800
- Steps: double-click "Validar".
- Expected: the confirmation stays open (or the second click is ignored).
- Actual: the second click lands on the dark backdrop, the dialog closes, and nothing seems to happen. A single click works: "¿Validar el albarán A2026-0008? … Validar albarán". A double click on "Crear albarán" in the order's dialog did **not** create two delivery notes, which is good.
- Screenshot: img/pablo-13.png

### 12. On a draft albarán the "Pedido" field looks editable, but saving a change is refused
- Severity: minor
- Where: `/sales/deliveries/<id>` (draft)
- Steps: open a draft albarán, choose another order in "Pedido*" (all 17 orders are offered, including cancelled ones, by number only), Guardar.
- Expected: the field is read-only (as on a validated albarán).
- Actual: "El albarán conserva su número y su pedido." The data is safe, but why offer the choice at all? Also, on the albarán page "Pedido P2026-0009" is plain text, not a link back to the order (img/pablo-17.png).
- Screenshot: img/pablo-05.png

### 13. Pending changes in the bulk editor: sidebar links silently do nothing
- Severity: minor
- Where: `/inventory/bulk-editor`, 1280×800
- Steps: edit a cell (Stock mínimo 3 → 4), then click "Productos" in the sidebar.
- Expected: the same dialog the browser's Back button shows ("¿Salir sin aplicar los cambios? … Seguir editando / Descartar y salir").
- Actual: nothing happens. The links are disabled with only a hover tooltip, and they don't look disabled. Back does show the dialog. In the same screenshot: after the grid scrolls to the edited cell, the "Precio de venta" column is cut to "5 €" with a header showing just a pencil, and the counter reads "Seleccionar los 1" / "0 seleccionados de 1".
- Screenshot: img/pablo-04.png

### 14. Bulk history doesn't say what the change was
- Severity: minor
- Where: Editor masivo → Historial
- Expected: "Coste +3 %" / "Precio de venta: redondear a ,95".
- Actual: only "Cambio masivo: Coste" and "Cambio masivo: Precio de venta". I could only tell my two operations apart by the order they were listed in. The preview header "Caduca a las 30 nov 2026, 20:05" also reads oddly ("Caduca el 30 nov 2026 a las 20:05").
- Screenshot: img/pablo-15.png (preview: img/pablo-03.png)

### 15. Albarán PDF is thin for the warehouse
- Severity: minor
- Where: albarán → Descargar PDF (`A2026-0008.pdf`)
- Expected: SKU and unit per line, the delivery note from the order ("Entrega en obra, calle de Cuba 18"), a "Recibí / firma" box for the customer.
- Actual: only Descripción + Cantidad. The company address ends in "Valencia, ES" but the customer's in "Valencia, España".
- Screenshot: — (PDF saved at `.tmp/qa/pablo/dl/A2026-0008.pdf`)

### 16. The command palette on the phone shows keyboard hints
- Severity: minor
- Where: 390×844, search icon in the top bar
- Actual: "Flechas para moverte, Intro para elegir, Esc para cerrar. Intro Esc" appears at the bottom on a phone that has no arrow keys or Esc key.
- Screenshot: img/pablo-16.png

## Permissions (errand 7): correct
- `/invoicing/invoices` → "No tienes acceso a esto. Pide a una persona administradora…". There is no Facturas menu item, and the palette finds nothing for "factura".
- Ajustes shows only "Mi perfil" and "Claves de acceso". `/settings/users`, `/settings/company`, `/settings/modules`, `/settings/audit`, `/crm/deals`, `/sales/orders/new` are all refused with the same clear page.
- Contactos are read-only for me (no Nuevo, no editable fields): good, I only need addresses.

## What worked well
- A big phone photo (4000×3000, about 5 MB) uploads in about 1.5 s and shows as a thumbnail in the list. No crash.
- Prices typed with a comma (`59,90`, `74,50`) are saved correctly in the form and in the grid.
- Bulk editor: filter by category → "Seleccionar los 12" → +3 % cost. The preview listed all 12 products with old → new values, all checked by hand and correct (e.g. 38,50 → 39,66; 11,20 → 11,54). Rounding to ,95 skipped the one product already at ,95 and said so. Undoing the older operation from Historial restored the costs and left the rounded prices alone.
- Partial delivery is easy: "Crear albarán" asks how much of each line goes now and pre-fills the rest the second time. Stock and reservations were exactly right (Tornillos chapa 30 → 28 → 26, reserved 4 → 2 → 0), and the order went Confirmado → Entregado en parte → Entregado.
- When two tabs edit the same product, the second save gets a clear message: "Alguien ha cambiado este registro mientras lo editabas. Recarga la página para ver los cambios y vuelve a hacer los tuyos." Nothing was overwritten.
- The low-stock list updated as expected and emptied after my bookings. Later it picked up new items oversold by sales (Atornillador at −1, Escalera at −2), which is exactly what I want to see.
- The notification bell showed Lucía's @mention and took me straight to the note on the product.
- Pages are quick: most screens under 2 s, a stock adjustment about 1.5 s, bulk preview/apply 2.5–3 s.
