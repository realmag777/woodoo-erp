// The core's own models (DIRECTRICES 1.2: "the core contributes its own"). Modules list theirs in
// their manifests; the model registry of the app is both (core/engine).
import type { ModelDefinition } from "./types";
import { userModel } from "./user";

export const coreModels: readonly ModelDefinition[] = [userModel];
