// An operation id carried by the address (`?created=`, `?deleted=`, core/views/record/
// operation-notice.tsx), or null — anything else is ignored. Plain module: the server pages read it.
const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function operationParam(value: string | string[] | undefined): string | null {
  return typeof value === "string" && uuidPattern.test(value) ? value : null;
}
