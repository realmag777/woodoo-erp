// The effective enabled state of modules (DIRECTRICES 1.7): stored (default on) and every
// dependency enabled, in dependency order. Shared by the module registry and proxy.ts.
import { resolveOrder } from "./order";
import type { ModuleManifest } from "./types";

export function effectiveEnabled(
  manifests: readonly ModuleManifest[],
  stored: Readonly<Record<string, boolean>>,
): Set<string> {
  const byId = new Map(manifests.map((manifest) => [manifest.id, manifest]));
  const enabled = new Set<string>();
  for (const id of resolveOrder(manifests)) {
    const manifest = byId.get(id) as ModuleManifest;
    const wanted = stored[id] ?? true;
    if (wanted && (manifest.dependencies ?? []).every((dependency) => enabled.has(dependency))) {
      enabled.add(id);
    }
  }
  return enabled;
}
