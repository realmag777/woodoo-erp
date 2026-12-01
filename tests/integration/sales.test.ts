// The sales module against the local database (DIRECTRICES 3.5, 3.6, 8.1, 8.3, 9.1, 14.1): the
// numbering (per year, consecutive, under concurrency), lines and their totals per tax rate, the
// commands' answers (localized field errors), the status flow — Mark as sent, Confirm with the
// stock impact in its preview and the reservation in the same operation, Cancel with the release —
// the undo rules, the events, the lines' lock after confirming, permissions, and the tightened
// sales-source stock move rule (forged, nonexistent and foreign `source_id`). It needs crm and
// inventory, so it lives with the integration tests, which may build an engine of the module list.
import { randomUUID } from "node:crypto";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { closeDb, withActor, type Actor } from "@/core/db";
import { createEngine, type Engine } from "@/core/engine";
import { createMemoryOutbox, type MemoryOutbox } from "@/core/hooks";
import { createMemoryModuleStateStore } from "@/core/modules";
import { PermissionError } from "@/core/permissions";
import { createViewContext } from "@/core/views/format";
import coreEs from "@/messages/es.json";
import { modules } from "@/modules";
import {
  asSystem,
  closeFixtureDb,
  createTestUser,
  deleteTestUsers,
  skipDb,
  type TestUser,
} from "@/tests/helpers/db";

import { runRemoveLine, runSaveLine, runSearchProducts } from "@/modules/sales/commands/lines";
import {
  cancelCommand,
  markSentCommand,
  runConfirm,
  runPreviewConfirm,
} from "@/modules/sales/commands/status";
import es from "@/modules/sales/i18n/es.json";
import { readLines, removeLine, saveLine, type LineInput } from "@/modules/sales/lines";
import { documentTotals } from "@/modules/sales/lib/totals";
import { cancelOrder, markSent, previewConfirm, readOrder } from "@/modules/sales/orders";

const messages: Record<string, unknown> = { ...coreEs, sales: es };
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
const MAIN_WAREHOUSE = "7b1f0000-0000-4000-8000-000000000001";
const year = new Date().getUTCFullYear();

describe.skipIf(skipDb)("sales module", () => {
  let engine: Engine;
  let outbox: MemoryOutbox;
  let manager: TestUser;
  let salesUser: TestUser;
  let warehouse: TestUser;
  let readonly: TestUser;
  const tag = `ven-${randomUUID().slice(0, 8)}`;
  const contacts: string[] = [];
  const products: string[] = [];
  const orders: string[] = [];
  let customer: string;

  async function contact(name = `${tag} cliente ${contacts.length + 1}`) {
    const [row] = await asSystem(
      (tx) => tx<{ id: string }[]>`
        insert into app.crm_contacts (kind, name, tax_id) values ('company', ${name}, 'B12345674')
        returning id::text
      `,
    );
    const id = (row as { id: string }).id;
    contacts.push(id);
    return id;
  }

  /** A product with stock (an `in` move, as a system job), returns its id. */
  async function product(
    stock: number | null,
    values: { tax?: string; price?: number; unit?: string } = {},
  ) {
    const [row] = await asSystem(
      (tx) => tx<{ id: string }[]>`
        insert into app.inventory_products (sku, name, kind, unit, sale_price, tax_rate_id)
        values (${`${tag}-${products.length + 1}`}, ${`${tag} producto ${products.length + 1}`},
          ${stock === null ? "service" : "product"}, ${values.unit ?? "ud"}, ${values.price ?? 1000},
          ${values.tax ?? "iva21"})
        returning id::text
      `,
    );
    const id = (row as { id: string }).id;
    products.push(id);
    if (stock) {
      await asSystem(
        (tx) => tx`
          insert into app.inventory_stock_moves (product_id, warehouse_id, kind, quantity, reason)
          values (${id}::uuid, ${MAIN_WAREHOUSE}::uuid, 'in', ${stock}, 'Inicial')
        `,
      );
    }
    return id;
  }

  async function order(actor: Actor = salesUser.actor, values: Record<string, unknown> = {}) {
    const saved = await engine.records.save(actor, "sales.order", {
      values: { customer, ...values },
    });
    orders.push(saved.record.id);
    return saved;
  }

  const lineInput = (orderId: string, values: Partial<LineInput> = {}): LineInput => ({
    orderId,
    productId: null,
    description: "Línea de texto libre",
    quantity: 1_000,
    unitPrice: 1_000,
    discount: 0,
    taxRateId: "iva21",
    ...values,
  });

  /** Reserved quantity of a product (thousandths), as the manager reads it. */
  async function reserved(productId: string): Promise<number> {
    const [row] = await withActor(
      manager.actor,
      (tx) => tx<{ reserved: string | null }[]>`
        select reserved::text from app.inventory_stock_levels where product_id = ${productId}::uuid
      `,
    );
    return Math.round(Number(row?.reserved ?? 0) * 1000);
  }

  const version = async (orderId: string) =>
    (await withActor(manager.actor, (tx) => readOrder(tx, orderId)))?.version;

  const events = (event: string, orderId: string) =>
    outbox.records.filter(
      (record) =>
        record.event === event && (record.payload as { orderId?: string }).orderId === orderId,
    );

  /** Confirms an order through its preview, as `actor`. */
  async function confirm(orderId: string, actor: Actor = salesUser.actor) {
    const preview = await previewConfirm(engine, actor, { orderId });
    return engine.changes.apply(actor, preview.token as string, preview.count);
  }

  beforeAll(async () => {
    outbox = createMemoryOutbox();
    engine = await createEngine(modules, {
      moduleState: createMemoryModuleStateStore(),
      outbox,
    });
    [manager, salesUser, warehouse, readonly] = await Promise.all([
      createTestUser("manager"),
      createTestUser("sales"),
      createTestUser("warehouse"),
      createTestUser("readonly"),
    ]);
    customer = await contact();
  });

  afterAll(async () => {
    const ids = (list: string[]) => (list.length > 0 ? list : [randomUUID()]);
    await asSystem(async (tx) => {
      await tx`delete from app.inventory_stock_moves where reverses_move_id is not null
        and product_id in ${tx(ids(products))}`;
      await tx`delete from app.inventory_stock_moves where product_id in ${tx(ids(products))}`;
      await tx`delete from app.sales_order_lines where order_id in
        (select id from app.sales_orders where customer_id = any(${ids(contacts)}::uuid[]))`;
      await tx`delete from app.sales_orders where customer_id = any(${ids(contacts)}::uuid[])`;
      await tx`delete from app.inventory_products where id in ${tx(ids(products))}`;
      await tx`delete from app.crm_contacts where id in ${tx(ids(contacts))}`;
    });
    await deleteTestUsers([manager, salesUser, warehouse, readonly].filter(Boolean));
    await closeFixtureDb();
    await closeDb();
  });

  describe("numbering", () => {
    it("gives P<year>-NNNN at creation, consecutive, also under concurrency", async () => {
      const first = await order();
      const number = String(first.record.values.number);
      expect(number).toMatch(new RegExp(`^P${year}-\\d{4,}$`));
      const created = await Promise.all([order(), order(), order()]);
      const seqs = [first, ...created]
        .map((saved) => Number(String(saved.record.values.number).split("-")[1]))
        .sort((a, b) => a - b);
      const start = seqs[0] as number;
      expect(seqs).toEqual([start, start + 1, start + 2, start + 3]);
      expect(first.record.values.status).toBe("draft");
      // The salesperson is whoever creates it, the currency the company's.
      expect(first.record.values.salesperson_id).toBe(salesUser.userId);
    });

    it("finds an order by its number or its customer's name (the command palette)", async () => {
      const { record } = await order();
      const number = String(record.values.number);
      const byNumber = await engine.data.searchTitles(salesUser.actor, "sales.order", number, 5);
      expect(byNumber.map((match) => match.id)).toContain(record.id);
      const byCustomer = await engine.data.searchTitles(
        readonly.actor,
        "sales.order",
        `${tag} cliente 1`,
        20,
      );
      expect(byCustomer.map((match) => match.id)).toContain(record.id);
      expect(byCustomer.find((match) => match.id === record.id)?.title).toBe(number);
    });

    it("never changes and is never given by a person", async () => {
      const { record } = await order();
      await expect(
        withActor(salesUser.actor, async (tx) => {
          await tx`select app.operation_begin('save', 'sales.order', '{}'::jsonb)`;
          await tx`update app.sales_orders set number = 'P1999-0001' where id = ${record.id}::uuid`;
        }),
      ).rejects.toMatchObject({ constraint_name: "sales_orders_number_fixed" });
      await expect(
        withActor(salesUser.actor, async (tx) => {
          await tx`select app.operation_begin('save', 'sales.order', '{}'::jsonb)`;
          await tx`insert into app.sales_orders (number, customer_id)
            values ('P1999-0001', ${customer}::uuid)`;
        }),
      ).rejects.toMatchObject({ constraint_name: "sales_orders_number_fixed" });
    });
  });

  describe("lines and totals", () => {
    it("compute each line on the server and the totals per tax rate", async () => {
      const { record } = await order();
      const hammer = await product(20, { price: 1495 });
      // Seeds by weight: a fraction of a kilo is fine (a product in "ud" is not, P01).
      const seeds = await product(10, { tax: "iva10", price: 990, unit: "kg" });
      await saveLine(engine, salesUser.actor, {
        ...lineInput(record.id),
        productId: hammer,
        description: "Martillo",
        quantity: 2_000,
        unitPrice: 1_495,
        taxRateId: null, // the product's rate
      });
      await saveLine(engine, salesUser.actor, {
        ...lineInput(record.id),
        productId: seeds,
        description: "Semillas",
        quantity: 2_500,
        unitPrice: 399,
        taxRateId: "iva10",
      });
      await saveLine(engine, salesUser.actor, {
        ...lineInput(record.id),
        description: "Instalación",
        unitPrice: 10_000,
        discount: 1_250,
      });
      const lines = await withActor(salesUser.actor, (tx) => readLines(tx, record.id));
      expect(lines.map((line) => [line.rateId, line.net, line.tax])).toEqual([
        ["iva21", 2_990, 628],
        ["iva10", 998, 100],
        ["iva21", 8_750, 1_838],
      ]);
      const totals = documentTotals(lines);
      expect(totals.byRate).toEqual([
        // VAT per rate (round 1): 117,40 € × 21 % = 24,654 → 24,65 € (the lines: 6,28 + 18,38).
        { rateId: "iva21", rateBp: 2_100, base: 11_740, tax: 2_465 },
        { rateId: "iva10", rateBp: 1_000, base: 998, tax: 100 },
      ]);
      // The order's read-only totals are the same sums, read through the model engine.
      const read = await engine.data.get(readonly.actor, "sales.order", record.id);
      expect(read?.record.values).toMatchObject({
        amount_untaxed: 12_738,
        amount_tax: 2_565,
        amount_total: 15_303,
      });
    });

    it("are changed and removed as one undoable operation each", async () => {
      const { record } = await order();
      const added = await saveLine(engine, salesUser.actor, lineInput(record.id));
      const changed = await saveLine(engine, salesUser.actor, {
        ...lineInput(record.id, { quantity: 3_000 }),
        lineId: added.lineId,
        expectedVersion: added.version as string,
      });
      expect(changed.operationId).not.toBe(added.operationId);
      // A version seen before the change is refused (stale).
      await expect(
        saveLine(engine, salesUser.actor, {
          ...lineInput(record.id, { quantity: 4_000 }),
          lineId: added.lineId,
          expectedVersion: added.version as string,
        }),
      ).rejects.toMatchObject({ code: "stale" });
      const removed = await removeLine(engine, salesUser.actor, added.lineId);
      expect(await withActor(salesUser.actor, (tx) => readLines(tx, record.id))).toEqual([]);
      const undo = await engine.changes.previewUndo(salesUser.actor, removed.operationId);
      await engine.changes.apply(salesUser.actor, undo.token as string, undo.count);
      const back = await withActor(salesUser.actor, (tx) => readLines(tx, record.id));
      expect(back.map((line) => line.quantity)).toEqual([3_000]);
    });

    it("refuse unknown tax rates, inactive products, other orders' lines and readers", async () => {
      const { record } = await order();
      const other = await order();
      await expect(
        saveLine(engine, salesUser.actor, lineInput(record.id, { taxRateId: "iva99" })),
      ).rejects.toMatchObject({ code: "invalid", issues: [{ field: "tax_rate" }] });
      await expect(
        saveLine(engine, salesUser.actor, lineInput(record.id, { productId: randomUUID() })),
      ).rejects.toMatchObject({ issues: [{ field: "product" }] });
      await expect(
        saveLine(engine, salesUser.actor, lineInput(record.id, { description: "  " })),
      ).rejects.toMatchObject({ issues: [{ field: "description" }] });
      await expect(
        saveLine(engine, salesUser.actor, lineInput(record.id, { discount: 12_000 })),
      ).rejects.toMatchObject({ issues: [{ field: "discount" }] });
      const line = await saveLine(engine, salesUser.actor, lineInput(other.record.id));
      await expect(
        saveLine(engine, salesUser.actor, { ...lineInput(record.id), lineId: line.lineId }),
      ).rejects.toMatchObject({ code: "not_found" });
      await expect(saveLine(engine, readonly.actor, lineInput(record.id))).rejects.toBeInstanceOf(
        PermissionError,
      );
      await expect(removeLine(engine, warehouse.actor, line.lineId)).rejects.toBeInstanceOf(
        PermissionError,
      );
      await expect(removeLine(engine, salesUser.actor, randomUUID())).rejects.toMatchObject({
        code: "not_found",
      });
      // The generic paths never write a line (the amounts always come from the figures).
      await expect(
        engine.records.save(salesUser.actor, "sales.order_line", {
          id: line.lineId,
          values: { amount_net: 1 },
        }),
      ).rejects.toMatchObject({ code: "unsupported" });
    });
  });

  describe("commands", () => {
    it("read numbers in the person's language and answer field errors", async () => {
      const { record } = await order();
      const ok = await runSaveLine(engine, salesUser.actor, context, {
        orderId: record.id,
        productId: null,
        description: "<script>alert(1)</script>",
        quantity: "1,5",
        unitPrice: "12,50",
        discount: "",
        taxRateId: "iva21",
      });
      expect(ok).toMatchObject({ status: "ok", message: es.lines.added });
      const [line] = await withActor(salesUser.actor, (tx) => readLines(tx, record.id));
      expect(line).toMatchObject({
        description: "<script>alert(1)</script>",
        quantity: 1_500,
        unitPrice: 1_250,
        net: 1_875,
        tax: 394,
      });

      const wrong = await runSaveLine(engine, salesUser.actor, context, {
        orderId: record.id,
        productId: null,
        description: "",
        quantity: "0",
        unitPrice: "abc",
        discount: "120",
        taxRateId: "iva21",
      });
      expect(wrong).toMatchObject({
        status: "error",
        fieldErrors: {
          description: [es.errors.description],
          quantity: [es.errors.quantity],
          unitPrice: [es.errors.price],
          discount: [es.errors.discount],
        },
      });
      // A refusal of the service lands under its field too.
      expect(
        await runSaveLine(engine, salesUser.actor, context, {
          orderId: record.id,
          productId: null,
          description: "x",
          quantity: "1",
          unitPrice: "1",
          discount: "",
          taxRateId: "iva99",
        }),
      ).toMatchObject({ status: "error", fieldErrors: { taxRateId: [es.errors.taxRate] } });
      expect(await runSaveLine(engine, salesUser.actor, context, { orderId: "x" })).toMatchObject({
        status: "error",
      });

      const removed = await runRemoveLine(engine, salesUser.actor, context, {
        lineId: (line as { id: string }).id,
      });
      expect(removed).toMatchObject({ status: "ok", message: es.lines.removed });
      expect(await runRemoveLine(engine, salesUser.actor, context, { lineId: 1 })).toMatchObject({
        status: "error",
      });
    });

    it("search products through inventory's API", async () => {
      const id = await product(5, { price: 1234 });
      const found = await runSearchProducts(engine, salesUser.actor, context, { query: tag });
      expect(found.status).toBe("ok");
      const items = (found.status === "ok" ? found.data?.items : []) as { id: string }[];
      expect(items.map((item) => item.id)).toContain(id);
      expect(items.find((item) => item.id === id)).toMatchObject({ price: "12,34" });
      expect(await runSearchProducts(engine, salesUser.actor, context, {})).toMatchObject({
        status: "error",
      });
      expect(
        await runSearchProducts(engine, salesUser.actor, context, { query: "" }),
      ).toMatchObject({ status: "ok", data: { items: [] } });
    });
  });

  describe("status flow", () => {
    it("marks as sent, confirms with the stock impact and reserves, cancels and releases", async () => {
      const { record } = await order();
      const short = await product(3);
      const plenty = await product(50);
      const service = await product(null);
      await saveLine(engine, salesUser.actor, {
        ...lineInput(record.id, { productId: short, description: "Corto", quantity: 5_000 }),
      });
      await saveLine(engine, salesUser.actor, {
        ...lineInput(record.id, { productId: plenty, description: "Mucho", quantity: 4_000 }),
      });
      await saveLine(engine, salesUser.actor, {
        ...lineInput(record.id, { productId: service, description: "Servicio" }),
      });

      const sent = await markSentCommand.run(
        { engine, actor: salesUser.actor, context },
        { orderId: record.id, expectedVersion: await version(record.id) },
      );
      expect(sent).toMatchObject({ status: "ok" });
      expect(events("sales.quotation.sent", record.id)).toHaveLength(1);
      // A second time is not a transition.
      expect(
        await markSentCommand.run(
          { engine, actor: salesUser.actor, context },
          { orderId: record.id },
        ),
      ).toMatchObject({ status: "error", message: es.errors.statusTransition });

      const preview = await runPreviewConfirm(engine, salesUser.actor, context, {
        orderId: record.id,
        expectedVersion: await version(record.id),
      });
      expect(preview).toMatchObject({ status: "ok", data: { count: 1, changed: false } });
      const data = preview.status === "ok" ? preview.data : undefined;
      // Services move no stock; the short product goes below zero (allowed, flagged).
      expect(data?.effects).toEqual([
        expect.objectContaining({ negative: expect.any(Boolean) }),
        expect.objectContaining({ negative: expect.any(Boolean) }),
      ]);
      const effects = data?.effects as { text: string; negative: boolean }[];
      // With the unit (round 2, C10; this test's translator leaves the select's raw text).
      expect(effects.find((effect) => effect.negative)?.text).toMatch(/3 ud.* → -2 ud/);
      expect(effects.filter((effect) => effect.negative)).toHaveLength(1);
      // Nothing reserved yet: a preview writes nothing.
      expect(await reserved(short)).toBe(0);

      const confirmed = await runConfirm(engine, salesUser.actor, context, {
        token: data?.token,
        count: data?.count,
        number: String(record.values.number),
      });
      expect(confirmed).toMatchObject({ status: "ok" });
      expect(await reserved(short)).toBe(5_000);
      expect(await reserved(plenty)).toBe(4_000);
      expect(events("sales.order.confirmed", record.id)).toHaveLength(1);
      const head = await withActor(salesUser.actor, (tx) => readOrder(tx, record.id));
      expect(head?.status).toBe("confirmed");
      // The reservation belongs to the confirmation's operation (one undo takes both back).
      const confirmOperation = confirmed.status === "ok" ? confirmed.operationId : null;
      const [moves] = await asSystem(
        (tx) => tx<{ n: number }[]>`
          select count(*)::int as n from app.core_audit_log
          where operation_id = ${confirmOperation as string}::uuid
            and subject = 'inventory.stock_move'
        `,
      );
      expect(moves?.n).toBe(2);
      // A token is used once.
      expect(
        await runConfirm(engine, salesUser.actor, context, {
          token: data?.token,
          count: 1,
          number: "x",
        }),
      ).toMatchObject({ status: "error" });

      // Confirmed orders keep their lines.
      expect(
        await runSaveLine(engine, salesUser.actor, context, {
          orderId: record.id,
          productId: null,
          description: "Tarde",
          quantity: "1",
          unitPrice: "1",
          discount: "",
          taxRateId: "iva21",
        }),
      ).toMatchObject({ status: "error", message: es.errors.linesLocked });
      const [first] = await withActor(salesUser.actor, (tx) => readLines(tx, record.id));
      await expect(
        removeLine(engine, salesUser.actor, (first as { id: string }).id),
      ).rejects.toMatchObject({ issues: [{ messageKey: "sales.errors.linesLocked" }] });
      // The database keeps the rule whatever the path.
      await expect(
        withActor(salesUser.actor, async (tx) => {
          await tx`select app.operation_begin('save', 'sales.order_line', '{}'::jsonb)`;
          await tx`update app.sales_order_lines set quantity = 9
            where id = ${(first as { id: string }).id}::uuid`;
        }),
      ).rejects.toMatchObject({ constraint_name: "sales_order_lines_locked" });

      const cancelled = await cancelCommand.run(
        { engine, actor: salesUser.actor, context },
        { orderId: record.id },
      );
      expect(cancelled).toMatchObject({ status: "ok" });
      expect(await reserved(short)).toBe(0);
      expect(await reserved(plenty)).toBe(0);
      expect(events("sales.order.cancelled", record.id)).toHaveLength(1);
      // Cancelled is the end.
      await expect(
        cancelOrder(engine, salesUser.actor, { orderId: record.id }),
      ).rejects.toMatchObject({ code: "invalid" });

      // Undo of the cancel puts the reservation back (opposite moves), and emits nothing.
      const undo = await engine.changes.previewUndo(
        manager.actor,
        (cancelled as { operationId: string }).operationId,
      );
      await engine.changes.apply(manager.actor, undo.token as string, undo.count);
      expect(await reserved(short)).toBe(5_000);
      expect((await withActor(manager.actor, (tx) => readOrder(tx, record.id)))?.status).toBe(
        "confirmed",
      );
      expect(events("sales.order.confirmed", record.id)).toHaveLength(1);
    });

    it("refuses to confirm without lines, and a stale version", async () => {
      const { record } = await order();
      expect(
        await runPreviewConfirm(engine, salesUser.actor, context, { orderId: record.id }),
      ).toMatchObject({ status: "error", message: es.errors.noLines });
      // The status is serviceOnly: a generic save is refused before the database…
      await expect(
        engine.records.save(salesUser.actor, "sales.order", {
          id: record.id,
          values: { status: "confirmed" },
        }),
      ).rejects.toMatchObject({ issues: [{ messageKey: "validation.notWritable" }] });
      // …and the database keeps the rule on its own, even for a module-level (internal) save.
      await expect(
        engine.records.save(
          salesUser.actor,
          "sales.order",
          { id: record.id, values: { status: "confirmed" } },
          { internal: true },
        ),
      ).rejects.toMatchObject({ issues: [{ messageKey: "sales.errors.noLines" }] });
      await expect(
        engine.records.save(
          salesUser.actor,
          "sales.order",
          { id: record.id, values: { status: "delivered" } },
          { internal: true },
        ),
      ).rejects.toMatchObject({ issues: [{ messageKey: "sales.errors.statusTransition" }] });
      const before = await version(record.id);
      await engine.records.save(salesUser.actor, "sales.order", {
        id: record.id,
        values: { notes: "cambio" },
      });
      expect(
        await markSentCommand.run(
          { engine, actor: salesUser.actor, context },
          { orderId: record.id, expectedVersion: before },
        ),
      ).toMatchObject({ status: "error", message: coreEs.errors.records.stale });
      expect(
        await runPreviewConfirm(engine, salesUser.actor, context, { orderId: randomUUID() }),
      ).toMatchObject({ status: "error" });
      expect(await runPreviewConfirm(engine, salesUser.actor, context, {})).toMatchObject({
        status: "error",
      });
      expect(await runConfirm(engine, salesUser.actor, context, { token: 1 })).toMatchObject({
        status: "error",
      });
    });

    it("undoes a confirmation by cancelling the order and releasing its stock", async () => {
      const { record } = await order();
      const id = await product(10);
      await saveLine(
        engine,
        salesUser.actor,
        lineInput(record.id, { productId: id, quantity: 4_000 }),
      );
      const applied = await confirm(record.id);
      expect(await reserved(id)).toBe(4_000);
      const undo = await engine.changes.previewUndo(manager.actor, applied.operationId);
      await engine.changes.apply(manager.actor, undo.token as string, undo.count);
      expect(await reserved(id)).toBe(0);
      expect((await withActor(manager.actor, (tx) => readOrder(tx, record.id)))?.status).toBe(
        "cancelled",
      );
      // The undo emitted no event of its own (the core wrote the opposite moves).
      expect(events("sales.order.cancelled", record.id)).toHaveLength(0);
    });

    it("refuses an undo once the order moved on", async () => {
      const { record, operationId: created } = await order();
      const id = await product(10);
      await saveLine(engine, salesUser.actor, lineInput(record.id, { productId: id }));
      const applied = await confirm(record.id);
      // Its creation: the order is no longer a quotation.
      await expect(
        engine.changes.previewUndo(manager.actor, created as string),
      ).rejects.toMatchObject({
        code: "undo_refused",
        params: { reason: "sales.undo.notQuotation" },
      });
      await cancelOrder(engine, salesUser.actor, { orderId: record.id });
      // Its confirmation: cancelled since.
      await expect(
        engine.changes.previewUndo(manager.actor, applied.operationId),
      ).rejects.toMatchObject({
        code: "undo_refused",
        params: { reason: "sales.undo.statusChanged" },
      });
    });

    it("cancels a quotation's creation on undo", async () => {
      const { record, operationId } = await order();
      const undo = await engine.changes.previewUndo(salesUser.actor, operationId as string);
      await engine.changes.apply(salesUser.actor, undo.token as string, undo.count);
      expect((await withActor(salesUser.actor, (tx) => readOrder(tx, record.id)))?.status).toBe(
        "cancelled",
      );
      await expect(markSent(engine, salesUser.actor, { orderId: record.id })).rejects.toMatchObject(
        {
          code: "invalid",
        },
      );
    });
  });

  describe("permissions", () => {
    it("lets sales create and confirm; warehouse and readonly only read orders", async () => {
      await expect(order(readonly.actor)).rejects.toBeInstanceOf(PermissionError);
      await expect(order(warehouse.actor)).rejects.toBeInstanceOf(PermissionError);
      const { record } = await order(salesUser.actor);
      expect(await engine.data.get(warehouse.actor, "sales.order", record.id)).not.toBeNull();
      await expect(markSent(engine, readonly.actor, { orderId: record.id })).rejects.toBeInstanceOf(
        PermissionError,
      );
      expect(
        await markSentCommand.run(
          { engine, actor: warehouse.actor, context },
          { orderId: record.id },
        ),
      ).toMatchObject({ status: "error", message: coreEs.errors.permissions.forbidden });
    });
  });

  describe("sales-source stock moves", () => {
    const allowed = (actor: Actor, kind: string, subject: string, id: string) =>
      withActor(
        actor,
        async (tx) =>
          (
            await tx<{ ok: boolean }[]>`
              select app.inventory_document_move_allowed(${kind}, ${subject}, ${id}::uuid) as ok
            `
          )[0]?.ok,
      );

    it("are allowed only on an order the actor may write, and only reserve, release, out", async () => {
      const { record } = await order();
      const id = await product(10);
      expect(await allowed(salesUser.actor, "reservation", "sales.order", record.id)).toBe(true);
      expect(await allowed(salesUser.actor, "release", "sales.order", record.id)).toBe(true);
      expect(await allowed(salesUser.actor, "out", "sales.order", record.id)).toBe(true);
      // Other kinds need write on stock moves.
      expect(await allowed(salesUser.actor, "in", "sales.order", record.id)).toBe(false);
      expect(await allowed(salesUser.actor, "adjustment", "sales.order", record.id)).toBe(false);
      // Forged: an existing row of another table under the order's subject.
      expect(await allowed(salesUser.actor, "reservation", "sales.order", customer)).toBe(false);
      // Nonexistent.
      expect(await allowed(salesUser.actor, "reservation", "sales.order", randomUUID())).toBe(
        false,
      );
      // Foreign: a document of another subject, or one the actor may not write.
      expect(await allowed(salesUser.actor, "reservation", "crm.contact", customer)).toBe(false);
      expect(await allowed(salesUser.actor, "reservation", "sales.delivery", record.id)).toBe(
        false,
      );
      expect(await allowed(readonly.actor, "reservation", "sales.order", record.id)).toBe(false);

      // Through the row policy: a sales person's reservation for a forged source is refused.
      const insert = (source: string) =>
        withActor(salesUser.actor, async (tx) => {
          await tx`select app.operation_begin('save', 'sales.order', '{}'::jsonb)`;
          await tx`insert into app.inventory_stock_moves
            (product_id, warehouse_id, kind, quantity, reason, source_subject, source_id)
            values (${id}::uuid, ${MAIN_WAREHOUSE}::uuid, 'reservation', 1, 'x', 'sales.order',
              ${source}::uuid)`;
        });
      await expect(insert(randomUUID())).rejects.toMatchObject({ code: "42501" });
      await expect(insert(customer)).rejects.toMatchObject({ code: "42501" });
      // For the real order it goes through (rolled back here: no operation commits).
      await expect(
        withActor(salesUser.actor, async (tx) => {
          await tx`select app.operation_begin('save', 'sales.order', '{}'::jsonb)`;
          await tx`insert into app.inventory_stock_moves
            (product_id, warehouse_id, kind, quantity, reason, source_subject, source_id)
            values (${id}::uuid, ${MAIN_WAREHOUSE}::uuid, 'reservation', 1, 'x', 'sales.order',
              ${record.id}::uuid)`;
          throw new Error("rollback");
        }),
      ).rejects.toThrow("rollback");
    });
  });
});
