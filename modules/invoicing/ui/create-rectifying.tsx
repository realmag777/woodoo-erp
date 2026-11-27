"use client";

// "Rectify" on an issued invoice (DIRECTRICES 9.2): asks for the reason, then makes a draft
// rectifying invoice with every line negated — the full amount — and opens it. Its lines may be
// changed before it is issued (a partial correction); issued as it is, it cancels the original.
import { AlertCircle, Loader2, Undo2 } from "lucide-react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import * as React from "react";

import { FormAlert } from "@/core/auth/components/form-alert";
import { Button } from "@/core/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/core/ui/dialog";
import { Textarea } from "@/core/ui/textarea";
import { toast } from "@/core/ui/toast";
import type { RecordSlotProps } from "@/core/views/module-page";

type ModuleT = (key: string, values?: Record<string, string | number>) => string;

export function CreateRectifying(props: {
  readonly invoiceId: string;
  readonly reference: string;
  readonly actions: RecordSlotProps["actions"];
}) {
  const t = useTranslations("invoicing.rectify" as never) as unknown as ModuleT;
  const tc = useTranslations("common");
  const router = useRouter();
  const [open, setOpen] = React.useState(false);
  const [reason, setReason] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const [message, setMessage] = React.useState<string | null>(null);
  const [reasonError, setReasonError] = React.useState<string | null>(null);
  const command = props.actions.command;
  if (!command) return null;

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!command) return;
    if (reason.trim() === "") {
      setReasonError(t("reasonRequired"));
      return;
    }
    setBusy(true);
    setMessage(null);
    try {
      const result = await command({
        module: "invoicing",
        command: "createRectifying",
        input: { invoiceId: props.invoiceId, reason },
      });
      if (result.status === "error") {
        setReasonError(result.fieldErrors?.reason?.[0] ?? null);
        setMessage(result.fieldErrors?.reason ? null : result.message);
        return;
      }
      setOpen(false);
      toast.add({ title: result.message ?? t("created"), type: "success" });
      const href = result.data?.href;
      if (typeof href === "string" && href.startsWith("/")) router.push(href);
      else router.refresh();
    } catch {
      setMessage(t("failed"));
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <Button
        type="button"
        variant="ghost"
        onClick={() => {
          setReason("");
          setMessage(null);
          setReasonError(null);
          setOpen(true);
        }}
      >
        <Undo2 aria-hidden="true" />
        {t("action")}
      </Button>
      <Dialog
        open={open}
        onOpenChange={(next) => {
          if (!next) setOpen(false);
        }}
      >
        <DialogContent closeLabel={tc("close")} className="md:max-w-[520px]">
          <DialogTitle>{t("title", { invoice: props.reference })}</DialogTitle>
          <DialogDescription>{t("text")}</DialogDescription>
          <form className="flex flex-col gap-4" onSubmit={submit} noValidate>
            {message ? (
              <FormAlert variant="danger" focusKey={message}>
                {message}
              </FormAlert>
            ) : null}
            <div className="flex flex-col gap-1.5">
              <label htmlFor="rectify-reason" className="text-sm font-medium">
                {t("reason")}
                <span aria-hidden="true" className="ms-0.5 text-danger">
                  *
                </span>
              </label>
              <Textarea
                id="rectify-reason"
                value={reason}
                maxLength={500}
                rows={3}
                aria-required
                aria-invalid={reasonError ? true : undefined}
                aria-describedby={reasonError ? "rectify-reason-error" : undefined}
                onChange={(event) => {
                  setReason(event.target.value);
                  setReasonError(null);
                }}
              />
              {reasonError ? (
                <p id="rectify-reason-error" className="flex items-start gap-1 text-xs text-danger">
                  <AlertCircle aria-hidden="true" className="mt-0.5 size-3 shrink-0" />
                  <span>{reasonError}</span>
                </p>
              ) : null}
            </div>
            <div className="flex flex-col-reverse gap-2 md:flex-row md:justify-end">
              <Button type="button" variant="outline" onClick={() => setOpen(false)}>
                {t("back")}
              </Button>
              <Button
                type="submit"
                disabled={busy}
                focusableWhenDisabled
                aria-busy={busy || undefined}
              >
                {busy ? <Loader2 aria-hidden="true" className="animate-spin" /> : null}
                {t("apply")}
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>
    </>
  );
}
