"use client";

// Filters of a list page (docs/design.md 11.2): a popover from 768 px, a bottom drawer below,
// with one row per filterable field; the inputs and operators come from the field type registry
// (choices as checkboxes, yes/no as a select, ranges as from/to, text as "contains"). Applying
// writes `f[field][operator]=value` into the URL; the server validates every value again.
import { Filter } from "lucide-react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useTranslations } from "next-intl";
import * as React from "react";

import { Button } from "@/core/ui/button";
import { Checkbox } from "@/core/ui/checkbox";
import { Drawer, DrawerClose, DrawerContent, DrawerTitle, DrawerTrigger } from "@/core/ui/drawer";
import { Input } from "@/core/ui/input";
import {
  Popover,
  PopoverClose,
  PopoverContent,
  PopoverTitle,
  PopoverTrigger,
} from "@/core/ui/popover";
import { SelectField } from "@/core/ui/select";

export type FilterKind = "text" | "range" | "date" | "boolean" | "options" | "list";

export interface FilterDescriptor {
  readonly key: string;
  readonly label: string;
  readonly kind: FilterKind;
  readonly options?: readonly { readonly value: string; readonly label: string }[];
  /** Current raw values by operator, from the URL. */
  readonly current: Readonly<Record<string, readonly string[]>>;
}

const filterParam = /^f\[/;

function FilterFields({
  filters,
  idPrefix,
}: {
  filters: readonly FilterDescriptor[];
  idPrefix: string;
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
          case "range":
          case "date": {
            const type = filter.kind === "date" ? "date" : "text";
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
                      type={type}
                      inputMode={type === "text" ? "decimal" : undefined}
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
                      type={type}
                      inputMode={type === "text" ? "decimal" : undefined}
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
}: {
  filters: readonly FilterDescriptor[];
  activeCount: number;
  /** Sort choices for the mobile drawer (column headers sort on wider screens). */
  sort: SortChoice;
}) {
  const t = useTranslations("views.filters");
  const tc = useTranslations("common");
  const apply = useApply();
  const [openDesktop, setOpenDesktop] = React.useState(false);
  const [openMobile, setOpenMobile] = React.useState(false);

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
      <FilterFields filters={filters} idPrefix={idPrefix} />
      <div className="flex justify-end gap-2">
        <Close render={<Button variant="ghost" type="button" />}>{t("cancel")}</Close>
        <Button type="submit">{t("apply")}</Button>
      </div>
    </form>
  );

  return (
    <>
      {filters.length > 0 ? (
        <Popover open={openDesktop} onOpenChange={setOpenDesktop}>
          <PopoverTrigger render={<Button variant="outline" className="hidden md:inline-flex" />}>
            <Filter aria-hidden="true" />
            {triggerLabel}
          </PopoverTrigger>
          <PopoverContent>
            <PopoverTitle>{t("title")}</PopoverTitle>
            {form("filters-desktop", () => setOpenDesktop(false), PopoverClose, false)}
          </PopoverContent>
        </Popover>
      ) : null}
      <Drawer open={openMobile} onOpenChange={setOpenMobile}>
        <DrawerTrigger
          render={
            <Button variant="outline" size="icon" className="md:hidden" aria-label={triggerLabel} />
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
