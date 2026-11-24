// The wired engine (DIRECTRICES 1.6, 1.9, 10.9): one model registry, one schema resolver, one
// data service, and one record service and change-set engine built from the generated adapters
// of every enabled model, all sharing the module registry's hooks (events reach module handlers
// and the Postgres outbox in the write transaction). The app creates one instance per server
// process from the module list (app/_engine); tests create their own.
import "server-only";

import type { Actor } from "../db";
import { createChangeEngine, type ChangeEngine } from "../changes";
import { createDataService, type DataService } from "../data/service";
import { createModelAdapter } from "../models/adapter";
import { coreModels } from "../models/core";
import { createModelRegistry, type ModelRegistry } from "../models/registry";
import {
  createSchemaResolver,
  emptyCustomFieldSource,
  type CustomFieldSource,
  type SchemaResolver,
} from "../models/resolver";
import { parseModelSubject } from "../models/subject";
import type { ModelDefinition } from "../models/types";
import {
  createModuleRegistry,
  type ModuleManifest,
  type ModuleRegistry,
  type ModuleStateStore,
} from "../modules";
import { createPostgresModuleStateStore } from "@/core/modules/postgres-state";
import { can, createPermissionChecker } from "../permissions/can";
import type { EventOutbox } from "../hooks";
import {
  createAdapterRegistry,
  createPostgresOutbox,
  createRecordService,
  type AdapterSource,
  type RecordService,
} from "../records";

export interface Engine {
  readonly modules: ModuleRegistry<Actor>;
  readonly models: ModelRegistry;
  readonly resolver: SchemaResolver;
  readonly adapters: AdapterSource;
  readonly data: DataService;
  readonly records: RecordService;
  readonly changes: ChangeEngine;
}

export interface EngineOptions {
  /** Custom field definitions (2.5 plugs the metadata table in). Default: none. */
  readonly customFields?: CustomFieldSource;
  /** Default: the Postgres module state (app.core_module_state). */
  readonly moduleState?: ModuleStateStore<Actor>;
  /** Default: the Postgres event outbox. */
  readonly outbox?: EventOutbox;
  /** Extra models (tests: fixture models outside any module). */
  readonly extraModels?: readonly ModelDefinition[];
  /** Records per change-set batch (tests only). */
  readonly batchSize?: number;
}

const actorOf = (actor: Actor) => actor;

export async function createEngine(
  manifests: readonly ModuleManifest[],
  options: EngineOptions = {},
): Promise<Engine> {
  const modules = await createModuleRegistry<Actor>(
    manifests,
    options.moduleState ?? createPostgresModuleStateStore<Actor>({ actorOf }),
    {
      permissions: createPermissionChecker(actorOf),
      outbox: options.outbox ?? createPostgresOutbox(),
    },
  );
  const models = createModelRegistry([
    ...coreModels,
    ...manifests.flatMap((manifest) => manifest.models ?? []),
    ...(options.extraModels ?? []),
  ]);

  // A model of a disabled module is not there at all (1.7): no schema, no reads, no writes.
  const moduleIds = new Set(manifests.map((manifest) => manifest.id));
  const isAvailable = (subject: string) => {
    const owner = parseModelSubject(subject).module;
    return !moduleIds.has(owner) || modules.isEnabled(owner);
  };

  const all = createAdapterRegistry(
    models
      .all()
      .map((definition) =>
        createModelAdapter(definition, { fields: models.builtinFields(definition.subject) }),
      ),
  );
  const adapters: AdapterSource = {
    get: (subject) => (models.get(subject) && isAvailable(subject) ? all.get(subject) : undefined),
  };
  const resolver = createSchemaResolver({
    models,
    customFields: options.customFields ?? emptyCustomFieldSource,
    can,
    isAvailable,
  });

  return {
    modules,
    models,
    resolver,
    adapters,
    data: createDataService({ models, resolver }),
    records: createRecordService({ adapters, hooks: modules.hooks }),
    changes: createChangeEngine({
      adapters,
      hooks: modules.hooks,
      ...(options.batchSize ? { batchSize: options.batchSize } : {}),
    }),
  };
}
