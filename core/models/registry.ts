// The model registry: every model of the core and of the modules, validated once when built
// (DIRECTRICES 1.2, 1.6). Relations must point at a registered model; subjects are unique.
import type { ResolvedField } from "../fields/types";

import { isModelSubject } from "./subject";
import type { ModelDefinition, ModelFieldDef } from "./types";
import { ModelDefinitionError, validateModelDefinition } from "./validate";

export interface ModelRegistry {
  all(): readonly ModelDefinition[];
  get(subject: string): ModelDefinition | undefined;
  /** The definition of `subject`; throws when it is not a registered model. */
  require(subject: string): ModelDefinition;
  /** Built-in fields of `subject`, resolved (storage, write flag), in definition order. */
  builtinFields(subject: string): readonly ResolvedField[];
}

export const DEFAULT_PAGE_SIZES = [25, 50, 100] as const;
export const MAX_PAGE_SIZE = 200;

export function idColumnOf(definition: ModelDefinition): string {
  return definition.idColumn ?? "id";
}

export function pageSizesOf(definition: ModelDefinition): readonly number[] {
  return definition.list.pageSizes ?? DEFAULT_PAGE_SIZES;
}

export function canCreate(definition: ModelDefinition): boolean {
  return definition.operations?.create ?? true;
}

export function canDelete(definition: ModelDefinition): boolean {
  return definition.operations?.delete ?? definition.softDelete;
}

/** A built-in field with its storage: a column (default: its key) or a read-only expression. */
export function resolveBuiltinField(key: string, def: ModelFieldDef): ResolvedField {
  const storage = def.expression
    ? ({ kind: "expression", sql: def.expression } as const)
    : ({ kind: "column", column: def.column ?? key } as const);
  return {
    ...def,
    key,
    storage,
    custom: false,
    writable: !def.readOnly && storage.kind === "column",
  } as ResolvedField;
}

export function createModelRegistry(definitions: readonly ModelDefinition[]): ModelRegistry {
  const bySubject = new Map<string, ModelDefinition>();
  for (const candidate of definitions) {
    const definition = validateModelDefinition(candidate);
    if (bySubject.has(definition.subject)) {
      throw new ModelDefinitionError(definition.subject, ["subject: registered twice"]);
    }
    bySubject.set(definition.subject, definition);
  }
  for (const definition of bySubject.values()) {
    for (const [key, field] of Object.entries(definition.fields)) {
      if (field.type === "relation" && !bySubject.has(field.target)) {
        throw new ModelDefinitionError(definition.subject, [
          `fields.${key}: relation to unknown model "${field.target}"`,
        ]);
      }
    }
  }

  const resolved = new Map<string, readonly ResolvedField[]>(
    [...bySubject].map(([subject, definition]) => [
      subject,
      Object.entries(definition.fields).map(([key, def]) => resolveBuiltinField(key, def)),
    ]),
  );

  const require = (subject: string): ModelDefinition => {
    const definition = isModelSubject(subject) ? bySubject.get(subject) : undefined;
    if (!definition) throw new ModelDefinitionError(subject, ["not a registered model"]);
    return definition;
  };

  return {
    all: () => [...bySubject.values()],
    get: (subject) => bySubject.get(subject),
    require,
    builtinFields: (subject) => {
      require(subject);
      return resolved.get(subject) ?? [];
    },
  };
}
