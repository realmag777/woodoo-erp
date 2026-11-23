// Event names of fixture_beta, added to the core registry by augmentation.
declare module "@/core/hooks/registry" {
  interface EventMap {
    "fixture_beta.done": { id: string };
    "fixture_beta.internal_tick": { count: number };
  }
}

export {};
