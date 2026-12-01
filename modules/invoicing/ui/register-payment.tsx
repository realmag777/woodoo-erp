"use client";

// "Register payment" on an issued invoice (SPEC "Facturación"): a dialog with the date (today),
// the amount (what is still due, typed in the person's language), the method and an optional
// reference. The server checks everything again — never beyond what is due — and answers with a
// toast offering "Undo"; the page is then read again (paid shows once nothing is due). With
// `kind="refund"` the same dialog records money given back to the customer (round 1, J03): never
// beyond what is to be given back.
import { AlertCircle, Banknote, Loader2, Undo2 } from "lucide-react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import * as React from "react";

import { FormAlert } from "@/core/auth/components/form-alert";
import { useUndoToast } from "@/core/settings/components/use-undo-toast";
import { Button } from "@/core/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/core/ui/dialog";
import { inputClassName } from "@/core/ui/input";
import { SelectField } from "@/core/ui/select";
import type { RecordSlotProps } from "@/core/views/module-page";

import { paymentMethods, type PaymentKind, type PaymentMethod } from "../lib/status";

type ModuleT = (key: string, values?: Record<string, string | number>) => string;
type FieldErrors = Readonly<Record<string, readonly string[]>>;

export interface RegisterPaymentProps {
  readonly invoiceId: string;
  /** A payment received (default) or a refund given back. */
  readonly kind?: PaymentKind;
  /** What is still due (or to give back), formatted, and as the person types it (no grouping). */
  readonly due: string;
  readonly dueInput: string;
  /** Today, YYYY-MM-DD (Europe/Madrid). */
  readonly today: string;
  readonly actions: RecordSlotProps["actions"];
}

export function RegisterPayment(props: RegisterPaymentProps) {
  const t = useTranslations("invoicing.payments" as never) as unknown as ModuleT;
  const tm = useTranslations("invoicing.payment.methods" as never) as unknown as ModuleT;
  const tc = useTranslations("common");
  const router = useRouter();
  const { offer, dialog } = useUndoToast(props.actions.previewUndo, props.actions.applyUndo);
  const [open, setOpen] = React.useState(false);
  const [date, setDate] = React.useState(props.today);
  const [amount, setAmount] = React.useState(props.dueInput);
  const [method, setMethod] = React.useState<PaymentMethod>("transfer");
  const [reference, setReference] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const [message, setMessage] = React.useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = React.useState<FieldErrors>({});
  const command = props.actions.command;
  if (!command) return null;
  const kind = props.kind ?? "payment";
  // The refund's own texts: "refund", "refundTitle"…
  const label = (key: string) =>
    kind === "refund" ? `refund${key.charAt(0).toUpperCase()}${key.slice(1)}` : key;

  function reset() {
    setDate(props.today);
    setAmount(props.dueInput);
    setMethod("transfer");
    setReference("");
    setMessage(null);
    setFieldErrors({});
  }

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!command) return;
    setBusy(true);
    setMessage(null);
    try {
      const result = await command({
        module: "invoicing",
        command: "registerPayment",
        input: { invoiceId: props.invoiceId, date, amount, method, reference, kind },
      });
      if (result.status === "error") {
        setFieldErrors(result.fieldErrors ?? {});
        setMessage(result.fieldErrors ? null : result.message);
        return;
      }
      setOpen(false);
      if (result.operationId) {
        offer(result.message ?? t(label("registered")), result.operationId, result.undoable);
      }
      router.refresh();
    } catch {
      setMessage(t("failed"));
    } finally {
      setBusy(false);
    }
  }

  const errorOf = (field: string) => fieldErrors[field]?.[0];
  const error = (id: string, field: string) =>
    errorOf(field) ? (
      <p id={`${id}-error`} className="flex items-start gap-1 text-xs text-danger">
        <AlertCircle aria-hidden="true" className="mt-0.5 size-3 shrink-0" />
        <span>{errorOf(field)}</span>
      </p>
    ) : null;

  return (
    <>
      <Button
        type="button"
        variant="outline"
        onClick={() => {
          reset();
          setOpen(true);
        }}
      >
        {kind === "refund" ? <Undo2 aria-hidden="true" /> : <Banknote aria-hidden="true" />}
        {t(label("register"))}
      </Button>
      <Dialog
        open={open}
        onOpenChange={(next) => {
          if (!next) setOpen(false);
        }}
      >
        <DialogContent closeLabel={tc("close")} className="md:max-w-[520px]">
          <DialogTitle>{t(label("registerTitle"))}</DialogTitle>
          <DialogDescription>{t(label("registerText"), { due: props.due })}</DialogDescription>
          <form className="flex flex-col gap-4" onSubmit={submit} noValidate>
            {message ? (
              <FormAlert variant="danger" focusKey={message}>
                {message}
              </FormAlert>
            ) : null}
            <div className="grid gap-4 md:grid-cols-2">
              <div className="flex flex-col gap-1.5">
                <label htmlFor="payment-amount" className="text-sm font-medium">
                  {t("amount")}
                </label>
                <input
                  id="payment-amount"
                  value={amount}
                  inputMode="decimal"
                  autoComplete="off"
                  onChange={(event) => setAmount(event.target.value)}
                  aria-invalid={errorOf("amount") ? true : undefined}
                  aria-describedby={errorOf("amount") ? "payment-amount-error" : undefined}
                  className={inputClassName}
                />
                {error("payment-amount", "amount")}
              </div>
              <div className="flex flex-col gap-1.5">
                <label htmlFor="payment-date" className="text-sm font-medium">
                  {t("date")}
                </label>
                <input
                  id="payment-date"
                  type="date"
                  value={date}
                  max={props.today}
                  onChange={(event) => setDate(event.target.value)}
                  aria-invalid={errorOf("date") ? true : undefined}
                  className={inputClassName}
                />
                {error("payment-date", "date")}
              </div>
              <SelectField
                label={t("method")}
                options={paymentMethods.map((value) => ({ value, label: tm(value) }))}
                value={method}
                onValueChange={(value) => {
                  if (typeof value === "string") setMethod(value as PaymentMethod);
                }}
                triggerProps={{ id: "payment-method" }}
              />
              <div className="flex flex-col gap-1.5">
                <label htmlFor="payment-reference" className="text-sm font-medium">
                  {t("reference")}
                </label>
                <input
                  id="payment-reference"
                  value={reference}
                  maxLength={100}
                  autoComplete="off"
                  onChange={(event) => setReference(event.target.value)}
                  aria-invalid={errorOf("reference") ? true : undefined}
                  className={inputClassName}
                />
                {error("payment-reference", "reference")}
              </div>
            </div>
            <div className="flex flex-col-reverse gap-2 md:flex-row md:justify-end">
              <Button type="button" variant="outline" onClick={() => setOpen(false)}>
                {t("cancel")}
              </Button>
              <Button
                type="submit"
                disabled={busy}
                focusableWhenDisabled
                aria-busy={busy || undefined}
              >
                {busy ? <Loader2 aria-hidden="true" className="animate-spin" /> : null}
                {t(label("apply"))}
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>
      {dialog}
    </>
  );
}
