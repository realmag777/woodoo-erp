// Dependency resolution (DIRECTRICES 1.7): dependencies first, otherwise list order.
import { ModuleError } from "./errors";
import type { ModuleManifest } from "./types";

/**
 * Module ids in an order where every module comes after its dependencies. Throws
 * `module_dependency_missing` (naming the module and the missing id) or
 * `module_dependency_cycle` (listing the cycle, e.g. a → b → a).
 */
export function resolveOrder(manifests: readonly ModuleManifest[]): string[] {
  const byId = new Map(manifests.map((manifest) => [manifest.id, manifest]));

  for (const manifest of manifests) {
    for (const dependency of manifest.dependencies ?? []) {
      if (!byId.has(dependency)) {
        throw new ModuleError("module_dependency_missing", { module: manifest.id, dependency });
      }
    }
  }

  const order: string[] = [];
  const done = new Set<string>();
  const path: string[] = []; // the modules being visited, for cycle reports

  const visit = (moduleId: string) => {
    if (done.has(moduleId)) return;
    const start = path.indexOf(moduleId);
    if (start !== -1) {
      throw new ModuleError("module_dependency_cycle", {
        cycle: [...path.slice(start), moduleId],
      });
    }
    path.push(moduleId);
    for (const dependency of byId.get(moduleId)?.dependencies ?? []) visit(dependency);
    path.pop();
    done.add(moduleId);
    order.push(moduleId);
  };

  for (const manifest of manifests) visit(manifest.id);
  return order;
}
