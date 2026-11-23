import type { ModuleDefinition, ModuleManifest } from "./types";

/**
 * Declares a module (DIRECTRICES 1.2) with its manifest checked by TypeScript. Field values
 * are validated again with Zod when the registry is built.
 */
export function defineModule<const Id extends string>(
  definition: ModuleDefinition<Id>,
): ModuleManifest & { readonly id: Id } {
  return definition;
}
