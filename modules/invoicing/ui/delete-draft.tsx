"use client";

// "Delete draft" on a draft invoice (round 2, L01/C02): for the person who made it and for people
// who issue invoices. It asks first — naming the draft, and that what it billed of an order can be
// invoiced again — then soft-deletes it through the page's delete action (one operation, undoable
// from the list's toast) and goes back to the invoice list. The database keeps the sales team to
// its own drafts and never deletes an issued invoice.
import { Loader2, Trash2 } from "lucide-react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import * as React from "react";

import { Alert } from "@/core/ui/alert";
import { Button } from "@/core/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/core/ui/dialog";
import type { RecordSlotProps } from "@/core/views/module-page";

type ModuleT = (key: string, values?: Record<string, string | number>) => string;

export function DeleteDraft(props: {
  readonly invoiceId: string;
  readonly subject: string;
  readonly reference: string;
  /** Made from an order: its quantities go back to "not invoiced". */
  readonly fromOrder: boolean;
  readonly listPath: string;
  readonly actions: RecordSlotProps["actions"];
}) {
  const t = useTranslations("invoicing.deleteDraft" as never) as unknown as ModuleT;
  const tc = useTranslations("common");
  const router = useRouter();
  const [open, setOpen] = React.useState(false);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const remove = props.actions.remove;
  if (!remove) return null;

  async function confirm() {
    if (!remove) return;
    setBusy(true);
    setError(null);
    try {
      const result = await remove({ subject: props.subject, id: props.invoiceId });
      if (result.status === "deleted") {
        router.push(`${props.listPath}?deleted=${result.operationId}`);
        return;
      }
      setError(result.message);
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
        <Trash2 aria-hidden="true" />
        {t("action")}
      </Button>
      <Dialog
        open={open}
        onOpenChange={(next) => {
          if (!next) setOpen(false);
        }}
      >
        <DialogContent closeLabel={tc("close")} className="md:max-w-[480px]">
          <DialogTitle>{t("title", { reference: props.reference })}</DialogTitle>
          <DialogDescription>
            {props.fromOrder ? t("textOrder") : t("text")} {t("undoable")}
          </DialogDescription>
          {error ? (
            <Alert variant="danger" role="alert">
              {error}
            </Alert>
          ) : null}
          <div className="flex flex-col-reverse gap-2 md:flex-row md:justify-end">
            <Button type="button" variant="outline" autoFocus onClick={() => setOpen(false)}>
              {t("back")}
            </Button>
            <Button
              type="button"
              variant="destructive"
              disabled={busy}
              aria-busy={busy || undefined}
              onClick={confirm}
            >
              {busy ? <Loader2 aria-hidden="true" className="animate-spin" /> : null}
              {t("apply")}
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}
