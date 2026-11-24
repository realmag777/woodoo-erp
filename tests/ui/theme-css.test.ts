// The design tokens in app/globals.css (docs/design.md 6): the dark block exists twice (forced
// dark, and "system" under prefers-color-scheme: dark) and both copies must stay identical.
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

const css = readFileSync(join(import.meta.dirname, "..", "..", "app", "globals.css"), "utf8");

function block(selector: string): Record<string, string> {
  const start = css.indexOf(`${selector} {`);
  expect(start, selector).toBeGreaterThanOrEqual(0);
  const body = css.slice(start + selector.length + 2, css.indexOf("}", start));
  return Object.fromEntries(
    [...body.matchAll(/(--[\w-]+|color-scheme):\s*([^;]+);/g)].map((m) => [
      m[1] as string,
      (m[2] as string).replace(/\s+/g, " ").trim(),
    ]),
  );
}

describe("theme tokens", () => {
  const light = block(":root");
  const dark = block('[data-theme="dark"]');
  const system = block('  [data-theme="system"]');

  it("uses the same dark tokens for forced dark and for system dark", () => {
    expect(system).toEqual(dark);
    expect(dark["color-scheme"]).toBe("dark");
  });

  it("defines a dark value for every light colour that is not derived from another token", () => {
    const own = Object.entries(light)
      .filter(([name, value]) => name.startsWith("--") && !value.startsWith("var("))
      .map(([name]) => name)
      .filter((name) => name !== "--radius");
    for (const name of own) expect(dark, name).toHaveProperty(name);
  });

  it("matches docs/design.md 6.1 for the key pairs", () => {
    expect(light["--background"]).toBe("oklch(0.985 0.002 265)");
    expect(light["--primary"]).toBe("oklch(0.5 0.19 277)");
    expect(light["--input"]).toBe("oklch(0.64 0.015 265)");
    expect(dark["--background"]).toBe("oklch(0.17 0.012 265)");
    expect(dark["--primary"]).toBe("oklch(0.7 0.15 277)");
    expect(dark["--ring"]).toBe("oklch(0.7 0.15 277)");
  });

  it("styles the scrollbar class Base UI uses instead of an inline <style> (design.md 4.2)", () => {
    expect(css).toContain(".base-ui-disable-scrollbar {");
    expect(css).toContain(".base-ui-disable-scrollbar::-webkit-scrollbar {");
  });

  it("has no colour literal outside the token blocks", () => {
    const outside = css.slice(css.indexOf("@theme inline"));
    expect(outside).not.toMatch(/#[0-9a-f]{3,8}\b|oklch\(/i);
  });
});
