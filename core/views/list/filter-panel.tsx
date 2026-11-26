"use client";

// Filters of a list page (docs/design.md 11.2): a popover from 768 px, a bottom drawer below,
// with one row per filterable field; the inputs and operators come from the field type registry
// (choices as checkboxes, yes/no as a select, ranges as from/to, dates and date-times as from/to
// with the date picker, text as "contains"). Applying writes `f[field][operator]=value` into the
// URL — dates as YYYY-MM-DD, date-times as UTC instants —; the server validates every value again.
import { Filter } from "lucide-react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useTranslations } from "next-intl";
import * as React from "react";

import { useDatePickerLabels } from "@/core/fields/components/date-picker-labels";
import { formatDateText, formatDateTimeText } from "@/core/fields/dates";
import type { Locale } from "@/core/i18n/config";
import { Button } from "@/core/ui/button";
import { Checkbox } from "@/core/ui/checkbox";
import { DatePicker } from "@/core/ui/date-picker";
import { Drawer, DrawerClose, DrawerContent, DrawerTitle, DrawerTrigger } from "@/core/ui/drawer";
import { Input } from "@/core/ui/input";
import { lockedClass, usePendingLock } from "@/core/ui/leave-guard";
import {
  Popover,
  PopoverClose,
  PopoverContent,
  PopoverTitle,
  PopoverTrigger,
} from "@/core/ui/popover";
import { SelectField } from "@/core/ui/select";

export type FilterKind = "text" | "range" | "date" | "datetime" | "boolean" | "options" | "list";

export interface FilterDescriptor {
  readonly key: string;
  readonly label: string;
  readonly kind: FilterKind;
  readonly options?: readonly { readonly value: string; readonly label: string }[];
  /** Current raw values by operator, from the URL. */
  readonly current: Readonly<Record<string, readonly string[]>>;
}

const filterParam = /^f\[/;

/** Where dates are read and shown: the active language and the company time zone. */
export interface DateContext {
  readonly locale: Locale;
  readonly timeZone: string;
}

/** From / to of a date or date-time filter, each with the date picker. */
function DateRange({
  filter,
  id,
  dates,
  showErrors,
}: {
  filter: FilterDescriptor;
  id: string;
  dates: DateContext;
  showErrors: boolean;
}) {
  const t = useTranslations("views.filters");
  const mode = filter.kind === "datetime" ? "datetime" : "date";
  const fromLabels = useDatePickerLabels(`${filter.label} (${t("from")})`, mode);
  const toLabels = useDatePickerLabels(`${filter.label} (${t("to")})`, mode);
  const shown = (value: string | undefined) =>
    !value
      ? ""
      : mode === "date"
        ? formatDateText(value, dates.locale)
        : formatDateTimeText(value, dates.locale, dates.timeZone);
  // A date-time bound picked as a day covers the whole day.
  const bounds = [
    { operator: "gte", label: t("from"), labels: fromLabels, time: "00:00" },
    { operator: "lte", label: t("to"), labels: toLabels, time: "23:59" },
  ] as const;
  return (
    <fieldset className="flex flex-col gap-1.5">
      <legend className="pb-1 text-sm font-medium">{filter.label}</legend>
      <div className="grid gap-2 sm:grid-cols-2">
        {bounds.map((bound) => (
          <div key={bound.operator} className="flex min-w-0 flex-col gap-1">
            <label className="text-xs text-muted-foreground" htmlFor={`${id}-${bound.operator}`}>
              {bound.label}
            </label>
            <DatePicker
              id={`${id}-${bound.operator}`}
              mode={mode}
              defaultText={shown(filter.current[bound.operator]?.[0])}
              locale={dates.locale}
              timeZone={dates.timeZone}
              labels={bound.labels}
              canonicalName={`f[${filter.key}][${bound.operator}]`}
              defaultTime={bound.time}
              showError={showErrors}
            />
          </div>
        ))}
      </div>
    </fieldset>
  );
}

function FilterFields({
  filters,
  idPrefix,
  dates,
  showErrors,
}: {
  filters: readonly FilterDescriptor[];
  idPrefix: string;
  dates: DateContext;
  showErrors: boolean;
}) {
  const t = useTranslations("views.filters");
  return (
    <div className="flex flex-col gap-4">
      {filters.map((filter) => {
        const id = `${idPrefix}-${filter.key}`;
        switch (filter.kind) {
          case "options":
          case "list": {
            const operator = filter.kind === "list" ? "any" : "in";
            const checked = new Set(filter.current[operator] ?? []);
            return (
              <fieldset key={filter.key} className="flex flex-col gap-2">
                <legend className="pb-1 text-sm font-medium">{filter.label}</legend>
                <div className="flex flex-wrap gap-x-4 gap-y-2">
                  {(filter.options ?? []).map((option) => (
                    <label
                      key={option.value}
                      className="flex min-h-10 items-center gap-2 text-sm md:min-h-0"
                    >
                      <Checkbox
                        name={`f[${filter.key}][${operator}]`}
                        value={option.value}
                        defaultChecked={checked.has(option.value)}
                      />
                      {option.label}
                    </label>
                  ))}
                </div>
              </fieldset>
            );
          }
          case "boolean":
            return (
              <div key={filter.key} className="flex flex-col gap-1.5">
                <SelectField
                  name={`f[${filter.key}][eq]`}
                  label={filter.label}
                  defaultValue={filter.current.eq?.[0] ?? ""}
                  options={[
                    { value: "", label: t("any") },
                    { value: "true", label: t("yes") },
                    { value: "false", label: t("no") },
                  ]}
                />
              </div>
            );
          case "date":
          case "datetime":
            return (
              <DateRange
                key={filter.key}
                filter={filter}
                id={id}
                dates={dates}
                showErrors={showErrors}
              />
            );
          case "range": {
            return (
              <fieldset key={filter.key} className="flex flex-col gap-1.5">
                <legend className="pb-1 text-sm font-medium">{filter.label}</legend>
                <div className="grid grid-cols-2 gap-2">
                  <label
                    className="flex flex-col gap-1 text-xs text-muted-foreground"
                    htmlFor={`${id}-from`}
                  >
                    {t("from")}
                    <Input
                      id={`${id}-from`}
                      inputMode="decimal"
                      name={`f[${filter.key}][gte]`}
                      defaultValue={filter.current.gte?.[0] ?? ""}
                    />
                  </label>
                  <label
                    className="flex flex-col gap-1 text-xs text-muted-foreground"
                    htmlFor={`${id}-to`}
                  >
                    {t("to")}
                    <Input
                      id={`${id}-to`}
                      inputMode="decimal"
                      name={`f[${filter.key}][lte]`}
                      defaultValue={filter.current.lte?.[0] ?? ""}
                    />
                  </label>
                </div>
              </fieldset>
            );
          }
          default:
            return (
              <label
                key={filter.key}
                className="flex flex-col gap-1.5 text-sm font-medium"
                htmlFor={id}
              >
                {filter.label}
                <Input
                  id={id}
                  name={`f[${filter.key}][contains]`}
                  placeholder={t("contains")}
                  defaultValue={filter.current.contains?.[0] ?? ""}
                  maxLength={200}
                />
              </label>
            );
        }
      })}
    </div>
  );
}

/** Builds the next URL: current search, sort and page size kept; filters replaced; page 1. */
function useApply() {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  return (form: HTMLFormElement) => {
    const next = new URLSearchParams();
    for (const [name, value] of params) {
      if (!filterParam.test(name) && name !== "page") next.append(name, value);
    }
    const data = new FormData(form);
    for (const [name, value] of data) {
      if (typeof value === "string" && value.trim() !== "" && filterParam.test(name)) {
        next.append(name, value.trim());
      }
    }
    // The sort select of the mobile drawer: "field:direction", or "" for the default order.
    const sort = data.get("__sort");
    if (typeof sort === "string") {
      const [field, direction] = sort.split(":");
      next.delete("sort");
      next.delete("dir");
      if (field && (direction === "asc" || direction === "desc")) {
        next.set("sort", field);
        next.set("dir", direction);
      }
    }
    const query = next.toString();
    router.push(query ? `${pathname}?${query}` : pathname, { scroll: false });
  };
}

export interface SortChoice {
  readonly options: readonly { readonly value: string; readonly label: string }[];
  /** "field:direction" of the current order, or "" for the default. */
  readonly current: string;
}

export function FilterPanel({
  filters,
  activeCount,
  sort,
  dates,
}: {
  filters: readonly FilterDescriptor[];
  activeCount: number;
  /** Sort choices for the mobile drawer (column headers sort on wider screens). */
  sort: SortChoice;
  dates: DateContext;
}) {
  const t = useTranslations("views.filters");
  const tc = useTranslations("common");
  const apply = useApply();
  const [openDesktop, setOpenDesktop] = React.useState(false);
  const [openMobile, setOpenMobile] = React.useState(false);
  const [showErrors, setShowErrors] = React.useState(false);
  // While a page holds unsaved work, filters (a new address) wait (core/ui/leave-guard.ts).
  const locked = usePendingLock();
  const tl = useTranslations("views.leaveGuard");
  const lock = locked ? { "aria-disabled": true as const, title: tl("cue") } : {};

  const triggerLabel = activeCount > 0 ? t("buttonActive", { count: activeCount }) : t("button");
  const form = (
    idPrefix: string,
    close: () => void,
    Close: typeof PopoverClose | typeof DrawerClose,
    withSort: boolean,
  ) => (
    <form
      className="flex flex-col gap-4"
      onSubmit={(event) => {
        event.preventDefault();
        // A date that cannot be read is not dropped silently: the panel stays open with the
        // field's error, and the focus goes there.
        const invalid = event.currentTarget.querySelector<HTMLElement>("[aria-invalid='true']");
        if (invalid) {
          setShowErrors(true);
          invalid.focus();
          return;
        }
        apply(event.currentTarget);
        close();
      }}
    >
      {withSort ? (
        <SelectField
          name="__sort"
          label={t("sort")}
          defaultValue={sort.current}
          options={[{ value: "", label: t("sortDefault") }, ...sort.options]}
        />
      ) : null}
      <FilterFields filters={filters} idPrefix={idPrefix} dates={dates} showErrors={showErrors} />
      <div className="flex justify-end gap-2">
        <Close render={<Button variant="ghost" type="button" />}>{t("cancel")}</Close>
        <Button type="submit">{t("apply")}</Button>
      </div>
    </form>
  );

  return (
    <>
      {filters.length > 0 ? (
        <Popover open={openDesktop} onOpenChange={(open) => setOpenDesktop(open && !locked)}>
          <PopoverTrigger
            render={
              <Button
                variant="outline"
                className={`hidden md:inline-flex ${lockedClass}`}
                {...lock}
              />
            }
          >
            <Filter aria-hidden="true" />
            {triggerLabel}
          </PopoverTrigger>
          <PopoverContent>
            <PopoverTitle>{t("title")}</PopoverTitle>
            {form("filters-desktop", () => setOpenDesktop(false), PopoverClose, false)}
          </PopoverContent>
        </Popover>
      ) : null}
      <Drawer open={openMobile} onOpenChange={(open) => setOpenMobile(open && !locked)}>
        <DrawerTrigger
          render={
            <Button
              variant="outline"
              size="icon"
              className={`md:hidden ${lockedClass}`}
              aria-label={triggerLabel}
              {...lock}
            />
          }
        >
          <Filter aria-hidden="true" />
          {activeCount > 0 ? <span className="text-xs tabular-nums">{activeCount}</span> : null}
        </DrawerTrigger>
        <DrawerContent closeLabel={tc("close")}>
          <DrawerTitle>{t("title")}</DrawerTitle>
          {form("filters-mobile", () => setOpenMobile(false), DrawerClose, true)}
        </DrawerContent>
      </Drawer>
    </>
  );
}
