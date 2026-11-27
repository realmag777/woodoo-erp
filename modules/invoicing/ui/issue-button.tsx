"use client";

// "Issue invoice" on a draft (DIRECTRICES 9.2, docs/design.md 13.1): a confirmation first — the
// customer and the total, and that the next number of the series is given and the invoice can no
// longer be changed — then the issue; the toast names the number the database gave it. No "Undo":
// an issued invoice is corrected only by a rectifying invoice.
import { FileCheck, Loader2 } from "lucide-react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import * as React from "react";

import { Alert } from "@/core/ui/alert";
import { Button } from "@/core/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/core/ui/dialog";
import { toast } from "@/core/ui/toast";
import type { RecordSlotProps } from "@/core/views/module-page";

type ModuleT = (key: string, values?: Record<string, string | number>) => string;

export interface IssueButtonProps {
  readonly invoiceId: string;
  readonly version: string;
  readonly customer: string;
  /** Formatted. */
  readonly total: string;
  readonly lineCount: number;
  readonly actions: RecordSlotProps["actions"];
}

export function IssueButton(props: IssueButtonProps) {
  const t = useTranslations("invoicing.issue" as never) as unknown as ModuleT;
  const tc = useTranslations("common");
  const router = useRouter();
  const [open, setOpen] = React.useState(false);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const command = props.actions.command;
  if (!command) return null;

  async function issue() {
    if (!command) return;
    setBusy(true);
    setError(null);
    try {
      const result = await command({
        module: "invoicing",
        command: "issue",
        input: { invoiceId: props.invoiceId, expectedVersion: props.version },
      });
      if (result.status === "error") {
        setError(result.message);
        return;
      }
      setOpen(false);
      toast.add({ title: result.message ?? t("done", { number: "" }), type: "success" });
      router.refresh();
    } catch {
      setError(t("failed"));
    } finally {
      setBusy(false);
    }
  }

  const empty = props.lineCount === 0;
  return (
    <>
      <Button
        type="button"
        disabled={empty}
        title={empty ? t("needsLines") : undefined}
        onClick={() => {
          setError(null);
          setOpen(true);
        }}
      >
        <FileCheck aria-hidden="true" />
        {t("action")}
      </Button>
      <Dialog
        open={open}
        onOpenChange={(next) => {
          if (!next) setOpen(false);
        }}
      >
        <DialogContent closeLabel={tc("close")} className="md:max-w-[520px]">
          <DialogTitle>{t("title")}</DialogTitle>
          <DialogDescription>{t("text")}</DialogDescription>
          <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm">
            <dt className="text-muted-foreground">{t("customer")}</dt>
            <dd className="min-w-0 break-words">{props.customer}</dd>
            <dt className="text-muted-foreground">{t("total")}</dt>
            <dd className="font-semibold tabular-nums" data-testid="issue-total">
              {props.total}
            </dd>
          </dl>
          {error ? <Alert variant="danger">{error}</Alert> : null}
          <div className="flex flex-col-reverse gap-2 md:flex-row md:justify-end">
            <Button type="button" variant="outline" autoFocus onClick={() => setOpen(false)}>
              {t("back")}
            </Button>
            <Button type="button" disabled={busy} aria-busy={busy || undefined} onClick={issue}>
              {busy ? <Loader2 aria-hidden="true" className="animate-spin" /> : null}
              {t("apply")}
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}
