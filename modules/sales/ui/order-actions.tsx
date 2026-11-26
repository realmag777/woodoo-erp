// The order's status bar and actions (slot `record.sales.order.actions`, docs/design.md 11.3): a
// server component that reads the order as the signed-in person and renders the steps (draft →
// sent → confirmed, or cancelled) and the actions their status allows — for people with write on
// orders only; the commands check it again.
import { requireUser } from "@/core/auth/session";
import { withActor } from "@/core/db";
import { can } from "@/core/permissions/can";
import { viewContext } from "@/core/views/format";
import type { RecordSlotProps } from "@/core/views/module-page";

import { statusSteps } from "../lib/status";
import { ORDER_SUBJECT } from "../models";
import { readOrder } from "../orders";

import { OrderButtons } from "./order-buttons";

export default async function OrderActions({ recordId, actions }: RecordSlotProps) {
  const [{ actor }, context] = await Promise.all([requireUser(), viewContext()]);
  const order = await withActor(actor, (tx) => readOrder(tx, recordId));
  if (!order) return null;
  const canWrite = actions.command !== undefined && (await can(actor, ORDER_SUBJECT, "write"));
  const cancelled = order.status === "cancelled";
  const reached = statusSteps.indexOf(order.status as (typeof statusSteps)[number]);
  return (
    <div className="flex flex-wrap items-center gap-2">
      {cancelled ? null : (
        <ol
          aria-label={context.t("sales.status.bar")}
          className="flex items-center gap-1 text-xs"
          data-testid="order-status-bar"
        >
          {statusSteps.map((step, index) => (
            <li
              key={step}
              aria-current={step === order.status ? "step" : undefined}
              className={
                step === order.status
                  ? "rounded-full bg-primary px-2 py-1 font-medium text-primary-foreground"
                  : index < reached
                    ? "rounded-full px-2 py-1 text-foreground"
                    : "rounded-full px-2 py-1 text-muted-foreground"
              }
            >
              {context.t(`sales.order.statuses.${step}`)}
            </li>
          ))}
        </ol>
      )}
      {canWrite ? (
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
