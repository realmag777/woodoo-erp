# Pablo Gómez (warehouse, `almacen@woodoo.test`) — round 2

Build: `WooDoo · 0df17a3` (user menu) · Errands done: 6 of 6, plus 11 re-checks. Session: about 20 minutes (app clock 2:47–3:00). Video: `.tmp/qa/pablo-r2/video/`

Data I left behind: new product HER-011 "Juego de llaves Allen 1,5-10 mm (9 piezas)" (0 in stock); photos (4000×3000 JPEG, 5,1 MB) on HER-008 Alicate universal 180 mm and JAR-003 Manguera de riego 15 m; +24 Destornillador plano 6 mm (6 → 30); +3,5 kg Clavos de acero 50 mm, plus my own −1/+1 slip on the same product (net 0); counts: Tacos de nailon 9 → 11, Nivel de burbuja 2 → 1, Escuadras 22 → 12 **undone** (back to 22); P2026-0009 delivered in two albaranes A2026-0007 (partial) and A2026-0008 (the rest) → "Entregado"; I also validated the waiting draft A2026-0002 (10 m cable, P2026-0004 → now fully delivered). **P2026-0013 is still "Entregado en parte" and untouched**, for Javier's partial-invoice errand.

## Re-check of round-1 "Fix now" findings

| R1 # | Finding | Result | Notes |
|---|---|---|---|
| 01 | Duplicate SKU wipes the form, error doesn't name the field | **fixed** | Everything I typed stayed (also the category picker). Red box "Hay 1 campo que revisar / SKU: Este valor ya existe en otro registro. Escribe uno distinto." and the same text under the SKU field. I changed only the SKU and saved. (Small wish below, finding 07.) |
| 02 | Chosen photo lost when pressing "Guardar" | **fixed** | No second button any more: choosing the file uploads it right away ("Subiendo imagen…", then the toast "Imagen guardada" with "Deshacer", about 1,5 s for a 5 MB photo). It stays after a reload (reduced to 2000×1500). |
| 03 | "ud" product accepts 1,5 | **fixed** | `2,4` on Destornillador → "Este producto se cuenta en unidades enteras: escribe un número sin decimales." Hint: "En unidades enteras: por ejemplo 5 si entran, -2 si salen." For the kg product the hint is "Por ejemplo 5 o -2,5" and 3,5 was accepted. In "Crear albarán", 4,5 packs → "Este producto se vende en unidades enteras…". |
| 04 | Phone product list: bare "22" | **fixed** | Card now reads "Precio de venta: 21,90 € · Disponible: 18 ud · Activo: Sí". |
| 05 | New products start inactive; Tipo / Unidad empty | **fixed** | Activo on, Tipo "Producto", Unidad "ud" by default. |
| 06 | "Tipo de IVA: Ninguno", blank IVA in the bulk editor, "Categoría: Ninguno" | **fixed** | Form starts with "IVA general"; the bulk editor shows "IVA general" for my HER-011. Categoría is now a search box ("Escribe para buscar"), no "Ninguno". |
| 09 | Ajustar stock starts in recount; receipts show as "Ajuste" | **fixed** | Dialog opens on "Entrada / salida (±)". My supplier deliveries show as "Entrada" (a negative one as "Salida"); recounts as "Ajuste". Toast "Stock ajustado: de 39 a 38 kg" with "Deshacer". |
| 10 | "sales.order" / "sales.delivery" on stock moves | **fixed** | "Pedido P2026-0009" / "Albarán A2026-0007" as links, on the moves list and on the product's Stock tab (desktop and phone). |
| 11 | Double click on "Validar" opens and closes the dialog | **fixed** | Double click leaves "¿Validar el albarán A2026-0007?" open; validated in under 1 s. |
| 12 | Draft albarán's "Pedido" looks editable | **fixed** | "Pedido P2026-0009" is read-only text and a link to the order. |
| 16 | Phone palette shows keyboard hints | **fixed** | Only "Cerrar" at the bottom. |

All 11 fixed. Also the stock-moves filter "Tipo de origen" is back (Pedido / Albarán / Ajuste manual).

## Findings

### 01. Product search only finds the words in their exact order: "martillo carpintero" finds nothing
- Severity: major (the stock look-up on the phone is my main use of the app)
- Where: `/inventory/products`, 390×844 (the same on 1280×800 and in the search palette)
- Steps: 1. On the phone, ☰ → Productos. 2. Search `martillo carpintero`, then `tacos nailon`, then `llave allen`.
- Expected: "Martillo de carpintero 500 g", "Tacos de nailon 8 mm (bolsa de 100)", "Juego de llaves Allen…" — everyone leaves out "de" and the sizes when typing on a phone.
- Actual: "Sin resultados. Ningún registro coincide con la búsqueda o los filtros." for all three. The palette says "Ningún resultado". Searches that copy the name in order work (`camiseta tecnica` → Camiseta técnica de manga larga, accents are fine now, `PIN-002` → Esmalte sintético…). So it searches the typed text as one piece, not as separate words.
- Screenshot: img/pablo-01.png

### 02. Undoing a stock count: the only way is a hidden "…" menu on the move's history
- Severity: major (I could not find it the normal way; it took me several minutes)
- Where: product → Stock tab; `/inventory/moves`; `/inventory/moves/<id>`, 1280×800
- Steps: 1. Recount Escuadras de refuerzo (22 → 12) and let the toast disappear. 2. I realise the 8 reserved packs were on another shelf; I want to undo the count. 3. Look on the product's Stock tab, the product's Historial, the moves list, the dashboard.
- Expected: a "Deshacer" next to my own adjustment where I see it (product Stock tab or moves list), or at least on the move page as a button.
- Actual: none of those places offer it; the stock count does not even appear in the product's own "Historial". The only way: Movimientos de stock → open the move → in the right-hand Historial, the "…" button ("Acciones de la entrada") → "Deshacer operación". A colleague would make a second, opposite adjustment by hand instead.
- Screenshot: img/pablo-02.png

### 03. Undo of a count: scary warning, and afterwards the list doesn't say it was undone
- Severity: minor
- Where: undo preview on the move page; `/inventory/moves`
- Steps: 1. "Deshacer operación" on the count "Recuento mensual pasillo 2" (−10). 2. Read the preview. 3. Apply and look at the moves list.
- Expected: a preview saying plainly "Stock 12 → 22 ud, se añade un movimiento +10 que anula el recuento", and afterwards the two moves marked (e.g. reason "Anulación de: Recuento mensual pasillo 2", or the original showing "Anulado").
- Actual: the preview is mostly good ("Stock de Escuadras de refuerzo 40 mm (pack de 4): 12 → 22 ud", "No se borra nada: se añadirá 1 registro opuesto…"), but it also shows the yellow warning "Deshacer sobrescribe los cambios hechos después de esta operación." — for a +10 move nothing is overwritten, and it made me hesitate. The button reads "Deshacer en 1 registro" (odd). After applying, the toast says "Cambio deshecho en 1 registro"; the moves list then shows two rows "Ajuste −10 Recuento mensual pasillo 2" and "Ajuste 10 Recuento mensual pasillo 2" — they look like two counts. The original move's page still shows "Anula el movimiento: —" and nothing says it was undone (only the "…" menu has gone, which is correct: no double undo).
- Screenshot: img/pablo-03.png

### 04. A count that matches the stock cannot be recorded
- Severity: minor
- Where: product → Ajustar stock → "Nueva cantidad (recuento)"
- Steps: Tuercas hexagonales M8, 8 in stock; I count 8; reason "Recuento mensual pasillo 2"; Ajustar.
- Expected: the count is saved (0 change) so that there is a record "counted on 1 Dec, correct" — the monthly count is about proving that.
- Actual: refused: "Con esta cantidad el stock no cambia." Nothing is recorded, so in the history this product looks never counted.
- Screenshot: img/pablo-04.png

### 05. "En almacén" / "Disponible" on the product form have no unit
- Severity: minor
- Where: product page, Detalles, section Stock, 1280×800
- Actual: "En almacén 38 / Disponible 35,5" for a product in kg; the list, the Stock tab and the dialog all say "kg" / "ud". With decimals and no unit I can't tell kilos from units at a glance.
- Screenshot: img/pablo-05.png

### 06. Moves filter: product list runs two names on one line, no search; dates wrap in three lines
- Severity: minor
- Where: `/inventory/moves` → Filtros, 1280×800
- Actual: in the "Producto" list some entries share a line ("Cinta métrica 5 m ☐ Clavos de acero 50 mm", "Disolvente universal 1 l ☐ Duplicado de llaves"), so it's easy to tick the wrong box; it is a 43-item list with no search box (services included, which never have moves). In the table behind, the Fecha column wraps to "1 dic / 2026, / 2:54", so only about 10 moves fit on the screen.
- Screenshot: img/pablo-06.png

### 07. Duplicate SKU error doesn't say which product already has it
- Severity: minor
- Where: `/inventory/products/new`
- Steps: SKU `HER-005` on a new product → Guardar.
- Expected: "Este SKU ya lo tiene «Juego de llaves combinadas 8-19 mm» (HER-005)" — so I know whether it's the same article (then I shouldn't create it) or just a numbering clash.
- Actual: "Este valor ya existe en otro registro. Escribe uno distinto." Correct and the form is kept, but I had to open another tab to find which product it was.
- Screenshot: img/pablo-07.png

### 08. The product list shows only "Disponible", the recount asks for "en almacén"
- Severity: minor
- Where: `/inventory/products` and Ajustar stock → recount
- Steps: 1. Before counting, I wrote down the numbers from the product list (Escuadras "14 ud"). 2. On the shelf I counted the packs and compared them with 14.
- Expected: the list (or at least the phone card) shows both "En almacén" and "Disponible", since that's what I compare when counting.
- Actual: the list only has "Disponible" (Clavos: 36,5 kg), while the dialog says "39 kg en almacén". Earlier I mixed the two up on Escuadras (list 14, en almacén 22, 8 reserved) and entered a wrong count of 12, which removed 10 packs; I had to undo it (finding 02). The dialog does say "en almacén", so it's partly my mistake, but a new colleague would make the same one.
- Screenshot: img/pablo-08.png (list), img/pablo-08b.png (dialog)

## Errands

1. Delivery of 24 ud (Destornillador plano, 6 → 30) and 3,5 kg (Clavos de acero 50 mm, sold in kg, 35,5 → 39): done; whole-number rule per unit works (see re-check 03).
2. Duplicate SKU on purpose, then fix only the SKU: done; double click on Guardar created one product only.
3. Phone photos on two products without image (Alicate, Manguera): done by choosing the file only.
4. Three counts (Tacos 9 → 11, Nivel 2 → 1, Escuadras 22 → 12) plus one refused equal count (Tuercas); undo of the Escuadras count after reading the preview: done (findings 02–04, 08).
5. P2026-0009 delivered in two parts (A2026-0007, A2026-0008); order went Confirmado → Entregado en parte → Entregado; stock and reservations right (Escuadras reserved 8 → 4 → 0). Moves filtered by "Tipo de origen = Albarán": 14 rows, only albarán moves, readable "Albarán A2026-0008" links. Done.
6. Phone look-up without accents and by SKU: done; accents fine, SKU fine, multi-word fails (finding 01).

## What worked well
- Every round-1 "fix now" item I reported is really fixed, and the fixes hold in new situations (e.g. the whole-number rule also applies in "Crear albarán").
- Photo upload is now one step and fast; big phone photos are reduced automatically.
- Stock toasts say exactly what happened ("Stock ajustado: de 39 a 38 kg") with Deshacer, which saved me when I typed −1 instead of +1.
- The undo preview of a stock count shows the real stock change ("12 → 22 ud"), and once undone the move can't be undone twice.
- Partial deliveries: the second "Crear albarán" offers only what's pending ("Pendiente 4 de 8"); order lines show an "Entregado" column.
- Phone product cards and the Stock tab on the phone are clear and labelled; pages open in about 1 s, saves in about 1 s, the undo preview and apply in about 1,5–2,5 s.
- Permissions still right for my role: no invoices, contacts read-only.
