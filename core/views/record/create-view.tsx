// The generic page of a new record (DIRECTRICES 1.6, 1.9, docs/design.md 11.4): the model's form
// with no record behind it. Saving goes through the record service like any save (validation,
// permission, write, audit, one operation) and then to the new record's page, which offers the
// "Undo" of the creation. Relation and choice fields may be preset from the address
// (`?contact=<id>`, e.g. "New deal" on a contact's Deals tab); the server validates them again on
// save like any input. Without the right to create, the permission-denied state.
import { ChevronLeft } from "lucide-react";
import Link from "next/link";

import type { Actor } from "@/core/db";
import type { Engine } from "@/core/engine";

import type { ViewContext } from "../format";
import type { SearchParamsRecord } from "../list/list-view";
import { PermissionDenied } from "../states";

import { buildFormData } from "./form-data";
import { initialValue } from "./initial-value";
import { FormView, type SaveAction, type SearchRelationAction } from "./form-view";
import type { ApplyUndoAction, PreviewUndoAction } from "./undo-dialog";

export interface CreateViewProps {
  readonly engine: Engine;
  readonly actor: Actor;
  readonly subject: string;
  /** Path of the model's list page; the new record's page is `<basePath>/<id>`. */
  readonly basePath: string;
  readonly context: ViewContext;
  readonly save: SaveAction;
  readonly searchRelation?: SearchRelationAction;
  readonly previewUndo: PreviewUndoAction;
  readonly applyUndo: ApplyUndoAction;
  /** The page's query: presets for relation and choice fields, by field key. */
  readonly searchParams?: SearchParamsRecord;
}

const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** Where a create page may return to (`?back=`): a path of this app, optionally with its tab. */
const backPattern = /^\/[A-Za-z0-9_-][A-Za-z0-9/_-]*(\?tab=[A-Za-z0-9_-]+)?$/;

export async function CreateView(props: CreateViewProps) {
  const { engine, actor, subject, basePath, context } = props;
  const { t } = context;
  const schema = await engine.resolver.getModelSchema(subject, actor);
  const singular = context.label(schema.label.singular);
  const title = schema.label.create
    ? context.label(schema.label.create)
    : t("views.create.title", { model: singular });
  const back = (
    <Link
      href={basePath}
      className="inline-flex items-center gap-1 self-start rounded-sm text-sm text-muted-foreground hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
    >
      <ChevronLeft aria-hidden="true" className="size-4" />
      {context.label(schema.label.plural)}
    </Link>
  );

  if (!schema.access.create) {
    return (
      <section className="flex flex-col gap-4">
        {back}
        <h1 className="sr-only">{title}</h1>
        <PermissionDenied title={t("views.denied.title")} text={t("views.denied.text")} />
      </section>
    );
  }

  const relationOptions = await engine.data.relationOptions(actor, subject);
  // Presets: a relation to a record the field offers, a choice among its options.
  const values: Record<string, unknown> = {};
  for (const field of schema.fields) {
    const raw = props.searchParams?.[field.key];
    if (!field.writable || typeof raw !== "string") continue;
    if (field.type === "relation" && uuidPattern.test(raw)) {
      if (relationOptions.get(field.key)?.some((option) => option.value === raw)) {
        values[field.key] = raw;
      }
    } else if (field.type === "choice" && field.options.some((option) => option.value === raw)) {
      values[field.key] = raw;
    }
  }
  // A preset narrowed field fills the field it is narrowed by: "New" on a deal's activities starts
  // with the deal and its contact, not with every customer to choose from (round 2, C top1).
  for (const field of schema.fields) {
    const chosen = values[field.key];
    if (field.type !== "relation" || !field.narrowBy || typeof chosen !== "string") continue;
    const sibling = field.narrowBy.field;
    if (sibling in values) continue;
    const group = relationOptions.get(field.key)?.find((option) => option.value === chosen)?.group;
    if (group && relationOptions.get(sibling)?.some((option) => option.value === group)) {
      values[sibling] = group;
    }
  }
  // What a new record starts with (`initial` of the definition), where the address set nothing.
  for (const field of schema.fields) {
    if (!field.writable || field.initial === undefined || field.key in values) continue;
    const initial = initialValue(field, relationOptions.get(field.key) ?? [], actor.userId);
    if (initial !== undefined) values[field.key] = initial;
  }
  const { fields, displays, sections } = buildFormData(schema, { values }, context, {
    relationOptions,
  });

  return (
    <section aria-labelledby="record-title" className="flex min-w-0 flex-col gap-4">
      {back}
      <h1 id="record-title" className="text-xl font-semibold tracking-[-0.01em] md:text-2xl">
        {title}
      </h1>
      <FormView
        subject={subject}
        recordId=""
        createdBasePath={basePath}
        {...(typeof props.searchParams?.back === "string" &&
        backPattern.test(props.searchParams.back)
          ? { returnTo: props.searchParams.back }
          : {})}
        sections={sections}
        fields={fields}
        values={values}
        displays={displays}
        context={{ locale: context.locale, timeZone: context.timeZone }}
        canEdit
        save={props.save}
        {...(props.searchRelation ? { searchRelation: props.searchRelation } : {})}
        previewUndo={props.previewUndo}
        applyUndo={props.applyUndo}
      />
    </section>
  );
}
