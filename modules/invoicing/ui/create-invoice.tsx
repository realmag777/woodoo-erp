"use client";

// "Create invoice" on a sales order: first a confirmation that says what will be billed — what was
// delivered and not yet invoiced, or, before any delivery, what was ordered and not yet invoiced
// ("nothing delivered yet") — and the total (round 2, C02); then the module's command makes the
// draft and opens it, to check it and issue it. The server checks every right and the order's
// status again; an order with nothing left to invoice is refused with its message.
import { FileText, Loader2 } from "lucide-react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import * as React from "react";

import { Alert } from "@/core/ui/alert";
import { Button } from "@/core/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/core/ui/dialog";
import { toast } from "@/core/ui/toast";
import type { RecordSlotProps } from "@/core/views/module-page";

type ModuleT = (key: string, values?: Record<string, string | number>) => string;

export function CreateInvoice(props: {
  readonly orderId: string;
  readonly actions: RecordSlotProps["actions"];
  /** Something was delivered (bills the delivered part), else nothing yet (bills the order). */
  readonly delivered: boolean;
  /** Formatted quantities. */
  readonly lines: readonly { readonly description: string; readonly quantity: string }[];
  /** Formatted, VAT included. */
  readonly total: string;
}) {
  const t = useTranslations("invoicing.fromOrder" as never) as unknown as ModuleT;
  const tc = useTranslations("common");
  const router = useRouter();
  const [open, setOpen] = React.useState(false);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const command = props.actions.command;
  if (!command) return null;

  async function create() {
    if (!command) return;
    setBusy(true);
    setError(null);
    try {
      const result = await command({
        module: "invoicing",
        command: "createFromOrder",
        input: { orderId: props.orderId },
      });
      if (result.status === "error") {
        setError(result.message);
        return;
      }
      setOpen(false);
      toast.add({ title: result.message ?? t("created"), type: "success" });
      const href = result.data?.href;
      if (typeof href === "string" && href.startsWith("/")) router.push(href);
      else router.refresh();
    } catch {
      setError(t("failed"));
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <Button
        type="button"
        variant="outline"
        onClick={() => {
          setError(null);
          setOpen(true);
        }}
      >
        <FileText aria-hidden="true" />
        {t("create")}
      </Button>
      <Dialog
        open={open}
        onOpenChange={(next) => {
          if (!next) setOpen(false);
        }}
      >
        <DialogContent closeLabel={tc("close")} className="md:max-w-[560px]">
          <DialogTitle>{t("confirmTitle")}</DialogTitle>
          <DialogDescription>
            {props.delivered ? t("confirmDelivered") : t("confirmOrdered")}
          </DialogDescription>
          {props.delivered ? null : (
            <Alert variant="warning" data-testid="invoice-nothing-delivered">
              {t("nothingDelivered")}
            </Alert>
          )}
          <ul className="flex flex-col gap-1 text-sm" data-testid="invoice-confirm-lines">
            {props.lines.map((line, index) => (
              <li key={index} className="flex justify-between gap-4">
                <span className="min-w-0 wrap-break-word">{line.description}</span>
                <span className="shrink-0 tabular-nums">× {line.quantity}</span>
              </li>
            ))}
          </ul>
          <p className="text-sm">
            {t("confirmTotal")}{" "}
            <span className="font-semibold tabular-nums" data-testid="invoice-confirm-total">
              {props.total}
            </span>
          </p>
          <p className="text-sm text-muted-foreground">{t("confirmDraft")}</p>
          {error ? <Alert variant="danger">{error}</Alert> : null}
          <div className="flex flex-col-reverse gap-2 md:flex-row md:justify-end">
            <Button type="button" variant="outline" autoFocus onClick={() => setOpen(false)}>
              {t("back")}
            </Button>
            <Button type="button" disabled={busy} aria-busy={busy || undefined} onClick={create}>
              {busy ? <Loader2 aria-hidden="true" className="animate-spin" /> : null}
              {t("apply")}
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}
