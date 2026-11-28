// Shapes of the access keys page (DIRECTRICES 2.6), shared by the server and the browser. No
// server code here.
import type { PermissionLevel } from "../permissions/types";

export type KeyStatus = "active" | "revoked" | "disabled" | "expired";

export interface KeyRowView {
  readonly id: string;
  readonly name: string;
  /** `wd_mcp_<prefix>_…`: enough to recognise a key, never the secret. */
  readonly prefix: string;
  readonly created: string;
  readonly lastUsed: string | null;
  readonly status: KeyStatus;
}

/** A model a key may be given, up to the owner's own level. */
export interface KeyModelOption {
  readonly subject: string;
  readonly label: string;
  readonly max: Exclude<PermissionLevel, "none">;
}

/** A capability a key may be given (only those the owner has). */
export interface KeyCapabilityOption {
  readonly name: string;
  readonly label: string;
}

export interface AccessKeysPageData {
  readonly type: "mcp" | "rest";
  /** Where an MCP client connects, or the REST API's base address. */
  readonly endpoint: string;
  readonly keys: readonly KeyRowView[];
  readonly models: readonly KeyModelOption[];
  readonly capabilities: readonly KeyCapabilityOption[];
  /** How many module tools or routes (previewed writes) the person may give a key: all or none. */
  readonly moduleTools: number;
}

export type CreateKeyState =
  | { readonly status: "created"; readonly plaintext: string; readonly name: string }
  | { readonly status: "error"; readonly message: string; readonly field?: "name" };

export type RevokeKeyState =
  | { readonly status: "revoked"; readonly message: string }
  | { readonly status: "error"; readonly message: string };

export const KEY_NAME_MAX = 100;

/** Levels in order: each includes the previous ones (2.6). */
export const keyLevels = ["none", "read", "write", "delete"] as const;

export type KeyPreset = "read" | "write" | "role";

/**
 * The map a preset gives: read only, read and write (+ undo and the module tools), or everything
 * the owner has.
 */
export function presetMap(
  preset: KeyPreset,
  models: readonly KeyModelOption[],
  capabilities: readonly KeyCapabilityOption[],
): {
  models: Record<string, PermissionLevel>;
  capabilities: Record<string, boolean>;
  moduleTools: boolean;
} {
  const rank = (level: PermissionLevel) => keyLevels.indexOf(level);
  const capped = (wanted: PermissionLevel, max: PermissionLevel) =>
    rank(wanted) <= rank(max) ? wanted : max;
  return {
    models: Object.fromEntries(
      models.map((model) => [
        model.subject,
        preset === "read" ? "read" : preset === "write" ? capped("write", model.max) : model.max,
      ]),
    ),
    capabilities: Object.fromEntries(
      capabilities.map((capability) => [
        capability.name,
        preset === "role" || (preset === "write" && capability.name === "undo"),
      ]),
    ),
    moduleTools: preset !== "read",
  };
}
