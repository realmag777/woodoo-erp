// Which module serves a path (DIRECTRICES 1.7, 1.8): the generic pages of every model with a
// record page — its list at `<recordPath>`, a new record at `<recordPath>/new`, a record at
// `<recordPath>/<uuid>` — and the pages a module declares in its manifest (`pages`). One answer for
// proxy.ts, which gives a real 404 to a path no one serves and to every path of a disabled module
// before anything streams, and for the app's generic routes, which render the page. No file under
// app/ per module: a module's pages come with its manifest. Plain module (no server-only imports):
// the proxy loads it.
import type { ModelDefinition } from "../models/types";

import type { ModuleManifest, ModulePage } from "./types";

const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** The segment of a model's create page (core/views/record/create-view). */
export const NEW_RECORD_SEGMENT = "new";

export type ModuleRoute =
  | { readonly kind: "list"; readonly module: string; readonly model: ModelDefinition }
  | { readonly kind: "create"; readonly module: string; readonly model: ModelDefinition }
  | {
      readonly kind: "record";
      readonly module: string;
      readonly model: ModelDefinition;
      readonly id: string;
    }
  | { readonly kind: "page"; readonly module: string; readonly page: ModulePage };

/** The route of `pathname` (no query, no trailing "/"), or null when no module serves it. */
export function resolveModuleRoute(
  manifests: readonly Pick<ModuleManifest, "id" | "models" | "pages">[],
  pathname: string,
): ModuleRoute | null {
  for (const manifest of manifests) {
    for (const page of manifest.pages ?? []) {
      if (page.path === pathname) return { kind: "page", module: manifest.id, page };
    }
    for (const model of manifest.models ?? []) {
      const base = model.recordPath;
      if (!base) continue;
      if (pathname === base) return { kind: "list", module: manifest.id, model };
      if (!pathname.startsWith(`${base}/`)) continue;
      const rest = pathname.slice(base.length + 1);
      if (rest === NEW_RECORD_SEGMENT) return { kind: "create", module: manifest.id, model };
      if (uuidPattern.test(rest)) {
        return { kind: "record", module: manifest.id, model, id: rest.toLowerCase() };
      }
    }
  }
  return null;
}

/** A route from the segments of a catch-all page (`params.path`), decoded by the framework. */
export function resolveModuleSegments(
  manifests: readonly Pick<ModuleManifest, "id" | "models" | "pages">[],
  segments: readonly string[],
): ModuleRoute | null {
  if (segments.some((segment) => segment === "" || segment.includes("/"))) return null;
  return resolveModuleRoute(manifests, `/${segments.join("/")}`);
}
