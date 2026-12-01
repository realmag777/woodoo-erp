"use client";

// The generic form of a record (DIRECTRICES 1.6, 1.9, docs/design.md 11.4, 13.4, 13.5): sections
// from the model definition, inputs from the field type registry, client validation on blur with
// the same rules the server applies, a server action that saves through the record service (one
// operation), localized field errors, and a success toast with "Undo" that opens the undo
// preview. Read-only fields show their formatted value. Forms with more than 6 fields also show
// an error summary at the top (13.5, error-summary.ts).
import { Loader2, RotateCw } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import * as React from "react";

import { FormAlert } from "@/core/auth/components/form-alert";
import { formIssues } from "@/core/fields/check-input";
import type { ClientField } from "@/core/fields/client";
import { FieldInput } from "@/core/fields/components/inputs";
import type { InputContext } from "@/core/fields/input";
import {
  RelationSearchContext,
  type RelationChoice,
  type RelationSearch,
} from "@/core/fields/components/relation-input";
import { cn } from "@/core/lib/utils";
import { Button } from "@/core/ui/button";
import { Form } from "@/core/ui/field";
import { toast } from "@/core/ui/toast";
import { formSnapshot, useUnsavedWarning } from "@/core/ui/unsaved-warning";

import { initialSaveState, type SaveFormState } from "../save-state";
import { useFocusFirstInvalid } from "../use-focus-first-invalid";

import { needsErrorSummary, summaryItems } from "./error-summary";
import { ErrorSummary } from "./error-summary-view";

import { UndoDialog, type ApplyUndoAction, type PreviewUndoAction } from "./undo-dialog";
import { useWrittenRecords } from "./written";

export type SaveAction = (previous: SaveFormState, formData: FormData) => Promise<SaveFormState>;

/** Searches a relation field's options on the server (a picker with more than the form loads). */
export type SearchRelationAction = (input: {
  subject: string;
  field: string;
  text: string;
}) => Promise<readonly RelationChoice[]>;

export interface FormSectionView {
  readonly title: string;
  readonly description?: string;
  readonly rows: readonly (readonly string[])[];
}

export interface FormViewProps {
  readonly subject: string;
  /** The record's id; "" for a new record (the create page). */
  readonly recordId: string;
  /**
   * A new record's form: after the save, the browser goes to `<createdBasePath>/<new id>`, whose
   * page offers the "Undo" of the creation (CreatedNotice).
   */
  readonly createdBasePath?: string;
  /**
   * A new record's form opened from another page's tab ("New" on a company's People): after the
   * save, back there (`?created=` offers the Undo there), instead of the new record.
   */
  readonly returnTo?: string;
  readonly sections: readonly FormSectionView[];
  readonly fields: Readonly<Record<string, ClientField>>;
  readonly values: Readonly<Record<string, unknown>>;
  /** Read-only fields, formatted for the locale. */
  readonly displays: Readonly<Record<string, string>>;
  /** Pages of the records read-only relation fields point at, by field key. */
  readonly links?: Readonly<Record<string, string>>;
  /**
   * The record's version as shown (`RecordRow.version`): sent with every save, which is refused
   * when the record changed meanwhile (stale-write check). None for a new record.
   */
  readonly version?: string;
  readonly context: InputContext;
  readonly canEdit: boolean;
  readonly save: SaveAction;
  /** The relation pickers' server search; without it they filter the loaded options only. */
  readonly searchRelation?: SearchRelationAction;
  readonly previewUndo: PreviewUndoAction;
  readonly applyUndo: ApplyUndoAction;
  /** Extra fields from the slot `form.<subject>.fields`. */
  readonly extra?: React.ReactNode;
  /**
   * A partial form (some sections of the model, e.g. one Settings section): only these fields
   * are read and saved by the server action.
   */
  readonly fieldKeys?: readonly string[];
}

function ReadOnlyField({
  field,
  display,
  href,
}: {
  field: ClientField;
  display: string;
  href?: string | undefined;
}) {
  // Long text keeps its lines (an address: street, postal code and city, province, country).
  const text = field.type === "longtext" ? "break-words whitespace-pre-line" : "truncate";
  return (
    <div className="flex min-w-0 flex-col gap-1.5">
      <span className="text-sm leading-5 font-medium text-foreground">{field.label}</span>
      <p className={`min-h-9 py-2 text-sm text-muted-foreground md:py-1.5 ${text}`}>
        {href && display ? (
          <Link
            href={href}
            className="text-primary underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
          >
            {display}
          </Link>
        ) : (
          display || "—"
        )}
      </p>
    </div>
  );
}

const TOAST_WITH_ACTION_MS = 10_000;

/**
 * After a save, when the focus fell to the page (a mouse click on Save, a re-render), the page
 * heading takes it (docs/design.md 13.6): keyboard and screen reader users go on from the top of
 * the record instead of from nowhere. Focus left on anything else is the person's: untouched.
 */
function focusHeadingIfLost(): void {
  const active = document.activeElement;
  if (active && active !== document.body && active !== document.documentElement) return;
  const heading = document.querySelector<HTMLElement>("main h1");
  if (!heading) return;
  if (!heading.hasAttribute("tabindex")) heading.setAttribute("tabindex", "-1");
  heading.focus({ preventScroll: true });
}

export function FormView(props: FormViewProps) {
  const { subject, recordId, sections, fields, values, displays, context, canEdit } = props;
  const t = useTranslations("views.form");
  const tv = useTranslations("validation");
  const router = useRouter();
  const [state, action, pending] = React.useActionState(props.save, initialSaveState);
  const [undoOf, setUndoOf] = React.useState<string | null>(null);
  const announced = React.useRef<number | undefined>(undefined);
  // "Cancel" discards edits by remounting the inputs with the stored values.
  const [resetCount, setResetCount] = React.useState(0);
  const formRef = React.useRef<HTMLFormElement>(null);
  // The values when the person starts editing (their first focus, key or press in the form, when
  // every control still shows its stored value): the form has unsaved changes while they differ
  // (C14, J16). None until then, and none again after a save or "Cancel".
  const cleanSnapshot = React.useRef<string | null>(null);
  const startEditing = () => {
    if (cleanSnapshot.current === null) cleanSnapshot.current = formSnapshot(formRef.current);
  };
  // A refused "changed meanwhile" save whose reload was asked for: its alert is gone.
  const [reloadedAfter, setReloadedAfter] = React.useState<SaveFormState | null>(null);
  const fieldErrorCount =
    state.status === "error" ? Object.keys(state.fieldErrors ?? {}).length : 0;
  // Errors the browser found on the last blocked submit (the summary's source until the server
  // answers; a new server state replaces them).
  const [clientErrors, setClientErrors] = React.useState<Record<string, string[]> | null>(null);
  // The version the next save carries: the page's (a refresh after a save, an undo) or the one a
  // save answered with, whichever came last — so a second save right after the first is not
  // refused as stale before the refresh lands.
  const [version, setVersion] = React.useState(props.version);
  const [pageVersion, setPageVersion] = React.useState(props.version);
  if (pageVersion !== props.version) {
    setPageVersion(props.version);
    setVersion(props.version);
  }
  // An undo of this record (its toast, the timeline) gives its version before the refresh lands.
  useWrittenRecords((records) => {
    const mine = records.find((record) => record.subject === subject && record.id === recordId);
    if (mine?.version) setVersion(mine.version);
  });
  const [answered, setAnswered] = React.useState(state);
  if (answered !== state) {
    setAnswered(state);
    setClientErrors(null);
    if (state.version) setVersion(state.version);
  }

  // On submit with errors, focus moves to the first invalid field (design.md 13.5): after the
  // client validation of a blocked submit, and after server field errors are shown — each time
  // once the render that marks the fields has been committed.
  // Set by a save until its re-render: where the focus goes when nothing in the form keeps it.
  const savedFocus = React.useRef(false);
  const focusFirstInvalid = useFocusFirstInvalid(formRef);
  React.useEffect(() => {
    if (fieldErrorCount > 0) focusFirstInvalid();
  }, [state, fieldErrorCount, focusFirstInvalid]);

  React.useEffect(() => {
    if (!state.savedAt || announced.current === state.savedAt) return;
    announced.current = state.savedAt;
    if (state.status === "saved" && state.recordId && props.createdBasePath) {
      const created = new URLSearchParams();
      if (state.operationId) created.set("created", state.operationId);
      if (props.returnTo) {
        const separator = props.returnTo.includes("?") ? "&" : "?";
        router.replace(`${props.returnTo}${separator}${created.toString()}`);
      } else {
        router.replace(`${props.createdBasePath}/${state.recordId}?${created.toString()}`);
      }
    } else if (state.status === "saved" && state.operationId) {
      const operationId = state.operationId;
      const toastId: string = toast.add({
        title: t("saved"),
        type: "success",
        timeout: TOAST_WITH_ACTION_MS,
        actionProps: {
          children: t("undo"),
          // The toast closes: on small screens it would cover the undo dialog's buttons.
          onClick: () => {
            toast.close(toastId);
            setUndoOf(operationId);
          },
        },
      });
      router.refresh();
      // A mouse save leaves the focus nowhere once the page re-renders: give it to the heading.
      savedFocus.current = true;
      requestAnimationFrame(focusHeadingIfLost);
    } else if (state.status === "unchanged") {
      toast.add({ title: t("unchanged"), type: "info" });
    }
    if (state.status === "saved" || state.status === "unchanged") cleanSnapshot.current = null;
  }, [state, router, t, props.createdBasePath, props.returnTo]);

  useUnsavedWarning(
    () =>
      canEdit &&
      cleanSnapshot.current !== null &&
      formSnapshot(formRef.current) !== cleanSnapshot.current,
    t("leave"),
  );

  // New values from the server (after a save, an undo, any refresh) remount only the inputs whose
  // value changed: edits in other fields stay, and the form itself never remounts (its buttons
  // keep the focus). "Cancel" remounts the whole form (resetCount).
  const valueKey = (key: string) => JSON.stringify(values[key] ?? null);

  // The field the focus is in, so that when a save remounts it with the stored value, the focus
  // comes back to it instead of falling to the page (13.6). A focus on anything else in the form
  // (a button, a tap on Save) or outside it forgets it.
  const focusedField = React.useRef<string | null>(null);
  const valuesKey = JSON.stringify(values);
  React.useLayoutEffect(() => {
    const key = focusedField.current;
    const form = formRef.current;
    if (!key) {
      // No field to restore after a save: the heading, not the page, gets the focus (13.6).
      if (savedFocus.current) focusHeadingIfLost();
      return;
    }
    if (!form) return;
    const active = document.activeElement;
    // Still in the form, or moved on by the person: nothing to restore.
    if (active && active !== document.body && active !== document.documentElement) return;
    const container = form.querySelector(`[data-field-key="${CSS.escape(key)}"]`);
    const target = container?.querySelector<HTMLElement>(
      "input:not([type=hidden]), textarea, select, button, [tabindex]:not([tabindex='-1'])",
    );
    target?.focus({ preventScroll: true });
  }, [valuesKey]);

  const searchRelation = props.searchRelation;
  const relationSearch = React.useMemo<RelationSearch | null>(
    () => (searchRelation ? (field, text) => searchRelation({ subject, field, text }) : null),
    [searchRelation, subject],
  );

  const fieldErrors = Object.fromEntries(
    Object.entries(state.status === "error" ? (state.fieldErrors ?? {}) : {}).map(([key, list]) => [
      key,
      [...list],
    ]),
  );

  const renderField = (key: string) => {
    const field = fields[key];
    if (!field) return null;
    if (!field.writable || !canEdit) {
      return (
        <ReadOnlyField
          key={key}
          field={field}
          display={displays[key] ?? ""}
          href={props.links?.[key]}
        />
      );
    }
    return (
      <FieldInput
        key={`${key}:${valueKey(key)}`}
        field={field}
        value={values[key]}
        context={context}
        errors={fieldErrors[key]}
      />
    );
  };

  const anyRequired = Object.values(fields).some((field) => field.required && field.writable);

  const order = sections.flatMap((section) => section.rows.flat());
  const writable = order
    .map((key) => fields[key])
    .filter((field): field is ClientField => !!field && field.writable);
  const withSummary = canEdit && needsErrorSummary(writable.length);
  const summary = withSummary
    ? summaryItems(
        order,
        Object.fromEntries(writable.map((field) => [field.key, field.label])),
        clientErrors ?? fieldErrors,
      )
    : [];

  /** The browser's check of the whole form, for the summary of a blocked submit. */
  function checkForSummary() {
    if (!withSummary || !formRef.current) return;
    const issues = formIssues(writable, new FormData(formRef.current), context);
    setClientErrors(
      issues.length === 0
        ? null
        : Object.fromEntries(
            // Dynamic keys from the type's rules; every key exists in messages (tested).
            issues.map((issue) => [issue.key, [tv(issue.rule as never, issue.params as never)]]),
          ),
    );
  }

  return (
    <RelationSearchContext.Provider value={relationSearch}>
      <Form
        key={resetCount}
        ref={formRef}
        onKeyDownCapture={startEditing}
        onPointerDownCapture={startEditing}
        onFocus={(event) => {
          startEditing();
          savedFocus.current = false;
          const container = (event.target as HTMLElement).closest("[data-field-key]");
          focusedField.current = container?.getAttribute("data-field-key") ?? null;
        }}
        onBlur={(event) => {
          const next = event.relatedTarget as Node | null;
          // Leaving the form: forget the field.
          if (next && !formRef.current?.contains(next)) {
            focusedField.current = null;
            return;
          }
          // A blur to nowhere is either a deliberate one (a tap on Save gives the focus up so the
          // on-screen keyboard closes, core/ui/button-base.tsx) — the field is still there: forget
          // it — or the removal of an input being remounted: keep it, to restore it.
          const left = event.target as HTMLElement;
          if (!next) {
            queueMicrotask(() => {
              if (left.isConnected) focusedField.current = null;
            });
          }
        }}
        // Submitted by hand, not through `action`: React resets a form after its action, and a
        // refused save must keep everything the person typed (user testing P02, J06).
        onSubmit={(event) => {
          event.preventDefault();
          const data = new FormData(event.currentTarget);
          React.startTransition(() => action(data));
        }}
        errors={fieldErrors}
        validationMode="onBlur"
        className="flex max-w-[960px] flex-col gap-6 pb-20 md:pb-0"
      >
        {/* Non-field errors (permission, conflict…): a callout that takes the focus. Field
            errors stay under their fields. */}
        {state.status === "error" &&
        state.formError &&
        fieldErrorCount === 0 &&
        reloadedAfter !== state ? (
          <div id="form-error" className="flex flex-col gap-2">
            <FormAlert variant="danger" focusKey={state}>
              {state.formError}
            </FormAlert>
            {state.stale ? (
              <Button
                type="button"
                variant="outline"
                className="self-start"
                onClick={() => {
                  setReloadedAfter(state);
                  router.refresh();
                }}
              >
                <RotateCw aria-hidden="true" />
                {t("reload")}
              </Button>
            ) : null}
          </div>
        ) : null}
        {summary.length > 0 ? <ErrorSummary items={summary} formRef={formRef} /> : null}
        {canEdit && anyRequired ? (
          <p className="text-xs text-muted-foreground">{t("requiredNote")}</p>
        ) : null}
        <input type="hidden" name="__subject" value={subject} />
        <input type="hidden" name="__id" value={recordId} />
        {version ? <input type="hidden" name="__version" value={version} /> : null}
        {props.fieldKeys ? (
          <input type="hidden" name="__fields" value={props.fieldKeys.join(",")} />
        ) : null}
        {sections.map((section) => (
          <fieldset key={section.title} className="flex min-w-0 flex-col gap-4">
            <legend className="pb-2 text-lg font-semibold">{section.title}</legend>
            {section.description ? (
              <p className="-mt-2 text-sm text-muted-foreground">{section.description}</p>
            ) : null}
            {section.rows.map((row, index) => (
              <div
                key={index}
                className={cn(
                  "grid gap-x-6 gap-y-4",
                  row.length > 1 ? "md:grid-cols-2" : undefined,
                )}
              >
                {row.map(renderField)}
              </div>
            ))}
          </fieldset>
        ))}
        {props.extra}
        {canEdit ? (
          <div className="fixed inset-x-0 bottom-0 z-30 flex gap-2 border-t border-border bg-card p-2 pb-[max(0.5rem,env(safe-area-inset-bottom))] md:static md:justify-end md:border-0 md:bg-transparent md:p-0">
            <Button
              type="button"
              variant="ghost"
              disabled={pending}
              // Like Save: a field validated on blur must not move the button before mouseup.
              keepFocusOnPress
              className="md:order-first"
              onClick={() => {
                setClientErrors(null);
                cleanSnapshot.current = null;
                setResetCount((count) => count + 1);
              }}
            >
              {t("cancel")}
            </Button>
            <Button
              type="submit"
              disabled={pending}
              focusableWhenDisabled
              aria-busy={pending}
              // Also the target of an Enter in a field (implicit submission clicks it). Errors
              // already on screen block the submit: back to the first of them. Errors this click
              // finds, Base UI focuses itself; a valid form keeps the focus where it is.
              onClick={() => {
                checkForSummary();
                if (formRef.current?.querySelector("[aria-invalid='true']")) focusFirstInvalid();
              }}
              className="flex-1 md:flex-none"
            >
              {pending ? <Loader2 aria-hidden="true" className="animate-spin" /> : null}
              {t("save")}
            </Button>
          </div>
        ) : null}
      </Form>
      <UndoDialog
        operationId={undoOf}
        onClose={() => setUndoOf(null)}
        previewUndo={props.previewUndo}
        applyUndo={props.applyUndo}
      />
    </RelationSearchContext.Provider>
  );
}
