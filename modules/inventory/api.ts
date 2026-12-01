// Public API of the inventory module (DIRECTRICES 1.3): what sales (stage 5) calls to put a product
// on a document line and to move its stock. The only file other modules may import (besides
// `import type` of the manifest).
//
// - `getProductForLine`, `searchProducts` and `stockImpact` run as the given actor: read
//   permission on products first, then RLS.
// - `reserve`, `release` and `issue` write stock moves inside the caller's operation: they take the
//   write context the caller's operation runs in (`WriteContext` of @/core/records: a sales
//   module's own `engine.records.operation`, or the context its event handler received), so the
//   moves commit or roll back with the document, are audited under the same operation, and are
//   undone with it (the opposite moves of 3.6). Services have no stock: these answer null for them.
//   The database lets a sales document move stock as the person confirming or delivering it, with
//   write on the document instead of write on stock moves (app.inventory_document_move_allowed).
//
// The queries load on first call (stock.ts is server-only; the manifest is also read by the
// proxy, which must not load database code).
import type { Actor } from "@/core/db";
import type { WriteContext } from "@/core/records";

import type { StockLine } from "./hooks";

export type {
  SalesDeliveryValidatedEvent,
  SalesOrderCancelledEvent,
  SalesOrderConfirmedEvent,
  StockLine,
  StockLowEvent,
  StockMovedEvent,
} from "./hooks";

/** What a document line needs of its product. */
export interface ProductForLine {
  readonly id: string;
  readonly sku: string;
  readonly name: string;
  readonly kind: "product" | "service";
  /** `ud`, `kg`, `l`, `m` or `h`. */
  readonly unit: string;
  /** Sale price in integer cents (EUR). */
  readonly salePrice: number;
  /** One of the company's tax rate ids (Settings); null: the company's default rate. */
  readonly taxRateId: string | null;
  readonly active: boolean;
  /** Available stock in the main warehouse, decimal text ("12.500"); null for a service. */
  readonly available: string | null;
}

/** The document a move comes from, e.g. `{ subject: "sales.order", id }`. */
export interface StockSource {
  readonly subject: string;
  readonly id: string;
}

export interface StockMoveInput {
  readonly productId: string;
  /** Positive, in the product's unit, at most three decimals. */
  readonly quantity: number;
  readonly source: StockSource;
  /** Why (shown in the product's history), e.g. the document's number. */
  readonly reason: string;
}

export interface ReleaseInput extends Omit<StockMoveInput, "quantity"> {
  /** Omitted: everything the source still holds reserved of the product. */
  readonly quantity?: number;
}

/** What confirming a document would do to one product's available stock. */
export interface StockImpact {
  readonly productId: string;
  readonly name: string;
  /** `ud`, `kg`, `l`, `m` or `h`. */
  readonly unit: string;
  /** Available stock now and after the document's lines are reserved, decimal text ("-2.000"). */
  readonly available: string;
  readonly after: string;
  /** The stock would go below zero (allowed, flagged in the preview). */
  readonly negative: boolean;
}

/** A written move. */
export interface StockMoveRef {
  readonly id: string;
  /** Signed by kind, decimal text. */
  readonly quantity: string;
}

export interface InventoryApi {
  /** One product the actor may read (not deleted), or null. Throws PermissionError without read. */
  getProductForLine(actor: Actor, id: string): Promise<ProductForLine | null>;
  /**
   * The unit (`ud`, `kg`, …) of each of these products the actor may read, by id: what a document
   * shows after a quantity. Empty without read on products.
   */
  productUnits(actor: Actor, ids: readonly string[]): Promise<ReadonlyMap<string, string>>;
  /**
   * Active products the actor may read whose SKU or name contains `query` (case-insensitive), by
   * name, at most `limit` (default 10, at most 20). Throws PermissionError without read.
   */
  searchProducts(actor: Actor, query: string, limit?: number): Promise<ProductForLine[]>;
  /**
   * The stock impact of reserving `lines` (summed per product; services left out), read as the
   * actor: available now and after, for a document's preview. Throws PermissionError without read.
   */
  stockImpact(actor: Actor, lines: readonly StockLine[]): Promise<StockImpact[]>;
  /** Reserves stock for the source (a `reservation` move). Null for a service. */
  reserve(context: WriteContext, input: StockMoveInput): Promise<StockMoveRef | null>;
  /**
   * Releases stock the source reserved (a `release` move), at most what it still holds. Null when
   * nothing is left to release, or for a service.
   */
  release(context: WriteContext, input: ReleaseInput): Promise<StockMoveRef | null>;
  /** Takes stock out for the source (an `out` move, e.g. a delivery note). Null for a service. */
  issue(context: WriteContext, input: StockMoveInput): Promise<StockMoveRef | null>;
}

declare module "@/core/modules/types" {
  interface ModuleApiMap {
    inventory: InventoryApi;
  }
}

/**
 * A quantity with its product's unit, as people read it ("3,25 kg", round 2 C10): the unit's label
 * from the inventory catalog (`label`: the view's translator); a line without a product (free
 * text) keeps the number alone.
 */
export function withUnit(
  text: string,
  unit: string | undefined,
  label: (key: string) => string,
): string {
  return unit ? `${text} ${label(`inventory.units.${unit}`)}` : text;
}

const stock = () => import("./stock");

export const inventoryApi: InventoryApi = {
  getProductForLine: async (actor, id) => (await stock()).getProductForLine(actor, id),
  productUnits: async (actor, ids) => (await stock()).productUnits(actor, ids),
  searchProducts: async (actor, query, limit) =>
    (await stock()).searchProducts(actor, query, limit),
  stockImpact: async (actor, lines) => (await stock()).stockImpact(actor, lines),
  reserve: async (context, input) => (await stock()).reserve(context, input),
  release: async (context, input) => (await stock()).release(context, input),
  issue: async (context, input) => (await stock()).issue(context, input),
};
