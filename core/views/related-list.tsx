// The records of one model that point at a record (docs/design.md 11.3): the content of a record
// page tab such as a contact's "Deals" — the first 25 by the model's default sort, with the
// model's list columns, "View all" (its list filtered by that relation) and "New" with the
// relation preset. Read through the data service as the actor (RLS, the model's read level); a
// model of a disabled module shows nothing, a model the person may not read shows the
// permission-denied state. A row shows the model's `list.<subject>.columns` slot after its
// values (e.g. "Undo" on a stock adjustment, round 2 P02).
import { Plus } from "lucide-react";
import Link from "next/link";

import type { Actor } from "@/core/db";
import { searchParamsOf } from "@/core/data/query";
import type { Engine } from "@/core/engine";
import { FieldCell } from "@/core/fields/components/cells";
import { fieldTypes, formatValue } from "@/core/fields/registry";
import type { ResolvedField } from "@/core/fields/types";
import { cn } from "@/core/lib/utils";
import { buttonVariants } from "@/core/ui/button";

import type { ViewContext } from "./format";
import type { ApplyUndoAction, PreviewUndoAction } from "./record/undo-dialog";
import { ReferenceLink, referenceView } from "./reference";
import { SlotOutlet } from "./slot-outlet";
import { EmptyState, PermissionDenied } from "./states";

const SHOWN = 25;
const MAX_COLUMNS = 5;

export interface RelatedListProps {
  readonly engine: Engine;
  readonly actor: Actor;
  /** The model listed, e.g. `crm.deal`. */
  readonly subject: string;
  /** Its relation field that points at the record, e.g. `contact`; must be one of its filters. */
  readonly field: string;
  /** The record's id. */
  readonly recordId: string;
  readonly context: ViewContext;
  /** i18n key of the section's heading. */
  readonly title: string;
  /** More presets of "New" (field key → value), besides the relation to the record. */
  readonly preset?: Readonly<Record<string, string>>;
  /** Columns to show (field keys), instead of the model's list columns. */
  readonly columns?: readonly string[];
  /**
   * Where "New" returns after the save (e.g. the company's People tab), instead of the new
   * record's page; the create page checks it is a path of this app.
   */
  readonly back?: string;
  /** The page's record actions (a tab's `RecordTabProps.actions`): undo for the rows' slot. */
  readonly actions?: {
    readonly previewUndo: PreviewUndoAction;
    readonly applyUndo: ApplyUndoAction;
  };
}

export async function RelatedList(props: RelatedListProps) {
  const { engine, actor, subject, field, recordId, context } = props;
  const { t } = context;
  if (!engine.isAvailable(subject)) return null;
  const schema = await engine.resolver.getModelSchema(subject, actor);
  const heading = (
    <h2 id={`related-${subject}`} className="text-lg font-semibold">
      {t(props.title)}
    </h2>
  );
  if (!schema.access.read) {
    return (
      <section aria-labelledby={`related-${subject}`} className="flex flex-col gap-3">
        {heading}
        <PermissionDenied title={t("views.denied.title")} text={t("views.denied.text")} />
      </section>
    );
  }

  const filter = { field, operator: "in" as const, values: [recordId] };
  // Strict: a filter the model does not offer is an error, never a silently wider list.
  const result = await engine.data.list(
    actor,
    subject,
    { filters: [filter], pageSize: SHOWN },
    "strict",
  );
  const basePath = schema.recordPath;
  const chosen = props.columns
    ? props.columns.flatMap((key) => {
        const column = schema.field(key);
        return column ? [column] : [];
      })
    : schema.list.columns;
  const columns = chosen
    .filter((column) => column.key !== field && column.key !== schema.titleField)
    .slice(0, MAX_COLUMNS - 1);
  const formatContext = { ...context, relationTitles: result.relationTitles };
  const listHref = basePath
    ? `${basePath}?${searchParamsOf({ filters: [{ field, operator: "in", raw: [recordId] }] })}`
    : null;
  const newHref =
    basePath && schema.access.create
      ? `${basePath}/new?${new URLSearchParams({
          ...props.preset,
          [field]: recordId,
          ...(props.back ? { back: props.back } : {}),
        })}`
      : null;
  const titleField = schema.field(schema.titleField);
  const referenceCell = (column: ResolvedField, values: Readonly<Record<string, unknown>>) => {
    const display = formatValue(column, values[column.key], formatContext);
    const reference = referenceView(engine.models, column, values, display, context);
    return reference ? <ReferenceLink reference={reference} /> : null;
  };

  return (
    <section aria-labelledby={`related-${subject}`} className="flex min-w-0 flex-col gap-3">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        {heading}
        <span
          className="text-sm text-muted-foreground tabular-nums"
          aria-label={t("views.list.total", { count: result.total })}
        >
          {context.formatters.number(result.total)}
        </span>
        <div className="ms-auto flex flex-wrap gap-2">
          {listHref && result.total > 0 ? (
            <Link href={listHref} className={buttonVariants({ variant: "outline", size: "sm" })}>
              {t("views.related.viewAll")}
            </Link>
          ) : null}
          {newHref ? (
            <Link href={newHref} className={buttonVariants({ size: "sm" })}>
              <Plus aria-hidden="true" />
              {t("views.list.new")}
            </Link>
          ) : null}
        </div>
      </div>
      {result.rows.length === 0 ? (
        <EmptyState title={t("views.related.emptyTitle")} text={t("views.related.emptyText")} />
      ) : (
        <ul className="flex flex-col divide-y divide-border rounded-lg border border-border bg-card">
          {result.rows.map((row) => (
            <li
              key={row.id}
              className="flex flex-col gap-1 px-3 py-2 md:flex-row md:items-center md:gap-4"
            >
              {basePath ? (
                <Link
                  href={`${basePath}/${row.id}`}
                  className="min-w-0 truncate font-medium text-primary underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring md:min-w-32 md:flex-1"
                >
                  {row.title || t("views.record.untitled")}
                </Link>
              ) : (
                <span className="min-w-0 truncate font-medium md:flex-1">
                  {titleField ? row.title : ""}
                </span>
              )}
              <span className="flex flex-wrap gap-x-3 gap-y-1 text-xs text-muted-foreground md:text-sm">
                {columns.map((column) => (
                  <span
                    key={column.key}
                    className={cn(
                      "min-w-0 truncate",
                      fieldTypes[column.type].numeric && "tabular-nums",
                    )}
                  >
                    <span className="sr-only">{context.label(column.label)}: </span>
                    {referenceCell(column, row.values) ?? (
                      <FieldCell
                        field={column}
                        value={row.values[column.key]}
                        display={formatValue(column, row.values[column.key], formatContext) || "—"}
                        status={column.key === schema.statusField}
                      />
                    )}
                  </span>
                ))}
              </span>
              <SlotOutlet
                engine={engine}
                actor={actor}
                slot={`list.${subject}.columns`}
                props={{
                  engine,
                  actor,
                  subject,
                  record: row,
                  ...(props.actions
                    ? {
                        undo: {
                          previewUndo: props.actions.previewUndo,
                          applyUndo: props.actions.applyUndo,
                        },
                      }
                    : {}),
                }}
              />
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
