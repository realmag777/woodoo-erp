// The pages of the modules (DIRECTRICES 1.7, 1.8), served by the app's generic routes
// (app/(app)/[module]/[...path] and app/(app)/settings/[...path]) — no file under app/ per module: for
// every model with a record page its list, a record and a new record, rendered by the core's
// generic views with this app's server actions, and the pages a module declares in its manifest
// (`pages`). The path is resolved by core/modules/routes.ts, the same answer proxy.ts gives: an
// unknown path and every path of a disabled module have already had a real 404 there; the
// not-found state here covers the moment between a module being turned off and the proxy's
// short cache noticing.
import "server-only";

import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";

import type * as React from "react";

import { requireUser } from "@/core/auth/session";
import type { Actor } from "@/core/db";
import { listInputFromSearchParams, searchParamsOf } from "@/core/data/query";
import type { Engine } from "@/core/engine";
import { resolveModuleSegments, type ModuleRoute } from "@/core/modules/routes";
import { can } from "@/core/permissions/can";
import type { ModulePageProps } from "@/core/views/module-page";
import { viewContext, type ViewContext } from "@/core/views/format";
import { ListView, type SearchParamsRecord } from "@/core/views/list/list-view";
import { CreateView } from "@/core/views/record/create-view";
import { RecordView } from "@/core/views/record/record-view";
import { PermissionDenied } from "@/core/views/states";

import { modules } from "@/modules";

import { getEngine } from "./engine";
import { applyBulkAction, gridRowsAction, previewBulkAction } from "./bulk-actions";
import { runModuleCommandAction } from "./command-actions";
import {
  applyUndoAction,
  deleteRecordAction,
  previewUndoAction,
  saveRecordAction,
  searchRelationAction,
  uploadRecordImageAction,
} from "./record-actions";
import {
  createNoteAction,
  deleteNoteAction,
  loadTimelineAction,
  searchMentionsAction,
  updateNoteAction,
} from "./timeline-actions";

// What a module's own page may call: the generic record save (a partial form names its fields),
// the undo preview and apply, the delete, and the module's own commands.
const recordActions = {
  save: saveRecordAction,
  previewUndo: previewUndoAction,
  applyUndo: applyUndoAction,
  remove: deleteRecordAction,
  command: runModuleCommandAction,
  bulk: { rows: gridRowsAction, preview: previewBulkAction, apply: applyBulkAction },
};

const timelineActions = {
  load: loadTimelineAction,
  searchMentions: searchMentionsAction,
  createNote: createNoteAction,
  updateNote: updateNoteAction,
  deleteNote: deleteNoteAction,
};

interface PageContext {
  readonly actor: Actor;
  readonly engine: Engine;
  readonly context: ViewContext;
}

/** Signed in, and the path a page of an enabled module; else the not-found state. */
async function open(segments: readonly string[]): Promise<PageContext & { route: ModuleRoute }> {
  const route = resolveModuleSegments(modules, segments);
  const [{ actor }, engine, context] = await Promise.all([
    requireUser(),
    getEngine(),
    viewContext(),
  ]);
  if (!route || !engine.modules.isEnabled(route.module)) notFound();
  return { actor, engine, context, route };
}

function Denied({ context }: { context: ViewContext }) {
  return (
    <section className="flex flex-col gap-4">
      <PermissionDenied
        title={context.t("views.denied.title")}
        text={context.t("views.denied.text")}
      />
    </section>
  );
}

const firstValue = (value: string | string[] | undefined) =>
  typeof value === "string" ? value : undefined;

/** The list's query string carried by a record URL (`?list=`), rebuilt from list params only. */
function listQueryOf(raw: string | string[] | undefined): string | undefined {
  if (typeof raw !== "string" || raw.length > 2000) return undefined;
  const input = listInputFromSearchParams(new URLSearchParams(raw));
  const query = searchParamsOf({
    q: input.q,
    filters: (input.filters ?? []).map((f) => ({
      field: f.field,
      operator: f.operator,
      raw: f.values,
    })),
    sort: input.sort ?? null,
    page: input.page,
    pageSize: input.pageSize,
  }).toString();
  return query || undefined;
}

interface RouteProps {
  readonly segments: readonly string[];
  readonly searchParams: Promise<SearchParamsRecord>;
}

/** The page of a module path: a model's list, record or new record, or a module's own page. */
export async function ModuleRoutePage({ segments, searchParams }: RouteProps) {
  const [{ actor, engine, context, route }, query] = await Promise.all([
    open(segments),
    searchParams,
  ]);
  if (route.kind === "page") {
    const { permission } = route.page;
    if (permission && !(await can(actor, permission.subject, permission.level))) {
      return <Denied context={context} />;
    }
    const Page = (await route.page.component()).default as React.ComponentType<ModulePageProps>;
    return (
      <Page
        engine={engine}
        actor={actor}
        context={context}
        searchParams={query}
        actions={recordActions}
      />
    );
  }
  const subject = route.model.subject;
  const basePath = route.model.recordPath as string;
  if (route.kind === "list") {
    return (
      <ListView
        engine={engine}
        actor={actor}
        subject={subject}
        searchParams={query}
        basePath={basePath}
        exportPath={`/api/models/${subject}/export`}
        context={context}
        createHref={`${basePath}/new`}
        undo={{ previewUndo: previewUndoAction, applyUndo: applyUndoAction }}
      />
    );
  }
  if (route.kind === "create") {
    return (
      <CreateView
        engine={engine}
        actor={actor}
        subject={subject}
        basePath={basePath}
        context={context}
        save={saveRecordAction}
        searchRelation={searchRelationAction}
        previewUndo={previewUndoAction}
        applyUndo={applyUndoAction}
        searchParams={query}
      />
    );
  }
  return (
    <RecordView
      engine={engine}
      actor={actor}
      subject={subject}
      id={route.id}
      basePath={basePath}
      listQuery={listQueryOf(query.list)}
      context={context}
      save={saveRecordAction}
      searchRelation={searchRelationAction}
      previewUndo={previewUndoAction}
      applyUndo={applyUndoAction}
      timeline={timelineActions}
      tab={firstValue(query.tab)}
      created={firstValue(query.created)}
      remove={deleteRecordAction}
      command={runModuleCommandAction}
      uploadImage={uploadRecordImageAction}
    />
  );
}

/** The tab's title: the model's plural (list), singular (record), "New record: …", the page's. */
export async function moduleRouteMetadata(segments: readonly string[]): Promise<Metadata> {
  const route = resolveModuleSegments(modules, segments);
  if (!route) return {};
  const t = await getTranslations();
  const label = (key: string) => t(key as never);
  switch (route.kind) {
    case "page":
      return { title: label(route.page.title) };
    case "list":
      return { title: label(route.model.label.plural) };
    case "record":
      return { title: label(route.model.label.singular) };
    case "create":
      return {
        title: t(
          "views.create.title" as never,
          {
            model: label(route.model.label.singular),
          } as never,
        ),
      };
  }
}
