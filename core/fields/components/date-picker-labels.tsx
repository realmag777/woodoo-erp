"use client";

// The date picker's texts in the active language (DIRECTRICES 4.1): one hook for the form inputs
// and the list filters.
import { useTranslations } from "next-intl";

import type { DatePickerLabels } from "@/core/ui/date-picker";

export function useDatePickerLabels(field: string, mode: "date" | "datetime"): DatePickerLabels {
  const t = useTranslations("views.datePicker");
  const tv = useTranslations("validation");
  return {
    open: t("open", { field }),
    title: t("title", { field }),
    placeholder: mode === "date" ? t("placeholder") : t("placeholderDateTime"),
    previous: t("previous"),
    next: t("next"),
    nav: t("nav"),
    today: t("today"),
    selected: t("selected"),
    time: t("time"),
    timePlaceholder: t("timePlaceholder"),
    done: t("done"),
    invalid: tv(mode === "date" ? "invalidDate" : "invalidDateTime"),
  };
}
