"use client";

// Calendar (docs/design.md 1 "Date picker", 2.3): react-day-picker 10 styled with our tokens —
// its stylesheet is not imported, nothing is injected at runtime (design.md 4.1). Weeks start on
// Monday (es-ES and en-GB locales of date-fns). Every label comes from our translations
// (DIRECTRICES 4.1); dates are named with Intl in the active locale (4.4). The grid is keyboard
// operable: arrows move by day and week, Page Up / Page Down by month (with Shift: by year),
// Home / End to the start and end of the week, Enter or Space selects.
import { ChevronLeft, ChevronRight } from "lucide-react";
import { DayPicker } from "react-day-picker";
import { enGB } from "react-day-picker/locale/en-GB";
import { es } from "react-day-picker/locale/es";

import { intlLocales, type Locale } from "@/core/i18n/config";
import { cn } from "@/core/lib/utils";

import { buttonVariants } from "./button";

export interface CalendarLabels {
  readonly previous: string;
  readonly next: string;
  readonly nav: string;
  readonly today: string;
  readonly selected: string;
}

const dayPickerLocales = { es, en: enGB } as const;

export interface CalendarProps {
  readonly locale: Locale;
  readonly labels: CalendarLabels;
  readonly selected: Date | undefined;
  readonly onSelect: (date: Date | undefined) => void;
  /** The month shown first (default: the selected day's, else today's). */
  readonly defaultMonth?: Date;
  /** Focus the selected day (or today) when the calendar opens. */
  readonly autoFocus?: boolean;
  readonly className?: string;
}

function Calendar({
  locale,
  labels,
  selected,
  onSelect,
  defaultMonth,
  autoFocus,
  className,
}: CalendarProps) {
  const tag = intlLocales[locale];
  const fullDate = new Intl.DateTimeFormat(tag, { dateStyle: "full" });
  const monthYear = new Intl.DateTimeFormat(tag, { month: "long", year: "numeric" });
  return (
    <DayPicker
      mode="single"
      selected={selected}
      onSelect={onSelect}
      defaultMonth={defaultMonth ?? selected}
      autoFocus={autoFocus}
      locale={dayPickerLocales[locale]}
      showOutsideDays
      labels={{
        labelNext: () => labels.next,
        labelPrevious: () => labels.previous,
        labelNav: () => labels.nav,
        labelGrid: (date) => monthYear.format(date),
        labelDayButton: (date, modifiers) =>
          [
            fullDate.format(date),
            modifiers.today ? labels.today : null,
            modifiers.selected ? labels.selected : null,
          ]
            .filter(Boolean)
            .join(", "),
      }}
      className={cn("relative w-fit select-none", className)}
      classNames={{
        months: "flex flex-col gap-4",
        month: "flex flex-col gap-3",
        nav: "absolute inset-x-0 top-0 flex items-center justify-between",
        button_previous: cn(
          buttonVariants({ variant: "ghost", size: "icon" }),
          "size-9 aria-disabled:opacity-50",
        ),
        button_next: cn(
          buttonVariants({ variant: "ghost", size: "icon" }),
          "size-9 aria-disabled:opacity-50",
        ),
        month_caption: "flex h-9 items-center justify-center px-10",
        caption_label: "text-sm font-medium first-letter:uppercase",
        month_grid: "border-collapse",
        weekdays: "flex",
        weekday:
          "flex size-10 items-center justify-center text-xs font-normal text-muted-foreground md:size-9",
        week: "flex",
        day: "relative p-0 text-center text-sm",
        day_button: cn(
          "flex size-10 items-center justify-center rounded-md tabular-nums transition-colors duration-120 ease-standard hover:bg-muted focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring md:size-9",
        ),
        selected:
          "[&>button]:bg-primary [&>button]:font-medium [&>button]:text-primary-foreground [&>button]:hover:bg-primary/90",
        today: "[&>button]:border [&>button]:border-primary",
        outside: "text-muted-foreground",
        disabled: "opacity-50",
        hidden: "invisible",
      }}
      components={{
        Chevron: ({ orientation }) =>
          orientation === "left" ? (
            <ChevronLeft aria-hidden="true" className="size-4" />
          ) : (
            <ChevronRight aria-hidden="true" className="size-4" />
          ),
      }}
    />
  );
}

export { Calendar };
