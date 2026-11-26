// Typed module registry errors. Messages are i18n keys in messages/*.json (DIRECTRICES 4.1).
import { CoreError, type ErrorParams } from "../errors";

export const moduleErrorMessageKeys = {
  module_manifest_invalid: "errors.modules.manifestInvalid",
  module_duplicate_id: "errors.modules.duplicateId",
  module_conflict: "errors.modules.conflict",
  module_path_reserved: "errors.modules.pathReserved",
  module_dependency_missing: "errors.modules.dependencyMissing",
  module_dependency_cycle: "errors.modules.dependencyCycle",
  module_dependency_disabled: "errors.modules.dependencyDisabled",
  module_has_enabled_dependents: "errors.modules.hasEnabledDependents",
  module_not_found: "errors.modules.notFound",
  module_disabled: "errors.modules.disabled",
  module_api_missing: "errors.modules.apiMissing",
  module_not_a_dependency: "errors.modules.notADependency",
  module_undeclared_hook: "errors.modules.undeclaredHook",
  module_undeclared_slot: "errors.modules.undeclaredSlot",
  module_context_closed: "errors.modules.contextClosed",
  module_register_failed: "errors.modules.registerFailed",
} as const;

export type ModuleErrorCode = keyof typeof moduleErrorMessageKeys;

export class ModuleError extends CoreError<ModuleErrorCode> {
  constructor(code: ModuleErrorCode, params: ErrorParams, options?: ErrorOptions) {
    super(code, moduleErrorMessageKeys[code], params, options);
  }
}
