"use client";

// "Ajuste de stock" (SPEC, docs/design.md 13.4): a header button on a product's page that opens a
// dialog — a new counted quantity or a change, and a required reason — and runs the module's
// command (one adjustment move, one operation). On success the dialog closes and a toast offers
// "Undo" (the undo writes the opposite move). The dialog carries the stock version it showed: a
// stock changed meanwhile is refused with "changed meanwhile, reload" (stale-write check).
import { AlertCircle, Loader2, PackagePlus } from "lucide-react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import * as React from "react";

import { FormAlert } from "@/core/auth/components/form-alert";
import { cn } from "@/core/lib/utils";
import { useUndoToast } from "@/core/settings/components/use-undo-toast";
import { Button } from "@/core/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/core/ui/dialog";
import { inputClassName } from "@/core/ui/input";
import type { RecordSlotProps } from "@/core/views/module-page";
import { useWrittenRecords } from "@/core/views/record/written";

type ModuleT = (key: string, values?: Record<string, string | number>) => string;

type FieldErrors = Readonly<Record<string, readonly string[]>>;

/** The errors without those of `field` (the person is correcting it). */
function without(errors: FieldErrors, field: string): FieldErrors {
  return Object.fromEntries(Object.entries(errors).filter(([key]) => key !== field));
}

export interface AdjustStockProps {
  readonly productId: string;
  readonly productName: string;
  /** On hand, formatted for the person's language, with the unit. */
  readonly onHandText: string;
  /** The stock's version as shown (the number of moves). */
  readonly version: string;
  /** Counted in whole pieces ("ud"): no decimals, and the hint says so (P01). */
  readonly whole: boolean;
  readonly actions: RecordSlotProps["actions"];
}

export function AdjustStock(props: AdjustStockProps) {
  // A module's catalog: next-intl's types know the core's only (keys checked by tests/i18n).
  const t = useTranslations("inventory.adjust" as never) as unknown as ModuleT;
  const tc = useTranslations("common");
  const router = useRouter();
  // The version the next adjustment carries: the page's (after a refresh), the one an adjustment
  // answered, or one more per opposite move an undo wrote — whichever came last, so an adjustment
  // right after another or after an undo is not refused as stale before the refresh lands.
  const [version, setVersion] = React.useState(props.version);
  const [pageVersion, setPageVersion] = React.useState(props.version);
  if (pageVersion !== props.version) {
    setPageVersion(props.version);
    setVersion(props.version);
  }
  // An undo on this page (the toast's, the timeline's) of an adjustment writes one opposite move
  // of this product per move it undoes (the only moves an undo here can write).
  useWrittenRecords((records) => {
    const moves = records.filter(
      (record) => record.subject === "inventory.stock_move" && record.action === "create",
    ).length;
    if (moves > 0) setVersion((current) => String(Number(current) + moves));
  });
  const { offer, dialog } = useUndoToast(props.actions.previewUndo, props.actions.applyUndo);
  const [open, setOpen] = React.useState(false);
  // Goods in or out is the everyday case; a count is the exception (user testing P).
  const [mode, setMode] = React.useState<"set" | "delta">("delta");
  const [quantity, setQuantity] = React.useState("");
  const [reason, setReason] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const [message, setMessage] = React.useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = React.useState<FieldErrors>({});
  const command = props.actions.command;
  if (!command) return null;

  function reset() {
    setMode("delta");
    setQuantity("");
    setReason("");
    setMessage(null);
    setFieldErrors({});
  }

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!command) return;
    const errors: Record<string, string[]> = {};
    if (quantity.trim() === "") errors.quantity = [t("errors.quantity")];
    else if (props.whole && /[.,]\d*[1-9]/.test(quantity)) errors.quantity = [t("errors.whole")];
    if (reason.trim() === "") errors.reason = [t("errors.reason")];
    if (Object.keys(errors).length > 0) {
      setFieldErrors(errors);
      setMessage(null);
      return;
    }
    setBusy(true);
    try {
      const result = await command({
        module: "inventory",
        command: "adjustStock",
        input: {
          productId: props.productId,
          mode,
          quantity,
          reason,
          expectedVersion: version,
        },
      });
      if (result.status === "error") {
        setFieldErrors(result.fieldErrors ?? {});
        setMessage(result.fieldErrors ? null : result.message);
        return;
      }
      const next = result.data?.version;
      if (typeof next === "string") setVersion(next);
      setOpen(false);
      reset();
      if (result.operationId)
        offer(result.message ?? t("saved"), result.operationId, result.undoable);
      router.refresh();
    } catch {
      setMessage(t("failed"));
    } finally {
      setBusy(false);
    }
  }

  const errorOf = (field: string) => fieldErrors[field]?.[0];
  const quantityError = errorOf("quantity");
  const reasonError = errorOf("reason");

  return (
    <>
      <Button type="button" variant="outline" onClick={() => setOpen(true)}>
        <PackagePlus aria-hidden="true" />
        {t("open")}
      </Button>
      <Dialog
        open={open}
        onOpenChange={(next) => {
          setOpen(next);
          if (!next) reset();
        }}
      >
        <DialogContent closeLabel={tc("close")} className="md:max-w-[480px]">
          <DialogTitle>{t("title")}</DialogTitle>
          <DialogDescription>
            {t("description", { product: props.productName, onHand: props.onHandText })}
          </DialogDescription>
          <form className="flex flex-col gap-4" onSubmit={submit} noValidate>
            {message ? (
              <FormAlert variant="danger" focusKey={message}>
                {message}
              </FormAlert>
            ) : null}
            <fieldset className="flex flex-col gap-2">
              <legend className="pb-1 text-sm font-medium">{t("mode")}</legend>
              {(["delta", "set"] as const).map((value) => (
                <label key={value} className="flex min-h-10 items-center gap-2 text-sm">
                  <input
                    type="radio"
                    name="adjust-mode"
                    value={value}
                    checked={mode === value}
                    onChange={() => setMode(value)}
                    className="size-4 accent-primary"
                  />
                  {t(`modes.${value}`)}
                </label>
              ))}
            </fieldset>
            <div className="flex flex-col gap-1.5">
              <label htmlFor="adjust-quantity" className="text-sm font-medium">
                {mode === "set" ? t("quantitySet") : t("quantityDelta")}
                <span aria-hidden="true" className="ms-0.5 text-danger">
                  *
                </span>
              </label>
              <input
                id="adjust-quantity"
                inputMode="decimal"
                autoComplete="off"
                value={quantity}
                onChange={(event) => {
                  setQuantity(event.target.value);
                  setFieldErrors((current) => without(current, "quantity"));
                }}
                aria-required
                aria-invalid={quantityError ? true : undefined}
                aria-describedby={cn(
                  "adjust-quantity-help",
                  quantityError && "adjust-quantity-error",
                )}
                className={inputClassName}
              />
              <p id="adjust-quantity-help" className="text-xs text-muted-foreground">
                {mode === "set" ? t("helpSet") : t(props.whole ? "helpDeltaWhole" : "helpDelta")}
              </p>
              {quantityError ? (
                <p
                  id="adjust-quantity-error"
                  className="flex items-start gap-1 text-xs text-danger"
                >
                  <AlertCircle aria-hidden="true" className="mt-0.5 size-3 shrink-0" />
                  <span>{quantityError}</span>
                </p>
              ) : null}
            </div>
            <div className="flex flex-col gap-1.5">
              <label htmlFor="adjust-reason" className="text-sm font-medium">
                {t("reason")}
                <span aria-hidden="true" className="ms-0.5 text-danger">
                  *
                </span>
              </label>
              <textarea
                id="adjust-reason"
                value={reason}
                onChange={(event) => {
                  setReason(event.target.value);
                  setFieldErrors((current) => without(current, "reason"));
                }}
                maxLength={500}
                rows={3}
                aria-required
                aria-invalid={reasonError ? true : undefined}
                aria-describedby={reasonError ? "adjust-reason-error" : undefined}
                className={cn(inputClassName, "h-auto min-h-20 py-2")}
              />
              {reasonError ? (
                <p id="adjust-reason-error" className="flex items-start gap-1 text-xs text-danger">
                  <AlertCircle aria-hidden="true" className="mt-0.5 size-3 shrink-0" />
                  <span>{reasonError}</span>
                </p>
              ) : null}
            </div>
            <div className="flex flex-col-reverse gap-2 md:flex-row md:justify-end">
              <Button
                type="button"
                variant="outline"
                onClick={() => {
                  setOpen(false);
                  reset();
                }}
              >
                {t("cancel")}
              </Button>
              <Button
                type="submit"
                disabled={busy}
                focusableWhenDisabled
                aria-busy={busy || undefined}
              >
                {busy ? <Loader2 aria-hidden="true" className="animate-spin" /> : null}
                {t("confirm")}
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>
      {dialog}
    </>
  );
}
