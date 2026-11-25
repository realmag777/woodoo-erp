"use client";

// The error summary callout of long forms (docs/design.md 13.5; rules and the focus decision in
// error-summary.ts): a danger callout (role="alert", announced as it appears) at the top of the
// form, one link per field with errors; a link moves the focus to its field's control.
import { useTranslations } from "next-intl";
import * as React from "react";

import { Alert } from "@/core/ui/alert";

import type { SummaryItem } from "./error-summary";

/** What a link may focus inside a field: its visible control (a hidden input never). */
const focusable =
  'input:not([type="hidden"]):not([aria-hidden="true"]):not([tabindex="-1"]), textarea, [role="combobox"], button:not([tabindex="-1"])';

export function focusField(form: HTMLElement | null, key: string): void {
  const container = form?.querySelector(`[data-field-key="${CSS.escape(key)}"]`);
  container?.querySelector<HTMLElement>(focusable)?.focus();
}

export function ErrorSummary({
  items,
  formRef,
}: {
  items: readonly SummaryItem[];
  formRef: React.RefObject<HTMLFormElement | null>;
}) {
  const t = useTranslations("views.form.summary");
  const titleId = `${React.useId()}-title`;
  if (items.length === 0) return null;
  return (
    <Alert variant="danger" aria-labelledby={titleId}>
      <h2 id={titleId} className="font-medium">
        {t("title", { count: items.length })}
      </h2>
      <ul className="flex flex-col gap-1 pt-1">
        {items.map((item) => (
          <li key={item.key}>
            <a
              href={`#${item.key}`}
              className="underline underline-offset-4 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
              onClick={(event) => {
                event.preventDefault();
                focusField(formRef.current, item.key);
              }}
            >
              {t("item", { field: item.label, message: item.message })}
            </a>
          </li>
        ))}
      </ul>
    </Alert>
  );
}
