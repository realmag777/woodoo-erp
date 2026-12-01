// The generic list page of a model (DIRECTRICES 1.6, 5.4, docs/design.md 11.2): search, filters,
// sortable headers, pagination with page size, row selection, CSV export of the current filter,
// empty / no-results / permission-denied states, and a card layout below 768 px. Everything
// comes from the effective schema (schema resolver); the URL holds the state, so lists are
// shareable and the back button works. Extra columns come from the slot `list.<subject>.columns`
// (server components: `ListColumnSlotProps`).
import { ArrowDown, ArrowUp, ArrowUpDown, Download, Plus, X } from "lucide-react";
import { cookies } from "next/headers";
import Link from "next/link";
import type * as React from "react";

import type { Actor } from "@/core/db";
import type { Engine } from "@/core/engine";
import { FieldCell } from "@/core/fields/components/cells";
import { fieldTypes, formatValue } from "@/core/fields/registry";
import type { ResolvedField } from "@/core/fields/types";
import { cn } from "@/core/lib/utils";
import {
  listInputFromSearchParams,
  pageRange,
  searchParamsOf,
  type ListQuery,
} from "@/core/data/query";
import type { ListResult, RecordRow, RelationOption } from "@/core/data/service";
import type { ModelSchema } from "@/core/models/resolver";
import { can } from "@/core/permissions/can";
import { DENSITY_COOKIE, parseDensity } from "@/core/preferences/density";
import { menuItemsOf } from "@/core/shell/menu";
import { isFilteredView } from "@/core/shell/paths";
import { recordImageUrl } from "@/core/storage/image-url";
import { buttonVariants } from "@/core/ui/button";

import type { ViewContext } from "../format";
import { SlotOutlet } from "../slot-outlet";
import { operationParam } from "../operation-param";
import { ReferenceLink, referenceView } from "../reference";
import { OperationNotice } from "../record/operation-notice";
import type { ApplyUndoAction, PreviewUndoAction } from "../record/undo-dialog";
import { EmptyState, NoResultsState, PermissionDenied } from "../states";

import { FilterPanel, type FilterDescriptor, type FilterKind } from "./filter-panel";
import { DensityToggle } from "./density-toggle";
import { ListPagination } from "./pagination";
import { SearchBox } from "./search-box";
import { PageCheckbox, RowCheckbox, SelectionBar, SelectionProvider } from "./selection";

export type SearchParamsRecord = Readonly<Record<string, string | string[] | undefined>>;

/** A phone card shows this field's label next to its value. */
function labelledOnCard(field: ResolvedField): boolean {
  return ["number", "money", "percent", "date", "datetime", "boolean"].includes(field.type);
}

export function toSearchParams(record: SearchParamsRecord): URLSearchParams {
  const params = new URLSearchParams();
  for (const [name, value] of Object.entries(record)) {
    for (const item of Array.isArray(value) ? value : value === undefined ? [] : [value]) {
      params.append(name, item);
    }
  }
  return params;
}

export function hrefWith(
  basePath: string,
  query: Partial<ListQuery> & Pick<ListQuery, "filters">,
): string {
  const params = searchParamsOf(query).toString();
  return params ? `${basePath}?${params}` : basePath;
}

function filterKind(field: ResolvedField): FilterKind {
  const family = fieldTypes[field.type].family;
  if (family === "choice" || family === "relation") return "options";
  if (family === "list") return field.type === "multichoice" ? "list" : "text";
  if (family === "boolean") return "boolean";
  if (family === "date") return "date";
  if (family === "datetime") return "datetime";
  if (family === "numeric" || family === "money") return "range";
  return "text";
}

export function filterDescriptors(
  schema: ModelSchema,
  query: ListQuery,
  context: ViewContext,
  relationOptions: ReadonlyMap<string, readonly RelationOption[]>,
): FilterDescriptor[] {
  return schema.filters.map((field) => {
    const current: Record<string, string[]> = {};
    for (const filter of query.filters) {
      if (filter.field === field.key) current[filter.operator] = [...filter.raw];
    }
    return {
      key: field.key,
      label: context.label(field.label),
      kind: filterKind(field),
      ...(field.type === "choice" || field.type === "multichoice"
        ? { options: field.options.map((o) => ({ value: o.value, label: context.label(o.label) })) }
        : field.type === "relation"
          ? { options: [...(relationOptions.get(field.key) ?? [])] }
          : {}),
      current,
    };
  });
}

/** Text of an applied filter chip: "Rol: Administración, Ventas" / "Precio ≥ 10". */
export function chipText(
  schema: ModelSchema,
  filter: ListQuery["filters"][number],
  context: ViewContext,
): string {
  const field = schema.field(filter.field) as ResolvedField;
  const label = context.label(field.label);
  const values = Array.isArray(filter.value) ? filter.value : [filter.value];
  const shown = values
    .map((value) => formatValue(field, value, context) || String(value))
    .join(", ");
  return context.t(`views.filters.chip.${filter.operator}`, { field: label, value: shown });
}

function SortHeader({
  field,
  label,
  query,
  basePath,
  context,
}: {
  field: ResolvedField;
  label: string;
  query: ListQuery;
  basePath: string;
  context: ViewContext;
}) {
  const sortable = fieldTypes[field.type].sortable;
  const numeric = fieldTypes[field.type].numeric;
  const active = query.sort?.field === field.key ? query.sort.direction : null;
  const ariaSort = active === "asc" ? "ascending" : active === "desc" ? "descending" : "none";
  // asc → desc → none (design.md 11.2).
  const next = active === null ? "asc" : active === "asc" ? "desc" : null;
  const href = hrefWith(basePath, {
    ...query,
    page: 1,
    sort: next ? { field: field.key, direction: next } : null,
  });
  const Icon = active === "asc" ? ArrowUp : active === "desc" ? ArrowDown : ArrowUpDown;
  return (
    <th
      scope="col"
      aria-sort={sortable ? ariaSort : undefined}
      className={cn(
        "h-10 px-3 text-xs font-medium whitespace-nowrap text-muted-foreground",
        numeric ? "text-end" : "text-start",
      )}
    >
      {sortable ? (
        <Link
          href={href}
          scroll={false}
          title={label}
          aria-label={context.t("views.list.sortBy", { field: label })}
          className={cn(
            "inline-flex max-w-full items-center gap-1 rounded-sm hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring",
            active ? "text-foreground" : undefined,
          )}
        >
          <span className="truncate">{label}</span>
          <Icon aria-hidden="true" className="size-3.5 shrink-0" />
        </Link>
      ) : (
        <span title={label} className="block truncate">
          {label}
        </span>
      )}
    </th>
  );
}

export interface ListViewProps {
  readonly engine: Engine;
  readonly actor: Actor;
  readonly subject: string;
  readonly searchParams: SearchParamsRecord;
  /** Path of this list page, e.g. /settings/users. */
  readonly basePath: string;
  /** Path of the CSV route of this model. */
  readonly exportPath: string;
  readonly context: ViewContext;
  /** The page's own actions in the header (e.g. "Create user" where the generic create is off). */
  readonly actions?: React.ReactNode;
  /** A notice under the header, e.g. what a right means. */
  readonly notice?: React.ReactNode;
  /** The model's create page (`<basePath>/new`): a "New" button for those who may create. */
  readonly createHref?: string;
  /**
   * The undo actions, for the toast after a record was deleted from its page (the address
   * carries `?deleted=<operation id>`, OperationNotice).
   */
  readonly undo?: { readonly previewUndo: PreviewUndoAction; readonly applyUndo: ApplyUndoAction };
}

export async function ListView({
  engine,
  actor,
  subject,
  searchParams,
  basePath,
  exportPath,
  context,
  actions,
  notice,
  createHref,
  undo,
}: ListViewProps) {
  const { t } = context;
  const schema = await engine.resolver.getModelSchema(subject, actor);
  const title = context.label(schema.label.plural);
  if (!schema.access.read) {
    return (
      <section aria-labelledby="list-title" className="flex flex-col gap-4">
        <h1 id="list-title" className="text-xl font-semibold tracking-[-0.01em] md:text-2xl">
          {title}
        </h1>
        <PermissionDenied title={t("views.denied.title")} text={t("views.denied.text")} />
      </section>
    );
  }

  const params = toSearchParams(searchParams);
  // A filtered list the menu names ("Presupuestos": orders in draft or sent) is titled so, not
  // by the model's plural (round 2, C11).
  const menuView = menuItemsOf(await engine.modules.slots.getSlotEntries("app.menu", actor)).find(
    (item) => isFilteredView(basePath, params, item.href),
  );
  const pageTitle = menuView ? context.label(menuView.label) : title;
  const density = parseDensity((await cookies()).get(DENSITY_COOKIE)?.value);
  const relationOptions = schema.filters.some((field) => field.type === "relation")
    ? await engine.data.relationOptions(actor, subject)
    : new Map<string, RelationOption[]>();
  const result: ListResult = await engine.data.list(
    actor,
    subject,
    listInputFromSearchParams(params),
    "lenient",
  );
  const { query, rows, total } = result;
  const columns = schema.list.columns;
  const formatContext = { ...context, relationTitles: result.relationTitles };
  const filtered = query.q !== "" || query.filters.length > 0;
  const listQuery = searchParamsOf(query).toString();
  // The model's bulk editor, for people who may change it in bulk (the selection bar's link).
  const bulkPath = engine.models.get(subject)?.bulkEditorPath;
  const bulkHref =
    bulkPath && schema.access.update && (await can(actor, "bulk", "write")) ? bulkPath : null;
  const recordHref = (row: RecordRow) =>
    `${basePath}/${row.id}${listQuery ? `?list=${encodeURIComponent(listQuery)}` : ""}`;
  const exportParams = searchParamsOf({ ...query, page: 1 });
  exportParams.delete("size");
  const exportHref = `${exportPath}${exportParams.size > 0 ? `?${exportParams.toString()}` : ""}`;
  const { first, last } = pageRange(query, rows.length);
  const pages = Math.max(1, Math.ceil(total / query.pageSize));
  const slotColumns = `list.${subject}.columns` as const;
  const sortOptions = columns
    .filter((field) => fieldTypes[field.type].sortable)
    .flatMap((field) => {
      const label = context.label(field.label);
      return [
        { value: `${field.key}:asc`, label: t("views.list.sortAsc", { field: label }) },
        { value: `${field.key}:desc`, label: t("views.list.sortDesc", { field: label }) },
      ];
    });

  // Comfortable rows: 40 px, text-sm, 12 px padding; compact (from 768 px): 32 px, text-cell,
  // 8 px (docs/design.md 8.3).
  const cellClass = "max-w-64 px-3 py-2 md:compact:px-2 md:compact:py-1 md:compact:text-cell";
  // A model's thumbnail (an image data column, `list.thumbnail`): lazy, sized, decorative — the
  // record's title is right next to it.
  const thumbnail = schema.list.thumbnail;
  const thumb = (row: RecordRow, size: 32 | 40) => {
    const sizeClass = size === 32 ? "size-8" : "size-10";
    const name = thumbnail ? row.images[thumbnail] : null;
    return name && thumbnail ? (
      // eslint-disable-next-line @next/next/no-img-element -- our own route, with the session cookie
      <img
        src={recordImageUrl(subject, row.id, thumbnail, name)}
        alt=""
        width={size}
        height={size}
        loading="lazy"
        decoding="async"
        className={cn("shrink-0 rounded-sm border border-border bg-muted object-cover", sizeClass)}
        data-testid="list-thumbnail"
      />
    ) : (
      <span
        aria-hidden="true"
        className={cn("block shrink-0 rounded-sm border border-border bg-muted", sizeClass)}
      />
    );
  };
  // A quantity with its unit when the model names one ("22 ud", user testing P04).
  const displayOf = (field: ResolvedField, row: RecordRow) => {
    const display = formatValue(field, row.values[field.key], formatContext);
    const unitKey = field.type === "number" ? field.unitField : undefined;
    const unitField = unitKey ? schema.field(unitKey) : undefined;
    if (display === "" || !unitField) return display;
    const unit = formatValue(unitField, row.values[unitField.key], formatContext);
    return unit ? `${display} ${unit}` : display;
  };
  const cell = (field: ResolvedField, row: RecordRow) => {
    const display = displayOf(field, row);
    const reference = referenceView(engine.models, field, row.values, display, context);
    if (reference) return <ReferenceLink reference={reference} />;
    return (
      <FieldCell
        field={field}
        value={row.values[field.key]}
        display={display}
        status={field.key === schema.statusField}
      />
    );
  };
  // On a phone card (itself a link): the reference as text.
  const cardText = (field: ResolvedField, row: RecordRow) => {
    const display = displayOf(field, row);
    return referenceView(engine.models, field, row.values, display, context)?.text ?? display;
  };

  return (
    <section aria-labelledby="list-title" className="flex min-w-0 flex-col gap-4">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <h1 id="list-title" className="text-xl font-semibold tracking-[-0.01em] md:text-2xl">
          {pageTitle}
        </h1>
        <span
          className="text-sm text-muted-foreground tabular-nums"
          aria-label={t("views.list.total", { count: total })}
        >
          {context.formatters.number(total)}
        </span>
        <div className="ms-auto flex flex-wrap gap-2">
          {schema.access.export ? (
            <a href={exportHref} download className={buttonVariants({ variant: "outline" })}>
              <Download aria-hidden="true" />
              {t("views.list.export")}
            </a>
          ) : null}
          {actions}
          {createHref && schema.access.create ? (
            <Link href={createHref} className={buttonVariants({ variant: "default" })}>
              <Plus aria-hidden="true" />
              {schema.label.create ? context.label(schema.label.create) : t("views.list.new")}
            </Link>
          ) : null}
        </div>
      </div>
      {notice}
      {undo ? (
        <OperationNotice
          operationId={operationParam(searchParams.deleted)}
          param="deleted"
          previewUndo={undo.previewUndo}
          applyUndo={undo.applyUndo}
        />
      ) : null}

      <div className="flex flex-wrap items-center gap-2">
        <SearchBox
          label={t("views.list.searchLabel")}
          placeholder={t("views.list.searchPlaceholder")}
          term={query.q}
        />
        <FilterPanel
          // A new filter set remounts the panel: its uncontrolled inputs start from the URL.
          key={searchParamsOf({ filters: query.filters }).toString()}
          filters={filterDescriptors(schema, query, context, relationOptions)}
          activeCount={query.filters.length}
          sort={{
            options: sortOptions,
            current: query.sort ? `${query.sort.field}:${query.sort.direction}` : "",
          }}
          dates={{ locale: context.locale, timeZone: context.timeZone }}
        />
        {query.filters.map((filter) => (
          <Link
            key={`${filter.field}:${filter.operator}`}
            href={hrefWith(basePath, {
              ...query,
              page: 1,
              filters: query.filters.filter((other) => other !== filter),
            })}
            scroll={false}
            aria-label={t("views.filters.remove", {
              filter: chipText(schema, filter, formatContext),
            })}
            className="inline-flex h-8 max-w-full items-center gap-1 rounded-full border border-border bg-muted px-3 text-xs font-medium hover:bg-accent focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
          >
            <span className="truncate">{chipText(schema, filter, formatContext)}</span>
            <X aria-hidden="true" className="size-3.5 shrink-0" />
          </Link>
        ))}
        {filtered ? (
          <Link
            href={hrefWith(basePath, { ...query, q: "", page: 1, filters: [] })}
            scroll={false}
            className={buttonVariants({ variant: "ghost", size: "sm" })}
          >
            {t("views.filters.clear")}
          </Link>
        ) : null}
        <div className="ms-auto hidden md:block">
          <DensityToggle initial={density} label={t("views.list.compact")} />
        </div>
      </div>

      {rows.length === 0 ? (
        // "Nothing yet" only for a whole, empty list; anything else offers the way back.
        filtered || total > 0 ? (
          <NoResultsState
            title={t("views.list.noResultsTitle")}
            text={t("views.list.noResultsText")}
            clear={{ href: basePath, label: t("views.filters.clear") }}
          />
        ) : (
          <EmptyState
            title={t("views.list.emptyTitle", { model: title })}
            text={t("views.list.emptyText")}
            {...(createHref && schema.access.create
              ? { action: { href: createHref, label: t("views.list.createFirst") } }
              : {})}
          />
        )
      ) : (
        <SelectionProvider pageIds={rows.map((row) => row.id)}>
          <SelectionBar
            total={total}
            {...(bulkHref ? { bulkHref: `${bulkHref}${listQuery ? `?${listQuery}` : ""}` } : {})}
          />
          {/* Desktop and tablet: a table that scrolls inside its own container. */}
          <div className="hidden overflow-x-auto rounded-lg border border-border bg-card md:block">
            <table className="w-full border-collapse text-sm">
              <caption className="sr-only">{pageTitle}</caption>
              <thead className="border-b border-border">
                <tr>
                  <th scope="col" className="w-10 px-3">
                    <PageCheckbox label={t("views.list.selectPage")} />
                  </th>
                  {thumbnail ? (
                    <th scope="col" className="w-12 px-1">
                      <span className="sr-only">{t("views.images.thumbnail")}</span>
                    </th>
                  ) : null}
                  {columns.map((field) => (
                    <SortHeader
                      key={field.key}
                      field={field}
                      label={context.label(field.label)}
                      query={query}
                      basePath={basePath}
                      context={context}
                    />
                  ))}
                  <SlotOutlet
                    engine={engine}
                    actor={actor}
                    slot={slotColumns}
                    props={{ engine, actor, subject, header: true }}
                    wrap="th"
                  />
                </tr>
              </thead>
              <tbody>
                {rows.map((row) => (
                  <tr
                    key={row.id}
                    className="h-10 border-b border-border last:border-b-0 hover:bg-muted/50 md:compact:h-8"
                  >
                    <td className="w-10 px-3 md:compact:px-2">
                      <RowCheckbox
                        id={row.id}
                        label={t("views.list.selectRow", { title: row.title })}
                      />
                    </td>
                    {thumbnail ? <td className="w-12 px-1 py-1">{thumb(row, 32)}</td> : null}
                    {columns.map((field) => (
                      <td key={field.key} className={cellClass}>
                        {field.key === schema.titleField ? (
                          <Link
                            href={recordHref(row)}
                            className="block truncate font-medium text-primary underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
                          >
                            {row.title || t("views.record.untitled")}
                          </Link>
                        ) : (
                          cell(field, row)
                        )}
                      </td>
                    ))}
                    <SlotOutlet
                      engine={engine}
                      actor={actor}
                      slot={slotColumns}
                      props={{ engine, actor, subject, record: row, ...(undo ? { undo } : {}) }}
                      wrap="td"
                    />
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {/* Below 768 px: one card per record; the whole card opens it. */}
          <ul className="flex flex-col divide-y divide-border rounded-lg border border-border bg-card md:hidden">
            {rows.map((row) => {
              const others = columns.filter((field) => field.key !== schema.titleField);
              return (
                <li key={row.id} className="flex items-start gap-3 px-3 py-3">
                  <div className="pt-1">
                    <RowCheckbox
                      id={row.id}
                      label={t("views.list.selectRow", { title: row.title })}
                    />
                  </div>
                  {thumbnail ? thumb(row, 40) : null}
                  <Link
                    href={recordHref(row)}
                    className="flex min-h-10 min-w-0 flex-1 flex-col gap-1 rounded-sm focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
                  >
                    <span className="truncate font-medium">
                      {row.title || t("views.record.untitled")}
                    </span>
                    <span className="flex flex-wrap gap-x-2 gap-y-1 text-xs text-muted-foreground">
                      {others.map((field) => (
                        <span key={field.key} className="min-w-0 truncate">
                          {/* Numbers, amounts, dates and yes/no say what they are (P04, J17);
                              names and states speak for themselves. */}
                          <span className={labelledOnCard(field) ? undefined : "sr-only"}>
                            {context.label(field.label)}:{" "}
                          </span>
                          {cardText(field, row) || "—"}
                        </span>
                      ))}
                    </span>
                  </Link>
                  {/* The slot's extra column, beside the card's link (a button is never inside
                      a link): an overdue mark, an "Undo" (round 2, L05/P02). */}
                  <div className="flex shrink-0 flex-col items-end gap-1 empty:hidden">
                    <SlotOutlet
                      engine={engine}
                      actor={actor}
                      slot={slotColumns}
                      props={{ engine, actor, subject, record: row, ...(undo ? { undo } : {}) }}
                    />
                  </div>
                </li>
              );
            })}
          </ul>
        </SelectionProvider>
      )}

      {rows.length > 0 ? (
        <ListPagination
          label={t("views.list.pagination")}
          rowsPerPage={t("views.list.rowsPerPage")}
          sizes={schema.list.pageSizes}
          pageSize={query.pageSize}
          range={t("views.list.range", { first, last, total })}
          previous={{
            label: t("views.list.previous"),
            href: query.page > 1 ? hrefWith(basePath, { ...query, page: query.page - 1 }) : null,
          }}
          next={{
            label: t("views.list.next"),
            href:
              query.page < pages ? hrefWith(basePath, { ...query, page: query.page + 1 }) : null,
          }}
        />
      ) : null}
    </section>
  );
}
