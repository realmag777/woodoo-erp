"use client";

// Date and date-time input (docs/design.md 1, 2.3 "date-picker", 10, 11.4): a text input in the
// active locale's format ("25/11/2026", "25/11/2026 14:30") that people may type into, plus a
// button that opens the calendar in a Base UI Popover. A date-time also has a 24-hour time
// field in the popover. Typed and picked values go through the same input, so inside a <Field>
// the field's own validation, label and error wiring apply; elsewhere (list filters) a hidden
// input carries the canonical value: YYYY-MM-DD for a date, an ISO instant in UTC for a
// date-time (DIRECTRICES 3.2). Parsing and formatting live in core/fields/dates.ts.
import { AlertCircle, CalendarDays } from "lucide-react";
import * as React from "react";

import {
  formatDateText,
  fromPickerDate,
  localDateTimeToIso,
  parseDateText,
  parseDateTimeText,
  parseTimeText,
  splitDateTimeText,
  toPickerDate,
} from "@/core/fields/dates";
import type { Locale } from "@/core/i18n/config";
import { cn } from "@/core/lib/utils";

import { Button } from "./button";
import { Calendar, type CalendarLabels } from "./calendar";
import { Input, inputClassName } from "./input";
import { Popover, PopoverContent, PopoverTitle, PopoverTrigger } from "./popover";

export interface DatePickerLabels extends CalendarLabels {
  /** Accessible name of the calendar button, e.g. "Elegir fecha: Fecha de alta". */
  readonly open: string;
  /** Title of the popover. */
  readonly title: string;
  readonly placeholder: string;
  /** Date-time only: the time field's label and placeholder ("hh:mm"). */
  readonly time?: string;
  readonly timePlaceholder?: string;
  readonly done?: string;
  /** Outside a <Field> (list filters): the message under an unreadable date. */
  readonly invalid?: string;
}

export interface DatePickerProps extends Omit<
  React.ComponentProps<typeof Input>,
  "defaultValue" | "value" | "type"
> {
  readonly mode: "date" | "datetime";
  /** The text the input starts with, in the locale's format. */
  readonly defaultText?: string;
  readonly locale: Locale;
  readonly timeZone: string;
  readonly labels: DatePickerLabels;
  /**
   * Name of a hidden input with the canonical value (YYYY-MM-DD, or an ISO instant), for forms
   * that are not a <Field> (list filters).
   */
  readonly canonicalName?: string;
  /**
   * Time a date-time gets when only a day is picked (default 09:00, the start of a working day,
   * never midnight by accident: round 2, C09). In a list filter, a day typed alone gets it too
   * ("Hasta 01/12/2026" covers the whole day, round 2 L06).
   */
  readonly defaultTime?: string;
  /**
   * Outside a <Field>: show the error of an unreadable date even before the input loses the focus
   * (the form around tried to apply it).
   */
  readonly showError?: boolean;
}

/** Sets an input's value as typing would, so React and Base UI Field see the change. */
function typeInto(input: HTMLInputElement | null, text: string): void {
  if (!input) return;
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
  setter?.call(input, text);
  input.dispatchEvent(new Event("input", { bubbles: true }));
}

/** A text that is only a day ("01/12/2026"), at `time` in `timeZone`: an ISO instant, or null. */
function dayAlone(text: string, locale: string, time: string, timeZone: string): string | null {
  const day = parseDateText(text.trim(), locale);
  return day ? localDateTimeToIso(`${day}T${time}`, timeZone) : null;
}

function DatePicker({
  mode,
  defaultText = "",
  locale,
  timeZone,
  labels,
  canonicalName,
  defaultTime = "09:00",
  showError = false,
  className,
  onChange,
  disabled,
  ...inputProps
}: DatePickerProps) {
  const inputRef = React.useRef<HTMLInputElement>(null);
  const timeRef = React.useRef<HTMLInputElement>(null);
  const calendarRef = React.useRef<HTMLDivElement>(null);
  const pickedRef = React.useRef(false);
  const [text, setText] = React.useState(defaultText);
  const [open, setOpen] = React.useState(false);
  const [touched, setTouched] = React.useState(false);
  // The time field's own text (a native time input: "HH:MM", typed over, never appended to).
  const [timeText, setTimeText] = React.useState("");
  const timeId = React.useId();
  const errorId = `${timeId}-error`;

  const parts = mode === "datetime" ? splitDateTimeText(text) : null;
  const dayText = mode === "datetime" ? (parts?.date ?? "") : text;
  const day = parseDateText(dayText, locale);
  const time = (parts && parseTimeText(parts.time)) ?? null;
  const canonical =
    mode === "date"
      ? (day ?? "")
      : (parseDateTimeText(text, locale, timeZone) ??
        // A filter's bound typed as a day alone: that day at the bound's time.
        ((canonicalName && dayAlone(text, locale, defaultTime, timeZone)) || ""));
  const invalid = text.trim() !== "" && canonical === "";
  // Inside a <Field> the field shows its own error; a standalone picker shows it here.
  const ownError = Boolean(canonicalName) && invalid && (touched || showError);

  function pick(date: Date | undefined) {
    if (!date) return;
    const picked = formatDateText(fromPickerDate(date), locale);
    if (mode === "date") {
      typeInto(inputRef.current, picked);
      pickedRef.current = true;
      setOpen(false);
      return;
    }
    typeInto(inputRef.current, `${picked} ${time ?? defaultTime}`);
    setTimeText(time ?? defaultTime);
    timeRef.current?.focus();
  }

  function changeTime(value: string) {
    const parsed = parseTimeText(value);
    if (!parsed) return;
    const date = day ?? fromPickerDate(new Date());
    typeInto(inputRef.current, `${formatDateText(date, locale)} ${parsed}`);
  }

  return (
    <div className={cn("flex min-w-0 flex-col gap-1", className)}>
      <div className="flex min-w-0 gap-1.5">
        <Input
          ref={inputRef}
          type="text"
          inputMode={mode === "date" ? "numeric" : "text"}
          autoComplete="off"
          spellCheck={false}
          placeholder={labels.placeholder}
          defaultValue={defaultText}
          disabled={disabled}
          aria-invalid={canonicalName && invalid ? true : undefined}
          aria-describedby={ownError ? errorId : undefined}
          onChange={(event) => {
            setText(event.target.value);
            onChange?.(event);
          }}
          onBlur={() => setTouched(true)}
          className="min-w-0 flex-1 scroll-mt-20 tabular-nums"
          {...inputProps}
        />
        {canonicalName ? <input type="hidden" name={canonicalName} value={canonical} /> : null}
        <Popover
          open={open}
          onOpenChange={(next) => {
            if (next) {
              setTimeText(time ?? "");
              // On a phone the field goes to the top first, so the calendar opens below it with
              // the whole screen to fit in (user testing C05).
              if (window.matchMedia("(max-width: 767px)").matches) {
                inputRef.current?.scrollIntoView({ block: "start" });
              }
            }
            setOpen(next);
          }}
        >
          <PopoverTrigger
            disabled={disabled}
            render={
              <Button
                type="button"
                variant="outline"
                size="icon"
                aria-label={labels.open}
                className="shrink-0"
              />
            }
          >
            <CalendarDays aria-hidden="true" />
          </PopoverTrigger>
          <PopoverContent
            className="w-auto"
            align="end"
            // The calendar opens on the selected day (or today), ready for the arrow keys.
            initialFocus={() =>
              calendarRef.current?.querySelector<HTMLElement>(
                '[role="grid"] button[tabindex="0"]',
              ) ?? true
            }
            // A day picked goes into the input: the focus goes there; Escape returns to the button.
            finalFocus={() => {
              const picked = pickedRef.current;
              pickedRef.current = false;
              return picked ? inputRef.current : true;
            }}
          >
            <PopoverTitle className="sr-only">{labels.title}</PopoverTitle>
            <div ref={calendarRef}>
              <Calendar
                locale={locale}
                labels={labels}
                selected={day ? toPickerDate(day) : undefined}
                onSelect={pick}
                autoFocus
              />
            </div>
            {mode === "datetime" ? (
              <div className="flex items-end gap-2 border-t border-border pt-3">
                <label
                  htmlFor={timeId}
                  className="flex flex-1 flex-col gap-1 text-xs text-muted-foreground"
                >
                  {labels.time}
                  {/* A plain input: a Base UI Input here would register as a second control of the
                    surrounding form field (React context crosses the portal). */}
                  {/* A native time input: the phone's time keyboard, and typed digits replace the
                    hours and minutes instead of being added after "00:00" (C05). */}
                  <input
                    ref={timeRef}
                    id={timeId}
                    type="time"
                    step={60}
                    autoComplete="off"
                    value={timeText}
                    onChange={(event) => {
                      setTimeText(event.target.value);
                      changeTime(event.target.value);
                    }}
                    className={cn(inputClassName, "tabular-nums")}
                  />
                </label>
                <Button
                  type="button"
                  onClick={() => {
                    pickedRef.current = true;
                    setOpen(false);
                  }}
                >
                  {labels.done}
                </Button>
              </div>
            ) : null}
          </PopoverContent>
        </Popover>
      </div>
      {ownError && labels.invalid ? (
        <p id={errorId} className="flex items-start gap-1 text-xs text-danger">
          <AlertCircle aria-hidden="true" className="mt-0.5 size-3 shrink-0" />
          <span>{labels.invalid}</span>
        </p>
      ) : null}
    </div>
  );
}

export { DatePicker };
