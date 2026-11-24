// List cells of the field type registry (DIRECTRICES 1.6, docs/design.md 7, 11.2): one cell per
// type, rendered on the server from the value already formatted for the locale. Numbers are
// right-aligned with tabular figures; dates carry a machine-readable <time>; a status choice is a
// badge with a dot (never colour only). User text is rendered as text, never as HTML (14.2).
import type * as React from "react";

import { cn } from "@/core/lib/utils";
import { StatusBadge } from "@/core/ui/status-badge";

import type { FieldTypeName, ResolvedField } from "../types";

export interface CellProps {
  readonly field: ResolvedField;
  readonly value: unknown;
  /** The value formatted for the active locale (fields/registry formatValue). */
  readonly display: string;
  /** Show a choice as a status badge (the model's status field). */
  readonly status?: boolean;
}

function Empty() {
  return <span className="text-muted-foreground">—</span>;
}

function TextCell({ display }: CellProps) {
  if (display === "") return <Empty />;
  return <span className="block truncate">{display}</span>;
}

function NumberCell({ display }: CellProps) {
  if (display === "") return <Empty />;
  return <span className="block text-end tabular-nums">{display}</span>;
}

function DateCell({ value, display }: CellProps) {
  if (display === "" || typeof value !== "string") return <Empty />;
  return (
    <time dateTime={value} className="tabular-nums">
      {display}
    </time>
  );
}

function BooleanCell({ value, display }: CellProps) {
  return (
    <span className="inline-flex items-center gap-1.5">
      <span
        aria-hidden="true"
        className={cn(
          "size-1.5 rounded-full",
          value === true ? "bg-success" : "bg-muted-foreground",
        )}
      />
      {display}
    </span>
  );
}

function ChoiceCell({ field, value, display, status }: CellProps) {
  if (display === "") return <Empty />;
  if (status && field.type === "choice") {
    const tone = field.options.find((option) => option.value === value)?.tone;
    return <StatusBadge tone={tone}>{display}</StatusBadge>;
  }
  return <span className="block truncate">{display}</span>;
}

export const fieldCells: Readonly<Record<FieldTypeName, React.ComponentType<CellProps>>> = {
  text: TextCell,
  longtext: TextCell,
  email: TextCell,
  phone: TextCell,
  number: NumberCell,
  money: NumberCell,
  percent: NumberCell,
  date: DateCell,
  datetime: DateCell,
  boolean: BooleanCell,
  choice: ChoiceCell,
  multichoice: TextCell,
  relation: TextCell,
  tags: TextCell,
};

export function FieldCell(props: CellProps) {
  const Component = fieldCells[props.field.type];
  return <Component {...props} />;
}
