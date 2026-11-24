// The engine of this server bundle (DIRECTRICES 1.9, 10.9): models of the core and of the module
// list, the record service and the change-set engine built from their generated adapters. One
// instance per module graph — not on globalThis: pages and route handlers are separate bundles
// with their own copies of the core classes, and errors must be instances of the copy that
// catches them. Module states are re-read per request (the Postgres store caches them for 10 s),
// so enabling or disabling a module needs no restart.
import "server-only";

import { connection } from "next/server";

import { createEngine, type Engine } from "@/core/engine";
import { modules } from "@/modules";

let engine: Promise<Engine> | undefined;

export async function getEngine(): Promise<Engine> {
  // Per request, never prerendered: module states depend on the clock and the database.
  await connection();
  engine ??= createEngine(modules).catch((error: unknown) => {
    engine = undefined;
    throw error;
  });
  const ready = await engine;
  await ready.modules.refresh();
  return ready;
}
