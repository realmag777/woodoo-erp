// Public API of fixture_alpha: the only file other modules may import (with manifest.ts).
import { greet } from "./internal";

export interface FixtureAlphaApi {
  greet(name: string): string;
}

declare module "@/core/modules/types" {
  interface ModuleApiMap {
    fixture_alpha: FixtureAlphaApi;
  }
}

export const fixtureAlphaApi: FixtureAlphaApi = { greet };
