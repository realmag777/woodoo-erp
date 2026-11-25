// What a module's own page (manifest `pages`, core/modules/types.ts ModulePage) receives from the
// app's generic routes: the engine, the signed-in actor, the request's view context and the query.
// The route has already checked that the module is enabled and the page's permission.
import type { Actor } from "../db";
import type { Engine } from "../engine";

import type { ViewContext } from "./format";
import type { SearchParamsRecord } from "./list/list-view";

export interface ModulePageProps {
  readonly engine: Engine;
  readonly actor: Actor;
  readonly context: ViewContext;
  readonly searchParams: SearchParamsRecord;
}
