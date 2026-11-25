// Module catalogs in next-intl (DIRECTRICES 4.2, carried over from 2.7a): each module's messages
// sit under its id next to the core's namespaces, so `crm.menu.contacts` is `menu.contacts` in
// modules/crm/i18n/<locale>.json — on the server and, through the shell's provider, in the
// browser. A language a module lacks falls back to the default language's catalog (4.3).
import type { ModuleManifest } from "@/core/modules/types";

import { defaultLocale } from "./config";

type Catalog = Readonly<Record<string, unknown>>;

/** The catalog of one module in `locale` (default language as fallback), or an empty one. */
export function moduleCatalog(manifest: Pick<ModuleManifest, "messages">, locale: string): Catalog {
  return manifest.messages?.[locale] ?? manifest.messages?.[defaultLocale] ?? {};
}

/**
 * The core's messages plus every module's under its id. A module id that is also a core
 * namespace would hide one of them: refused.
 */
export function withModuleMessages<T extends Catalog>(
  core: T,
  manifests: readonly Pick<ModuleManifest, "id" | "messages">[],
  locale: string,
): T & Readonly<Record<string, Catalog>> {
  const merged: Record<string, unknown> = { ...core };
  for (const manifest of manifests) {
    if (Object.hasOwn(core, manifest.id)) {
      throw new Error(`module id "${manifest.id}" is a core message namespace`);
    }
    merged[manifest.id] = moduleCatalog(manifest, locale);
  }
  return merged as T & Readonly<Record<string, Catalog>>;
}

/** The module namespaces of a merged catalog, for the browser's provider. */
export function moduleNamespaces(
  messages: Readonly<Record<string, unknown>>,
  manifests: readonly Pick<ModuleManifest, "id">[],
): Record<string, unknown> {
  return Object.fromEntries(
    manifests
      .filter((manifest) => Object.hasOwn(messages, manifest.id))
      .map((manifest) => [manifest.id, messages[manifest.id]]),
  );
}
