// The generic record page (DIRECTRICES 1.6, docs/design.md 11.3): back link to the list (with
// its filters), title, status badge, actions from the slot `record.<subject>.actions`, tabs —
// "Details" first, then the slot `record.<subject>.tabs` — and the form. A user who may not
// read the model gets the permission-denied state before any lookup, so an id in the URL tells
// them nothing (IDOR, 14.1).
import { ChevronLeft } from "lucide-react";
import Link from "next/link";
import { notFound } from "next/navigation";

import type { Actor } from "@/core/db";
import type { Engine } from "@/core/engine";
import { formatValue } from "@/core/fields/registry";
import { StatusBadge } from "@/core/ui/status-badge";

import { toClientField, type ViewContext } from "../format";
import { SlotOutlet } from "../slot-outlet";
import { PermissionDenied } from "../states";

import { FormView, type SaveAction } from "./form-view";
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
  readonly previewUndo: PreviewUndoAction;
  readonly applyUndo: ApplyUndoAction;
}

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
  const { record, relationTitles } = result;
  const formatContext = { ...context, relationTitles };
  const status = schema.statusField ? schema.field(schema.statusField) : undefined;
  const statusValue = status ? record.values[status.key] : null;

  const fields = Object.fromEntries(
    schema.fields.map((field) => [
      field.key,
      toClientField(
        field,
        context,
        field.type === "relation" && relationTitles.size > 0
          ? [...relationTitles].map(([value, label]) => ({ value, label }))
          : undefined,
      ),
    ]),
  );
  const displays = Object.fromEntries(
    schema.fields.map((field) => [
      field.key,
      formatValue(field, record.values[field.key], formatContext),
    ]),
  );
  const sections = schema.form.map((section) => ({
    title: context.label(section.title),
    ...(section.description ? { description: context.label(section.description) } : {}),
    rows: section.rows,
  }));

  return (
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
            props={{ subject, recordId: id }}
          />
        </div>
      </header>
      <nav
        aria-label={t("views.record.tabs")}
        className="flex gap-1 overflow-x-auto border-b border-border"
      >
        <span
          aria-current="page"
          className="-mb-px border-b-2 border-primary px-3 py-2 text-sm font-medium whitespace-nowrap"
        >
          {t("views.record.details")}
        </span>
        <SlotOutlet
          engine={engine}
          actor={actor}
          slot={`record.${subject}.tabs`}
          props={{ subject, recordId: id }}
        />
      </nav>
      <FormView
        subject={subject}
        recordId={id}
        sections={sections}
        fields={fields}
        values={record.values}
        displays={displays}
        context={{ locale: context.locale, timeZone: context.timeZone }}
        canEdit={schema.access.update}
        save={props.save}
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
    </article>
  );
}
