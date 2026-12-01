// The inventory module against the local database (DIRECTRICES 3.5, 3.6, 8.1, 8.3, 14.1): moves are
// append-only (grants and the guard), levels come from the moves (in, out, adjustment, reservation,
// release), a stock adjustment is one undoable operation whose undo writes the opposite move,
// `inventory.stock.low` fires once on the crossing, the stale-write check of the adjustment, the
// command's answers, the listeners of the sales events with fixture events, the public API, the
// product rules (tax rate, services, category in use) and product images.
import { randomUUID } from "node:crypto";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { closeDb, withActor, type Actor } from "@/core/db";
import { createEngine, type Engine } from "@/core/engine";
import { createMemoryOutbox, type MemoryOutbox } from "@/core/hooks";
import { createMemoryModuleStateStore } from "@/core/modules";
import { PermissionError } from "@/core/permissions";
import type { WriteContext } from "@/core/records";
import {
  readRecordImage,
  recordImageResponse,
  uploadRecordImage,
} from "@/core/storage/record-images";
import { removeObjects } from "@/core/storage/store";
import { createViewContext } from "@/core/views/format";
import { uploadRecordImageForView } from "@/core/views/record-images";
import { auditEntryView } from "@/core/audit/view";
import { timelinePageView } from "@/core/timeline/view";
import coreEs from "@/messages/es.json";
import { pngBytes, svgBytes, oversizedPng } from "@/tests/fixtures/images";
import {
  asSystem,
  closeFixtureDb,
  createTestUser,
  deleteTestUsers,
  fixtureDb,
  skipDb,
  type TestUser,
} from "@/tests/helpers/db";

import { inventoryApi } from "../api";
import { runAdjustStock } from "../commands/adjust-stock";
import es from "../i18n/es.json";
import { lowStock } from "../low-stock";
import { inventory } from "../manifest";
import { MAIN_WAREHOUSE_ID, PRODUCT_IMAGE_MAX_BYTES } from "../models";
import { adjustStock, lockProduct, readLevel, writeMove } from "../stock";

const messages: Record<string, unknown> = { ...coreEs, inventory: es };
const translate = (key: string, params?: Record<string, string | number>) => {
  const found = key
    .split(".")
    .reduce<unknown>(
      (node, part) => (node as Record<string, unknown> | undefined)?.[part],
      messages,
    );
  if (typeof found !== "string") return key;
  return found.replace(/\{(\w+)[^}]*\}/g, (_, name: string) => String(params?.[name] ?? name));
};
const context = createViewContext("es", translate);

describe.skipIf(skipDb)("inventory module", () => {
  let engine: Engine;
  let outbox: MemoryOutbox;
  let manager: TestUser;
  let warehouse: TestUser;
  let sales: TestUser;
  let readonly: TestUser;
  const tag = `inv-${randomUUID().slice(0, 8)}`;
  const products: string[] = [];
  const categories: string[] = [];
  const stored: string[] = [];

  async function product(values: Record<string, unknown> = {}, actor: Actor = manager.actor) {
    const result = await engine.records.save(actor, "inventory.product", {
      values: {
        sku: `${tag}-${products.length + 1}`,
        name: `${tag} producto ${products.length + 1}`,
        kind: "product",
        unit: "ud",
        sale_price: 1000,
        ...values,
      },
    });
    products.push(result.record.id);
    return result.record.id;
  }

  /** Levels in thousandths, as the manager reads them. */
  const level = (productId: string) => withActor(manager.actor, (tx) => readLevel(tx, productId));

  const version = async (productId: string) => String((await level(productId)).moves);

  /** Sets a product's stock with an adjustment as the manager. */
  async function setStock(productId: string, quantity: number, reason = "Recuento") {
    return adjustStock(engine, manager.actor, {
      productId,
      mode: "set",
      quantity: quantity * 1000,
      reason,
      expectedVersion: await version(productId),
    });
  }

  /** Runs `fn` in one operation of kind save on stock moves (as a sales document would). */
  function inOperation<T>(actor: Actor, fn: (context: WriteContext) => Promise<T>) {
    return engine.records.operation(
      actor,
      {
        kind: "save",
        subject: "inventory.stock_move",
        summary: { key: "operations.summary.saved", params: { subject: "inventory.stock_move" } },
      },
      fn,
    );
  }

  const lowEvents = (productId: string) =>
    outbox.records.filter(
      (record) =>
        record.event === "inventory.stock.low" &&
        (record.payload as { productId?: string }).productId === productId,
    );

  beforeAll(async () => {
    outbox = createMemoryOutbox();
    engine = await createEngine([inventory], {
      moduleState: createMemoryModuleStateStore(),
      outbox,
    });
    [manager, warehouse, sales, readonly] = await Promise.all([
      createTestUser("manager"),
      createTestUser("warehouse"),
      createTestUser("sales"),
      createTestUser("readonly"),
    ]);
  });

  afterAll(async () => {
    const ids = (list: string[]) => (list.length > 0 ? list : [randomUUID()]);
    await asSystem(async (tx) => {
      await tx`delete from app.inventory_stock_moves where reverses_move_id is not null
        and product_id in ${tx(ids(products))}`;
      await tx`delete from app.inventory_stock_moves where product_id in ${tx(ids(products))}`;
      await tx`delete from app.inventory_products where id in ${tx(ids(products))}`;
      await tx`delete from app.inventory_categories where id in ${tx(ids(categories))}`;
    });
    if (stored.length > 0) await removeObjects("record-image-store", "inventory", stored);
    await deleteTestUsers([manager, warehouse, sales, readonly].filter(Boolean));
    await closeFixtureDb();
    await closeDb();
  });

  describe("stock moves", () => {
    it("are append-only: no update or delete for anyone, whatever the grants", async () => {
      const id = await product();
      const { moveId } = await setStock(id, 5);
      // As the person: no grant at all.
      await expect(
        withActor(
          manager.actor,
          (tx) => tx`update app.inventory_stock_moves set reason = 'otro' where id = ${moveId}`,
        ),
      ).rejects.toMatchObject({ code: "42501" });
      await expect(
        withActor(
          manager.actor,
          (tx) => tx`delete from app.inventory_stock_moves where id = ${moveId}`,
        ),
      ).rejects.toMatchObject({ code: "42501" });
      // As the table's owner (past grants and RLS): the guard refuses an update, even a system's.
      await expect(
        asSystem(
          (tx) => tx`update app.inventory_stock_moves set reason = 'otro' where id = ${moveId}`,
        ),
      ).rejects.toMatchObject({ code: "42501", constraint_name: "core_append_only" });
      await expect(
        fixtureDb()`delete from app.inventory_stock_moves where id = ${moveId}`,
      ).rejects.toMatchObject({ code: "42501" });
      // The record service and change sets refuse them too.
      await expect(
        engine.records.save(manager.actor, "inventory.stock_move", {
          id: moveId,
          values: { reason: "otro" },
        }),
      ).rejects.toMatchObject({ code: "unsupported" });
      await expect(
        engine.changes.preview(manager.actor, {
          subject: "inventory.stock_move",
          items: [{ op: "update", id: moveId, patch: { reason: "otro" } }],
        }),
      ).rejects.toMatchObject({ code: "unsupported" });
      await expect(
        engine.records.save(manager.actor, "inventory.stock_move", {
          values: {
            product: id,
            warehouse: MAIN_WAREHOUSE_ID,
            kind: "in",
            quantity: 1,
            reason: "x",
          },
        }),
      ).rejects.toMatchObject({ code: "unsupported" });
    });

    it("give levels from moves only: in, out, adjustment, reservation and release", async () => {
      const id = await product();
      const source = { subject: "sales.order", id: randomUUID() };
      await inOperation(manager.actor, async (write) => {
        await write.insert?.(
          "inventory.stock_move",
          { product: id, warehouse: MAIN_WAREHOUSE_ID, kind: "in", quantity: 10, reason: "Compra" },
          { internal: true },
        );
        await inventoryApi.reserve(write, { productId: id, quantity: 4, source, reason: "P-1" });
        await inventoryApi.issue(write, { productId: id, quantity: 1.5, source, reason: "A-1" });
      });
      expect(await level(id)).toEqual({
        onHand: 8_500,
        reserved: 4_000,
        available: 4_500,
        moves: 3,
      });
      // Release at most what the source still holds.
      const released = await inOperation(manager.actor, (write) =>
        inventoryApi.release(write, { productId: id, quantity: 10, source, reason: "P-1" }),
      );
      expect(released.result?.quantity).toBe("-4.000");
      expect(await level(id)).toMatchObject({ onHand: 8_500, reserved: 0, available: 8_500 });
      const nothing = await inOperation(manager.actor, (write) =>
        inventoryApi.release(write, { productId: id, source, reason: "P-1" }),
      );
      expect(nothing.result).toBeNull();
      await setStock(id, 2);
      expect(await level(id)).toMatchObject({ onHand: 2_000, available: 2_000 });
      // The product's read-only fields read the same moves.
      const read = await engine.data.get(readonly.actor, "inventory.product", id);
      expect(read?.record.values).toMatchObject({ on_hand: 2, available: 2 });
    });

    it("refuse a quantity with the wrong sign, a service and an unknown product", async () => {
      const id = await product();
      await expect(
        inOperation(manager.actor, (write) =>
          write.insert!(
            "inventory.stock_move",
            { product: id, warehouse: MAIN_WAREHOUSE_ID, kind: "out", quantity: 3, reason: "x" },
            { internal: true },
          ),
        ),
      ).rejects.toMatchObject({ code: "invalid" });
      const service = await product({ kind: "service", unit: "h" });
      const source = { subject: "sales.order", id: randomUUID() };
      const answered = await inOperation(manager.actor, async (write) => {
        // Services have no stock: the API answers null and writes nothing.
        const none = await inventoryApi.reserve(write, {
          productId: service,
          quantity: 1,
          source,
          reason: "P-2",
        });
        await write.insert!(
          "inventory.stock_move",
          { product: id, warehouse: MAIN_WAREHOUSE_ID, kind: "in", quantity: 1, reason: "x" },
          { internal: true },
        );
        return none;
      });
      expect(answered.result).toBeNull();
      await expect(
        inOperation(manager.actor, (write) =>
          inventoryApi.issue(write, { productId: randomUUID(), quantity: 1, source, reason: "x" }),
        ),
      ).rejects.toMatchObject({ code: "invalid" });
      await expect(
        inOperation(manager.actor, (write) =>
          inventoryApi.reserve(write, { productId: id, quantity: 0.0001, source, reason: "x" }),
        ),
      ).rejects.toMatchObject({ code: "invalid" });
    });

    it("cannot be written by a sales person outside a sales document", async () => {
      const id = await product();
      await expect(
        engine.records.operation(
          sales.actor,
          {
            kind: "save",
            subject: "inventory.stock_move",
            summary: { key: "operations.summary.saved" },
          },
          async () => null,
        ),
      ).rejects.toBeInstanceOf(PermissionError);
      // In an operation of their own on another subject, the row policy still refuses an
      // adjustment (it needs write on stock moves; documents may only reserve, release, issue).
      await expect(
        withActor(
          sales.actor,
          (tx) =>
            tx`insert into app.inventory_stock_moves (product_id, warehouse_id, kind, quantity, reason)
            values (${id}, ${MAIN_WAREHOUSE_ID}, 'adjustment', 5, 'x')`,
        ),
      ).rejects.toMatchObject({ code: "42501" });
    });
  });

  describe("stock adjustment", () => {
    it("is one undoable operation whose undo writes the opposite move", async () => {
      const id = await product();
      await setStock(id, 10);
      const adjusted = await adjustStock(engine, warehouse.actor, {
        productId: id,
        mode: "delta",
        quantity: -3_000,
        reason: "Rotura",
        expectedVersion: await version(id),
      });
      expect(adjusted).toMatchObject({ from: 10_000, to: 7_000, unit: "ud" });
      expect(await level(id)).toMatchObject({ onHand: 7_000 });

      const preview = await engine.changes.previewUndo(warehouse.actor, adjusted.operationId);
      expect(preview.count).toBe(1);
      expect(preview.items[0]).toMatchObject({ op: "create" });
      expect(preview.overwrites).toEqual([]);
      const undone = await engine.changes.apply(warehouse.actor, preview.token as string, 1);
      expect(undone.status).toBe("applied");
      expect(await level(id)).toMatchObject({ onHand: 10_000 });

      const moves = await withActor(
        manager.actor,
        (tx) =>
          tx<
            {
              id: string;
              kind: string;
              quantity: string;
              reverses: string | null;
              reason: string;
            }[]
          >`
          select id::text, kind, quantity::text, reverses_move_id::text as reverses, reason
          from app.inventory_stock_moves where product_id = ${id} order by created_at, id
        `,
      );
      const original = moves.find((move) => move.id === adjusted.moveId);
      const reversal = moves.find((move) => move.reverses === adjusted.moveId);
      // A removal by "goods in / out" is a "Salida"; its undo an "Entrada" (user testing P).
      expect(original).toMatchObject({ kind: "out", quantity: "-3.000", reason: "Rotura" });
      expect(reversal).toMatchObject({ kind: "in", quantity: "3.000", reason: "Rotura" });
      // The opposite move belongs to the undo, which names the undone operation.
      const [operation] = await withActor(
        warehouse.actor,
        (tx) =>
          tx<{ status: string; undone_by: string }[]>`
          select status, undone_by::text from app.core_operations where id = ${adjusted.operationId}
        `,
      );
      expect(operation).toEqual({ status: "undone", undone_by: undone.operationId });
      // An undo is never undone; the reversal cannot be reversed twice either.
      await expect(
        engine.changes.previewUndo(warehouse.actor, undone.operationId),
      ).rejects.toMatchObject({
        code: "undo_of_undo",
      });
      await expect(
        inOperation(manager.actor, (write) =>
          write.insert!(
            "inventory.stock_move",
            {
              product: id,
              warehouse: MAIN_WAREHOUSE_ID,
              kind: "in",
              quantity: 3,
              reason: "Otra",
              reverses_move: adjusted.moveId,
            },
            { internal: true },
          ),
        ),
      ).rejects.toMatchObject({ code: "conflict" });
    });

    it("waits for the product's lock in an undo: no move lands between a level read and its move", async () => {
      const id = await product();
      await setStock(id, 10);
      const adjusted = await adjustStock(engine, manager.actor, {
        productId: id,
        mode: "delta",
        quantity: 4_000,
        reason: "Entrada",
        expectedVersion: await version(id),
      });
      const preview = await engine.changes.previewUndo(manager.actor, adjusted.operationId);
      // Another writer holds the product's stock lock (as a "set to" adjustment does between its
      // level read and its move).
      const held = fixtureDb().reserve();
      const holder = await held;
      try {
        await holder`begin`;
        await holder`select pg_advisory_xact_lock(hashtextextended(${`inventory.stock:${id}`}, 0))`;
        let undone = false;
        const undo = engine.changes
          .apply(manager.actor, preview.token as string, preview.count)
          .then((result) => {
            undone = true;
            return result;
          });
        // The undo's opposite move waits for the lock: nothing written meanwhile.
        await new Promise((resolve) => setTimeout(resolve, 600));
        expect(undone).toBe(false);
        expect(await level(id)).toMatchObject({ onHand: 14_000, moves: 2 });
        await holder`commit`;
        expect((await undo).status).toBe("applied");
      } finally {
        holder.release();
      }
      expect(await level(id)).toMatchObject({ onHand: 10_000, moves: 3 });
    });

    it("ends at the counted quantity when an undo and a count race (parallel transactions)", async () => {
      const id = await product();
      await setStock(id, 10);
      const adjusted = await adjustStock(engine, manager.actor, {
        productId: id,
        mode: "delta",
        quantity: 4_000,
        reason: "Entrada",
        expectedVersion: await version(id),
      });
      const preview = await engine.changes.previewUndo(manager.actor, adjusted.operationId);
      const counted = 7_000;
      // A count that does not check the version (an API caller would): only the lock orders them.
      const count = engine.records.operation(
        warehouse.actor,
        { kind: "inventory_adjust", subject: "inventory.stock_move", summary: { key: "x.y" } },
        async (write) => {
          await lockProduct(write.tx, id);
          const seen = await readLevel(write.tx, id);
          await new Promise((resolve) => setTimeout(resolve, 300));
          return writeMove(write, {
            productId: id,
            kind: "adjustment",
            quantity: counted - seen.onHand,
            reason: "Recuento",
          });
        },
      );
      await new Promise((resolve) => setTimeout(resolve, 50));
      const undo = engine.changes.apply(manager.actor, preview.token as string, preview.count);
      await Promise.all([count, undo]);
      // The count started first and holds the lock: the undo's -4 comes after it, as in a serial
      // run — never the count computed from a level the undo changed meanwhile (7 + 4 = 11).
      expect((await level(id)).onHand).toBe(counted - 4_000);
    });

    it("is refused when the stock changed since it was shown (stale-write check)", async () => {
      const id = await product();
      await setStock(id, 5);
      const seen = await version(id);
      await setStock(id, 8, "Otro recuento");
      await expect(
        adjustStock(engine, warehouse.actor, {
          productId: id,
          mode: "set",
          quantity: 6_000,
          reason: "Recuento",
          expectedVersion: seen,
        }),
      ).rejects.toMatchObject({ code: "stale" });
      expect(await level(id)).toMatchObject({ onHand: 8_000 });
    });

    it("refuses no change, below zero, a service, and people without write on moves", async () => {
      const id = await product();
      await setStock(id, 2);
      const base = { productId: id, reason: "Recuento", expectedVersion: await version(id) };
      await expect(
        adjustStock(engine, manager.actor, { ...base, mode: "set", quantity: 2_000 }),
      ).rejects.toMatchObject({ code: "invalid" });
      await expect(
        adjustStock(engine, manager.actor, { ...base, mode: "delta", quantity: -3_000 }),
      ).rejects.toMatchObject({ code: "invalid" });
      const service = await product({ kind: "service", unit: "h" });
      await expect(
        adjustStock(engine, manager.actor, {
          ...base,
          productId: service,
          mode: "set",
          quantity: 1_000,
          expectedVersion: "0",
        }),
      ).rejects.toMatchObject({ code: "invalid" });
      await expect(
        adjustStock(engine, sales.actor, { ...base, mode: "set", quantity: 1_000 }),
      ).rejects.toBeInstanceOf(PermissionError);
      await expect(
        adjustStock(engine, manager.actor, {
          ...base,
          productId: randomUUID(),
          mode: "set",
          quantity: 1,
        }),
      ).rejects.toMatchObject({ code: "not_found" });
    });

    it("answers the dialog: localized field errors, the stale message, success with the operation", async () => {
      const id = await product();
      await setStock(id, 4);
      const expectedVersion = await version(id);
      const blank = await runAdjustStock(engine, warehouse.actor, context, {
        productId: id,
        mode: "set",
        quantity: "abc",
        reason: " ",
        expectedVersion,
      });
      expect(blank).toMatchObject({
        status: "error",
        fieldErrors: {
          quantity: [es.adjust.errors.quantity],
          reason: [es.adjust.errors.reason],
        },
      });
      const same = await runAdjustStock(engine, warehouse.actor, context, {
        productId: id,
        mode: "set",
        quantity: "4",
        reason: "Recuento",
        expectedVersion,
      });
      expect(same).toMatchObject({
        status: "error",
        fieldErrors: { quantity: [es.adjust.errors.noChange] },
      });
      // A product counted in "ud" takes whole numbers only (P01).
      const half = await runAdjustStock(engine, warehouse.actor, context, {
        productId: id,
        mode: "delta",
        quantity: "1,5",
        reason: "Recuento caja abierta",
        expectedVersion,
      });
      expect(half).toMatchObject({
        status: "error",
        fieldErrors: { quantity: [es.adjust.errors.whole] },
      });
      const ok = await runAdjustStock(engine, warehouse.actor, context, {
        productId: id,
        mode: "set",
        quantity: "6",
        reason: "Recuento",
        expectedVersion,
      });
      expect(ok).toMatchObject({ status: "ok", message: "Stock ajustado: de 4 a 6 ud" });
      expect(ok.status === "ok" && ok.operationId).toBeTruthy();
      const stale = await runAdjustStock(engine, warehouse.actor, context, {
        productId: id,
        mode: "set",
        quantity: "7",
        reason: "Recuento",
        expectedVersion,
      });
      expect(stale).toEqual({ status: "error", message: coreEs.errors.records.stale });
      const refused = await runAdjustStock(engine, sales.actor, context, {
        productId: id,
        mode: "set",
        quantity: "7",
        reason: "Recuento",
        expectedVersion: await version(id),
      });
      expect(refused).toEqual({ status: "error", message: coreEs.errors.permissions.forbidden });
      expect(await runAdjustStock(engine, warehouse.actor, context, { productId: "x" })).toEqual({
        status: "error",
        message: coreEs.views.errors.generic,
      });
    });
  });

  describe("low stock", () => {
    it("fires inventory.stock.low once on the crossing below the minimum", async () => {
      const id = await product({ min_stock: 5 });
      await setStock(id, 6);
      expect(lowEvents(id)).toHaveLength(0);
      await setStock(id, 4);
      expect(lowEvents(id)).toHaveLength(1);
      expect(lowEvents(id)[0]?.payload).toMatchObject({
        productId: id,
        warehouseId: MAIN_WAREHOUSE_ID,
        available: "4.000",
        minimum: "5.000",
      });
      await setStock(id, 3);
      expect(lowEvents(id)).toHaveLength(1);
      await setStock(id, 10);
      // A reservation takes available stock below the minimum too.
      await inOperation(manager.actor, (write) =>
        inventoryApi.reserve(write, {
          productId: id,
          quantity: 6,
          source: { subject: "sales.order", id: randomUUID() },
          reason: "P-9",
        }),
      );
      expect(lowEvents(id)).toHaveLength(2);
      // Every move is announced with the levels after it.
      const moved = outbox.records.filter(
        (record) =>
          record.event === "inventory.stock.moved" &&
          (record.payload as { productId?: string }).productId === id,
      );
      expect(moved.at(-1)?.payload).toMatchObject({
        kind: "reservation",
        quantity: "6.000",
        onHand: "10.000",
        reserved: "6.000",
        available: "4.000",
        reversesMoveId: null,
      });
    });

    it("lists products below their minimum, largest shortfall first, for readers", async () => {
      // Its own products (not the demo data): far below, just below, enough, inactive, a service.
      const far = await product({ min_stock: 900 });
      const near = await product({ min_stock: 5 });
      const enough = await product({ min_stock: 2 });
      const inactive = await product({ min_stock: 900, active: false });
      const service = await product({ kind: "service", unit: "h" });
      await setStock(far, 1);
      await setStock(near, 4);
      await setStock(enough, 3);
      const list = await lowStock(readonly.actor);
      const ids = (list?.items ?? []).map((item) => item.id);
      expect(ids).toEqual(expect.arrayContaining([far, near]));
      for (const absent of [enough, inactive, service]) expect(ids).not.toContain(absent);
      expect(ids.indexOf(far)).toBeLessThan(ids.indexOf(near));
      expect(list?.items.find((item) => item.id === far)).toMatchObject({
        available: 1_000,
        minimum: 900_000,
      });
      const shortfalls = (list?.items ?? []).map((item) => item.minimum - item.available);
      expect(shortfalls).toEqual([...shortfalls].sort((a, b) => b - a));
      expect(list?.count).toBeGreaterThanOrEqual(2);
      expect((await lowStock(readonly.actor, 1))?.items).toHaveLength(1);
    });
  });

  describe("sales events (fixture events, before the sales module exists)", () => {
    it("reserve on confirm, release on cancel, release and issue on delivery", async () => {
      const a = await product();
      const b = await product();
      const service = await product({ kind: "service", unit: "h" });
      await setStock(a, 10);
      await setStock(b, 5);
      const orderId = randomUUID();
      const emit = (fn: (write: WriteContext) => Promise<void>) => inOperation(manager.actor, fn);

      await emit((write) =>
        engine.modules.hooks.emit(
          "sales.order.confirmed",
          {
            orderId,
            reference: "P2026-0001",
            lines: [
              { productId: a, quantity: 4 },
              { productId: b, quantity: 2 },
              { productId: service, quantity: 3 },
            ],
            operationId: write.operationId,
          },
          write,
        ),
      );
      expect(await level(a)).toMatchObject({ reserved: 4_000, available: 6_000 });
      expect(await level(b)).toMatchObject({ reserved: 2_000, available: 3_000 });

      await emit((write) =>
        engine.modules.hooks.emit(
          "sales.delivery.validated",
          {
            deliveryId: randomUUID(),
            orderId,
            reference: "A2026-0001",
            lines: [{ productId: a, quantity: 3 }],
            operationId: write.operationId,
          },
          write,
        ),
      );
      expect(await level(a)).toMatchObject({ onHand: 7_000, reserved: 1_000, available: 6_000 });

      await emit((write) =>
        engine.modules.hooks.emit(
          "sales.order.cancelled",
          { orderId, reference: "P2026-0001", operationId: write.operationId },
          write,
        ),
      );
      expect(await level(a)).toMatchObject({ onHand: 7_000, reserved: 0 });
      expect(await level(b)).toMatchObject({ onHand: 5_000, reserved: 0 });
    });

    it("need the write context of the sales document", async () => {
      await expect(
        engine.modules.hooks.emit("sales.order.cancelled", {
          orderId: randomUUID(),
          reference: "x",
          operationId: randomUUID(),
        }),
      ).rejects.toThrow();
    });
  });

  describe("history", () => {
    it("names a tax rate by its name in the timeline and the audit log, not by its id", async () => {
      const id = await product({ tax_rate: "iva21" });
      const saved = await engine.records.save(manager.actor, "inventory.product", {
        id,
        values: { tax_rate: "iva10" },
      });
      const page = await timelinePageView(
        engine,
        manager.actor,
        { subject: "inventory.product", recordId: id },
        context,
      );
      const rows = page.entries.flatMap((entry) => (entry.kind === "change" ? entry.changes : []));
      expect(rows).toContainEqual({
        label: es.product.fields.tax_rate,
        before: "IVA general",
        after: "IVA reducido",
      });
      const [audit] = await fixtureDb()<{ id: string }[]>`
        select id::text from app.core_audit_log where operation_id = ${saved.operationId as string}
      `;
      const entry = await auditEntryView(engine, manager.actor, audit?.id as string, context);
      expect(entry?.changes).toContainEqual(
        expect.objectContaining({
          name: "tax_rate_id",
          before: "IVA general",
          after: "IVA reducido",
        }),
      );
    });
  });

  describe("public API", () => {
    it("gives a document line its product, with available stock for products only", async () => {
      const id = await product({ tax_rate: "iva10", sale_price: 1250 });
      await setStock(id, 3);
      expect(await inventoryApi.getProductForLine(sales.actor, id)).toMatchObject({
        id,
        kind: "product",
        unit: "ud",
        salePrice: 1250,
        taxRateId: "iva10",
        active: true,
        available: "3.000",
      });
      const service = await product({ kind: "service", unit: "h" });
      expect(await inventoryApi.getProductForLine(sales.actor, service)).toMatchObject({
        available: null,
      });
      expect(await inventoryApi.getProductForLine(sales.actor, randomUUID())).toBeNull();
      expect(await inventoryApi.getProductForLine(sales.actor, "no-id")).toBeNull();
    });

    it("finds products by every word typed, in any order, without accents (round 2, P01)", async () => {
      const id = await product({ name: `${tag} Martillo de carpintero 500 g` });
      const found = async (query: string) =>
        (await inventoryApi.searchProducts(sales.actor, query)).map((match) => match.id);
      for (const query of [
        `${tag} martillo carpintero`,
        `carpintero   ${tag}  MARTILLO`,
        `${tag}-${products.length} 500`,
      ]) {
        expect(await found(query)).toEqual([id]);
      }
      expect(await found(`${tag} martillo goma`)).toEqual([]);
      // The list (and REST/MCP `q`) too.
      const listed = await engine.data.list(sales.actor, "inventory.product", {
        q: `carpintero ${tag} martillo`,
      });
      expect(listed.rows.map((row) => row.id)).toEqual([id]);
    });
  });

  describe("products", () => {
    it("take a tax rate of the company's only, and services no minimum stock", async () => {
      await expect(product({ tax_rate: "iva99" })).rejects.toMatchObject({ code: "invalid" });
      const id = await product({ tax_rate: "iva4" });
      const schema = await engine.resolver.getModelSchema("inventory.product", sales.actor);
      const tax = schema.field("tax_rate");
      expect(tax?.type === "choice" && tax.options.map((option) => option.value)).toEqual([
        "iva21",
        "iva10",
        "iva4",
        "iva0",
      ]);
      // The cost is shown only to people who may write products.
      expect(schema.field("cost")).toBeUndefined();
      await expect(product({ kind: "service", unit: "h", min_stock: 2 })).rejects.toMatchObject({
        code: "invalid",
      });
      await setStock(id, 1);
      await expect(
        engine.records.save(manager.actor, "inventory.product", {
          id,
          values: { kind: "service" },
        }),
      ).rejects.toMatchObject({ code: "invalid" });
    });

    it("keep a category that still holds products", async () => {
      const category = await engine.records.save(manager.actor, "inventory.category", {
        values: { name: `${tag} categoría` },
      });
      categories.push(category.record.id);
      await product({ category: category.record.id });
      await expect(
        engine.records.remove(manager.actor, "inventory.category", category.record.id),
      ).rejects.toMatchObject({ code: "invalid" });
      await expect(
        engine.records.save(manager.actor, "inventory.category", {
          id: category.record.id,
          values: { parent: category.record.id },
        }),
      ).rejects.toMatchObject({ code: "invalid" });
    });

    it("take an image: PNG saved and served to readers, SVG and oversized refused", async () => {
      const id = await product();
      const target = { subject: "inventory.product", id, column: "image_path" };
      const refused = await uploadRecordImage(
        engine,
        warehouse.actor,
        target,
        new File([new Uint8Array(svgBytes)], "logo.png", { type: "image/png" }),
      );
      expect(refused).toMatchObject({ status: "refused", reason: "not_an_image" });
      const tooLarge = await uploadRecordImage(
        engine,
        warehouse.actor,
        target,
        new File([new Uint8Array(oversizedPng(PRODUCT_IMAGE_MAX_BYTES))], "big.png"),
      );
      expect(tooLarge).toMatchObject({ status: "refused", reason: "too_large" });
      await expect(
        uploadRecordImage(
          engine,
          sales.actor,
          target,
          new File([new Uint8Array(pngBytes)], "a.png"),
        ),
      ).rejects.toBeInstanceOf(PermissionError);

      const saved = await uploadRecordImage(
        engine,
        warehouse.actor,
        target,
        new File([new Uint8Array(pngBytes)], "foto.png", { type: "image/png" }),
      );
      expect(saved.status).toBe("saved");
      const row = await engine.data.get(readonly.actor, "inventory.product", id);
      const name = row?.record.images.image_path;
      expect(name).toMatch(/^products\/[0-9a-f-]{36}\.png$/);
      stored.push(name as string);
      const image = await readRecordImage(engine, readonly.actor, target);
      expect(image?.mime).toBe("image/png");
      const response = await recordImageResponse(
        engine,
        new Request("http://127.0.0.1/x"),
        sales.actor,
        target,
      );
      expect(response.status).toBe(200);
      expect(response.headers.get("x-content-type-options")).toBe("nosniff");
      expect(
        (await recordImageResponse(engine, new Request("http://127.0.0.1/x"), null, target)).status,
      ).toBe(401);
      expect(
        (
          await recordImageResponse(
            engine,
            new Request("http://127.0.0.1/x", { headers: { "sec-fetch-site": "cross-site" } }),
            sales.actor,
            target,
          )
        ).status,
      ).toBe(403);
      // IDOR: another id, a column that is not an image, a model without images.
      expect(
        await readRecordImage(engine, readonly.actor, { ...target, id: randomUUID() }),
      ).toBeNull();
      expect(
        (
          await recordImageResponse(engine, new Request("http://127.0.0.1/x"), sales.actor, {
            ...target,
            column: "name",
          })
        ).status,
      ).toBe(404);
      // No input points a product at another file: only the upload's own names are accepted.
      await expect(
        engine.records.save(manager.actor, "inventory.product", {
          id,
          values: { image_path: "../company/logos/x.png" },
        }),
      ).rejects.toMatchObject({ code: "invalid" });
      // The form of the record page: localized refusal, the stale check, a save.
      const form = (file: File, version?: string) => {
        const data = new FormData();
        data.set("__subject", "inventory.product");
        data.set("__id", id);
        data.set("__column", "image_path");
        if (version) data.set("__version", version);
        data.set("image", file);
        return data;
      };
      const big = new File([new Uint8Array(oversizedPng(PRODUCT_IMAGE_MAX_BYTES))], "big.png");
      expect(await uploadRecordImageForView(engine, warehouse.actor, form(big), context)).toEqual({
        status: "error",
        message: "La imagen supera los 3 MB incluso reducida. Usa una imagen más pequeña.",
      });
      const before = await engine.data.get(readonly.actor, "inventory.product", id);
      await engine.records.save(manager.actor, "inventory.product", {
        id,
        values: { description: "Cambiado por otra persona" },
      });
      const stale = await uploadRecordImageForView(
        engine,
        warehouse.actor,
        form(new File([new Uint8Array(pngBytes)], "b.png"), before?.record.version),
        context,
      );
      expect(stale).toEqual({ status: "error", message: coreEs.errors.records.stale });
      const fresh = (await engine.data.get(readonly.actor, "inventory.product", id))?.record;
      const accepted = await uploadRecordImageForView(
        engine,
        warehouse.actor,
        form(new File([new Uint8Array(pngBytes)], "b.png"), fresh?.version),
        context,
      );
      expect(accepted).toMatchObject({ status: "saved" });
      const second = (await engine.data.get(readonly.actor, "inventory.product", id))?.record.images
        .image_path;
      expect(second).not.toBe(name);
      stored.push(second as string);
      const badTarget = new FormData();
      badTarget.set("__subject", "inventory.product");
      badTarget.set("__id", "nope");
      expect(await uploadRecordImageForView(engine, warehouse.actor, badTarget, context)).toEqual({
        status: "error",
        message: coreEs.views.errors.generic,
      });
      // The undo of the first upload writes its before-value back (over the later one, 3.6).
      if (saved.status === "saved" && saved.operationId) {
        const preview = await engine.changes.previewUndo(warehouse.actor, saved.operationId);
        await engine.changes.apply(warehouse.actor, preview.token as string, preview.count);
        expect(
          (await engine.data.get(readonly.actor, "inventory.product", id))?.record.images,
        ).toEqual({
          image_path: null,
        });
      }
    });
  });
});
