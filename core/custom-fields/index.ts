// Custom fields without code (DIRECTRICES 11): definitions in metadata, values in `custom`.
export { createCustomFieldAdapter } from "./adapter";
export { toFieldDef, validateDefinition } from "./definition";
export { CustomFieldError, customFieldErrorMessageKeys, type CustomFieldErrorCode } from "./errors";
export {
  createCustomFieldService,
  type CustomFieldInput,
  type CustomFieldPatch,
  type CustomFieldPreview,
  type CustomFieldService,
  type ManagedModel,
} from "./service";
export { activeFieldsIn, createPostgresCustomFieldSource } from "./source";
export * from "./types";
