"use client";

// The input of a relation field (docs/design.md 2.3 "Searchable select", user testing C12): a
// Base UI Combobox — type to narrow the list (accents and case aside), arrows and Enter to pick,
// the list button for a tap on the phone. The form loads up to RELATION_OPTIONS_MAX options; a
// field with more asks the server as the person types (the page's `RelationSearch`). A field
// narrowed by a sibling (`narrowBy`: an activity's deal among its contact's deals, C08) offers
// only the options of the record chosen there, read from the form when the list opens; choosing
// one fills that sibling with its record (an activity's deal fills its contact, round 2 C top1).
import { Combobox } from "@base-ui/react/combobox";
import { Check, ChevronsUpDown, Loader2, X } from "lucide-react";
import { useTranslations } from "next-intl";
import * as React from "react";

import { cn } from "@/core/lib/utils";
import { FieldLabel } from "@/core/ui/field";
import { inputClassName } from "@/core/ui/input";

import type { ClientField } from "../client";
import type { InputContext } from "../input";

import { matchesWords, relationChoices, type RelationChoice } from "../relation-choices";

import { FieldShell, useFieldValidator } from "./field-shell";

export type { RelationChoice };

/** Searches the options of one relation field of the form's model on the server. */
export type RelationSearch = (field: string, text: string) => Promise<readonly RelationChoice[]>;

export const RelationSearchContext = React.createContext<RelationSearch | null>(null);

const SEARCH_DELAY_MS = 250;

/** Asks a sibling relation input of the same form to take a record (see `fillSibling`). */
const FILL_EVENT = "woodoo:relation-fill";

interface FillDetail {
  readonly field: string;
  readonly value: string;
}

export interface RelationInputProps {
  readonly field: ClientField;
  readonly value: unknown;
  readonly context: InputContext;
  readonly disabled?: boolean;
}

export function RelationInput({ field, value, context, disabled }: RelationInputProps) {
  const t = useTranslations("views.form");
  const validate = useFieldValidator(field, context);
  const search = React.useContext(RelationSearchContext);
  const inputRef = React.useRef<HTMLInputElement>(null);
  const loaded = field.relationOptions;
  const narrowBy = field.type === "relation" ? field.narrowBy : undefined;
  const [found, setFound] = React.useState<readonly RelationChoice[]>([]);
  const [searching, setSearching] = React.useState(false);
  const [selected, setSelected] = React.useState<string | null>(
    typeof value === "string" && value !== "" ? value : null,
  );
  // The record chosen in the sibling the field is narrowed by; null: not narrowed.
  const [narrow, setNarrow] = React.useState<string | null>(null);
  const timer = React.useRef<ReturnType<typeof setTimeout> | null>(null);
  React.useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current);
    },
    [],
  );

  const all = React.useMemo(() => {
    const byValue = new Map<string, RelationChoice>();
    for (const option of [...(loaded ?? []), ...found]) byValue.set(option.value, option);
    return [...byValue.values()];
  }, [loaded, found]);
  const labels = React.useMemo(
    () => new Map(all.map((option) => [option.value, option.label])),
    [all],
  );
  const items = React.useMemo(
    () => relationChoices(all, narrow, selected).map((option) => option.value),
    [all, narrow, selected],
  );

  // A sibling (the deal) asks this field (the contact) to take the record its choice belongs to;
  // only a record this field knows by name, so the input never shows an empty title.
  React.useEffect(() => {
    const form = inputRef.current?.form;
    if (!form) return;
    const onFill = (event: Event) => {
      const detail = (event as CustomEvent<FillDetail>).detail;
      if (detail.field === field.key && labels.has(detail.value)) setSelected(detail.value);
    };
    form.addEventListener(FILL_EVENT, onFill);
    return () => form.removeEventListener(FILL_EVENT, onFill);
  }, [field.key, labels]);

  function fillSibling(next: string | null) {
    const sibling = narrowBy?.field;
    const group = next ? all.find((option) => option.value === next)?.group : undefined;
    const form = inputRef.current?.form;
    if (!sibling || !group || !form || readSibling() === group) return;
    form.dispatchEvent(
      new CustomEvent<FillDetail>(FILL_EVENT, { detail: { field: sibling, value: group } }),
    );
  }

  function readSibling(): string | null {
    const sibling = narrowBy?.field;
    if (!sibling) return null;
    const control = inputRef.current?.form?.elements.namedItem(sibling);
    const current = control && "value" in control ? String(control.value) : "";
    return current === "" ? null : current;
  }

  function searchServer(text: string) {
    if (timer.current) clearTimeout(timer.current);
    // Only a field with more options than the form loaded needs the server.
    if (!search || !field.relationMore || text.trim() === "") return;
    timer.current = setTimeout(() => {
      setSearching(true);
      search(field.key, text)
        // Kept with earlier finds: a chosen option keeps its name after the next search.
        .then((options) => setFound((earlier) => [...earlier, ...options].slice(-500)))
        .catch(() => undefined)
        .finally(() => setSearching(false));
    }, SEARCH_DELAY_MS);
  }

  return (
    <FieldShell field={field} validate={validate}>
      <FieldLabel required={field.required}>{field.label}</FieldLabel>
      <Combobox.Root<string>
        items={items}
        value={selected}
        onValueChange={(next) => {
          setSelected(next);
          fillSibling(next);
        }}
        itemToStringLabel={(id) => labels.get(id) ?? ""}
        filter={(id, query) => matchesWords(labels.get(id) ?? "", query)}
        onOpenChange={(open) => {
          if (open && narrowBy) setNarrow(readSibling());
        }}
        onInputValueChange={(text, details) => {
          if (details.reason === "input-change") searchServer(text);
        }}
        disabled={disabled}
        autoHighlight
      >
        <Combobox.InputGroup className="relative flex min-w-0 items-center">
          <Combobox.Input
            ref={inputRef}
            placeholder={t("searchPlaceholder")}
            aria-required={field.required || undefined}
            className={cn(inputClassName, field.required ? "pe-10" : "pe-18")}
          />
          <span className="absolute end-1 flex items-center">
            {searching ? (
              <Loader2 aria-hidden="true" className="size-4 animate-spin text-muted-foreground" />
            ) : null}
            {!field.required ? (
              <Combobox.Clear
                aria-label={t("clear", { field: field.label })}
                className="flex size-8 items-center justify-center rounded-sm text-muted-foreground hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring data-disabled:hidden"
              >
                <X aria-hidden="true" className="size-4" />
              </Combobox.Clear>
            ) : null}
            <Combobox.Trigger
              aria-label={t("showOptions", { field: field.label })}
              className="flex size-8 items-center justify-center rounded-sm text-muted-foreground hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring"
            >
              <ChevronsUpDown aria-hidden="true" className="size-4" />
            </Combobox.Trigger>
          </span>
        </Combobox.InputGroup>
        <Combobox.Portal>
          <Combobox.Positioner className="z-60 outline-none" sideOffset={4}>
            <Combobox.Popup className="max-h-[min(var(--available-height),20rem)] w-(--anchor-width) max-w-(--available-width) origin-(--transform-origin) overflow-y-auto rounded-lg border border-border bg-popover p-1 text-popover-foreground shadow-md transition-[scale,opacity] duration-180 ease-standard outline-none data-ending-style:scale-95 data-ending-style:opacity-0 data-starting-style:scale-95 data-starting-style:opacity-0">
              <Combobox.Empty className="px-2 py-2 text-sm text-muted-foreground empty:hidden">
                {searching ? t("searching") : t("noMatches")}
              </Combobox.Empty>
              <Combobox.List>
                {(id: string) => (
                  <Combobox.Item
                    key={id}
                    value={id}
                    className="grid min-h-10 cursor-default grid-cols-[1rem_1fr] items-center gap-2 rounded-md px-2 text-base outline-none select-none data-highlighted:bg-accent data-highlighted:text-accent-foreground md:min-h-8 md:text-sm"
                  >
                    <Combobox.ItemIndicator className="col-start-1">
                      <Check aria-hidden="true" className="size-4" />
                    </Combobox.ItemIndicator>
                    <span className="col-start-2 min-w-0 truncate">{labels.get(id)}</span>
                  </Combobox.Item>
                )}
              </Combobox.List>
            </Combobox.Popup>
          </Combobox.Positioner>
        </Combobox.Portal>
      </Combobox.Root>
    </FieldShell>
  );
}
