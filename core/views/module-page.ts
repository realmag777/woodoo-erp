// What a module's own page (manifest `pages`, core/modules/types.ts ModulePage) receives from the
// app's generic routes: the engine, the signed-in actor, the request's view context and the query.
// The route has already checked that the module is enabled and the page's permission.
import type { Actor } from "../db";
import type { RecordRow } from "../data/service";
import type { Engine } from "../engine";
import type { ModuleCommandResult } from "@/core/modules/types";

import type { BulkApplyView, BulkPreviewRequest, BulkPreviewView, GridPage } from "./bulk/types";

import type { ViewContext } from "./format";
import type { SearchParamsRecord } from "./list/list-view";
import type { DeleteAction } from "./record/delete-record";
import type { SaveAction } from "./record/form-view";
import type { ApplyUndoAction, PreviewUndoAction } from "./record/undo-dialog";

/** The app's server action that runs a module's command (core/modules/commands.ts). */
export type CommandAction = (request: {
  module: string;
  command: string;
  input: unknown;
}) => Promise<ModuleCommandResult>;

/** The app's server actions of the bulk editor (core/views/bulk/service.ts). */
export interface BulkActions {
  readonly rows: (input: {
    subject: string;
    query: string;
    offset: number;
  }) => Promise<GridPage | null>;
  readonly preview: (request: BulkPreviewRequest) => Promise<BulkPreviewView>;
  readonly apply: (input: {
    subject: string;
    token: string;
    count: number;
  }) => Promise<BulkApplyView>;
}

/**
 * The app's server actions a module page may call (the same the generic pages use): save one
 * record from form data (a partial form names its fields in `__fields`), undo preview and apply,
 * delete, and run one of the module's own commands (manifest `commands`). Entries of the slot
 * `record.<subject>.actions` receive them too (`RecordSlotProps`).
 */
export interface RecordActions {
  readonly save: SaveAction;
  readonly previewUndo: PreviewUndoAction;
  readonly applyUndo: ApplyUndoAction;
  readonly remove: DeleteAction;
  readonly command: CommandAction;
  /** The bulk editor's rows, preview and apply (a module's bulk editor page). */
  readonly bulk: BulkActions;
}

/**
 * What an entry of the slot `record.<subject>.actions` receives (a button in the header): the
 * record and the page's actions — `remove` and `command` when the page offers them.
 */
export interface RecordSlotProps {
  readonly subject: string;
  readonly recordId: string;
  readonly actions: Pick<RecordActions, "save" | "previewUndo" | "applyUndo"> &
    Partial<Pick<RecordActions, "remove" | "command" | "bulk">>;
}

/**
 * What an entry of the slot `list.<subject>.columns` receives (a server component): the header
 * (`header`) or one row (`record`), and the list's undo actions when the page offers them. The
 * desktop list shows it as a column; a record tab's related list after the row's values.
 */
export interface ListColumnSlotProps {
  readonly engine: Engine;
  readonly actor: Actor;
  readonly subject: string;
  readonly header?: boolean;
  readonly record?: RecordRow;
  readonly undo?: Pick<RecordActions, "previewUndo" | "applyUndo">;
}

export interface ModulePageProps {
  readonly engine: Engine;
  readonly actor: Actor;
  readonly context: ViewContext;
  readonly searchParams: SearchParamsRecord;
  readonly actions: RecordActions;
}
