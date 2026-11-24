"use client";

// Select for up to ~10 fixed options (docs/design.md 2.3): Base UI Select with our tokens. Inside
// a <Field>, `name` and the label wiring come from the field; the label is <SelectLabel>.
// 40 px below 768 px, 36 px from 768 px (8.2). The popup aligns under the trigger (no
// alignItemWithTrigger), which also avoids Base UI's scrollbar <style> (CSP, design.md 4).
import { Select as SelectPrimitive } from "@base-ui/react/select";
import { Check, ChevronsUpDown } from "lucide-react";
import type * as React from "react";

import { cn } from "@/core/lib/utils";

export interface SelectOption {
  readonly value: string;
  readonly label: string;
}

const Select = SelectPrimitive.Root;

function SelectLabel({ className, ...props }: SelectPrimitive.Label.Props) {
  return (
    <SelectPrimitive.Label
      data-slot="select-label"
      className={cn("text-sm leading-5 font-medium text-foreground", className)}
      {...props}
    />
  );
}

function SelectTrigger({
  className,
  placeholder,
  ...props
}: SelectPrimitive.Trigger.Props & { placeholder?: string }) {
  return (
    <SelectPrimitive.Trigger
      data-slot="select-trigger"
      className={cn(
        "flex h-10 w-full min-w-0 items-center justify-between gap-2 rounded-md border border-input bg-card px-3 text-start text-base text-foreground shadow-xs transition-colors duration-120 ease-standard select-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring disabled:cursor-not-allowed disabled:opacity-50 data-disabled:cursor-not-allowed data-disabled:opacity-60 aria-invalid:border-danger data-invalid:border-danger md:h-9 md:text-sm",
        className,
      )}
      {...props}
    >
      <SelectPrimitive.Value
        className="min-w-0 truncate data-placeholder:text-muted-foreground"
        placeholder={placeholder}
      />
      <SelectPrimitive.Icon className="shrink-0 text-muted-foreground">
        <ChevronsUpDown aria-hidden="true" className="size-4" />
      </SelectPrimitive.Icon>
    </SelectPrimitive.Trigger>
  );
}

function SelectContent({ options }: { options: readonly SelectOption[] }) {
  return (
    <SelectPrimitive.Portal>
      <SelectPrimitive.Positioner
        className="z-60 outline-none"
        sideOffset={4}
        alignItemWithTrigger={false}
      >
        <SelectPrimitive.Popup className="max-h-(--available-height) min-w-(--anchor-width) origin-(--transform-origin) overflow-y-auto rounded-lg border border-border bg-popover p-1 text-popover-foreground shadow-md transition-[scale,opacity] duration-180 ease-standard outline-none data-ending-style:scale-95 data-ending-style:opacity-0 data-starting-style:scale-95 data-starting-style:opacity-0">
          <SelectPrimitive.List>
            {options.map((option) => (
              <SelectPrimitive.Item
                key={option.value}
                value={option.value}
                className="grid min-h-10 cursor-default grid-cols-[1rem_1fr] items-center gap-2 rounded-md px-2 text-base outline-none select-none data-highlighted:bg-accent data-highlighted:text-accent-foreground md:min-h-8 md:text-sm"
              >
                <SelectPrimitive.ItemIndicator className="col-start-1">
                  <Check aria-hidden="true" className="size-4" />
                </SelectPrimitive.ItemIndicator>
                <SelectPrimitive.ItemText className="col-start-2">
                  {option.label}
                </SelectPrimitive.ItemText>
              </SelectPrimitive.Item>
            ))}
          </SelectPrimitive.List>
        </SelectPrimitive.Popup>
      </SelectPrimitive.Positioner>
    </SelectPrimitive.Portal>
  );
}

/** A complete select: label, trigger and options. Pass `name` for forms. */
function SelectField({
  label,
  options,
  placeholder,
  triggerProps,
  ...props
}: Omit<SelectPrimitive.Root.Props<string>, "items" | "children"> & {
  label?: React.ReactNode;
  options: readonly SelectOption[];
  placeholder?: string;
  triggerProps?: SelectPrimitive.Trigger.Props;
}) {
  const items = Object.fromEntries(options.map((option) => [option.value, option.label]));
  return (
    <Select items={items} {...props}>
      {label ? <SelectLabel>{label}</SelectLabel> : null}
      <SelectTrigger placeholder={placeholder} {...triggerProps} />
      <SelectContent options={options} />
    </Select>
  );
}

export { Select, SelectContent, SelectField, SelectLabel, SelectTrigger };
