// Zod in code that also runs in the browser. Import it for its effect, before Zod itself:
//
//   import "@/core/lib/zod";
//   import * as z from "zod/mini";
//
// - Zod Mini, the tree-shakable functional API: a few kB instead of about 90 kB gzip for the
//   chainable `zod` API. Import the namespace from "zod/mini" directly; re-exporting it from a
//   module of ours would make the bundler keep all of it (its locales included).
// - Zod compiles object parsers with `new Function` and probes for it on first use; under our
//   CSP (no 'unsafe-eval', DIRECTRICES 14.7) the probe is blocked and reported as a violation
//   even though Zod catches it. `jitless` skips the probe and the compiler in the browser; the
//   server keeps the faster compiled parsers.
import { config } from "zod/mini";

if (typeof window !== "undefined") config({ jitless: true });
