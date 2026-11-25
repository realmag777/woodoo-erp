// Role overrides (DIRECTRICES 2.6, 3.6): an administrator changes the level of one role on one
// model or capability. Needs the `users` capability and write on core.role_permission (RLS checks
// the same). One operation of the record service per change — audited, undoable (the undo puts
// back the level and source it had, a default included). The admin role keeps `users` and write
// on core.user whatever is asked (app.core_role_permissions_guard): the role-override path of the
// last-admin rule. Write on core.user is itself admin-equivalent: it sets anyone's role.
import "server-only";

import { z } from "zod";

import { withActor, type Actor } from "../db";
import type { Engine } from "../engine";
import { RecordError } from "../records/errors";
import type { SaveResult } from "../records/service";

import { requirePermission } from "./can";
import { ROLE_PERMISSION_SUBJECT } from "./model";
import { CAPABILITY_GRANTED, permissionLevels, roles } from "./types";

const overrideSchema = z.strictObject({
  role: z.enum(roles),
  subject: z.string().max(64),
  level: z.enum(permissionLevels),
});

/** Sets `level` for `role` on `subject` as an override. */
export async function setRoleOverride(
  engine: Engine,
  actor: Actor,
  input: unknown,
): Promise<SaveResult> {
  await requirePermission(actor, "users", "write");
  await requirePermission(actor, ROLE_PERMISSION_SUBJECT, "write");
  const parsed = overrideSchema.safeParse(input);
  if (!parsed.success) {
    throw new RecordError(
      "invalid",
      { subject: ROLE_PERMISSION_SUBJECT },
      {
        issues: [
          ...new Set(parsed.error.issues.map((issue) => String(issue.path[0] ?? "values"))),
        ].map((field) => ({ field, messageKey: "validation.invalid" })),
      },
    );
  }
  const { role, subject, level } = parsed.data;
  const [row] = await withActor(
    actor,
    (tx) => tx<{ id: string; kind: "model" | "capability" }[]>`
      select id::text, kind from app.core_role_permissions where role = ${role} and subject = ${subject}
    `,
  );
  if (!row) throw new RecordError("not_found", { subject: ROLE_PERMISSION_SUBJECT });
  // A capability is granted or not (DIRECTRICES 2.6): no read or delete level.
  if (row.kind === "capability" && level !== "none" && level !== CAPABILITY_GRANTED) {
    throw new RecordError(
      "invalid",
      { subject: ROLE_PERMISSION_SUBJECT },
      { issues: [{ field: "level", messageKey: "validation.invalidChoice" }] },
    );
  }
  return engine.records.save(
    actor,
    ROLE_PERMISSION_SUBJECT,
    { id: row.id, values: { level, source: "override" } },
    {
      summary: {
        key: "operations.summary.roleOverride",
        params: { role, permission: subject },
      },
      internal: true,
    },
  );
}
