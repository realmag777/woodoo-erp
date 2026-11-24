// Subjects: the name of a model or capability in permissions, audit, operations and events
// (DIRECTRICES 1.2, 2.6, 3.4). A model is `<module>.<model>` (`crm.contact`, `core.user`); a
// capability is a single part (`users`, `bulk`). MCP tool names and REST paths derive from the
// subject without dots (6.2): `crm_contact_list`, `crm/contacts`.

const part = "[a-z][a-z0-9_]*";

/** A subject: one part (capability or legacy model) or `<module>.<model>`. Max 64 characters. */
export const subjectPattern = new RegExp(`^${part}(?:\\.${part})?$`);

/** A model subject: always `<module>.<model>`. */
export const modelSubjectPattern = new RegExp(`^${part}\\.${part}$`);

export const SUBJECT_MAX_LENGTH = 64;

export function isSubject(value: unknown): value is string {
  return (
    typeof value === "string" && value.length <= SUBJECT_MAX_LENGTH && subjectPattern.test(value)
  );
}

export function isModelSubject(value: unknown): value is string {
  return (
    typeof value === "string" &&
    value.length <= SUBJECT_MAX_LENGTH &&
    modelSubjectPattern.test(value)
  );
}

/** `crm.contact` → `{ module: "crm", model: "contact" }`. Throws on anything else. */
export function parseModelSubject(subject: string): { module: string; model: string } {
  if (!isModelSubject(subject)) throw new TypeError(`not a model subject: ${subject}`);
  const [module, model] = subject.split(".") as [string, string];
  return { module, model };
}

/** The MCP tool name of a model action, without dots (6.2): `crm.contact`, `list` → `crm_contact_list`. */
export function toolName(subject: string, action: string): string {
  const { module, model } = parseModelSubject(subject);
  return `${module}_${model}_${action}`;
}

/** The REST path of a model under /api/v1 (10.2): `crm.contact` + `contacts` → `crm/contacts`. */
export function restPath(subject: string, plural: string): string {
  const { module } = parseModelSubject(subject);
  return `${module}/${plural}`;
}
