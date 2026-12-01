"use client";

// The dialog of one order line (docs/design.md 11.4, 13.5): a product picked by searching the
// catalogue (inventory's public API, through the module's command) — which fills in the
// description, the price and the tax rate — or a free-text line; then quantity, unit price,
// discount and tax rate, typed in the person's language. The server checks everything again and
// computes the amounts; its field errors show under the fields. Keyboard: the search is a
// combobox (arrows, Enter, Escape), the dialog traps the focus, Enter in a field saves.
import { AlertCircle, Loader2, X } from "lucide-react";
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

interface FoundProduct {
  readonly id: string;
  readonly sku: string;
  readonly name: string;
  readonly unit: string;
  readonly kind: string;
  readonly taxRateId: string | null;
  readonly price: string;
  readonly priceText: string;
  readonly available: string | null;
}

function isFound(value: unknown): value is FoundProduct {
  return typeof value === "object" && value !== null && "id" in value && "name" in value;
}

export interface LineDialogProps {
  readonly orderId: string;
  /** Null: a new line. */
  readonly line: EditorLine | null;
  readonly rates: readonly EditorRate[];
  readonly command: CommandAction;
  readonly onClose: () => void;
  readonly onSaved: (message: string, operationId: string | null | undefined) => void;
}

export function LineDialog(props: LineDialogProps) {
  const t = useTranslations("sales.lines" as never) as unknown as ModuleT;
  const tc = useTranslations("common");
  const { line } = props;
  const defaultRate = props.rates.find((rate) => rate.isDefault)?.id ?? props.rates[0]?.id ?? "";
  const [productId, setProductId] = React.useState<string | null>(line?.productId ?? null);
  const [productName, setProductName] = React.useState<string | null>(
    line?.productId ? line.description : null,
  );
  // The picked product's unit: "ud" is sold in whole pieces, and the hint says so (P01).
  const [productUnit, setProductUnit] = React.useState<string | null>(null);
  const [description, setDescription] = React.useState(line?.description ?? "");
  const [quantity, setQuantity] = React.useState(line?.quantityInput ?? "1");
  const [unitPrice, setUnitPrice] = React.useState(line?.unitPriceInput ?? "");
  const [discount, setDiscount] = React.useState(line?.discountInput ?? "");
  const [taxRateId, setTaxRateId] = React.useState(line?.rateId ?? defaultRate);
  const [query, setQuery] = React.useState("");
  const [found, setFound] = React.useState<readonly FoundProduct[]>([]);
  const [active, setActive] = React.useState(-1);
  const [searching, setSearching] = React.useState(false);
  const [busy, setBusy] = React.useState(false);
  const [message, setMessage] = React.useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = React.useState<FieldErrors>({});
  const { command } = props;

  // The search runs 250 ms after the last key, as the person types (an empty box clears it).
  React.useEffect(() => {
    const text = query.trim();
    if (text === "") return;
    let current = true;
    const timer = window.setTimeout(async () => {
      setSearching(true);
      try {
        const result = await command({
          module: "sales",
          command: "searchProducts",
          input: { query: text },
        });
        if (!current) return;
        const items = result.status === "ok" ? result.data?.items : null;
        setFound(Array.isArray(items) ? items.filter(isFound) : []);
        setActive(-1);
      } catch {
        if (current) setFound([]);
      } finally {
        if (current) setSearching(false);
      }
    }, 250);
    return () => {
      current = false;
      window.clearTimeout(timer);
    };
  }, [query, command]);

  function clearError(field: string) {
    setFieldErrors((errors) =>
      Object.fromEntries(Object.entries(errors).filter(([key]) => key !== field)),
    );
  }

  function pick(product: FoundProduct) {
    setProductId(product.id);
    setProductName(product.name);
    setProductUnit(product.unit);
    setDescription(product.name);
    setUnitPrice(product.price);
    setTaxRateId(product.taxRateId ?? defaultRate);
    setQuery("");
    setFound([]);
    clearError("productId");
    clearError("description");
    clearError("unitPrice");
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
        module: "sales",
        command: "saveLine",
        input: {
          orderId: props.orderId,
          ...(line ? { lineId: line.id, expectedVersion: line.version } : {}),
          productId,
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
  const listOpen = found.length > 0;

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

          <div className="flex flex-col gap-1.5">
            <label htmlFor="line-product-search" className="text-sm font-medium">
              {t("product")}
            </label>
            {productName ? (
              <div className="flex min-h-10 items-center justify-between gap-2 rounded-md border border-input bg-muted px-3 text-sm">
                <span className="min-w-0 truncate" data-testid="line-product">
                  {productName}
                </span>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={() => {
                    setProductId(null);
                    setProductName(null);
                  }}
                >
                  <X aria-hidden="true" />
                  {t("freeText")}
                </Button>
              </div>
            ) : null}
            <div className="relative">
              <input
                id="line-product-search"
                role="combobox"
                aria-expanded={listOpen}
                aria-controls="line-product-results"
                aria-autocomplete="list"
                aria-activedescendant={active >= 0 ? `line-product-${active}` : undefined}
                aria-describedby="line-product-help"
                value={query}
                autoComplete="off"
                placeholder={t("searchPlaceholder")}
                onChange={(event) => {
                  setQuery(event.target.value);
                  if (event.target.value.trim() === "") setFound([]);
                }}
                onKeyDown={(event) => {
                  // Enter in the search picks a product; it never saves the line.
                  if (event.key === "Enter") {
                    event.preventDefault();
                    const chosen = found[Math.max(active, 0)];
                    if (chosen) pick(chosen);
                    return;
                  }
                  if (!listOpen) return;
                  if (event.key === "ArrowDown") {
                    event.preventDefault();
                    setActive((index) => Math.min(index + 1, found.length - 1));
                  } else if (event.key === "ArrowUp") {
                    event.preventDefault();
                    setActive((index) => Math.max(index - 1, 0));
                  } else if (event.key === "Escape") {
                    // Closes the list, not the dialog.
                    event.preventDefault();
                    event.stopPropagation();
                    setFound([]);
                  }
                }}
                className={inputClassName}
              />
              {searching ? (
                <Loader2
                  aria-hidden="true"
                  className="absolute top-1/2 right-3 size-4 -translate-y-1/2 animate-spin text-muted-foreground"
                />
              ) : null}
            </div>
            <p id="line-product-help" className="text-xs text-muted-foreground">
              {t("productHelp")}
            </p>
            <ul
              id="line-product-results"
              role="listbox"
              aria-label={t("results")}
              className={cn(
                "flex max-h-56 flex-col overflow-y-auto rounded-md border border-border bg-popover p-1",
                !listOpen && "hidden",
              )}
            >
              {found.map((product, index) => (
                <li
                  key={product.id}
                  id={`line-product-${index}`}
                  role="option"
                  aria-selected={index === active}
                  // Pointer users pick with a click; keyboard users with Enter in the search box.
                  onMouseDown={(event) => event.preventDefault()}
                  onClick={() => pick(product)}
                  className={cn(
                    "flex min-h-10 cursor-pointer items-center justify-between gap-2 rounded-sm px-2 text-sm",
                    index === active ? "bg-accent text-accent-foreground" : "hover:bg-muted",
                  )}
                >
                  <span className="min-w-0 truncate">
                    <span className="text-muted-foreground">{product.sku}</span> {product.name}
                  </span>
                  <span className="shrink-0 text-xs text-muted-foreground tabular-nums">
                    {product.priceText}
                    {product.available !== null
                      ? ` · ${t("available", { available: product.available })}`
                      : ""}
                  </span>
                </li>
              ))}
            </ul>
          </div>

          {text("line-description", "description", t("description"), description, setDescription, {
            required: true,
          })}
          <div className="grid gap-4 md:grid-cols-2">
            {text("line-quantity", "quantity", t("quantity"), quantity, setQuantity, {
              required: true,
              decimal: true,
              ...(productId !== null && productUnit === "ud" ? { help: t("quantityWhole") } : {}),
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
          {errorOf("productId") ? (
            <p className="flex items-start gap-1 text-xs text-danger">
              <AlertCircle aria-hidden="true" className="mt-0.5 size-3 shrink-0" />
              <span>{errorOf("productId")}</span>
            </p>
          ) : null}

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
