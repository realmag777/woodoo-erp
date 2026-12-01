// Module manifest types (DIRECTRICES 1.2) and the module-scoped registration API.
import type {
  EmitContext,
  EventName,
  EventPayload,
  FilterArgs,
  FilterName,
  FilterValue,
  HookName,
  HookRegistrar,
  RestRouteDeclaration,
} from "../hooks";
import type { ModelDefinition } from "../models/types";
import type { Permission, PermissionLevel } from "../permissions/types";
import type { SlotName, SlotRegistrar } from "../slots";

/**
 * Module id → the type of its public API (DIRECTRICES 1.3). A module adds its entry by module
 * augmentation in its own `modules/<id>/api.ts`:
 *
 *   declare module "@/core/modules/types" {
 *     interface ModuleApiMap { contacts: ContactsApi }
 *   }
 */
// eslint-disable-next-line @typescript-eslint/no-empty-object-type -- filled by module augmentation
export interface ModuleApiMap {}

export type ModuleWithApi = keyof ModuleApiMap & string;

/**
 * A module's translations (DIRECTRICES 4.2): the contents of its `i18n/<locale>.json` per
 * language. The core loads them into next-intl under the module's id, so the key
 * `crm.menu.contacts` is `menu.contacts` in modules/crm/i18n/*.json.
 */
export type ModuleMessages = Readonly<Record<string, Readonly<Record<string, unknown>>>>;

/**
 * A page of its own a module adds besides its models' generic pages (e.g. a kanban), served by
 * the app's generic routes (no file under app/ per module) and known to proxy.ts, which answers a
 * real 404 while the module is disabled. Its component receives ModulePageProps
 * (core/views/module-page.ts) and loads on first use.
 */
export interface ModulePage {
  /** An on-site path of static segments: "/crm/pipeline", "/settings/crm-something". */
  readonly path: string;
  /** i18n key of the page title (the tab's title), in the module's catalog. */
  readonly title: string;
  /** Who may open it; anyone else gets the permission-denied state. */
  readonly permission?: Permission;
  readonly component: () => Promise<{ readonly default: unknown }>;
}

/** A value a command answers: plain JSON (e.g. a list of search results). */
export type CommandValue =
  | string
  | number
  | boolean
  | null
  | readonly CommandValue[]
  | { readonly [key: string]: CommandValue };

/**
 * What a module command answers the browser (core/modules/commands.ts): a localized message,
 * the operation it wrote (for the "Undo" toast), plain JSON values; or why it was refused, with
 * localized field errors by input name. Never SQL or stack traces.
 */
export type ModuleCommandResult =
  | {
      readonly status: "ok";
      readonly operationId?: string | null;
      /** False when the person may not undo the operation: no "Undo" is offered (set by the core). */
      readonly undoable?: boolean;
      readonly message?: string;
      readonly data?: Readonly<Record<string, CommandValue>>;
    }
  | {
      readonly status: "error";
      readonly message: string;
      readonly fieldErrors?: Readonly<Record<string, readonly string[]>>;
    };

/** What a command receives besides its (unvalidated) input. */
export interface ModuleCommandProps<Engine = unknown, Actor = unknown, Context = unknown> {
  readonly engine: Engine;
  readonly actor: Actor;
  /** The request's view context (core/views/format): translations, formatters. */
  readonly context: Context;
}

/**
 * A server-side command of a module (e.g. a stock adjustment): its own pages and slot entries
 * call it through the app's one generic server action (`RecordActions.command`), which signs the
 * person in, refuses cross-origin requests and disabled modules, then runs it as that person. The
 * command validates its input (Zod) and checks permissions itself; its writes go through the
 * record service (`engine.records.operation`).
 */
export interface ModuleCommand {
  run(props: ModuleCommandProps, input: unknown): Promise<ModuleCommandResult>;
}

/** A rendered document: its bytes, its type and the name it is downloaded as. */
export interface RenderedDocument {
  readonly filename: string;
  readonly contentType: "application/pdf";
  readonly bytes: Uint8Array;
}

/**
 * A document of a module (manifest `documents`, e.g. an order's PDF): renders one record for the
 * signed-in person, reading it as them (read permission first, then RLS); null when they may not
 * read it or it does not exist — the route answers the same 404 for both (IDOR, 14.1).
 */
export interface ModuleDocument {
  render(props: ModuleCommandProps, recordId: string): Promise<RenderedDocument | null>;
}

/** Default permissions a module brings (synced into the role permissions table in 2.2). */
export interface ModulePermissions {
  /** Capability names this module adds, besides its models. */
  readonly capabilities?: readonly string[];
  /**
   * Capabilities of this module that access keys (MCP, REST) may carry. Others stay with
   * people; keep admin-like capabilities out of this list (DIRECTRICES 2.6).
   */
  readonly keyAllowed?: readonly string[];
  /**
   * Default per role for the module's capabilities ("none" or "write"):
   * `{ sales: { contacts_import: "write" } }`. Model levels belong in each model definition.
   */
  readonly defaults?: Readonly<Record<string, Readonly<Record<string, PermissionLevel>>>>;
}

/**
 * What `register` receives: registration tagged with the module's id. Registration calls
 * work only while `register` runs; `getModuleApi` stays usable in callbacks.
 */
export interface ModuleContext extends HookRegistrar, SlotRegistrar {
  readonly moduleId: string;
  /**
   * Emits one of the module's own events (`<module id>.…`, declared in `hooks`): its handlers
   * run, then the outbox records it — in the write's transaction when `context` is the write
   * context a `record.<subject>.saved` handler received. Usable after `register`.
   */
  emit<N extends EventName>(
    event: N,
    payload: EventPayload<N>,
    context?: EmitContext,
  ): Promise<void>;
  /**
   * Applies one of the module's own filters (`<module id>.…`, declared in `hooks`): the
   * extension points it offers other modules (e.g. `sales.order.locked_reason`). Usable after
   * `register`.
   */
  applyFilters<N extends FilterName>(
    name: N,
    value: FilterValue<N>,
    ...args: FilterArgs<N>
  ): Promise<FilterValue<N>>;
  /** The public API of a module this module depends on. */
  getModuleApi<Id extends ModuleWithApi>(id: Id): ModuleApiMap[Id];
}

/**
 * A module manifest. Lists default to empty. Registration in `register` is checked against
 * the declarations: a hook or slot the manifest does not list is rejected.
 */
export interface ModuleManifest {
  /** ^[a-z][a-z0-9_]*$, unique; "core" is reserved. */
  readonly id: string;
  /** i18n key of the module's display name. */
  readonly name: string;
  /** The module's catalogs by language (`import es from "./i18n/es.json"`). */
  readonly messages?: ModuleMessages;
  /** Semantic version. */
  readonly version: string;
  /** Ids of the modules this one needs; they are registered and enabled first. */
  readonly dependencies?: readonly string[];
  /**
   * The models the module defines (`defineModel`), with subjects `<module id>.<model>`. Their
   * default role levels come from each definition's `permissions`.
   */
  readonly models?: readonly ModelDefinition[];
  /** Pages of its own (see ModulePage); its models' list, record and new pages need none. */
  readonly pages?: readonly ModulePage[];
  /**
   * Server-side commands by name (^[a-z][a-zA-Z0-9]{0,39}$), loaded on first use: what its pages
   * and slot entries run through `RecordActions.command` (see ModuleCommand).
   */
  readonly commands?: Readonly<Record<string, () => Promise<{ readonly default: ModuleCommand }>>>;
  /**
   * Documents the module renders (a PDF of a record) by name (^[a-z][a-zA-Z0-9]{0,39}$), loaded
   * on first use and served to signed-in people at `/api/documents/<module>/<name>/<record id>`
   * (core/modules/documents.ts; see ModuleDocument).
   */
  readonly documents?: Readonly<
    Record<string, () => Promise<{ readonly default: ModuleDocument }>>
  >;
  /** Actions, filters and events the module hooks into. */
  readonly hooks?: readonly HookName[];
  /** UI slots the module fills. */
  readonly slots?: readonly SlotName[];
  /** Names of the MCP tools it adds through the `mcp.tools` filter. */
  readonly mcpTools?: readonly string[];
  /** REST routes it adds through the `rest.routes` filter (core/rest/module-routes.ts). */
  readonly restRoutes?: readonly RestRouteDeclaration[];
  /** Domain events it emits that integrations may subscribe to (webhooks). */
  readonly webhookEvents?: readonly EventName[];
  readonly permissions?: ModulePermissions;
  /** Public API: an object of functions other modules may call. */
  readonly api?: object;
  readonly register?: (ctx: ModuleContext) => void | Promise<void>;
}

// A module listed in ModuleApiMap must provide that API; any other module provides none.
type ApiField<Id extends string> = Id extends ModuleWithApi
  ? { readonly api: ModuleApiMap[Id] }
  : { readonly api?: undefined };

export type ModuleDefinition<Id extends string> = Omit<ModuleManifest, "id" | "api"> & {
  readonly id: Id;
} & ApiField<Id>;
