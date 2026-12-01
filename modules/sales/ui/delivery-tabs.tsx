// Tabs of the delivery notes (slots `record.sales.delivery.tabs` and `record.sales.order.tabs`):
// a note's lines (what it delivers), and an order's delivery notes (the core's related list).
import { withActor } from "@/core/db";
import type { RecordTabProps } from "@/core/views/record/record-view";
import { RelatedList } from "@/core/views/related-list";
import { withUnit } from "@/modules/inventory/api";

import { readDelivery, readDeliveryLines } from "../deliveries";

export async function DeliveryLinesTab({ engine, actor, recordId, context }: RecordTabProps) {
  const found = await withActor(actor, async (tx) => {
    const delivery = await readDelivery(tx, recordId);
    return delivery ? { delivery, lines: await readDeliveryLines(tx, delivery.id) } : null;
  });
  if (!found) return null;
  const f = context.formatters;
  // "3,25 kg" (round 2, C10).
  const units = await engine.modules.getModuleApi("inventory").productUnits(
    actor,
    found.lines.flatMap((line) => (line.productId ? [line.productId] : [])),
  );
  return (
    <section aria-labelledby="delivery-lines-title" className="flex max-w-[960px] flex-col gap-4">
      <h2 id="delivery-lines-title" className="text-lg font-semibold">
        {context.t("sales.lines.title")}
      </h2>
      <div className="overflow-x-auto rounded-lg border border-border">
        <table className="w-full text-sm" aria-labelledby="delivery-lines-title">
          <thead className="bg-muted text-xs font-medium text-muted-foreground">
            <tr>
              <th scope="col" className="px-3 py-2 text-start">
                {context.t("sales.lines.description")}
              </th>
              <th scope="col" className="px-3 py-2 text-end">
                {context.t("sales.lines.quantity")}
              </th>
            </tr>
          </thead>
          <tbody>
            {found.lines.map((line) => (
              <tr key={line.id} className="border-t border-border" data-delivery-line={line.id}>
                <td className="px-3 py-2 break-words whitespace-pre-wrap">{line.description}</td>
                <td className="px-3 py-2 text-end tabular-nums">
                  {withUnit(
                    f.number(line.quantity / 1000, { maximumFractionDigits: 3 }),
                    line.productId ? units.get(line.productId) : undefined,
                    context.label,
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

export function OrderDeliveriesTab(props: RecordTabProps) {
  return (
    <RelatedList
      engine={props.engine}
      actor={props.actor}
      recordId={props.recordId}
      context={props.context}
      subject="sales.delivery"
      field="order"
      title="sales.tabs.deliveries"
    />
  );
}
