"use client";

// The dialog of one line of a draft invoice (docs/design.md 11.4, 13.5): description, quantity,
// unit price, discount and tax rate, typed in the person's language. The server checks everything
// again and computes the amounts; its field errors show under the fields. Lines copied from an
// order keep their product; a manual invoice's lines are free text. Keyboard: the dialog traps the
// focus, Enter in a field saves.
import { AlertCircle, Loader2 } from "lucide-react";
import { useTranslations } from "next-intl";
import * as React from "react";

import { FormAlert } from "@/core/auth/components/form-alert";
import { cn } from "@/core/lib/utils";
import { Button } from "@/core/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/core/ui/dialog";
import { inputClassName } from "@/core/ui/input";
import { SelectField } from "@/core/ui/select";
import type { CommandAction } from "@/core/views/module-page";

import type { EditorLine, EditorRate } from "./lines-editor";

type ModuleT = (key: string, values?: Record<string, string | number>) => string;
type FieldErrors = Readonly<Record<string, readonly string[]>>;

export interface LineDialogProps {
  readonly invoiceId: string;
  /** Null: a new line. */
  readonly line: EditorLine | null;
  readonly rates: readonly EditorRate[];
  /** A rectifying invoice: quantities are negative (what is taken back). */
  readonly negative: boolean;
  readonly command: CommandAction;
  readonly onClose: () => void;
  readonly onSaved: (message: string, operationId: string | null | undefined) => void;
}

export function LineDialog(props: LineDialogProps) {
  const t = useTranslations("invoicing.lines" as never) as unknown as ModuleT;
  const tc = useTranslations("common");
  const { line, command } = props;
  const defaultRate = props.rates.find((rate) => rate.isDefault)?.id ?? props.rates[0]?.id ?? "";
  const [description, setDescription] = React.useState(line?.description ?? "");
  const [quantity, setQuantity] = React.useState(
    line?.quantityInput ?? (props.negative ? "-1" : "1"),
  );
  const [unitPrice, setUnitPrice] = React.useState(line?.unitPriceInput ?? "");
  const [discount, setDiscount] = React.useState(line?.discountInput ?? "");
  const [taxRateId, setTaxRateId] = React.useState(line?.rateId ?? defaultRate);
  const [busy, setBusy] = React.useState(false);
  const [message, setMessage] = React.useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = React.useState<FieldErrors>({});

  function clearError(field: string) {
    setFieldErrors((errors) =>
      Object.fromEntries(Object.entries(errors).filter(([key]) => key !== field)),
    );
  }

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const errors: Record<string, string[]> = {};
    if (description.trim() === "") errors.description = [t("errors.description")];
    if (quantity.trim() === "") errors.quantity = [t("errors.quantity")];
    if (unitPrice.trim() === "") errors.unitPrice = [t("errors.price")];
    if (Object.keys(errors).length > 0) {
      setFieldErrors(errors);
      setMessage(null);
      return;
    }
    setBusy(true);
    try {
      const result = await command({
        module: "invoicing",
        command: "saveLine",
        input: {
          invoiceId: props.invoiceId,
          ...(line ? { lineId: line.id, expectedVersion: line.version } : {}),
          description,
          quantity,
          unitPrice,
          discount,
          taxRateId: taxRateId === "" ? null : taxRateId,
        },
      });
      if (result.status === "error") {
        setFieldErrors(result.fieldErrors ?? {});
        setMessage(result.fieldErrors ? null : result.message);
        return;
      }
      props.onSaved(result.message ?? t("added"), result.operationId);
    } catch {
      setMessage(t("failed"));
    } finally {
      setBusy(false);
    }
  }

  const errorOf = (field: string) => fieldErrors[field]?.[0];

  const text = (
    id: string,
    field: string,
    label: string,
    value: string,
    set: (value: string) => void,
    options: { required?: boolean; decimal?: boolean; help?: string } = {},
  ) => {
    const error = errorOf(field);
    return (
      <div className="flex flex-col gap-1.5">
        <label htmlFor={id} className="text-sm font-medium">
          {label}
          {options.required ? (
            <span aria-hidden="true" className="ms-0.5 text-danger">
              *
            </span>
          ) : null}
        </label>
        <input
          id={id}
          value={value}
          inputMode={options.decimal ? "decimal" : undefined}
          autoComplete="off"
          onChange={(event) => {
            set(event.target.value);
            clearError(field);
          }}
          aria-required={options.required || undefined}
          aria-invalid={error ? true : undefined}
          aria-describedby={cn(options.help && `${id}-help`, error && `${id}-error`) || undefined}
          className={inputClassName}
        />
        {options.help ? (
          <p id={`${id}-help`} className="text-xs text-muted-foreground">
            {options.help}
          </p>
        ) : null}
        {error ? (
          <p id={`${id}-error`} className="flex items-start gap-1 text-xs text-danger">
            <AlertCircle aria-hidden="true" className="mt-0.5 size-3 shrink-0" />
            <span>{error}</span>
          </p>
        ) : null}
      </div>
    );
  };

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) props.onClose();
      }}
    >
      <DialogContent closeLabel={tc("close")} className="md:max-w-[560px]">
        <DialogTitle>{line ? t("editTitle") : t("addTitle")}</DialogTitle>
        <DialogDescription>{t("dialogHelp")}</DialogDescription>
        <form className="flex flex-col gap-4" onSubmit={submit} noValidate>
          {message ? (
            <FormAlert variant="danger" focusKey={message}>
              {message}
            </FormAlert>
          ) : null}
          {text("line-description", "description", t("description"), description, setDescription, {
            required: true,
          })}
          <div className="grid gap-4 md:grid-cols-2">
            {text("line-quantity", "quantity", t("quantity"), quantity, setQuantity, {
              required: true,
              decimal: true,
              ...(props.negative ? { help: t("negativeHelp") } : {}),
            })}
            {text("line-price", "unitPrice", t("unitPrice"), unitPrice, setUnitPrice, {
              required: true,
              decimal: true,
              help: t("priceHelp"),
            })}
            {text("line-discount", "discount", t("discountPercent"), discount, setDiscount, {
              decimal: true,
              help: t("discountHelp"),
            })}
            <div className="flex flex-col gap-1.5">
              <SelectField
                label={t("taxRate")}
                options={props.rates.map((rate) => ({ value: rate.id, label: rate.label }))}
                value={taxRateId}
                onValueChange={(value) => {
                  setTaxRateId(typeof value === "string" ? value : defaultRate);
                  clearError("taxRateId");
                }}
                triggerProps={{
                  id: "line-tax",
                  "aria-invalid": errorOf("taxRateId") ? true : undefined,
                }}
              />
              {errorOf("taxRateId") ? (
                <p className="flex items-start gap-1 text-xs text-danger">
                  <AlertCircle aria-hidden="true" className="mt-0.5 size-3 shrink-0" />
                  <span>{errorOf("taxRateId")}</span>
                </p>
              ) : null}
            </div>
          </div>
          <div className="flex flex-col-reverse gap-2 md:flex-row md:justify-end">
            <Button type="button" variant="outline" onClick={props.onClose}>
              {t("cancel")}
            </Button>
            <Button
              type="submit"
              disabled={busy}
              focusableWhenDisabled
              aria-busy={busy || undefined}
            >
              {busy ? <Loader2 aria-hidden="true" className="animate-spin" /> : null}
              {t("save")}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
