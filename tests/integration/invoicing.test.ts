// Invoicing, stage 6a, against the local database (DIRECTRICES 3.6, 9.1–9.4, 14.1, 14.2): gap-free
// numbering under concurrency (20 parallel issues), drafts without a number, a failed issue that
// leaves no gap; the issue — capability, dates, the customer's tax data snapshotted — and the lock
// of an issued invoice through direct SQL, the record service, a crafted form POST, undo and its
// lines; an invoice from an order (all its lines, totals per rate equal to the order's, one per
// order, the order then locked against cancel); a manual invoice; the event `invoicing.invoice.issued`;
// the PDF (company and customer tax data, totals per rate, markup as text, no compliance wording).
import { randomUUID } from "node:crypto";

import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import { closeDb, withActor, type Actor } from "@/core/db";
import { createEngine, type Engine } from "@/core/engine";
import { createMemoryOutbox, type MemoryOutbox } from "@/core/hooks";
import { createMemoryModuleStateStore } from "@/core/modules";
import { PermissionError } from "@/core/permissions";
import { beginOperation, RecordError } from "@/core/records";
import { createViewContext } from "@/core/views/format";
import coreEs from "@/messages/es.json";
import { modules } from "@/modules";
import { runCreateFromOrder, runIssue } from "@/modules/invoicing/commands/invoices";
import { runRemoveLine, runSaveLine } from "@/modules/invoicing/commands/lines";
import { renderInvoicePdf } from "@/modules/invoicing/documents";
import es from "@/modules/invoicing/i18n/es.json";
import {
  createFromOrder,
  issueInvoice,
  readInvoice,
  readLines,
} from "@/modules/invoicing/invoices";
import { removeLine, saveLine } from "@/modules/invoicing/lines";
import { documentTotals } from "@/modules/sales/api";
import salesEs from "@/modules/sales/i18n/es.json";
import { cancelOrder } from "@/modules/sales/orders";
import {
  asSystem,
  closeFixtureDb,
  resetInvoiceCounters,
  createTestUser,
  deleteTestUsers,
  skipDb,
  type TestUser,
} from "@/tests/helpers/db";
import { pdfText } from "@/tests/helpers/pdf-text";

// The form action (a crafted POST of an edit) runs as whoever `current.user` is.
const current = vi.hoisted(() => ({
  user: null as null | { actor: { kind: "human"; userId: string } },
  engine: null as unknown,
}));
vi.mock("@/core/auth/session", () => ({
  requireUser: async () => {
    if (!current.user) throw new Error("no user");
    return { actor: current.user.actor, user: {} };
  },
}));
vi.mock("next/headers", () => ({
  headers: async () => new Headers({ host: "127.0.0.1:3300", origin: "http://127.0.0.1:3300" }),
}));
vi.mock("next-intl/server", () => ({
  getLocale: async () => "es",
  getTranslations: async () => (key: string) => key,
}));
vi.mock("@/app/_server/engine", () => ({ getEngine: async () => current.engine }));

import { saveRecordAction } from "@/app/_server/record-actions";

const messages: Record<string, unknown> = { ...coreEs, invoicing: es, sales: salesEs };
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
const year = Number(
  new Intl.DateTimeFormat("en", { timeZone: "Europe/Madrid", year: "numeric" }).format(new Date()),
);
const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Madrid" }).format(new Date());

const INVOICE = "invoicing.invoice";

describe.skipIf(skipDb)("invoicing", () => {
  let engine: Engine;
  let outbox: MemoryOutbox;
  let admin: TestUser;
  let manager: TestUser;
  let salesUser: TestUser;
  let readonly: TestUser;
  const tag = `fac-${randomUUID().slice(0, 8)}`;
  let customer: string;

  const lastNumber = async () => {
    const [row] = await asSystem(
      (tx) => tx<{ n: number | null }[]>`
        select last_number as n from app.invoicing_series_counters
        where series = 'F' and year = ${year}
      `,
    );
    return row?.n ?? 0;
  };

  /** A confirmed order of the test customer with these lines (a system write, like the seeds). */
  async function confirmedOrder(
    lines: readonly {
      description: string;
      qty: string;
      price: number;
      discount?: string;
      rate: "iva21" | "iva10" | "iva4";
      bp: number;
      net: number;
      tax: number;
    }[],
  ): Promise<string> {
    return asSystem(async (tx) => {
      const [order] = await tx<{ id: string }[]>`
        insert into app.sales_orders (customer_id, status, confirmed_at)
        values (${customer}::uuid, 'confirmed', now()) returning id::text
      `;
      const id = (order as { id: string }).id;
      for (const [index, line] of lines.entries()) {
        await tx`
          insert into app.sales_order_lines (order_id, position, description, quantity, unit_price,
            discount, tax_rate_id, tax_rate_bp, amount_net, amount_tax)
          values (${id}::uuid, ${index + 1}, ${line.description}, ${line.qty}::numeric,
            ${line.price}, ${line.discount ?? "0"}::numeric, ${line.rate}, ${line.bp}, ${line.net},
            ${line.tax})
        `;
      }
      return id;
    });
  }

  /** A draft manual invoice of the test customer with one line, as the sales person. */
  async function draft(description = "Servicio de montaje"): Promise<string> {
    const saved = await engine.records.save(salesUser.actor, INVOICE, { values: { customer } });
    await saveLine(engine, salesUser.actor, {
      invoiceId: saved.record.id,
      description,
      quantity: 2_000,
      unitPrice: 4_550,
      discount: 0,
      taxRateId: "iva21",
    });
    return saved.record.id;
  }

  const head = (id: string, actor: Actor = admin.actor) =>
    withActor(actor, (tx) => readInvoice(tx, id));

  beforeAll(async () => {
    outbox = createMemoryOutbox();
    engine = await createEngine(modules, {
      moduleState: createMemoryModuleStateStore(),
      outbox,
    });
    current.engine = engine;
    [admin, manager, salesUser, readonly] = await Promise.all([
      createTestUser("admin"),
      createTestUser("manager"),
      createTestUser("sales"),
      createTestUser("readonly"),
    ]);
    const [row] = await asSystem(
      (tx) => tx<{ id: string }[]>`
        insert into app.crm_contacts (kind, name, tax_id, street, postal_code, city, province)
        values ('company', ${`${tag} Carpintería <b>Turia</b> S.L.`}, 'B46765432',
          'Calle Xàtiva 3', '46002', 'Valencia', 'Valencia')
        returning id::text
      `,
    );
    customer = (row as { id: string }).id;
  });

  afterAll(async () => {
    await asSystem(async (tx) => {
      await tx`delete from app.invoicing_invoice_lines where invoice_id in
        (select id from app.invoicing_invoices where customer_id = ${customer}::uuid)`;
      await tx`delete from app.invoicing_invoices where customer_id = ${customer}::uuid`;
      // The numbers this file used go back with its invoices: the demo's numbering is left as it
      // was (DIRECTRICES 9.2), each counter at the highest number still on an invoice.
      await resetInvoiceCounters(tx);
      await tx`delete from app.sales_order_lines where order_id in
        (select id from app.sales_orders where customer_id = ${customer}::uuid)`;
      await tx`delete from app.sales_orders where customer_id = ${customer}::uuid`;
      await tx`delete from app.crm_contacts where id = ${customer}::uuid`;
    });
    await deleteTestUsers([admin, manager, salesUser, readonly].filter(Boolean));
    await closeFixtureDb();
    await closeDb();
  });

  it("numbers 20 parallel issues consecutively, without gaps or repeats", async () => {
    const drafts = await Promise.all(Array.from({ length: 20 }, (_, i) => draft(`Línea ${i}`)));
    for (const id of drafts) {
      expect(await head(id)).toMatchObject({ status: "draft", number: null });
      expect((await head(id))?.reference).toMatch(/^#[0-9A-F]{8}$/);
    }
    const before = await lastNumber();
    const issued = await Promise.all(
      drafts.map((id) => issueInvoice(engine, manager.actor, { invoiceId: id })),
    );
    const numbers = issued.map((result) => result.number).sort();
    const expected = Array.from(
      { length: 20 },
      (_, i) => `F${year}-${String(before + i + 1).padStart(4, "0")}`,
    );
    expect(numbers).toEqual(expected);
    expect(await lastNumber()).toBe(before + 20);
  });

  it("leaves no gap when an issue fails, and refuses an issue without the capability", async () => {
    const empty = (await engine.records.save(salesUser.actor, INVOICE, { values: { customer } }))
      .record.id;
    const before = await lastNumber();
    await expect(issueInvoice(engine, manager.actor, { invoiceId: empty })).rejects.toMatchObject({
      issues: [{ messageKey: "invoicing.errors.noLines" }],
    });
    // The database refuses it too (the service's early check skipped), and rolls the counter back.
    const refused = await withActor(manager.actor, async (tx) => {
      await beginOperation(tx, { kind: "save", subject: INVOICE, summary: { key: "a.b" } });
      return tx`update app.invoicing_invoices set status = 'issued' where id = ${empty}::uuid`
        .then(() => null)
        .catch((error: { constraint_name?: string }) => error.constraint_name);
    }).catch((error: { constraint_name?: string }) => error.constraint_name);
    expect(refused).toBe("invoicing_invoices_no_lines");
    expect(await lastNumber()).toBe(before);

    const id = await draft();
    await expect(issueInvoice(engine, salesUser.actor, { invoiceId: id })).rejects.toBeInstanceOf(
      PermissionError,
    );
    // Directly in the database, inside an operation: refused for want of the capability.
    const denied = await withActor(salesUser.actor, async (tx) => {
      await beginOperation(tx, { kind: "save", subject: INVOICE, summary: { key: "a.b" } });
      await tx`update app.invoicing_invoices set status = 'issued' where id = ${id}::uuid`;
    }).catch((error: { code?: string }) => error.code);
    expect(denied).toBe("42501");
    expect(await head(id)).toMatchObject({ status: "draft", number: null });
    expect(await lastNumber()).toBe(before);
    const answer = await runIssue(engine, salesUser.actor, context, { invoiceId: id });
    expect(answer).toEqual({ status: "error", message: coreEs.errors.permissions.forbidden });
  });

  it("issues with dates and the customer's tax data, then keeps them when the contact changes", async () => {
    const id = await draft();
    await engine.records.save(salesUser.actor, INVOICE, {
      id,
      values: { payment_terms_days: 15, notes: "Pago por transferencia" },
    });
    const answer = await runIssue(engine, manager.actor, context, { invoiceId: id });
    expect(answer.status).toBe("ok");
    const invoice = await head(id);
    expect(invoice).toMatchObject({
      status: "issued",
      issueDate: today,
      billTaxId: "B46765432",
      billAddress: "Calle Xàtiva 3\n46002 Valencia\nValencia",
    });
    expect(invoice?.number).toMatch(new RegExp(`^F${year}-\\d{4,}$`));
    expect(invoice?.reference).toBe(invoice?.number);
    const due = new Date(`${today}T12:00:00Z`);
    due.setUTCDate(due.getUTCDate() + 15);
    expect(invoice?.dueDate).toBe(due.toISOString().slice(0, 10));
    expect(answer.message).toBe(`Factura ${invoice?.number} emitida`);

    await asSystem(
      (tx) => tx`update app.crm_contacts set tax_id = 'B00000000' where id = ${customer}::uuid`,
    );
    expect((await head(id))?.billTaxId).toBe("B46765432");
    await asSystem(
      (tx) => tx`update app.crm_contacts set tax_id = 'B46765432' where id = ${customer}::uuid`,
    );

    const issued = outbox.records.filter(
      (record) =>
        record.event === "invoicing.invoice.issued" &&
        (record.payload as { invoiceId: string }).invoiceId === id,
    );
    expect(issued).toHaveLength(1);
    expect(issued[0]).toMatchObject({
      deliverable: true,
      payload: { number: invoice?.number, customerId: customer, total: 11011, orderId: null },
    });
  });

  it("locks an issued invoice: SQL, the record service, a crafted POST, undo and its lines", async () => {
    const id = await draft("Antes de emitir");
    const edited = await engine.records.save(salesUser.actor, INVOICE, {
      id,
      values: { notes: "Borrador" },
    });
    const issued = await issueInvoice(engine, manager.actor, { invoiceId: id });
    const [line] = await withActor(admin.actor, (tx) => readLines(tx, id));

    // Direct SQL as the admin, inside an operation: every column, the soft delete and custom.
    for (const change of [
      "notes = 'Cambio'",
      "deleted_at = now()",
      "custom = '{\"x\": 1}'::jsonb",
      "status = 'draft'",
      "payment_terms_days = 60",
    ]) {
      const refused = await withActor(admin.actor, async (tx) => {
        await beginOperation(tx, { kind: "save", subject: INVOICE, summary: { key: "a.b" } });
        await tx.unsafe(`update app.invoicing_invoices set ${change} where id = $1`, [id]);
      }).catch(
        (error: { constraint_name?: string; code?: string }) => error.constraint_name ?? error.code,
      );
      expect(refused, change).toMatch(/invoicing_invoices_locked|42501/);
    }
    // …even for a system job.
    const system = await asSystem(
      (tx) => tx`update app.invoicing_invoices set notes = 'x' where id = ${id}::uuid`,
    ).catch((error: { constraint_name?: string }) => error.constraint_name);
    expect(system).toBe("invoicing_invoices_locked");

    // The record service.
    await expect(
      engine.records.save(admin.actor, INVOICE, { id, values: { notes: "Cambio" } }),
    ).rejects.toMatchObject({ code: "locked" });
    await expect(engine.records.remove(admin.actor, INVOICE, id)).rejects.toMatchObject({
      code: "locked",
    });

    // A crafted POST of the generic form: refused on the issued invoice, while the same POST
    // saves a draft (so the form itself is well made).
    current.user = { actor: { kind: "human", userId: admin.userId } };
    const post = (recordId: string) => {
      const form = new FormData();
      form.set("__subject", INVOICE);
      form.set("__id", recordId);
      form.set("customer", customer);
      form.set("payment_terms_days", "90");
      form.set("notes", "Formulario");
      return saveRecordAction({ status: "idle" }, form);
    };
    const other = await draft();
    try {
      expect((await post(other)).status).toBe("saved");
      expect((await post(id)).status).toBe("error");
    } finally {
      current.user = null;
    }

    // Undo: of the issue, and of an edit made while it was a draft.
    for (const operationId of [issued.operationId, edited.operationId]) {
      await expect(
        engine.changes.previewUndo(admin.actor, operationId as string),
      ).rejects.toMatchObject({
        code: "undo_refused",
        params: { reason: "invoicing.locks.issued" },
      });
    }

    // Its lines.
    await expect(
      saveLine(engine, salesUser.actor, {
        invoiceId: id,
        description: "Otra",
        quantity: 1_000,
        unitPrice: 100,
        discount: 0,
        taxRateId: null,
      }),
    ).rejects.toMatchObject({ issues: [{ messageKey: "invoicing.errors.linesLocked" }] });
    await expect(removeLine(engine, salesUser.actor, line?.id as string)).rejects.toBeInstanceOf(
      RecordError,
    );
    const lineChange = await withActor(admin.actor, async (tx) => {
      await beginOperation(tx, {
        kind: "save",
        subject: "invoicing.invoice_line",
        summary: { key: "a.b" },
      });
      await tx`update app.invoicing_invoice_lines set unit_price = 1 where id = ${line?.id as string}::uuid`;
    }).catch((error: { constraint_name?: string }) => error.constraint_name);
    expect(lineChange).toBe("invoicing_invoice_lines_locked");

    const after = await head(id);
    expect(after).toMatchObject({ status: "issued", notes: "Borrador", number: issued.number });
    expect(after?.total).toBe(11011);
  });

  it("invoices all the lines of an order, with its totals per rate, once, and locks the order", async () => {
    const orderId = await confirmedOrder([
      {
        description: "Tablero de pino",
        qty: "3",
        price: 2_499,
        rate: "iva21",
        bp: 2100,
        net: 7_497,
        tax: 1_574,
      },
      {
        description: "Barniz 750 ml",
        qty: "2.5",
        price: 1_190,
        discount: "10",
        rate: "iva21",
        bp: 2100,
        net: 2_678,
        tax: 562,
      },
      {
        description: "Manual de carpintería",
        qty: "1",
        price: 1_990,
        rate: "iva4",
        bp: 400,
        net: 1_990,
        tax: 80,
      },
    ]);
    // Not by a reader, and not for an order that is not confirmed.
    await expect(createFromOrder(engine, readonly.actor, orderId)).rejects.toBeInstanceOf(
      PermissionError,
    );
    const [quotation] = await asSystem(
      (tx) => tx<{ id: string }[]>`
        insert into app.sales_orders (customer_id) values (${customer}::uuid) returning id::text
      `,
    );
    const refused = await runCreateFromOrder(engine, salesUser.actor, context, {
      orderId: (quotation as { id: string }).id,
    });
    expect(refused).toEqual({ status: "error", message: salesEs.errors.notInvoiceable });

    const answer = await runCreateFromOrder(engine, salesUser.actor, context, { orderId });
    expect(answer.status).toBe("ok");
    const invoiceId = (answer as unknown as { data: { invoiceId: string } }).data.invoiceId;
    const [orderLines, invoiceLines] = await withActor(admin.actor, async (tx) => [
      await tx<{ rateId: string; rateBp: number; net: string; tax: string }[]>`
        select tax_rate_id as "rateId", tax_rate_bp as "rateBp", amount_net::text as net,
          amount_tax::text as tax
        from app.sales_order_lines where order_id = ${orderId}::uuid
      `,
      await readLines(tx, invoiceId),
    ]);
    expect(invoiceLines.map((line) => line.description)).toEqual([
      "Tablero de pino",
      "Barniz 750 ml",
      "Manual de carpintería",
    ]);
    expect(documentTotals(invoiceLines)).toEqual(
      documentTotals(
        orderLines.map((line) => ({ ...line, net: Number(line.net), tax: Number(line.tax) })),
      ),
    );
    expect(await head(invoiceId)).toMatchObject({ orderId, total: 14_381, status: "draft" });

    // Once per order: the service and the database.
    expect(await runCreateFromOrder(engine, salesUser.actor, context, { orderId })).toEqual({
      status: "error",
      message: es.errors.orderInvoiced,
    });
    const twice = await withActor(admin.actor, async (tx) => {
      await beginOperation(tx, { kind: "save", subject: INVOICE, summary: { key: "a.b" } });
      await tx`insert into app.invoicing_invoices (customer_id, order_id)
        values (${customer}::uuid, ${orderId}::uuid)`;
    }).catch((error: { constraint_name?: string }) => error.constraint_name);
    expect(twice).toBe("invoicing_invoices_order_invoiced");

    // The order is now locked: no cancel (the lock filter answered by invoicing).
    await expect(cancelOrder(engine, salesUser.actor, { orderId })).rejects.toMatchObject({
      issues: [{ messageKey: "invoicing.locks.order" }],
    });

    // Issued, its totals are still the order's.
    await issueInvoice(engine, admin.actor, { invoiceId });
    expect((await head(invoiceId))?.total).toBe(14_381);
  });

  it("edits a draft's lines through its commands: localized numbers, errors, a removal", async () => {
    const created = await engine.records.save(salesUser.actor, INVOICE, { values: { customer } });
    const invoiceId = created.record.id;
    const input = {
      invoiceId,
      description: "Mano de obra",
      quantity: "1,5",
      unitPrice: "40,00",
      discount: "10",
      taxRateId: "iva21",
    };
    const added = await runSaveLine(engine, salesUser.actor, context, input);
    expect(added).toMatchObject({ status: "ok", message: es.lines.added });
    const [line] = await withActor(salesUser.actor, (tx) => readLines(tx, invoiceId));
    // 1,5 × 40,00 − 10 % = 54,00; IVA 21 % = 11,34.
    expect(line).toMatchObject({
      quantity: 1_500,
      unitPrice: 4_000,
      discount: 1_000,
      net: 5_400,
      tax: 1_134,
    });

    // Wrong figures: the localized errors under each input, nothing written.
    const wrong = await runSaveLine(engine, salesUser.actor, context, {
      ...input,
      description: " ",
      quantity: "0",
      unitPrice: "-1",
      discount: "120",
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
    expect(await runSaveLine(engine, salesUser.actor, context, { nope: 1 })).toMatchObject({
      status: "error",
    });
    // A rate that is not the company's, under its input.
    expect(
      await runSaveLine(engine, salesUser.actor, context, { ...input, taxRateId: "iva99" }),
    ).toMatchObject({ status: "error", fieldErrors: { taxRateId: [es.errors.taxRate] } });

    // An edit with the version seen; the default rate when none is chosen.
    const changed = await runSaveLine(engine, salesUser.actor, context, {
      ...input,
      lineId: line?.id,
      expectedVersion: line?.version,
      quantity: "2",
      discount: "",
      taxRateId: null,
    });
    expect(changed).toMatchObject({ status: "ok", message: es.lines.changed });
    expect((await withActor(salesUser.actor, (tx) => readLines(tx, invoiceId)))[0]).toMatchObject({
      quantity: 2_000,
      discount: 0,
      rateId: "iva21",
      net: 8_000,
    });
    // A line of another invoice is not found through this one.
    const other = await draft();
    const [foreign] = await withActor(salesUser.actor, (tx) => readLines(tx, other));
    await expect(
      saveLine(engine, salesUser.actor, {
        invoiceId,
        lineId: foreign?.id as string,
        description: "x",
        quantity: 1_000,
        unitPrice: 1,
        discount: 0,
        taxRateId: null,
      }),
    ).rejects.toMatchObject({ code: "not_found" });

    // The reader cannot; the sales person removes it.
    expect(
      await runRemoveLine(engine, readonly.actor, context, { lineId: line?.id }),
    ).toMatchObject({ status: "error", message: coreEs.errors.permissions.forbidden });
    expect(await runRemoveLine(engine, salesUser.actor, context, { lineId: "x" })).toMatchObject({
      status: "error",
    });
    expect(
      await runRemoveLine(engine, salesUser.actor, context, { lineId: line?.id }),
    ).toMatchObject({ status: "ok", message: es.lines.removed });
    expect(await withActor(salesUser.actor, (tx) => readLines(tx, invoiceId))).toEqual([]);
  });

  it("renders the PDF with both parties' tax data, totals per rate and no compliance wording", async () => {
    const id = await draft("Montaje <script>x</script>");
    const draftPdf = await renderInvoicePdf(engine, salesUser.actor, context, id);
    const draftText = pdfText(draftPdf?.bytes as Uint8Array);
    expect(draftText).toContain("Borrador de factura");
    await issueInvoice(engine, manager.actor, { invoiceId: id });
    const invoice = await head(id);
    const rendered = await renderInvoicePdf(engine, readonly.actor, context, id);
    expect(rendered?.filename).toBe(`${invoice?.number}.pdf`);
    const text = pdfText(rendered?.bytes as Uint8Array);
    expect(text).toContain(`Factura ${invoice?.number}`);
    expect(text).toContain("NIF/CIF: B46765432");
    expect(text).toContain("Carpintería <b>Turia</b> S.L.");
    expect(text).toContain("Montaje <script>x</script>");
    expect(text).toContain("Base IVA general");
    expect(text).toContain("Vencimiento");
    expect(text).not.toMatch(/verifactu|conforme|homologad|certificad/i);
    // Someone who may not read invoices gets nothing (IDOR: the route answers 404).
    const warehouse = await createTestUser("warehouse");
    try {
      await expect(renderInvoicePdf(engine, warehouse.actor, context, id)).rejects.toBeInstanceOf(
        PermissionError,
      );
    } finally {
      await deleteTestUsers([warehouse]);
    }
    expect(await renderInvoicePdf(engine, readonly.actor, context, randomUUID())).toBeNull();
  });
});
