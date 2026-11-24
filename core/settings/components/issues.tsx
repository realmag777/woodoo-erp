"use client";

// Problems of a Settings list under the input they concern (docs/design.md 13.5): text-xs
// --danger with AlertCircle, linked to the input through aria-describedby.
import { AlertCircle } from "lucide-react";
import { useTranslations } from "next-intl";

import type { FieldIssue } from "@/core/records/adapter";

/** A translator for rule problems (full i18n keys with their parameters). */
export function useIssueText(): (issue: FieldIssue) => string {
  const t = useTranslations();
  // Keys come from core/settings/rules.ts; every one exists in messages (tested).
  return (issue) => t(issue.messageKey as never, (issue.params ?? {}) as never);
}

/** Localized problems grouped by the path of the value. */
export function issuesByPath(
  issues: readonly FieldIssue[],
  text: (issue: FieldIssue) => string,
): Record<string, string[]> {
  const grouped: Record<string, string[]> = {};
  for (const issue of issues) (grouped[issue.field] ??= []).push(text(issue));
  return grouped;
}

export function IssueText({ id, messages }: { id?: string; messages?: readonly string[] }) {
  if (!messages || messages.length === 0) return null;
  return (
    <p id={id} className="flex items-start gap-1 text-xs text-danger">
      <AlertCircle aria-hidden="true" className="mt-0.5 size-3 shrink-0" />
      <span>{messages.join(" ")}</span>
    </p>
  );
}

/** Moves the focus to the first invalid input of a form after the error renders (13.5). */
export function focusFirstInvalid(form: HTMLFormElement | null): void {
  requestAnimationFrame(() => {
    form?.querySelector<HTMLElement>("[aria-invalid='true']")?.focus();
  });
}
