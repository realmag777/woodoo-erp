// The core's own models (DIRECTRICES 1.2: "the core contributes its own"). Modules list theirs in
// their manifests; the model registry of the app is both (core/engine).
import { moduleStateModel } from "@/core/modules/state-model";
import { rolePermissionModel } from "../permissions/model";
import { settingsModel } from "../settings/model";

import type { ModelDefinition } from "./types";
import { userModel } from "./user";

export const coreModels: readonly ModelDefinition[] = [
  userModel,
  settingsModel,
  moduleStateModel,
  rolePermissionModel,
];
