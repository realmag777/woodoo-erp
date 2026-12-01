// Delivery notes of the sales module (SPEC "Ventas": albaranes): made from a confirmed or partially
// delivered order with the quantities still to deliver, then validated — the stock leaves the
// warehouse (inventory's answer to `sales.delivery.validated`, events.ts) and the database moves
// the order to partially delivered or delivered — or cancelled while still a draft. Each is one
// operation, audited; the creation is undoable while the note is a draft, a validation never
// (Simplifications: returns are on the ROADMAP). The database checks the same rules (the
// deliveries' guards: quantities beyond what is left, the order's status).
import "server-only";

import { withActor, type Actor, type Tx } from "@/core/db";
import type { Engine } from "@/core/engine";
import { requirePermission } from "@/core/permissions/can";
import { RecordError, type FieldIssue } from "@/core/records";

import { deliverable, isDeliveryStatus, type DeliveryStatus } from "./lib/status";
import { DELIVERY_LINE_SUBJECT, DELIVERY_SUBJECT } from "./models";
import { readOrder } from "./orders";

const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const thousandths = (text: string | null) => Math.round(Number(text ?? 0) * 1000);

export interface DeliveryHead {
  readonly id: string;
  readonly number: string;
  readonly orderId: string;
  readonly status: DeliveryStatus;
  readonly version: string;
  readonly createdAt: string;
  readonly validatedAt: string | null;
}

/** A delivery note the transaction's actor may read, or null. */
export async function readDelivery(tx: Tx, id: string): Promise<DeliveryHead | null> {
  if (!uuidPattern.test(id)) return null;
  const [row] = await tx<
    {
      id: string;
      number: string;
      order_id: string;
      status: string;
      version: string;
      created_at: string;
      validated_at: string | null;
    }[]
  >`
    select id::text, number, order_id::text, status,
      ((extract(epoch from updated_at) * 1000000)::bigint)::text as version,
      to_jsonb(created_at) #>> '{}' as created_at, to_jsonb(validated_at) #>> '{}' as validated_at
    from app.sales_deliveries where id = ${id}::uuid
  `;
  if (!row || !isDeliveryStatus(row.status)) return null;
  return {
    id: row.id,
    number: row.number,
    orderId: row.order_id,
    status: row.status,
    version: row.version,
    createdAt: row.created_at,
    validatedAt: row.validated_at,
  };
}

export interface DeliveryLineRow {
  readonly id: string;
  readonly orderLineId: string;
  readonly productId: string | null;
  readonly description: string;
  /** Thousandths. */
  readonly quantity: number;
}

/** The lines of a delivery note, in the order's line order. */
export async function readDeliveryLines(tx: Tx, deliveryId: string): Promise<DeliveryLineRow[]> {
  if (!uuidPattern.test(deliveryId)) return [];
  const rows = await tx<
    {
      id: string;
      order_line_id: string;
      product_id: string | null;
      description: string;
      quantity: string;
    }[]
  >`
    select dl.id::text, dl.order_line_id::text, l.product_id::text, dl.description,
      dl.quantity::text
    from app.sales_delivery_lines dl
    join app.sales_order_lines l on l.id = dl.order_line_id
    where dl.delivery_id = ${deliveryId}::uuid and dl.deleted_at is null
    order by l.position, l.created_at, dl.id
  `;
  return rows.map((row) => ({
    id: row.id,
    orderLineId: row.order_line_id,
    productId: row.product_id,
    description: row.description,
    quantity: thousandths(row.quantity),
  }));
}

export interface RemainingLine {
  readonly orderLineId: string;
  /** The line's product, or null for a free-text line. */
  readonly productId: string | null;
  readonly description: string;
  /** Thousandths: ordered, delivered by validated notes, still to deliver. */
  readonly ordered: number;
  readonly delivered: number;
  readonly remaining: number;
}

/** What is left to deliver of each active line of an order (validated notes count). */
export async function remainingOf(tx: Tx, orderId: string): Promise<RemainingLine[]> {
  if (!uuidPattern.test(orderId)) return [];
  const rows = await tx<
    {
      id: string;
      product_id: string | null;
      description: string;
      quantity: string;
      delivered: string | null;
    }[]
  >`
    select l.id::text, l.product_id::text, l.description, l.quantity::text,
      (select sum(dl.quantity)::text from app.sales_delivery_lines dl
        join app.sales_deliveries d on d.id = dl.delivery_id
        where dl.order_line_id = l.id and dl.deleted_at is null and d.status = 'validated'
      ) as delivered
    from app.sales_order_lines l
    where l.order_id = ${orderId}::uuid and l.deleted_at is null
    order by l.position, l.created_at, l.id
  `;
  return rows.map((row) => {
    const ordered = thousandths(row.quantity);
    const delivered = thousandths(row.delivered);
    return {
      orderLineId: row.id,
      productId: row.product_id,
      description: row.description,
      ordered,
      delivered,
      remaining: Math.max(ordered - delivered, 0),
    };
  });
}

/** The deliveries of an order (newest last), for its page and its timeline. */
export async function deliveriesOf(
  tx: Tx,
  orderId: string,
): Promise<{ id: string; number: string; status: string; validatedAt: string | null }[]> {
  if (!uuidPattern.test(orderId)) return [];
  const rows = await tx<
    { id: string; number: string; status: string; validated_at: string | null }[]
  >`
    select id::text, number, status, to_jsonb(validated_at) #>> '{}' as validated_at
    from app.sales_deliveries where order_id = ${orderId}::uuid
    order by number_year, number_seq
  `;
  return rows.map((row) => ({
    id: row.id,
    number: row.number,
    status: row.status,
    validatedAt: row.validated_at,
  }));
}

function invalid(issues: readonly FieldIssue[]): RecordError {
  return new RecordError("invalid", { subject: DELIVERY_SUBJECT }, { issues });
}

export interface DeliveryInput {
  readonly orderId: string;
  /** Thousandths per order line; lines left out or at 0 are not delivered now. */
  readonly lines: readonly { readonly orderLineId: string; readonly quantity: number }[];
}

/**
 * A draft delivery note of an order with the quantities given (each at most what is still to
 * deliver): the note and its lines in one operation, undoable while the note is a draft.
 */
export async function createDelivery(
  engine: Engine,
  actor: Actor,
  input: DeliveryInput,
): Promise<{ operationId: string; deliveryId: string; number: string }> {
  await requirePermission(actor, DELIVERY_SUBJECT, "write");
  const { order, remaining } = await withActor(actor, async (tx) => {
    const found = await readOrder(tx, input.orderId);
    if (!found) throw new RecordError("not_found", { subject: DELIVERY_SUBJECT });
    return { order: found, remaining: await remainingOf(tx, found.id) };
  });
  if (!deliverable(order.status)) {
    throw invalid([{ field: "order", messageKey: "sales.errors.deliveryOrderStatus" }]);
  }
  const byLine = new Map(remaining.map((line) => [line.orderLineId, line]));
  const chosen: { line: RemainingLine; quantity: number }[] = [];
  const issues: FieldIssue[] = [];
  for (const wanted of input.lines) {
    const line = byLine.get(wanted.orderLineId);
    if (!line) throw new RecordError("not_found", { subject: DELIVERY_LINE_SUBJECT });
    if (!Number.isSafeInteger(wanted.quantity) || wanted.quantity < 0) {
      issues.push({ field: wanted.orderLineId, messageKey: "sales.errors.quantity" });
    } else if (wanted.quantity > line.remaining) {
      issues.push({ field: wanted.orderLineId, messageKey: "sales.errors.overRemaining" });
    } else if (wanted.quantity > 0) {
      chosen.push({ line, quantity: wanted.quantity });
    }
  }
  // A fraction of a product counted in pieces is refused (P01); asked only for fractions.
  for (const { line, quantity } of chosen) {
    if (quantity % 1000 === 0 || !line.productId) continue;
    const product = await engine.modules
      .getModuleApi("inventory")
      .getProductForLine(actor, line.productId);
    if (product?.unit === "ud") {
      issues.push({ field: line.orderLineId, messageKey: "sales.errors.wholeUnits" });
    }
  }
  if (issues.length > 0) throw invalid(issues);
  if (chosen.length === 0)
    throw invalid([{ field: "lines", messageKey: "sales.errors.deliveryNoLines" }]);

  const { operationId, result } = await engine.records.operation(
    actor,
    {
      kind: "save",
      subject: DELIVERY_SUBJECT,
      summary: { key: "sales.operations.deliveryCreated", params: { order: order.number } },
    },
    async (context) => {
      const insert = context.insert;
      if (!insert) throw new Error("a delivery note needs a write context of the core");
      const delivery = await insert(DELIVERY_SUBJECT, { order: order.id }, { internal: true });
      for (const { line, quantity } of chosen) {
        await insert(
          DELIVERY_LINE_SUBJECT,
          {
            delivery: delivery.id,
            order_line: line.orderLineId,
            description: line.description,
            quantity: quantity / 1000,
          },
          { internal: true },
        );
      }
      return { id: delivery.id, number: String(delivery.values.number ?? "") };
    },
  );
  return { operationId, deliveryId: result.id, number: result.number };
}

export interface DeliveryTransition {
  readonly deliveryId: string;
  readonly expectedVersion?: string;
}

async function saveStatus(
  engine: Engine,
  actor: Actor,
  input: DeliveryTransition,
  to: "validated" | "cancelled",
): Promise<{ operationId: string | null; number: string }> {
  await requirePermission(actor, DELIVERY_SUBJECT, "write");
  const delivery = await withActor(actor, (tx) => readDelivery(tx, input.deliveryId));
  if (!delivery) throw new RecordError("not_found", { subject: DELIVERY_SUBJECT });
  if (delivery.status !== "draft") {
    throw invalid([{ field: "status", messageKey: "sales.errors.deliveryTransition" }]);
  }
  const result = await engine.records.save(
    actor,
    DELIVERY_SUBJECT,
    {
      id: delivery.id,
      values: { status: to },
      ...(input.expectedVersion ? { expectedVersion: input.expectedVersion } : {}),
    },
    {
      // The status is serviceOnly: only this action moves it.
      internal: true,
      summary: {
        key:
          to === "validated"
            ? "sales.operations.deliveryValidated"
            : "sales.operations.deliveryCancelled",
        params: { delivery: delivery.number },
      },
    },
  );
  return { operationId: result.operationId, number: delivery.number };
}

/** "Validate": the stock leaves the warehouse, the order follows. Final. */
export function validateDelivery(engine: Engine, actor: Actor, input: DeliveryTransition) {
  return saveStatus(engine, actor, input, "validated");
}

/** "Cancel" a draft delivery note. */
export function cancelDelivery(engine: Engine, actor: Actor, input: DeliveryTransition) {
  return saveStatus(engine, actor, input, "cancelled");
}
