"use client";

// Row selection of a list page (docs/design.md 11.2): checkboxes per row and for the page, and a
// bar with the count, ready for bulk actions (stage 4). Selection lives in the browser only; it
// is cleared when the page of rows changes.
import { Sheet, X } from "lucide-react";
import Link from "next/link";
import { useTranslations } from "next-intl";
import * as React from "react";

import { Button, buttonVariants } from "@/core/ui/button";
import { Checkbox } from "@/core/ui/checkbox";

interface SelectionValue {
  readonly selected: ReadonlySet<string>;
  readonly pageIds: readonly string[];
  toggle(id: string, on: boolean): void;
  setAll(on: boolean): void;
}

const SelectionContext = React.createContext<SelectionValue | null>(null);

function useSelection(): SelectionValue {
  const value = React.useContext(SelectionContext);
  if (!value) throw new Error("selection outside SelectionProvider");
  return value;
}

export function SelectionProvider({
  pageIds,
  children,
}: {
  pageIds: readonly string[];
  children: React.ReactNode;
}) {
  const key = pageIds.join(",");
  const [state, setState] = React.useState<{ key: string; ids: ReadonlySet<string> }>({
    key,
    ids: new Set(),
  });
  // A new page of rows starts with nothing selected.
  const selected = React.useMemo(
    () => (state.key === key ? state.ids : new Set<string>()),
    [state, key],
  );
  const value = React.useMemo<SelectionValue>(
    () => ({
      selected,
      pageIds,
      toggle(id, on) {
        const next = new Set(selected);
        if (on) next.add(id);
        else next.delete(id);
        setState({ key, ids: next });
      },
      setAll(on) {
        setState({ key, ids: on ? new Set(pageIds) : new Set() });
      },
    }),
    [selected, pageIds, key],
  );
  return <SelectionContext.Provider value={value}>{children}</SelectionContext.Provider>;
}

export function RowCheckbox({ id, label }: { id: string; label: string }) {
  const { selected, toggle } = useSelection();
  return (
    <Checkbox
      aria-label={label}
      checked={selected.has(id)}
      onCheckedChange={(checked) => toggle(id, checked === true)}
    />
  );
}

export function PageCheckbox({ label }: { label: string }) {
  const { selected, pageIds, setAll } = useSelection();
  const count = pageIds.filter((id) => selected.has(id)).length;
  return (
    <Checkbox
      aria-label={label}
      checked={count > 0 && count === pageIds.length}
      indeterminate={count > 0 && count < pageIds.length}
      onCheckedChange={(checked) => setAll(checked === true)}
    />
  );
}

/**
 * The selection's bar: how many are selected, "select all N matching the filter" once the whole
 * page is (carried over from 2.4), and — for a model with a bulk editor the person may use — the
 * link that opens the selection there: the page's ids, or the filter itself (`select=all`, the
 * server finds the records; never a list of ids for thousands of rows).
 */
export function SelectionBar({
  total = 0,
  bulkHref,
}: {
  /** Records matching the filter. */
  total?: number;
  /** The bulk editor with the list's filter (its search params), when the person may use it. */
  bulkHref?: string;
}) {
  const t = useTranslations("views.list");
  const { selected, pageIds, setAll } = useSelection();
  const [matching, setMatching] = React.useState(false);
  const whole = pageIds.length > 0 && pageIds.every((id) => selected.has(id));
  if (selected.size === 0) return null;
  const all = matching && whole;
  const joiner = bulkHref?.includes("?") ? "&" : "?";
  const href = bulkHref
    ? all
      ? `${bulkHref}${joiner}select=all`
      : `${bulkHref}${joiner}ids=${[...selected].join(",")}`
    : null;
  return (
    <div
      role="status"
      className="flex flex-wrap items-center gap-2 rounded-md border border-border bg-grid-selected px-3 py-1.5 text-sm"
    >
      <span className="font-medium">
        {all ? t("allMatching", { total }) : t("selected", { count: selected.size })}
      </span>
      {whole && !all && total > pageIds.length ? (
        <Button variant="ghost" size="sm" onClick={() => setMatching(true)}>
          {t("selectAllMatching", { total })}
        </Button>
      ) : null}
      <Button
        variant="ghost"
        size="sm"
        onClick={() => {
          setMatching(false);
          setAll(false);
        }}
      >
        <X aria-hidden="true" />
        {t("clearSelection")}
      </Button>
      {href ? (
        <Link href={href} className={buttonVariants({ variant: "outline", size: "sm" })}>
          <Sheet aria-hidden="true" />
          {t("openBulk")}
        </Link>
      ) : null}
    </div>
  );
}
