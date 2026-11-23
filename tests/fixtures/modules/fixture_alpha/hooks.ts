// Hook and event names of fixture_alpha, added to the core registry by augmentation.
declare module "@/core/hooks/registry" {
  interface ActionMap {
    "fixture_alpha.ping": [log: string[]];
  }
  interface FilterMap {
    "fixture_alpha.greeting": { value: string; args: [name: string] };
  }
  interface EventMap {
    "fixture_alpha.created": { id: string; seen: string[] };
  }
}

export {};
