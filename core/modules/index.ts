// Module system (DIRECTRICES 1.2, 1.3, 1.7, 1.8).
export { defineModule } from "./define";
export { ModuleError, moduleErrorMessageKeys, type ModuleErrorCode } from "./errors";
export {
  createModuleRegistry,
  type ModuleInfo,
  type ModuleRegistry,
  type ModuleRegistryOptions,
} from "./registry";
export {
  createMemoryModuleStateStore,
  type ModuleStateChange,
  type ModuleStateStore,
} from "./state";
export type {
  CommandValue,
  ModuleApiMap,
  ModuleCommand,
  ModuleCommandProps,
  ModuleCommandResult,
  ModuleContext,
  ModuleDefinition,
  ModuleManifest,
  ModulePage,
  ModulePermissions,
  ModuleWithApi,
} from "./types";
