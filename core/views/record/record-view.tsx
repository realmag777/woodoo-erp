// The generic record page (DIRECTRICES 1.6, docs/design.md 11.3): back link to the list (with
// its filters), title, status badge, actions from the slot `record.<subject>.actions`, tabs —
// "Details" first, then the slot `record.<subject>.tabs` (each entry's tab id and label; its
// component is the tab's content, `?tab=<id>`, e.g. a contact's deals) — and the form. A user
// who may not read the model gets the permission-denied state before any lookup, so an id in the URL tells
// them nothing (IDOR, 14.1). With timeline actions, the record's timeline (DIRECTRICES 12) is a
// 360 px side panel from 1280 px and the last tab ("Activity", `?tab=activity`) below.
import { ChevronLeft } from "lucide-react";
import Link from "next/link";
import { notFound } from "next/navigation";
import type * as React from "react";

import type { Actor } from "@/core/db";
import type { Engine } from "@/core/engine";
import { formatValue } from "@/core/fields/registry";
import { cn } from "@/core/lib/utils";
import { can } from "@/core/permissions/can";
import { TimelinePanel, type TimelineActions } from "@/core/timeline/components/timeline-panel";
import { NOTE_SUBJECT } from "@/core/timeline/types";
import { firstTimelinePage } from "@/core/timeline/view";
import { Alert } from "@/core/ui/alert";
import { StatusBadge } from "@/core/ui/status-badge";

import type { ViewContext } from "../format";
import { recordImageUrl } from "@/core/storage/image-url";
import { toMegabytes } from "@/core/storage/prepare-image";

import type { CommandAction, RecordSlotProps } from "../module-page";
import { componentOf, SlotOutlet } from "../slot-outlet";
import { PermissionDenied } from "../states";

import { DeleteRecordMenu, type DeleteAction } from "./delete-record";
import { buildFormData } from "./form-data";
import { operationParam } from "../operation-param";
import { OperationNotice } from "./operation-notice";
import { FormView, type SaveAction, type SearchRelationAction } from "./form-view";
import { RecordImageCard, type ImageAction } from "./record-image-card";
import type { ApplyUndoAction, PreviewUndoAction } from "./undo-dialog";

export interface RecordViewProps {
  readonly engine: Engine;
  readonly actor: Actor;
  readonly subject: string;
  readonly id: string;
  /** Path of the model's list page. */
  readonly basePath: string;
  /** The list's query string to go back to (validated: only list params). */
  readonly listQuery?: string;
  readonly context: ViewContext;
  readonly save: SaveAction;
  readonly searchRelation?: SearchRelationAction;
  readonly previewUndo: PreviewUndoAction;
  readonly applyUndo: ApplyUndoAction;
  /** The page's own actions in the header (after the slot's), e.g. deactivate a user. */
  readonly actions?: React.ReactNode;
  /** A notice above the form, e.g. what a right means. */
  readonly notice?: React.ReactNode;
  /** The timeline's server actions; without them the page has no timeline. */
  readonly timeline?: TimelineActions;
  /**
   * The `tab` query parameter: "activity" shows the timeline below 1280 px; the id of a
   * `record.<subject>.tabs` entry shows that tab's content.
   */
  readonly tab?: string;
  /** The `created` query parameter: the operation that created the record (OperationNotice). */
  readonly created?: string;
  /**
   * Deletes the record (a soft delete through the record service, undoable): offered in the
   * header's "More actions" menu to people with the delete level on a model that deletes.
   */
  readonly remove?: DeleteAction;
  /**
   * Runs a module's command (manifest `commands`): handed to the entries of the slot
   * `record.<subject>.actions` with the other record actions (`RecordSlotProps`).
   */
  readonly command?: CommandAction;
  /** Uploads an image of an image data column: the record's image cards (Details tab). */
  readonly uploadImage?: ImageAction;
}

/**
 * What a `record.<subject>.tabs` component receives to render its tab's content: with `actions`,
 * the page's record actions (the same `record.<subject>.actions` entries get), so a tab may run
 * its module's commands (e.g. an order's lines editor).
 */
export interface RecordTabProps {
  readonly engine: Engine;
  readonly actor: Actor;
  readonly subject: string;
  readonly recordId: string;
  readonly context: ViewContext;
  readonly actions?: RecordSlotProps["actions"];
}

const tabClass =
  "-mb-px border-b-2 px-3 py-2 text-sm font-medium whitespace-nowrap focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring";

export async function RecordView(props: RecordViewProps) {
  const { engine, actor, subject, id, basePath, context } = props;
  const { t } = context;
  const schema = await engine.resolver.getModelSchema(subject, actor);
  const plural = context.label(schema.label.plural);
  const backHref = props.listQuery ? `${basePath}?${props.listQuery}` : basePath;
  const back = (
    <Link
      href={backHref}
      className="inline-flex items-center gap-1 self-start rounded-sm text-sm text-muted-foreground hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
    >
      <ChevronLeft aria-hidden="true" className="size-4" />
      {plural}
    </Link>
  );

  if (!schema.access.read) {
    return (
      <section className="flex flex-col gap-4">
        {back}
        <h1 className="sr-only">{context.label(schema.label.singular)}</h1>
        <PermissionDenied title={t("views.denied.title")} text={t("views.denied.text")} />
      </section>
    );
  }

  const result = await engine.data.get(actor, subject, id);
  if (!result) notFound();
  const definition = engine.models.get(subject);
  const { record, relationTitles } = result;
  const formatContext = { ...context, relationTitles };
  const status = schema.statusField ? schema.field(schema.statusField) : undefined;
  const statusValue = status ? record.values[status.key] : null;

  // A record that may no longer change (an issued invoice, DIRECTRICES 9.2): read-only here as
  // well, with the reason; the record service refuses its writes anyway.
  const lockedReason =
    definition?.lockedReason?.({ id: record.id, values: record.values, deleted: false }) ?? null;
  // Read-only form, module actions still allowed (a confirmed order).
  const formLockedReason =
    definition?.formLockedReason?.({ id: record.id, values: record.values, deleted: false }) ??
    null;
  const canEdit = schema.access.update && lockedReason === null && formLockedReason === null;
  const relationOptions = canEdit ? await engine.data.relationOptions(actor, subject) : undefined;
  const { fields, displays, sections } = buildFormData(schema, record, context, {
    relationTitles,
    ...(relationOptions ? { relationOptions } : {}),
  });

  // A read-only relation links to its record (the invoice's customer, J14), when it has a page
  // the person may open: "Comercial" is a name, not a link, for whoever may not read users
  // (round 2, C06).
  const relationLinks: Record<string, string> = {};
  for (const field of schema.fields) {
    const value = record.values[field.key];
    if (field.type !== "relation" || typeof value !== "string" || !relationTitles.has(value)) {
      continue;
    }
    const path = engine.models.get(field.target)?.recordPath;
    if (path && (await can(actor, field.target, "read"))) {
      relationLinks[field.key] = `${path}/${value}`;
    }
  }

  const withTimeline = props.timeline !== undefined;
  const activity = withTimeline && props.tab === "activity";
  // Module tabs (docs/design.md 11.3): their links after "Details", the current one's content.
  const tabEntries = (
    await engine.modules.slots.getSlotEntries(`record.${subject}.tabs`, actor)
  ).filter(
    (entry) =>
      entry.tab &&
      (!entry.tab.when || record.values[entry.tab.when.field] === entry.tab.when.equals),
  );
  const current = activity ? undefined : tabEntries.find((entry) => entry.tab?.id === props.tab);
  const TabContent = current ? await componentOf(current) : null;
  const onDetails = !activity && !current;
  const [initial, canWrite] = withTimeline
    ? await Promise.all([
        firstTimelinePage(engine, actor, subject, id, context),
        can(actor, NOTE_SUBJECT, "write"),
      ])
    : [null, false];
  const recordActions: RecordSlotProps["actions"] = {
    save: props.save,
    previewUndo: props.previewUndo,
    applyUndo: props.applyUndo,
    ...(props.remove ? { remove: props.remove } : {}),
    ...(props.command ? { command: props.command } : {}),
  };
  const query = (tab?: string) => {
    const params = new URLSearchParams();
    if (props.listQuery) params.set("list", props.listQuery);
    if (tab) params.set("tab", tab);
    const text = params.toString();
    return text ? `?${text}` : "?";
  };

  const article = (
    <article aria-labelledby="record-title" className="flex min-w-0 flex-col gap-4">
      {back}
      <header className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <h1
          id="record-title"
          className="min-w-0 truncate text-xl font-semibold tracking-[-0.01em] md:text-2xl"
        >
          {record.title || t("views.record.untitled")}
        </h1>
        {status && status.type === "choice" && typeof statusValue === "string" ? (
          <StatusBadge tone={status.options.find((option) => option.value === statusValue)?.tone}>
            {formatValue(status, statusValue, formatContext)}
          </StatusBadge>
        ) : null}
        <div className="ms-auto flex flex-wrap gap-2">
          <SlotOutlet
            engine={engine}
            actor={actor}
            slot={`record.${subject}.actions`}
            props={{ subject, recordId: id, actions: recordActions } satisfies RecordSlotProps}
          />
          {props.actions}
          {props.remove && schema.access.delete && lockedReason === null ? (
            <DeleteRecordMenu
              subject={subject}
              recordId={id}
              title={record.title || t("views.record.untitled")}
              listPath={basePath}
              remove={props.remove}
            />
          ) : null}
        </div>
      </header>
      <nav
        aria-label={t("views.record.tabs")}
        className="flex gap-1 overflow-x-auto border-b border-border"
      >
        {onDetails ? (
          <span aria-current="page" className={cn(tabClass, "border-primary")}>
            {t("views.record.details")}
          </span>
        ) : (
          <Link
            href={query()}
            className={cn(
              tabClass,
              "rounded-t-sm border-transparent text-muted-foreground hover:text-foreground",
              // From 1280 px the timeline is a side panel: "Details" is the page next to it.
              activity && "xl:border-primary xl:text-foreground",
            )}
          >
            {t("views.record.details")}
          </Link>
        )}
        {tabEntries.map((entry) =>
          entry === current ? (
            <span
              key={entry.tab?.id}
              aria-current="page"
              className={cn(tabClass, "border-primary")}
            >
              {t(entry.tab?.label ?? "")}
            </span>
          ) : (
            <Link
              key={entry.tab?.id}
              href={query(entry.tab?.id)}
              className={cn(
                tabClass,
                "rounded-t-sm border-transparent text-muted-foreground hover:text-foreground",
              )}
            >
              {t(entry.tab?.label ?? "")}
            </Link>
          ),
        )}
        {withTimeline ? (
          activity ? (
            <span aria-current="page" className={cn(tabClass, "border-primary xl:hidden")}>
              {t("timeline.tab")}
            </span>
          ) : (
            <Link
              href={query("activity")}
              className={cn(
                tabClass,
                "rounded-t-sm border-transparent text-muted-foreground hover:text-foreground xl:hidden",
              )}
            >
              {t("timeline.tab")}
            </Link>
          )
        ) : null}
      </nav>
      {TabContent ? (
        <div className="flex min-w-0 flex-col gap-4">
          <TabContent
            engine={engine}
            actor={actor}
            subject={subject}
            recordId={id}
            context={context}
            actions={recordActions}
          />
        </div>
      ) : null}
      <OperationNotice
        operationId={operationParam(props.created)}
        param="created"
        afterUndo={basePath}
        previewUndo={props.previewUndo}
        applyUndo={props.applyUndo}
      />
      <div
        className={cn(
          "flex min-w-0 flex-col gap-4",
          activity && "hidden xl:flex",
          current && "hidden",
        )}
      >
        {props.notice}
        {lockedReason ? <Alert variant="info">{t(lockedReason)}</Alert> : null}
        {!lockedReason && formLockedReason ? (
          <Alert variant="info">{t(formLockedReason)}</Alert>
        ) : null}
        {props.uploadImage
          ? schema.images.map((column) => {
              const spec = definition?.dataColumns?.[column];
              const name = record.images[column] ?? null;
              return spec?.image ? (
                <RecordImageCard
                  key={column}
                  subject={subject}
                  recordId={id}
                  column={column}
                  label={context.label(spec.label)}
                  title={record.title}
                  src={name ? recordImageUrl(subject, id, column, name) : null}
                  maxBytes={spec.image.maxBytes}
                  maxLabel={context.formatters.number(toMegabytes(spec.image.maxBytes))}
                  canEdit={canEdit}
                  version={record.version}
                  upload={props.uploadImage as ImageAction}
                  previewUndo={props.previewUndo}
                  applyUndo={props.applyUndo}
                />
              ) : null;
            })
          : null}
        <FormView
          subject={subject}
          recordId={id}
          sections={sections}
          fields={fields}
          values={record.values}
          displays={displays}
          links={relationLinks}
          version={record.version}
          context={{ locale: context.locale, timeZone: context.timeZone }}
          canEdit={canEdit}
          save={props.save}
          {...(props.searchRelation ? { searchRelation: props.searchRelation } : {})}
          previewUndo={props.previewUndo}
          applyUndo={props.applyUndo}
          extra={
            <SlotOutlet
              engine={engine}
              actor={actor}
              slot={`form.${subject}.fields`}
              props={{ subject, recordId: id }}
            />
          }
        />
      </div>
    </article>
  );

  if (!props.timeline) return article;
  return (
    <div className="grid min-w-0 gap-6 xl:grid-cols-[minmax(0,1fr)_360px] xl:items-start">
      {article}
      <aside
        id="activity"
        aria-label={t("timeline.region")}
        className={cn(
          "min-w-0 flex-col xl:sticky xl:top-20 xl:flex xl:max-h-[calc(100dvh-6rem)] xl:overflow-y-auto xl:overscroll-contain xl:border-s xl:border-border xl:ps-6",
          activity ? "flex" : "hidden",
        )}
      >
        <TimelinePanel
          subject={subject}
          recordId={id}
          initial={initial ?? { entries: [], nextCursor: null }}
          initialError={initial ? null : t("timeline.error")}
          canWrite={canWrite}
          actions={props.timeline}
          previewUndo={props.previewUndo}
          applyUndo={props.applyUndo}
        />
      </aside>
    </div>
  );
}
