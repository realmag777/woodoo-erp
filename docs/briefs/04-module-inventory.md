# Task brief — Stage 4: Module Productos e Inventario (`inventory`) with the bulk editor

Uses only core APIs (module manifest, models, record service, change-set engine, slots, hooks, custom fields, upload helper from 2.6). SPEC "Module: Productos e Inventario" + "Bulk editor"; DIRECTRICES 3.5, 13; design.md section 3 (data grid), 11.7 (bulk editor), 13 (preview → confirm → undo).

Stage 4 runs as two tasks: **4a** products, stock, moves, low stock; **4b** bulk editor grid.

## 4a — Products and stock

1. **Models** (custom jsonb + GIN, audited, soft delete, RLS): `inventory.category` (name, parent optional); `inventory.product` (SKU unique, name, category, kind product | service, unit (ud, kg, l, m, h), sale price (money), cost (money), tax rate (reference to a core tax rate id from Settings, 9.1), active, image (upload helper: PNG/JPEG/WebP ≤ 1 MB, 14.5), minimum stock (numeric 12,3), description; `paletteSearch: true`); `inventory.warehouse` (one seeded "Almacén principal"; data model ready for more, no multi-warehouse UI); `inventory.stock_move` (product, warehouse, kind in | out | adjustment | reservation | release, quantity numeric(12,3) signed by kind, reason (text, required), source subject + source id (e.g. `sales.order`), created by, timestamps) — **append-only** (no update/delete; corrections are new moves — 3.5).
2. **Stock levels** are computed from moves: view `app.inventory_stock_levels(product, warehouse, on_hand, reserved, available)`; no editable stock column anywhere (3.5). Services products have no stock.
3. **Public API** (`api.ts`) for `sales`: `getProductForLine(actor, id)` (name, unit, price, tax rate, available), `reserve(actor, { productId, qty, source })`, `release(…)`, `issue(actor, { productId, qty, source })` (out move), all creating moves inside the caller's operation (same transaction). **Events listened**: `sales.order.confirmed` → reserve lines; `sales.order.cancelled` → release; `sales.delivery.validated` → release reservation + out move — registered by `inventory` through `on()` (the core knows nothing of either module). Undo strategy for moves = **compensate** (3.6): undo creates opposite moves linked to the undone operation.
4. **UI**: product list/form/record (record tabs: Stock moves history, plus `record.inventory.product.tabs` for others), "Ajuste de stock" action (dialog: new quantity or delta, reason required → adjustment move, one operation, Undo toast), low-stock list `/inventory/low-stock` (available < minimum), dashboard widget "Low stock" (count + top 5), menu items. Product images shown as thumbnails in lists (lazy, sized).
5. **Events emitted** (`webhookEvents`): `inventory.stock.moved`, `inventory.stock.low` (when available crosses below minimum).
6. **Permissions defaults**: admin/manager delete; warehouse write products, write stock moves (adjustments), read categories; sales read products/stock; readonly read. Capability `bulk` as in core defaults.
7. **Seed** (module minimal): 3 categories, 12 products (incl. 2 services, 2 below minimum, Spanish names, EUR prices, IVA 21/10/4/0), initial stock via `in` moves.

Acceptance 4a: generated access suite green for all models; DB tests: moves append-only, levels correct (in/out/adjust/reserve/release), compensating undo, low-stock event fires once on crossing; e2e desktop + mobile: create product with image (bad file type refused), adjust stock with reason → history shows move → Undo → compensating move; low-stock list and widget; warehouse user can adjust, sales user cannot (refused state); IDOR on another product id for a user without read; module disable/enable hides/restores everything; all checks green.

## 4b — Bulk editor (DIRECTRICES 13, design.md 3 and 11.7)

1. **Reusable grid component** in core (`core/ui/data-grid/`, TanStack Table v9 + TanStack Virtual, cells/editors from the field type registry so built-in and custom fields work): virtualised rows, keyboard navigation (arrows, Enter/F2 edit, Esc cancel, Tab), pending-change highlighting, pending bar (count, Discard, Review changes), max **8 editable columns** chosen from: sale price, cost, tax rate, category, minimum stock, active, + up to 2 custom fields (column chooser), rest read-only.
2. **Bulk operations toolbar** on a selection (by filter = all matching, or by hand): set value; increase/decrease by amount or %; round prices to .99 / .95 / .00; copy one field to another (compatible types); find & replace in text fields. Each produces a change set for the **core change-set engine** (2.3): preview dialog with before → after per record and field, applicable count, flagged "changed since loaded" records, excluded records with reasons, count typed when > 50 (design.md 3.7), apply → batches of 200 → result report (partial if a batch failed), operation in History with **Undo** (warning that later changes are overwritten).
3. Page `/inventory/bulk-editor` (capability `bulk` + write on products); history page `/inventory/bulk-editor/history` listing bulk operations (who, when, actor type, count, status) with Undo.
4. Inline cell edits are just pending changes and go through the same preview/apply (13.1: no bulk write without preview).

Acceptance 4b: unit tests for each bulk operation (rounding, %, copy, find/replace, type compatibility), change-set generation; DB tests (13.4): preview count = applied count, wrong count refused, undo restores all values, partial batch report; e2e desktop (grid) + mobile (grid falls back to a list with the toolbar, per design.md): select by filter "category = Camisetas", increase price 10 %, round .99, preview shows N records with before → after, type count (> 50 in a seeded scenario) → apply → history → undo → values restored; keyboard-only edit of 3 cells → review → apply; a user without `bulk` gets the refused state; `prod` project: no CSP violations on the grid; measured gzip size of the grid bundle recorded in design.md; all checks green.

## Carried over from 2.4

- 4b: "select all matching the filter" in the generic list (2.4 has page selection only) feeds the bulk editor and bulk operations.
- 4b: 2.4 lists are a server-rendered table without TanStack Table; the bulk grid adds TanStack Table + Virtual and records the measured bundle size in design.md.

## Carried over from 2.6a review

- The upload helper keeps every old object so undo can restore a previous image; product images will multiply this. Add a cleanup job (`withSystem`, listed in `systemJobs` and `docs/service-role-usage.md`) that removes objects no longer referenced by any current row **and** older than the undo window, for both `company` and the product image bucket, with a test.

## Carried over from 3b review

- 4a — **Stale-write check in the core**: a save carries the version the user saw (e.g. `updated_at` or a row version); if the record changed meanwhile, the save is refused with a "changed meanwhile, reload" message (form, pipeline board move, stock adjustment), with DB/service tests and an e2e with two sessions. The bulk editor's "changed since loaded" flag (4b) uses the same mechanism.
- 4a — `e2e/audit-csp.spec.ts`: replace the retry-until-open loop on the date-picker click with a single click and a longer timeout on the calendar assertion.
- 4a — Lint rule: only `core/logger.ts` and `proxy.ts` may import `core/log-core.ts`.
- 4a — Touch drag on the CRM board has no e2e (mobile moves through the menu): add one touch-drag e2e at 800 px.

## Carried over from 4a review (do in 4b)

- Bulk paths that write stock moves must insert them in product-id order: every move insert takes the per-product advisory lock `inventory.stock:<id>`, so two concurrent bulk applies in different orders can deadlock (Postgres aborts one).
- `tests/security/rate-limit.test.ts` "counts concurrent hits exactly" timed out once in the Linux container (30 parallel connections over Docker to the pooler): make it robust (fewer parallel hits or a longer timeout) without weakening what it proves.
- The bulk editor's "changed since loaded" uses the 4a version mechanism (`expectedVersion` on change-set items) and the `announceWritten` channel after undo.

## DIRECTRICES sections

1.1–1.9, 2.3–2.5, 3.1–3.6, 4.1–4.4, 5.1–5.5, 11, 13.1–13.4, 14.1, 14.2, 14.5.
