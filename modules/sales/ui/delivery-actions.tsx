// A delivery note's actions (slot `record.sales.delivery.actions`): "Download PDF" for every
// reader; "Validate" and "Cancel" while it is a draft, for people with write on delivery notes
// (the commands check it again).
import { FileDown } from "lucide-react";

import { requireUser } from "@/core/auth/session";
import { withActor } from "@/core/db";
import { can } from "@/core/permissions/can";
import { buttonVariants } from "@/core/ui/button";
import { viewContext } from "@/core/views/format";
import type { RecordSlotProps } from "@/core/views/module-page";

import { readDelivery } from "../deliveries";
import { DELIVERY_SUBJECT } from "../models";

import { DeliveryButtons } from "./delivery-buttons";

export default async function DeliveryActions({ recordId, actions }: RecordSlotProps) {
  const [{ actor }, context] = await Promise.all([requireUser(), viewContext()]);
  const delivery = await withActor(actor, (tx) => readDelivery(tx, recordId));
  if (!delivery) return null;
  const canWrite =
    actions.command !== undefined &&
    delivery.status === "draft" &&
    (await can(actor, DELIVERY_SUBJECT, "write"));
  return (
    <div className="flex flex-wrap items-center gap-2">
      <a
        href={`/api/documents/sales/delivery/${delivery.id}`}
        download
        className={buttonVariants({ variant: "outline" })}
      >
        <FileDown aria-hidden="true" />
        {context.t("sales.pdf.download")}
      </a>
      {canWrite ? (
        <DeliveryButtons
          deliveryId={delivery.id}
          number={delivery.number}
          version={delivery.version}
          actions={actions}
        />
      ) : null}
    </div>
  );
}
