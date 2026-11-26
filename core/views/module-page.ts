// What a module's own page (manifest `pages`, core/modules/types.ts ModulePage) receives from the
// app's generic routes: the engine, the signed-in actor, the request's view context and the query.
// The route has already checked that the module is enabled and the page's permission.
import type { Actor } from "../db";
import type { Engine } from "../engine";
import type { ModuleCommandResult } from "@/core/modules/types";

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
}

/**
 * What an entry of the slot `record.<subject>.actions` receives (a button in the header): the
 * record and the page's actions — `remove` and `command` when the page offers them.
 */
export interface RecordSlotProps {
  readonly subject: string;
  readonly recordId: string;
  readonly actions: Pick<RecordActions, "save" | "previewUndo" | "applyUndo"> &
    Partial<Pick<RecordActions, "remove" | "command">>;
}

export interface ModulePageProps {
  readonly engine: Engine;
  readonly actor: Actor;
  readonly context: ViewContext;
  readonly searchParams: SearchParamsRecord;
  readonly actions: RecordActions;
}
