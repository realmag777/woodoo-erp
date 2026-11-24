import type { ModelDefinition } from "./types";

/**
 * Declares a model (DIRECTRICES 1.6) with its shape checked by TypeScript. Names and references
 * are validated again with Zod when the model registry is built (createModelRegistry).
 */
export function defineModel<const D extends ModelDefinition>(definition: D): D {
  return definition;
}
