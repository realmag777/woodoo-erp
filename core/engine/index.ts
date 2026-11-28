// The wired engine (DIRECTRICES 1.6, 1.9, 10.9): one model registry, one schema resolver, one
// data service, and one record service and change-set engine built from the generated adapters
// of every enabled model (plus the adapter of custom field definitions), all sharing the module
// registry's hooks (events reach module handlers and the Postgres outbox in the write
// transaction), and the custom field service on top. Custom fields come from app.core_custom_fields
// (core/custom-fields) into the resolver and into every generated adapter's validation (11.2,
// 11.3). The app creates one instance per server process from the module list (app/_engine);
// tests create their own.
import "server-only";

import { createAuditService, type AuditService } from "../audit/service";
import { withActor, type Actor } from "../db";
import { loadOptionSource } from "../fields/option-sources";
import { createChangeEngine, type ChangeEngine } from "../changes";
import { createDataService, type DataService } from "../data/service";
import {
  createCustomFieldAdapter,
  createCustomFieldService,
  createPostgresCustomFieldSource,
  CUSTOM_FIELD_SUBJECT,
  type CustomFieldService,
} from "../custom-fields";
import { defaultTimeZone } from "../i18n/config";
import { createModelAdapter } from "../models/adapter";
import { coreModels } from "../models/core";
import { createModelRegistry, type ModelRegistry } from "../models/registry";
import {
  createSchemaResolver,
  resolveCustomField,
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
import { createModuleUndoEffects } from "@/core/modules/effects";
import { createPostgresModuleStateStore } from "@/core/modules/postgres-state";
import { writeModuleState } from "@/core/modules/state-writer";
import { registerCorePaletteCommands } from "../palette/commands";
import { registerCoreSettingsSections } from "../settings/sections";
import { registerCoreMenu } from "../shell/menu";
import { registerCoreWidgets } from "../shell/widgets";
import { userUndoEffects } from "../users/effects";
import { createNoteAdapter } from "../timeline/notes-adapter";
import { createNotificationService, type NotificationService } from "../timeline/notifications";
import { createTimelineService, type TimelineService } from "../timeline/service";
import { NOTE_SUBJECT } from "../timeline/types";
import { can, createPermissionChecker } from "../permissions/can";
import type { EventOutbox } from "../hooks";
import {
  createAdapterRegistry,
  createPostgresOutbox,
  createRecordService,
  type AdapterSource,
  type RecordService,
} from "../records";
import { registerConstraintMessages } from "../records/db-errors";

export interface Engine {
  readonly modules: ModuleRegistry<Actor>;
  readonly models: ModelRegistry;
  readonly resolver: SchemaResolver;
  readonly adapters: AdapterSource;
  readonly data: DataService;
  readonly records: RecordService;
  readonly changes: ChangeEngine;
  readonly customFields: CustomFieldService;
  /** The audit log page: list, entry, CSV (the `audit` capability). */
  readonly audit: AuditService;
  /** Record timelines and notes (DIRECTRICES 12). */
  readonly timeline: TimelineService;
  /** The notifications bell (mentions). */
  readonly notifications: NotificationService;
  /** False for a model of a disabled module (1.7). */
  isAvailable(subject: string): boolean;
}

export interface EngineOptions {
  /** Custom field definitions. Default: app.core_custom_fields, read as the actor. */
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
  // Module states are written through the record service (one operation per toggle, audited,
  // undoable), which is built from the registry's hooks below: bound once it exists.
  const bound: { records?: RecordService } = {};
  const stateStore =
    options.moduleState ??
    createPostgresModuleStateStore<Actor>({
      actorOf,
      write: (actor, moduleId, enabled) => {
        if (!bound.records) throw new Error("the record service is not ready");
        return writeModuleState(bound.records, actor, moduleId, enabled);
      },
    });
  const modules = await createModuleRegistry<Actor>(manifests, stateStore, {
    permissions: createPermissionChecker(actorOf),
    outbox: options.outbox ?? createPostgresOutbox(),
  });
  // The core's own Settings sections (the slot settings.sections, docs/design.md 11.8).
  registerCoreSettingsSections(modules.slots);
  // The core's app menu items (Panel, Settings) and palette commands (docs/design.md 11.1).
  registerCoreMenu(modules.slots);
  // The core's dashboard widget (Recent operations, for the readers of the audit log).
  registerCoreWidgets(modules.slots);
  registerCorePaletteCommands(modules.hooks);
  // What undo previews say (and refuse) besides values: module rules, user deactivation.
  modules.hooks.addFilter("changes.preview.side_effects", createModuleUndoEffects(modules));
  modules.hooks.addFilter("changes.preview.side_effects", userUndoEffects);
  // A module state written by any path (a toggle, its undo) is read fresh on the next refresh.
  modules.hooks.on("record.core.module_state.saved", () => stateStore.invalidate?.());
  const models = createModelRegistry([
    ...coreModels,
    ...manifests.flatMap((manifest) => manifest.models ?? []),
    ...(options.extraModels ?? []),
  ]);
  // The models' named database refusals (a module's guards), so every write path explains them.
  for (const definition of models.all()) {
    registerConstraintMessages(definition.constraintMessages ?? {});
  }

  // A model of a disabled module is not there at all (1.7): no schema, no reads, no writes.
  const moduleIds = new Set(manifests.map((manifest) => manifest.id));
  const isAvailable = (subject: string) => {
    const owner = parseModelSubject(subject).module;
    return !moduleIds.has(owner) || modules.isEnabled(owner);
  };

  const customFields = options.customFields ?? createPostgresCustomFieldSource();
  const all = createAdapterRegistry([
    ...models.all().map((definition) =>
      createModelAdapter(definition, {
        fields: models.builtinFields(definition.subject),
        // Options of choice fields from a source (tax rates), read in the write's transaction.
        optionSource: loadOptionSource,
        // The same definitions the resolver shows, read in the write's own transaction.
        customFields: async (tx) =>
          (customFields.fieldsIn ? await customFields.fieldsIn(tx, definition.subject) : []).map(
            resolveCustomField,
          ),
      }),
    ),
    createNoteAdapter(),
    createCustomFieldAdapter({
      builtinKeys: (subject) =>
        models.get(subject)
          ? new Set(models.builtinFields(subject).map((field) => field.key))
          : undefined,
    }),
  ]);
  const adapters: AdapterSource = {
    get: (subject) =>
      subject === CUSTOM_FIELD_SUBJECT ||
      subject === NOTE_SUBJECT ||
      (models.get(subject) && isAvailable(subject))
        ? all.get(subject)
        : undefined,
  };
  const resolver = createSchemaResolver({
    models,
    customFields,
    can,
    isAvailable,
    options: (actor, source) => withActor(actor, (tx) => loadOptionSource(tx, source)),
  });
  const engineChanges = createChangeEngine({
    adapters,
    hooks: modules.hooks,
    ...(options.batchSize ? { batchSize: options.batchSize } : {}),
  });
  const changes: ChangeEngine = {
    ...engineChanges,
    async apply(actor, token, count) {
      const result = await engineChanges.apply(actor, token, count);
      // A definition changed (an undo included): cached schemas rebuild on their next use.
      if (result.written.some((item) => item.subject === CUSTOM_FIELD_SUBJECT)) {
        resolver.invalidate();
      }
      return result;
    },
  };

  const records = createRecordService({ adapters, hooks: modules.hooks });
  bound.records = records;

  const data = createDataService({ models, resolver });

  return {
    modules,
    models,
    resolver,
    adapters,
    data,
    records,
    changes,
    customFields: createCustomFieldService({ models, adapters, changes }),
    audit: createAuditService({ models, timeZone: defaultTimeZone }),
    timeline: createTimelineService({ models, records, hooks: modules.hooks, isAvailable }),
    notifications: createNotificationService({ models, data, isAvailable }),
    isAvailable,
  };
}
