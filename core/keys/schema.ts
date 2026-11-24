// Validation of access key input (DIRECTRICES 2.5, 2.6). The permission map grants per model a
// level and per capability / tool a boolean. Default {}: nothing.
import { z } from "zod";

import { SUBJECT_MAX_LENGTH, subjectPattern } from "../models/subject";
import { keyForbiddenSubjects, permissionLevels } from "../permissions/types";

import { accessKeyTypes } from "./format";

const subjectName = z.string().max(SUBJECT_MAX_LENGTH).regex(subjectPattern);
// MCP tool and REST route names: no dots (DIRECTRICES 6.2).
const toolName = z.string().regex(/^[a-zA-Z0-9_-]{1,64}$/);

// The core admin capabilities (users, settings, modules, audit), the user records (core.user) and
// the company settings (core.settings) belong to people only: a key map never names them, as a
// capability or as a model (2.6).
const notAdmin = subjectName.refine(
  (name) => !(keyForbiddenSubjects as readonly string[]).includes(name),
  { error: "not_for_keys" },
);

export const keyPermissionsSchema = z.strictObject({
  models: z.record(notAdmin, z.enum(permissionLevels)).default({}),
  capabilities: z.record(notAdmin, z.boolean()).default({}),
  tools: z.record(toolName, z.boolean()).optional(),
});

export type KeyPermissions = z.infer<typeof keyPermissionsSchema>;
export type KeyPermissionsInput = z.input<typeof keyPermissionsSchema>;

export const createKeySchema = z.strictObject({
  type: z.enum(accessKeyTypes),
  name: z.string().trim().min(1).max(100),
  permissions: keyPermissionsSchema,
  expiresAt: z
    .date()
    .nullable()
    .default(null)
    .refine((date) => date === null || date.getTime() > Date.now(), { error: "in_the_past" }),
});

export const keyIdSchema = z.uuid();
