// The page of a model's bulk editor (docs/design.md 11.7; DIRECTRICES 13): for people with write on
// the model and the `bulk` capability (anyone else gets the refused state), the list's search and
// filters (the same components as list pages, state in the address), then the bulk editor with its
// grid: the model's identity pinned, its editable columns (at most 8: the given ones the person may
// see — a `visibleTo` field such as a cost only for those who see it — plus up to 2 custom fields
// chosen in "Columns"), and read-only context columns. A module page renders it with its model.
import { LockableLink } from "@/core/ui/lockable-link";
import { X } from "lucide-react";

import type { Actor } from "@/core/db";
import { listInputFromSearchParams, resolveListQuery, searchParamsOf } from "@/core/data/query";
import type { Engine } from "@/core/engine";
import type { ResolvedField } from "@/core/fields/types";
import { can } from "@/core/permissions/can";
import { MAX_EDITABLE_COLUMNS, type GridColumn } from "@/core/ui/data-grid/model";

import { toClientField, type ViewContext } from "../format";
import {
  chipText,
  filterDescriptors,
  hrefWith,
  toSearchParams,
  type SearchParamsRecord,
} from "../list/list-view";
import { FilterPanel } from "../list/filter-panel";
import { SearchBox } from "../list/search-box";
import type { RecordActions } from "../module-page";
import { PermissionDenied } from "../states";

import { BulkEditor } from "./components/bulk-editor";
import { ColumnChooser } from "./components/column-chooser";
import { gridRowsForView } from "./service";
// From the plain module: a constant of a "use client" file is a client reference on the server.
import { MAX_CUSTOM_COLUMNS } from "./types";

export interface BulkEditorPageProps {
  readonly engine: Engine;
  readonly actor: Actor;
  readonly context: ViewContext;
  readonly searchParams: SearchParamsRecord;
  readonly actions: RecordActions;
  readonly subject: string;
  /** The page's own path (filters keep it). */
  readonly basePath: string;
  readonly historyHref: string;
  /** i18n key of the page title. */
  readonly title: string;
  /** Fields pinned at the left, read-only (the record's identity). */
  readonly identity: readonly string[];
  /** Fields edited in the grid, in order (those the person does not see are left out). */
  readonly editable: readonly string[];
  /** Fields shown read-only for context (e.g. the current stock). */
  readonly contextFields: readonly string[];
}

/** A column's width by its field type (design.md 3.2). */
function widthOf(field: ResolvedField, identity: boolean): number {
  if (identity) return field.type === "text" && field.key !== "name" ? 120 : 240;
  switch (field.type) {
    case "money":
    case "number":
    case "percent":
      return 120;
    case "boolean":
      return 90;
    case "relation":
    case "choice":
      return 160;
    default:
      return 180;
  }
}

export async function BulkEditorPage(props: BulkEditorPageProps) {
  const { engine, actor, context, subject } = props;
  const { t } = context;
  const schema = await engine.resolver.getModelSchema(subject, actor);
  const title = t(props.title);
  const heading = (
    <h1 id="bulk-title" className="text-xl font-semibold tracking-[-0.01em] md:text-2xl">
      {title}
    </h1>
  );
  if (
    !engine.models.get(subject)?.bulkEditorPath ||
    !schema.access.update ||
    !(await can(actor, "bulk", "write"))
  ) {
    return (
      <section aria-labelledby="bulk-title" className="flex flex-col gap-4">
        {heading}
        <PermissionDenied title={t("views.denied.title")} text={t("views.bulk.denied")} />
      </section>
    );
  }

  const params = toSearchParams(props.searchParams);
  const listInput = listInputFromSearchParams(params);
  const query = searchParamsOf({
    q: listInput.q ?? "",
    filters: (listInput.filters ?? []).map((filter) => ({
      field: filter.field,
      operator: filter.operator,
      raw: filter.values,
    })),
    sort: listInput.sort ?? null,
  });
  const relationOptions = await engine.data.relationOptions(actor, subject);
  const optionsOf = (field: ResolvedField) =>
    field.type === "relation" ? [...(relationOptions.get(field.key) ?? [])] : undefined;

  const customChoices = schema.custom.filter((field) => field.writable);
  const chosen = (params.get("cols") ?? "")
    .split(",")
    .filter((key) => customChoices.some((field) => field.key === key))
    .slice(0, MAX_CUSTOM_COLUMNS);
  // A filter chip keeps the chosen columns (the search box and the filter panel keep every param).
  const withColumns = (href: string) =>
    chosen.length > 0
      ? `${href}${href.includes("?") ? "&" : "?"}cols=${encodeURIComponent(chosen.join(","))}`
      : href;
  const pick = (keys: readonly string[]) =>
    keys.map((key) => schema.field(key)).filter((field): field is ResolvedField => !!field);
  const editable = [
    ...pick(props.editable).filter((field) => field.writable),
    ...pick(chosen),
  ].slice(0, MAX_EDITABLE_COLUMNS);
  const column = (
    field: ResolvedField,
    options: { editable: boolean; identity?: boolean },
  ): GridColumn => ({
    key: field.key,
    field: toClientField(field, context, optionsOf(field)),
    editable: options.editable,
    width: widthOf(field, options.identity === true),
    ...(options.identity ? { pinned: true } : {}),
  });
  const columns: GridColumn[] = [
    ...pick(props.identity).map((field) => column(field, { editable: false, identity: true })),
    ...editable.map((field) => column(field, { editable: true })),
    ...pick(props.contextFields).map((field) => column(field, { editable: false })),
  ];

  // A selection handed over by the model's list: all matching the filter, or the page's ids.
  const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
  const initialSelection =
    params.get("select") === "all"
      ? ({ all: true, ids: [] } as const)
      : {
          all: false,
          ids: (params.get("ids") ?? "")
            .split(",")
            .filter((id) => uuidPattern.test(id))
            .slice(0, 200),
        };
  const initial = await gridRowsForView(engine, actor, {
    subject,
    query: query.toString(),
    offset: 0,
  });
  const listQuery = resolveListQuery(schema, listInput, "lenient");
  const formatContext = {
    ...context,
    relationTitles: new Map(
      [...relationOptions.values()].flat().map((option) => [option.value, option.label]),
    ),
  };

  return (
    <section aria-labelledby="bulk-title" className="flex min-w-0 flex-col gap-4">
      {heading}
      <div className="flex flex-wrap items-center gap-2">
        <SearchBox
          label={t("views.list.searchLabel")}
          placeholder={t("views.list.searchPlaceholder")}
          term={listQuery.q}
        />
        <FilterPanel
          key={searchParamsOf({ filters: listQuery.filters }).toString()}
          filters={filterDescriptors(schema, listQuery, context, relationOptions)}
          activeCount={listQuery.filters.length}
          sort={{ options: [], current: "" }}
          dates={{ locale: context.locale, timeZone: context.timeZone }}
        />
        {listQuery.filters.map((filter) => (
          <LockableLink
            key={`${filter.field}:${filter.operator}`}
            href={withColumns(
              hrefWith(props.basePath, {
                ...listQuery,
                page: 1,
                filters: listQuery.filters.filter((other) => other !== filter),
              }),
            )}
            scroll={false}
            aria-label={t("views.filters.remove", {
              filter: chipText(schema, filter, formatContext),
            })}
            className="inline-flex h-8 max-w-full items-center gap-1 rounded-full border border-border bg-muted px-3 text-xs font-medium hover:bg-accent focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
          >
            <span className="truncate">{chipText(schema, filter, formatContext)}</span>
            <X aria-hidden="true" className="size-3.5 shrink-0" />
          </LockableLink>
        ))}
      </div>
      <BulkEditor
        // A new filter is a new grid (its pages, selection and pending edits start again).
        key={`${query.toString()}|${chosen.join(",")}`}
        subject={subject}
        title={title}
        columns={columns}
        fields={schema.fields.map((field) => toClientField(field, context, optionsOf(field)))}
        initial={initial ?? { offset: 0, rows: [], total: 0, titles: {} }}
        query={query.toString()}
        input={{ locale: context.locale, timeZone: context.timeZone }}
        historyHref={props.historyHref}
        initialSelection={initialSelection}
        actions={{
          bulk: props.actions.bulk,
          previewUndo: props.actions.previewUndo,
          applyUndo: props.actions.applyUndo,
        }}
        columnChooser={
          customChoices.length > 0 ? (
            // A key: React checks the keys of server elements rendered among client children.
            <ColumnChooser
              key="columns"
              choices={customChoices.map((field) => ({
                key: field.key,
                label: context.label(field.label),
              }))}
              chosen={chosen}
            />
          ) : null
        }
      />
    </section>
  );
}
