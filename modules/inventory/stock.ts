// Stock services of the inventory module (DIRECTRICES 3.5, 3.6): every change of stock is a stock
// move written through the core (the write context's `insert`: validated by the model, written as
// the actor under RLS, audited under the operation, `record.inventory.stock_move.saved` in the
// same transaction). Levels are read from the moves only (view app.inventory_stock_levels).
// Writes for one product are serialised by a transaction advisory lock (DIRECTRICES 2.7: never a
// session lock), so a level read and the move written after it cannot interleave with another
// write of the same product. The services take it before reading a level; the moves table's guard
// takes the same lock on every insert, so moves from any other path (an undo's opposite move)
// wait too.
import "server-only";

import { randomUUID } from "node:crypto";

import type { PreviewResult } from "@/core/changes";
import { withActor, type Actor, type Tx } from "@/core/db";
import type { Engine } from "@/core/engine";
import { searchWords } from "@/core/fields/relation-choices";
import { escapeLike } from "@/core/fields/sql";
import { can, requirePermission } from "@/core/permissions/can";
import { checkVersion, RecordError, type WriteContext } from "@/core/records";

import type {
  ProductForLine,
  ReleaseInput,
  StockImpact,
  StockMoveInput,
  StockMoveRef,
  StockSource,
} from "./api";
import { MAIN_WAREHOUSE_ID, PRODUCT_SUBJECT } from "./models";
import {
  fromThousandths,
  quantityText,
  STOCK_MOVE_SUBJECT,
  toThousandths,
  type MoveKind,
} from "./moves";

const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const subjectPattern = /^[a-z][a-z0-9_]*\.[a-z][a-z0-9_]*$/;

export interface StockLevel {
  /** Thousandths. */
  readonly onHand: number;
  readonly reserved: number;
  readonly available: number;
  /** How many moves the product has in the warehouse: the version a stock adjustment carries. */
  readonly moves: number;
}

const thousandths = (value: string | null | undefined) => toThousandths(value ?? "0") ?? 0;

/** Serialises the stock writes of one product (until the transaction ends). */
export async function lockProduct(tx: Tx, productId: string): Promise<void> {
  await tx`select pg_advisory_xact_lock(hashtextextended(${`inventory.stock:${productId}`}, 0))`;
}

/** The levels of a product in a warehouse, read as the transaction's actor. */
export async function readLevel(
  tx: Tx,
  productId: string,
  warehouseId: string = MAIN_WAREHOUSE_ID,
): Promise<StockLevel> {
  const [row] = await tx<
    { on_hand: string; reserved: string; available: string; move_count: string }[]
  >`
    select on_hand::text, reserved::text, available::text, move_count::text
    from app.inventory_stock_levels
    where product_id = ${productId}::uuid and warehouse_id = ${warehouseId}::uuid
  `;
  return {
    onHand: thousandths(row?.on_hand),
    reserved: thousandths(row?.reserved),
    available: thousandths(row?.available),
    moves: Number(row?.move_count ?? 0),
  };
}

export interface ProductRow {
  readonly id: string;
  readonly sku: string;
  readonly name: string;
  readonly kind: "product" | "service";
  readonly unit: string;
  readonly salePrice: number;
  readonly taxRateId: string | null;
  readonly active: boolean;
  /** Thousandths, or null. */
  readonly minStock: number | null;
}

/** An active (not deleted) product the actor may read, or null. */
export async function readProduct(tx: Tx, productId: string): Promise<ProductRow | null> {
  if (!uuidPattern.test(productId)) return null;
  const [row] = await tx<
    {
      id: string;
      sku: string;
      name: string;
      kind: "product" | "service";
      unit: string;
      sale_price: string;
      tax_rate_id: string | null;
      active: boolean;
      min_stock: string | null;
    }[]
  >`
    select id::text, sku, name, kind, unit, sale_price::text, tax_rate_id, active,
      min_stock::text
    from app.inventory_products
    where id = ${productId}::uuid and deleted_at is null
  `;
  if (!row) return null;
  return {
    id: row.id,
    sku: row.sku,
    name: row.name,
    kind: row.kind,
    unit: row.unit,
    salePrice: Number(row.sale_price),
    taxRateId: row.tax_rate_id,
    active: row.active,
    minStock: row.min_stock === null ? null : thousandths(row.min_stock),
  };
}

/** What a source still holds reserved of a product (reservations less releases), thousandths. */
export async function reservedBy(tx: Tx, source: StockSource, productId: string): Promise<number> {
  const [row] = await tx<{ reserved: string | null }[]>`
    select sum(quantity)::text as reserved
    from app.inventory_stock_moves
    where source_subject = ${source.subject} and source_id = ${source.id}::uuid
      and product_id = ${productId}::uuid and kind in ('reservation', 'release')
  `;
  return thousandths(row?.reserved);
}

/** The products a source still holds reserved, with how much (thousandths, > 0). */
export async function reservationsOf(
  tx: Tx,
  source: StockSource,
): Promise<{ productId: string; reserved: number }[]> {
  const rows = await tx<{ product_id: string; reserved: string }[]>`
    select product_id::text, sum(quantity)::text as reserved
    from app.inventory_stock_moves
    where source_subject = ${source.subject} and source_id = ${source.id}::uuid
      and kind in ('reservation', 'release')
    group by product_id
    having sum(quantity) > 0
    order by product_id
  `;
  return rows.map((row) => ({ productId: row.product_id, reserved: thousandths(row.reserved) }));
}

// --- Public API -------------------------------------------------------------------------------------

export async function getProductForLine(actor: Actor, id: string): Promise<ProductForLine | null> {
  await requirePermission(actor, PRODUCT_SUBJECT, "read");
  return withActor(actor, async (tx) => {
    const product = await readProduct(tx, id);
    if (!product) return null;
    const level = product.kind === "service" ? null : await readLevel(tx, product.id);
    return {
      id: product.id,
      sku: product.sku,
      name: product.name,
      kind: product.kind,
      unit: product.unit,
      salePrice: product.salePrice,
      taxRateId: product.taxRateId,
      active: product.active,
      available: level ? quantityText(level.available) : null,
    };
  });
}

/**
 * The unit of each product (deleted ones too: a document line keeps its product), by id, as the
 * actor reads them; empty for an actor without read on products (round 2: a unit after every
 * quantity).
 */
export async function productUnits(
  actor: Actor,
  ids: readonly string[],
): Promise<ReadonlyMap<string, string>> {
  const wanted = [...new Set(ids.filter((id) => uuidPattern.test(id)))];
  if (wanted.length === 0 || !(await can(actor, PRODUCT_SUBJECT, "read"))) return new Map();
  const rows = await withActor(
    actor,
    (tx) => tx<{ id: string; unit: string }[]>`
      select id::text, unit from app.inventory_products where id in ${tx(wanted)}
    `,
  );
  return new Map(rows.map((row) => [row.id, row.unit]));
}

/** Active products whose SKU or name contains `query`, by name (the sales lines' search). */
export async function searchProducts(
  actor: Actor,
  query: string,
  limit = 10,
): Promise<ProductForLine[]> {
  await requirePermission(actor, PRODUCT_SUBJECT, "read");
  const text = typeof query === "string" ? query.trim().slice(0, 100) : "";
  if (text === "") return [];
  const max = Math.min(Math.max(Math.trunc(limit) || 10, 1), 20);
  // Case- and accent-insensitive (app.search_text, core_search migration); every word typed in
  // the SKU or the name, in any order ("tacos nailon", round 2 P01).
  return withActor(actor, async (tx) => {
    const matches = searchWords(text).map((word) => {
      const pattern = escapeLike(word);
      return tx`(app.search_text(sku) like '%' || app.search_text(${pattern}) || '%'
        or app.search_text(name) like '%' || app.search_text(${pattern}) || '%')`;
    });
    const match = matches.reduce((all, one) => tx`${all} and ${one}`);
    const rows = await tx<{ id: string }[]>`
      select id::text from app.inventory_products
      where deleted_at is null and active and ${match}
      order by name, id
      limit ${max}
    `;
    const found: ProductForLine[] = [];
    for (const row of rows) {
      const product = await readProduct(tx, row.id);
      if (!product) continue;
      const level = product.kind === "service" ? null : await readLevel(tx, product.id);
      found.push({
        id: product.id,
        sku: product.sku,
        name: product.name,
        kind: product.kind,
        unit: product.unit,
        salePrice: product.salePrice,
        taxRateId: product.taxRateId,
        active: product.active,
        available: level ? quantityText(level.available) : null,
      });
    }
    return found;
  });
}

/**
 * What reserving `lines` would do to each stockable product's available stock (main warehouse):
 * quantities summed per product, services and unknown products left out, products in id order.
 */
export async function stockImpact(
  actor: Actor,
  lines: readonly { readonly productId: string; readonly quantity: number }[],
): Promise<StockImpact[]> {
  await requirePermission(actor, PRODUCT_SUBJECT, "read");
  const wanted = new Map<string, number>();
  for (const line of lines) {
    const quantity = toThousandths(line.quantity);
    if (quantity === null || quantity <= 0 || !uuidPattern.test(line.productId)) continue;
    wanted.set(line.productId, (wanted.get(line.productId) ?? 0) + quantity);
  }
  const ids = [...wanted.keys()].sort();
  return withActor(actor, async (tx) => {
    const impacts: StockImpact[] = [];
    for (const productId of ids) {
      const product = await readProduct(tx, productId);
      if (!product || product.kind === "service") continue;
      const level = await readLevel(tx, productId);
      const after = level.available - (wanted.get(productId) ?? 0);
      impacts.push({
        productId,
        name: product.name,
        unit: product.unit,
        available: quantityText(level.available),
        after: quantityText(after),
        negative: after < 0,
      });
    }
    return impacts;
  });
}

function requireInsert(context: WriteContext): NonNullable<WriteContext["insert"]> {
  // A context the core built (record service, change sets, records.operation) has it.
  if (!context.insert) throw new Error("stock moves need a write context of the core");
  return context.insert;
}

function invalid(field: string, messageKey: string): RecordError {
  return new RecordError(
    "invalid",
    { subject: STOCK_MOVE_SUBJECT },
    { issues: [{ field, messageKey }] },
  );
}

/** A positive quantity with at most three decimals, in thousandths. */
function positiveQuantity(quantity: unknown): number {
  const value = typeof quantity === "number" ? toThousandths(quantity) : null;
  if (value === null || value <= 0) throw invalid("quantity", "inventory.errors.quantity");
  return value;
}

function checkSource(source: StockSource): void {
  if (!subjectPattern.test(source.subject) || !uuidPattern.test(source.id)) {
    throw invalid("source", "inventory.errors.moveSource");
  }
}

function checkReason(reason: unknown): string {
  const text = typeof reason === "string" ? reason.trim() : "";
  if (text === "" || text.length > 500) throw invalid("reason", "inventory.errors.reason");
  return text;
}

/** A stockable product for a document move: null for a service; refused when it is unknown. */
async function stockedProduct(tx: Tx, productId: string): Promise<ProductRow | null> {
  const product = await readProduct(tx, productId);
  if (!product) throw invalid("product", "inventory.errors.moveProduct");
  return product.kind === "service" ? null : product;
}

export interface MoveValues {
  readonly productId: string;
  readonly kind: MoveKind;
  /** Signed thousandths. */
  readonly quantity: number;
  readonly reason: string;
  readonly source?: StockSource;
  readonly warehouseId?: string;
}

/** Writes one move in the context's operation. */
export async function writeMove(context: WriteContext, move: MoveValues): Promise<StockMoveRef> {
  const record = await requireInsert(context)(
    STOCK_MOVE_SUBJECT,
    {
      product: move.productId,
      warehouse: move.warehouseId ?? MAIN_WAREHOUSE_ID,
      kind: move.kind,
      quantity: fromThousandths(move.quantity),
      reason: move.reason,
      ...(move.source ? { source_subject: move.source.subject, source_id: move.source.id } : {}),
    },
    { internal: true },
  );
  return { id: record.id, quantity: quantityText(move.quantity) };
}

export async function reserve(
  context: WriteContext,
  input: StockMoveInput,
): Promise<StockMoveRef | null> {
  checkSource(input.source);
  const quantity = positiveQuantity(input.quantity);
  const reason = checkReason(input.reason);
  await lockProduct(context.tx, input.productId);
  if (!(await stockedProduct(context.tx, input.productId))) return null;
  return writeMove(context, {
    productId: input.productId,
    kind: "reservation",
    quantity,
    reason,
    source: input.source,
  });
}

export async function release(
  context: WriteContext,
  input: ReleaseInput,
): Promise<StockMoveRef | null> {
  checkSource(input.source);
  const wanted = input.quantity === undefined ? null : positiveQuantity(input.quantity);
  const reason = checkReason(input.reason);
  await lockProduct(context.tx, input.productId);
  if (!(await stockedProduct(context.tx, input.productId))) return null;
  const held = await reservedBy(context.tx, input.source, input.productId);
  const quantity = wanted === null ? held : Math.min(wanted, held);
  if (quantity <= 0) return null;
  return writeMove(context, {
    productId: input.productId,
    kind: "release",
    quantity: -quantity,
    reason,
    source: input.source,
  });
}

export async function issue(
  context: WriteContext,
  input: StockMoveInput,
): Promise<StockMoveRef | null> {
  checkSource(input.source);
  const quantity = positiveQuantity(input.quantity);
  const reason = checkReason(input.reason);
  await lockProduct(context.tx, input.productId);
  if (!(await stockedProduct(context.tx, input.productId))) return null;
  return writeMove(context, {
    productId: input.productId,
    kind: "out",
    quantity: -quantity,
    reason,
    source: input.source,
  });
}

// --- Stock adjustment ---------------------------------------------------------------------------

/** Units counted in whole pieces: no 57,5 screwdrivers (user testing P01). */
export const WHOLE_UNITS: readonly string[] = ["ud"];

/** Refuses a fraction (thousandths not a multiple of 1000) for a product counted in pieces. */
export function checkWhole(unit: string, quantity: number): void {
  if (WHOLE_UNITS.includes(unit) && quantity % 1000 !== 0) {
    throw invalid("quantity", "inventory.adjust.errors.whole");
  }
}

/**
 * The kind of an adjustment's move: a count (`set`) is an adjustment; an addition is an
 * "Entrada" and a removal a "Salida" (goods received, a breakage), as people read the history.
 */
export function adjustKind(mode: AdjustInput["mode"], delta: number): MoveKind {
  if (mode === "set") return "adjustment";
  return delta > 0 ? "in" : "out";
}

export interface AdjustInput {
  readonly productId: string;
  /** `set`: the counted quantity; `delta`: a change (signed). */
  readonly mode: "set" | "delta";
  /** Thousandths. */
  readonly quantity: number;
  readonly reason: string;
  /** The level's version the person saw (`StockLevel.moves`): stale-write check. */
  readonly expectedVersion: string;
}

export interface AdjustResult {
  readonly operationId: string;
  readonly moveId: string;
  /** Thousandths, before and after. */
  readonly from: number;
  readonly to: number;
  readonly unit: string;
  /** The stock's version after the adjustment (the number of moves): what the next one carries. */
  readonly version: string;
}

/**
 * "Ajuste de stock" (SPEC, DIRECTRICES 3.5): one adjustment move — to a counted quantity or by a
 * change — with a required reason, as one operation of kind `inventory_adjust`, undoable (the
 * undo writes the opposite move). Refused when the stock changed since the person looked at it
 * (RecordError `stale`), for a service, without change, or below zero.
 */
export async function adjustStock(
  engine: Engine,
  actor: Actor,
  input: AdjustInput,
): Promise<AdjustResult> {
  await requirePermission(actor, STOCK_MOVE_SUBJECT, "write");
  const reason = checkReason(input.reason);
  const named = await withActor(actor, (tx) => readProduct(tx, input.productId));
  if (!named) throw new RecordError("not_found", { subject: PRODUCT_SUBJECT });
  const { operationId, result } = await engine.records.operation(
    actor,
    {
      kind: "inventory_adjust",
      subject: STOCK_MOVE_SUBJECT,
      summary: {
        key: "inventory.operations.adjust",
        params: { product: named.name.slice(0, 200) },
      },
    },
    async (context) => {
      await lockProduct(context.tx, input.productId);
      const product = await readProduct(context.tx, input.productId);
      if (!product) throw new RecordError("not_found", { subject: PRODUCT_SUBJECT });
      if (product.kind === "service") throw invalid("product", "inventory.errors.serviceStock");
      checkWhole(product.unit, input.quantity);
      const level = await readLevel(context.tx, product.id);
      checkVersion(STOCK_MOVE_SUBJECT, { version: String(level.moves) }, input.expectedVersion);
      const target = input.mode === "set" ? input.quantity : level.onHand + input.quantity;
      if (target < 0) throw invalid("quantity", "inventory.adjust.errors.negative");
      if (target > 999_999_999_999) throw invalid("quantity", "inventory.errors.quantity");
      const delta = target - level.onHand;
      if (delta === 0) throw invalid("quantity", "inventory.adjust.errors.noChange");
      const move = await writeMove(context, {
        productId: product.id,
        kind: adjustKind(input.mode, delta),
        quantity: delta,
        reason,
      });
      return {
        moveId: move.id,
        from: level.onHand,
        to: target,
        unit: product.unit,
        version: String(level.moves + 1),
      };
    },
  );
  return { operationId, ...result };
}

export interface AdjustPreview {
  readonly preview: PreviewResult;
  readonly product: { readonly id: string; readonly sku: string; readonly name: string };
  readonly unit: string;
  /** Thousandths, on hand now and after. */
  readonly from: number;
  readonly to: number;
}

/**
 * The preview of a stock adjustment (the MCP tool): the same checks as "Ajuste de stock" — a
 * stockable product, a reason, a change, never below zero — as a change set of kind
 * `inventory_adjust` holding the adjustment move, applied with the common `apply`. The move is
 * the change computed now; a stock move recorded between the preview and the apply is not
 * overwritten (the change is added to it).
 */
export async function previewAdjust(
  engine: Engine,
  actor: Actor,
  input: Omit<AdjustInput, "expectedVersion">,
): Promise<AdjustPreview> {
  await requirePermission(actor, STOCK_MOVE_SUBJECT, "write");
  const reason = checkReason(input.reason);
  const { product, level } = await withActor(actor, async (tx) => {
    const found = await readProduct(tx, input.productId);
    if (!found) throw new RecordError("not_found", { subject: PRODUCT_SUBJECT });
    if (found.kind === "service") throw invalid("product", "inventory.errors.serviceStock");
    checkWhole(found.unit, input.quantity);
    return { product: found, level: await readLevel(tx, found.id) };
  });
  const target = input.mode === "set" ? input.quantity : level.onHand + input.quantity;
  if (target < 0) throw invalid("quantity", "inventory.adjust.errors.negative");
  if (target > 999_999_999_999) throw invalid("quantity", "inventory.errors.quantity");
  const delta = target - level.onHand;
  if (delta === 0) throw invalid("quantity", "inventory.adjust.errors.noChange");
  const preview = await engine.changes.previewPlan(actor, {
    kind: "inventory_adjust",
    subject: STOCK_MOVE_SUBJECT,
    summary: {
      key: "inventory.operations.adjust",
      params: { product: product.name.slice(0, 200) },
    },
    requests: [
      {
        op: "create",
        subject: STOCK_MOVE_SUBJECT,
        id: randomUUID(),
        values: {
          product: product.id,
          warehouse: MAIN_WAREHOUSE_ID,
          kind: adjustKind(input.mode, delta),
          quantity: fromThousandths(delta),
          reason,
        },
      },
    ],
  });
  return {
    preview,
    product: { id: product.id, sku: product.sku, name: product.name },
    unit: product.unit,
    from: level.onHand,
    to: target,
  };
}
