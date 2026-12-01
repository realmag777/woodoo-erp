// The order's status bar and actions (slot `record.sales.order.actions`, docs/design.md 11.3): a
// server component that reads the order as the signed-in person and renders the steps (draft →
// sent → confirmed → delivered; no bar once cancelled), "Download PDF" for every reader, and the
// actions the status allows — Mark as sent, Confirm, Cancel for people with write on orders, and
// "Create delivery note" (with what is still to deliver) for people with write on delivery notes.
// The commands check every right again.
import { FileDown } from "lucide-react";

import { requireUser } from "@/core/auth/session";
import { withActor } from "@/core/db";
import { buttonVariants } from "@/core/ui/button";
import { can } from "@/core/permissions/can";
import { viewContext } from "@/core/views/format";
import type { RecordSlotProps } from "@/core/views/module-page";
import { inventoryApi, withUnit } from "@/modules/inventory/api";

import { remainingOf } from "../deliveries";
import { currentStep, deliverable, statusSteps } from "../lib/status";
import { DELIVERY_SUBJECT, ORDER_SUBJECT } from "../models";
import { readOrder } from "../orders";

import { CreateDelivery } from "./create-delivery";
import { OrderButtons } from "./order-buttons";

export default async function OrderActions({ recordId, actions }: RecordSlotProps) {
  const [{ actor }, context] = await Promise.all([requireUser(), viewContext()]);
  const found = await withActor(actor, async (tx) => {
    const order = await readOrder(tx, recordId);
    return order ? { order, remaining: await remainingOf(tx, order.id) } : null;
  });
  if (!found) return null;
  const { order, remaining } = found;
  const [writeOrders, writeDeliveries] = await Promise.all([
    can(actor, ORDER_SUBJECT, "write"),
    can(actor, DELIVERY_SUBJECT, "write"),
  ]);
  const command = actions.command !== undefined;
  const step = currentStep(order.status);
  const reached = step ? statusSteps.indexOf(step) : -1;
  const toDeliver = remaining.filter((line) => line.remaining > 0);
  const f = context.formatters;
  // "4 ud", "3,25 kg" in the delivery dialog (round 2, C10).
  const units = await inventoryApi.productUnits(
    actor,
    toDeliver.flatMap((line) => (line.productId ? [line.productId] : [])),
  );
  const amount = (thousandths: number, productId: string | null) =>
    withUnit(
      f.number(thousandths / 1000, { maximumFractionDigits: 3 }),
      productId ? units.get(productId) : undefined,
      context.label,
    );
  return (
    // `contents`: the bar and the buttons flow with the other modules' actions in the header.
    <div className="contents">
      {step === null ? null : (
        <ol
          aria-label={context.t("sales.status.bar")}
          className="flex items-center gap-1 text-xs"
          data-testid="order-status-bar"
        >
          {statusSteps.map((each, index) => (
            <li
              key={each}
              aria-current={each === step ? "step" : undefined}
              className={
                each === step
                  ? "rounded-full bg-primary px-2 py-1 font-medium text-primary-foreground"
                  : index < reached
                    ? "rounded-full px-2 py-1 text-foreground"
                    : "rounded-full px-2 py-1 text-muted-foreground"
              }
            >
              {context.t(`sales.order.statuses.${each === step ? order.status : each}`)}
            </li>
          ))}
        </ol>
      )}
      <a
        href={`/api/documents/sales/order/${order.id}`}
        download
        className={buttonVariants({ variant: "outline" })}
      >
        <FileDown aria-hidden="true" />
        {context.t("sales.pdf.download")}
      </a>
      {command && writeDeliveries && deliverable(order.status) && toDeliver.length > 0 ? (
        <CreateDelivery
          orderId={order.id}
          lines={toDeliver.map((line) => ({
            orderLineId: line.orderLineId,
            description: line.description,
            ordered: amount(line.ordered, line.productId),
            remaining: amount(line.remaining, line.productId),
            remainingInput: f.number(line.remaining / 1000, {
              maximumFractionDigits: 3,
              useGrouping: false,
            }),
          }))}
          actions={actions}
        />
      ) : null}
      {command && writeOrders ? (
        <OrderButtons
          orderId={order.id}
          number={order.number}
          status={order.status}
          version={order.version}
          lineCount={order.lineCount}
          actions={actions}
        />
      ) : null}
    </div>
  );
}
