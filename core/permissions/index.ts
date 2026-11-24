// Roles and permissions (DIRECTRICES 2.4, 2.6, 10.9). Enforced in the database by app.can and
// RLS; this module mirrors it for the server.
export {
  can,
  canInTransaction,
  createPermissionChecker,
  hasCapability,
  requirePermission,
} from "./can";
export {
  computePermissionDefaults,
  computeRolePermissions,
  coreCapabilityDefaults,
  type PermissionDefaults,
  type PermissionSubject,
  type RolePermissionRow,
  type SubjectKind,
} from "./defaults";
export { PermissionError, permissionErrorMessageKeys, type PermissionErrorCode } from "./errors";
export { syncRolePermissions, type SyncResult } from "./sync";
export {
  CAPABILITY_GRANTED,
  coreCapabilities,
  keyForbiddenCapabilities,
  keyForbiddenSubjects,
  permissionLevels,
  roles,
  type CoreCapability,
  type Permission,
  type PermissionChecker,
  type PermissionLevel,
  type RequiredLevel,
  type Role,
} from "./types";
