// Module manifest types (DIRECTRICES 1.2) and the module-scoped registration API.
import type { HookName, HookRegistrar, EventName, RestRouteDefinition } from "../hooks";
import type { ModelDefinition } from "../models/types";
import type { PermissionLevel } from "../permissions/types";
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
  /** Semantic version. */
  readonly version: string;
  /** Ids of the modules this one needs; they are registered and enabled first. */
  readonly dependencies?: readonly string[];
  /**
   * The models the module defines (`defineModel`), with subjects `<module id>.<model>`. Their
   * default role levels come from each definition's `permissions`.
   */
  readonly models?: readonly ModelDefinition[];
  /** Actions, filters and events the module hooks into. */
  readonly hooks?: readonly HookName[];
  /** UI slots the module fills. */
  readonly slots?: readonly SlotName[];
  /** Names of the MCP tools it adds through the `mcp.tools` filter. */
  readonly mcpTools?: readonly string[];
  /** REST routes it adds through the `rest.routes` filter. */
  readonly restRoutes?: readonly RestRouteDefinition[];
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
