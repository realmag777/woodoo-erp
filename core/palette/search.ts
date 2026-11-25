// Record search of the command palette (docs/design.md 11.1, DIRECTRICES 2.4, 14.2, 14.3): every
// model marked `paletteSearch: true` whose module is enabled and that the actor may read, by its
// search fields, as the actor under RLS; at most PALETTE_RESULTS_PER_MODEL per model and
// PALETTE_RESULTS_MAX in all. Rate limited per person, since every keystroke may call it.
import "server-only";

import { z } from "zod";

import type { Actor } from "../db";
import type { Engine } from "../engine";
import { logger } from "../logger";
import type { RequiredLevel } from "../permissions/types";

import {
  PALETTE_RESULTS_MAX,
  PALETTE_RESULTS_PER_MODEL,
  PALETTE_SEARCH_MAX,
  PALETTE_SEARCH_MIN,
  type PaletteRecord,
  type PaletteSearchResult,
} from "./types";

/** Searches per person: generous for typing (debounced at 200 ms), tight for scripts. */
export const paletteSearchLimit = { max: 60, windowSeconds: 60 } as const;

export function paletteSearchBucket(actor: Actor): string {
  return `palette:search:${actor.kind}:${actor.userId}`;
}

const querySchema = z
  .string()
  .max(PALETTE_SEARCH_MAX * 4)
  .transform((value) => value.trim())
  .pipe(z.string().min(PALETTE_SEARCH_MIN).max(PALETTE_SEARCH_MAX));

export interface PaletteSearchDeps {
  readonly engine: Pick<Engine, "models" | "data" | "isAvailable">;
  readonly can: (actor: Actor, subject: string, level: RequiredLevel) => Promise<boolean>;
  /** One hit on `bucket`; false when over the limit (core/rate-limit). */
  readonly rateLimit: (bucket: string, max: number, windowSeconds: number) => Promise<boolean>;
  /** Translates a model's label key. */
  readonly label: (key: string) => string;
}

/** The searchable models, in registry order (core first, then modules). */
export function paletteSubjects(engine: Pick<Engine, "models">): string[] {
  return engine.models
    .all()
    .filter((model) => model.paletteSearch === true && typeof model.recordPath === "string")
    .map((model) => model.subject);
}

export async function searchPalette(
  deps: PaletteSearchDeps,
  actor: Actor,
  input: unknown,
): Promise<PaletteSearchResult> {
  const query = querySchema.safeParse(input);
  // Too short or not text: nothing to look for, and nothing counted against the limit.
  if (!query.success) return { status: "ok", records: [] };
  const { max, windowSeconds } = paletteSearchLimit;
  if (!(await deps.rateLimit(paletteSearchBucket(actor), max, windowSeconds))) {
    return { status: "limited" };
  }

  const records: PaletteRecord[] = [];
  for (const subject of paletteSubjects(deps.engine)) {
    if (records.length >= PALETTE_RESULTS_MAX) break;
    const definition = deps.engine.models.require(subject);
    // A model of a disabled module, or one the actor may not read, is skipped without a query.
    if (!deps.engine.isAvailable(subject)) continue;
    if (!(await deps.can(actor, subject, "read"))) continue;
    try {
      const limit = Math.min(PALETTE_RESULTS_PER_MODEL, PALETTE_RESULTS_MAX - records.length);
      const found = await deps.engine.data.searchTitles(actor, subject, query.data, limit);
      const model = deps.label(definition.label.singular);
      for (const match of found) {
        records.push({
          subject,
          id: match.id,
          title: match.title,
          model,
          href: `${definition.recordPath}/${match.id}`,
        });
      }
    } catch (error) {
      // One failing model never hides the others' results.
      logger.error("palette search failed", { subject, error });
    }
  }
  return { status: "ok", records };
}
