// The enabled modules as proxy.ts sees them (DIRECTRICES 1.7): the stored states, read with a short
// cache (the registry's 10 s), as the effective enabled set. A failed read answers null — the
// proxy then lets the request through, and the page checks again — and is logged as a warning,
// since a 404 the proxy should give is then missed until the read works again.
import type { Logger } from "../log-core";

import { effectiveEnabled } from "./enabled";
import type { ModuleManifest } from "./types";

export interface ProxyModuleStatesOptions {
  readonly manifests: readonly ModuleManifest[];
  readonly read: () => Promise<Readonly<Record<string, boolean>>>;
  readonly log: Pick<Logger, "warn">;
  readonly cacheMs?: number;
  readonly now?: () => number;
}

export function createProxyModuleStates(
  options: ProxyModuleStatesOptions,
): () => Promise<ReadonlySet<string> | null> {
  const cacheMs = options.cacheMs ?? 10_000;
  const now = options.now ?? Date.now;
  let cached: { readonly at: number; readonly enabled: ReadonlySet<string> } | undefined;
  return async () => {
    if (cached && now() - cached.at < cacheMs) return cached.enabled;
    try {
      cached = { at: now(), enabled: effectiveEnabled(options.manifests, await options.read()) };
      return cached.enabled;
    } catch (error) {
      options.log.warn("module states unavailable in the proxy", { error });
      return null;
    }
  };
}
