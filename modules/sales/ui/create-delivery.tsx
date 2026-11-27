"use client";

// "Create delivery note" on an order (SPEC "Ventas"): a dialog with each line still to deliver and
// the quantity to deliver now — what is left, typed in the person's language; 0 or empty leaves a
// line for later (a partial delivery). The server checks every quantity again (never more than what
// is left) and makes a draft note; the person lands on it to validate it (or cancel it).
import { AlertCircle, Loader2, Truck } from "lucide-react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import * as React from "react";

import { FormAlert } from "@/core/auth/components/form-alert";
import { Button } from "@/core/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/core/ui/dialog";
import { inputClassName } from "@/core/ui/input";
import { toast } from "@/core/ui/toast";
import type { RecordSlotProps } from "@/core/views/module-page";

type ModuleT = (key: string, values?: Record<string, string | number>) => string;

export interface DeliverableLine {
  readonly orderLineId: string;
  readonly description: string;
  /** Formatted for reading. */
  readonly ordered: string;
  readonly remaining: string;
  /** What is left, as the person types it (no grouping). */
  readonly remainingInput: string;
}

export interface CreateDeliveryProps {
  readonly orderId: string;
  readonly lines: readonly DeliverableLine[];
  readonly actions: RecordSlotProps["actions"];
}

export function CreateDelivery(props: CreateDeliveryProps) {
  const t = useTranslations("sales.deliveries" as never) as unknown as ModuleT;
  const tc = useTranslations("common");
  const router = useRouter();
  const initial = React.useCallback(
    () => Object.fromEntries(props.lines.map((line) => [line.orderLineId, line.remainingInput])),
    [props.lines],
  );
  const [open, setOpen] = React.useState(false);
  const [quantities, setQuantities] = React.useState<Record<string, string>>(initial);
  const [busy, setBusy] = React.useState(false);
  const [message, setMessage] = React.useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = React.useState<Readonly<Record<string, readonly string[]>>>(
    {},
  );
  const command = props.actions.command;
  if (!command) return null;

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!command) return;
    setBusy(true);
    setMessage(null);
    try {
      const result = await command({
        module: "sales",
        command: "createDelivery",
        input: {
          orderId: props.orderId,
          lines: props.lines.map((line) => ({
            orderLineId: line.orderLineId,
            quantity: quantities[line.orderLineId] ?? "",
          })),
        },
      });
      if (result.status === "error") {
        setFieldErrors(result.fieldErrors ?? {});
        setMessage(result.message);
        return;
      }
      setOpen(false);
      // A draft note is taken back with "Cancel" on its page (its creation writes the note and
      // its lines: an undo of it needs the bulk right, which a salesperson does not hold).
      toast.add({ title: result.message ?? t("created"), type: "success" });
      const id = result.data?.deliveryId;
      if (typeof id === "string") router.push(`/sales/deliveries/${id}?tab=lines`);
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
        variant="outline"
        onClick={() => {
          setQuantities(initial());
          setFieldErrors({});
          setMessage(null);
          setOpen(true);
        }}
      >
        <Truck aria-hidden="true" />
        {t("create")}
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent closeLabel={tc("close")} className="md:max-w-[560px]">
          <DialogTitle>{t("createTitle")}</DialogTitle>
          <DialogDescription>{t("createText")}</DialogDescription>
          <form className="flex flex-col gap-4" onSubmit={submit} noValidate>
            {message ? (
              <FormAlert variant="danger" focusKey={message}>
                {message}
              </FormAlert>
            ) : null}
            <ul className="flex flex-col gap-3">
              {props.lines.map((line) => {
                const id = `deliver-${line.orderLineId}`;
                const error = fieldErrors[line.orderLineId]?.[0];
                return (
                  <li key={line.orderLineId} className="flex flex-col gap-1.5">
                    <label htmlFor={id} className="text-sm font-medium break-words">
                      {line.description}
                    </label>
                    <div className="flex items-center gap-3">
                      <input
                        id={id}
                        inputMode="decimal"
                        autoComplete="off"
                        value={quantities[line.orderLineId] ?? ""}
                        onChange={(event) =>
                          setQuantities((current) => ({
                            ...current,
                            [line.orderLineId]: event.target.value,
                          }))
                        }
                        aria-invalid={error ? true : undefined}
                        aria-describedby={`${id}-help${error ? ` ${id}-error` : ""}`}
                        className={`${inputClassName} max-w-32`}
                      />
                      <span id={`${id}-help`} className="text-xs text-muted-foreground">
                        {t("remaining", { remaining: line.remaining, ordered: line.ordered })}
                      </span>
                    </div>
                    {error ? (
                      <p id={`${id}-error`} className="flex items-start gap-1 text-xs text-danger">
                        <AlertCircle aria-hidden="true" className="mt-0.5 size-3 shrink-0" />
                        <span>{error}</span>
                      </p>
                    ) : null}
                  </li>
                );
              })}
            </ul>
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
                {t("createApply")}
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>
    </>
  );
}
