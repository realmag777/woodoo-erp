"use client";

// "Create invoice" on a sales order: makes a draft invoice with every line of the order (the
// module's command) and opens it, to check it and issue it. The server checks every right and the
// order's status again; an order already invoiced is refused with its message.
import { FileText, Loader2 } from "lucide-react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import * as React from "react";

import { Button } from "@/core/ui/button";
import { toast } from "@/core/ui/toast";
import type { RecordSlotProps } from "@/core/views/module-page";

type ModuleT = (key: string, values?: Record<string, string | number>) => string;

export function CreateInvoice(props: {
  readonly orderId: string;
  readonly actions: RecordSlotProps["actions"];
}) {
  const t = useTranslations("invoicing.fromOrder" as never) as unknown as ModuleT;
  const router = useRouter();
  const [busy, setBusy] = React.useState(false);
  const command = props.actions.command;
  if (!command) return null;

  async function create() {
    if (!command) return;
    setBusy(true);
    try {
      const result = await command({
        module: "invoicing",
        command: "createFromOrder",
        input: { orderId: props.orderId },
      });
      if (result.status === "error") {
        toast.add({ title: result.message, type: "error", priority: "high" });
        return;
      }
      toast.add({ title: result.message ?? t("created"), type: "success" });
      const href = result.data?.href;
      if (typeof href === "string" && href.startsWith("/")) router.push(href);
      else router.refresh();
    } catch {
      toast.add({ title: t("failed"), type: "error", priority: "high" });
    } finally {
      setBusy(false);
    }
  }

  return (
    <Button
      type="button"
      variant="outline"
      disabled={busy}
      aria-busy={busy || undefined}
      onClick={create}
    >
      {busy ? (
        <Loader2 aria-hidden="true" className="animate-spin" />
      ) : (
        <FileText aria-hidden="true" />
      )}
      {t("create")}
    </Button>
  );
}
