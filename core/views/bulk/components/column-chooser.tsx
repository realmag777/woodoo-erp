"use client";

// "Columns" of the bulk editor (docs/design.md 3.3, 3.6): up to 2 custom fields to edit in the
// grid besides the model's own editable columns. The choice lives in the address (`cols`), so
// the server builds the grid with them and the 8-column limit holds.
import { Columns3 } from "lucide-react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useTranslations } from "next-intl";
import * as React from "react";

import { Button } from "@/core/ui/button";
import { lockedClass, usePendingLock } from "@/core/ui/leave-guard";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/core/ui/dialog";

import { MAX_CUSTOM_COLUMNS } from "../types";

type T = (key: string, values?: Record<string, string | number>) => string;

export function ColumnChooser({
  choices,
  chosen,
}: {
  readonly choices: readonly { readonly key: string; readonly label: string }[];
  readonly chosen: readonly string[];
}) {
  const t = useTranslations("views.bulk.columns") as unknown as T;
  const tc = useTranslations("common") as unknown as T;
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const [open, setOpen] = React.useState(false);
  const [picked, setPicked] = React.useState<readonly string[]>(chosen);
  // While the grid has pending edits, other columns (a new grid) wait (core/ui/leave-guard.ts).
  const locked = usePendingLock();
  const tl = useTranslations("views.leaveGuard");

  return (
    <>
      <Button
        variant="outline"
        className={lockedClass}
        {...(locked ? { "aria-disabled": true, title: tl("cue") } : {})}
        onClick={() => {
          if (locked) return;
          // Opens on the columns shown.
          setPicked(chosen);
          setOpen(true);
        }}
      >
        <Columns3 aria-hidden="true" />
        {t("title")}
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent closeLabel={tc("close")} className="md:max-w-[420px]">
          <DialogTitle>{t("title")}</DialogTitle>
          <DialogDescription>{t("description")}</DialogDescription>
          {choices.length === 0 ? (
            <p className="text-sm text-muted-foreground">{t("none")}</p>
          ) : (
            <fieldset className="flex flex-col gap-1">
              <legend className="sr-only">{t("title")}</legend>
              {choices.map((choice) => {
                const on = picked.includes(choice.key);
                return (
                  <label key={choice.key} className="flex min-h-10 items-center gap-2 text-sm">
                    <input
                      type="checkbox"
                      checked={on}
                      disabled={!on && picked.length >= MAX_CUSTOM_COLUMNS}
                      onChange={() =>
                        setPicked((current) =>
                          on
                            ? current.filter((key) => key !== choice.key)
                            : [...current, choice.key],
                        )
                      }
                      className="size-4 accent-primary"
                    />
                    {choice.label}
                  </label>
                );
              })}
              <p className="text-xs text-muted-foreground">{t("max")}</p>
            </fieldset>
          )}
          <div className="flex justify-end gap-2">
            <Button variant="outline" onClick={() => setOpen(false)}>
              {tc("close")}
            </Button>
            <Button
              onClick={() => {
                const next = new URLSearchParams(params.toString());
                if (picked.length > 0) next.set("cols", picked.join(","));
                else next.delete("cols");
                setOpen(false);
                router.push(`${pathname}?${next.toString()}`);
              }}
            >
              {t("apply")}
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}
