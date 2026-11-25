// Missing translation keys fail a test (DIRECTRICES 4.2): the core catalog and every module's
// own catalog (modules/<id>/i18n, and the fixture modules that stand in for them until stage 3).
// - Every module ships es.json and en.json with the same keys and no empty text, and its
//   manifest's name key exists in it.
// - Every literal key the code passes to a translator (`t("…")`, a `messageKey`, an error key
//   map) exists in both catalogs the app loads — the core's, plus each module's under its id
//   (`crm.menu.contacts` is `menu.contacts` in modules/crm/i18n) — and a translator bound to a
//   namespace (`useTranslations("x")`) resolves its keys inside that namespace.
import { readdirSync, readFileSync, existsSync, statSync } from "node:fs";
import { join, relative } from "node:path";

import { describe, expect, it } from "vitest";

import { imageRefusals } from "@/core/storage/images";
import { validationKeys } from "@/core/fields/validate";
import en from "@/messages/en.json";
import es from "@/messages/es.json";

const root = join(import.meta.dirname, "..", "..");

type Catalog = Record<string, unknown>;

function lookup(catalog: unknown, key: string): unknown {
  return key
    .split(".")
    .reduce<unknown>((node, part) => (node as Catalog | undefined)?.[part], catalog);
}

function leaves(value: unknown, prefix = ""): Array<[string, unknown]> {
  if (typeof value !== "object" || value === null) return [[prefix, value]];
  return Object.entries(value).flatMap(([key, child]) =>
    leaves(child, prefix ? `${prefix}.${key}` : key),
  );
}

function files(dir: string, pattern: RegExp): string[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return name === "node_modules" ? [] : files(path, pattern);
    return pattern.test(name) ? [path] : [];
  });
}

/** Module folders with their own catalogs: the real ones and the fixtures. */
const moduleDirs = [join(root, "modules"), join(root, "tests", "fixtures", "modules")].flatMap(
  (base) =>
    existsSync(base)
      ? readdirSync(base)
          .map((name) => join(base, name))
          .filter((dir) => statSync(dir).isDirectory())
      : [],
);

describe("module catalogs", () => {
  it("are found (the fixture modules at least)", () => {
    expect(moduleDirs.length).toBeGreaterThan(0);
  });

  it.each(moduleDirs.map((dir) => [relative(root, dir), dir]))(
    "%s: es and en with the same keys, no empty text, and the manifest's name",
    (_, dir) => {
      const read = (locale: string) =>
        JSON.parse(readFileSync(join(dir, "i18n", `${locale}.json`), "utf8")) as Catalog;
      const catalogs = { es: read("es"), en: read("en") };
      const keys = (catalog: Catalog) =>
        leaves(catalog)
          .map(([key]) => key)
          .sort();
      expect(keys(catalogs.en)).toEqual(keys(catalogs.es));
      for (const catalog of Object.values(catalogs)) {
        for (const [key, value] of leaves(catalog)) {
          expect(typeof value === "string" && value.trim() !== "", key).toBe(true);
        }
      }
      // The manifest names the module with "<module id>.<key in its own catalog>".
      const manifest = readFileSync(join(dir, "manifest.ts"), "utf8");
      const id = /\bid:\s*"([a-z][a-z0-9_]*)"/.exec(manifest)?.[1];
      const name = /\bname:\s*"([^"]+)"/.exec(manifest)?.[1];
      expect(id && name?.startsWith(`${id}.`), `${dir}: name key`).toBe(true);
      const local = (name as string).slice((id as string).length + 1);
      for (const catalog of Object.values(catalogs)) {
        expect(typeof lookup(catalog, local), `${dir}: ${name}`).toBe("string");
      }
    },
  );
});

// --- Keys used in the code ------------------------------------------------------------------------

const sources = [
  ...files(join(root, "core"), /\.(?:ts|tsx)$/),
  ...files(join(root, "app"), /\.(?:ts|tsx)$/),
  ...files(join(root, "modules"), /\.(?:ts|tsx)$/),
  join(root, "proxy.ts"),
].filter((file) => !/\.test\.tsx?$/.test(file));

const keyChars = String.raw`[a-zA-Z][\w]*(?:\.[\w-]+)+`;
/** t("a.b"), translate("a.b"), context.t("a.b") — a literal key, no template. */
const translatorCall = new RegExp(
  String.raw`\b(?:t|translate|tf|tc)\(\s*["'\`](${keyChars})["'\`]`,
  "g",
);
/** messageKey: "a.b", the error key maps ({ code: "errors.x.y" }) and named refusals. */
const keyLiteral = new RegExp(
  String.raw`(?:messageKey:\s*|:\s*)["'](errors\.[\w.]+|validation\.[\w.]+|settings\.errors\.[\w.]+|settings\.modules\.[\w.]+|users\.(?:errors|undo)\.[\w.]+|operations\.summary\.[\w.]+)["']`,
  "g",
);
/** Namespaces a file binds translators to. */
const namespaceCall = /\b(?:useTranslations|getTranslations)\(\s*["']([\w.]+)["']/g;

function usedKeys(): Array<{ file: string; key: string; namespaces: string[] }> {
  return sources.flatMap((file) => {
    const text = readFileSync(file, "utf8");
    const namespaces = [...text.matchAll(namespaceCall)].map((match) => match[1] as string);
    const keys = new Set([
      ...[...text.matchAll(translatorCall)].map((match) => match[1] as string),
      ...[...text.matchAll(keyLiteral)].map((match) => match[1] as string),
    ]);
    return [...keys].map((key) => ({ file: relative(root, file), key, namespaces }));
  });
}

/** A core catalog with every real module's catalog under its id, as next-intl loads them. */
function withModules(catalog: Catalog, locale: "es" | "en"): Catalog {
  const merged: Catalog = { ...catalog };
  const base = join(root, "modules");
  for (const name of existsSync(base) ? readdirSync(base) : []) {
    const file = join(base, name, "i18n", `${locale}.json`);
    if (existsSync(file)) merged[name] = JSON.parse(readFileSync(file, "utf8")) as Catalog;
  }
  return merged;
}

describe("keys used in the code", () => {
  const used = usedKeys();

  it("are found (the scan works)", () => {
    expect(used.length).toBeGreaterThan(50);
    expect(used.map((entry) => entry.key)).toEqual(
      expect.arrayContaining(["settings.title", "errors.records.invalid", "views.denied.title"]),
    );
  });

  it.each([
    ["es", withModules(es, "es")],
    ["en", withModules(en, "en")],
  ])("exist in the %s catalog", (_, catalog) => {
    const missing = used.filter(
      ({ key, namespaces }) =>
        typeof lookup(catalog, key) !== "string" &&
        !namespaces.some((namespace) => typeof lookup(catalog, `${namespace}.${key}`) === "string"),
    );
    expect(missing.map(({ file, key }) => `${file}: ${key}`)).toEqual([]);
  });

  it("would catch a missing key", () => {
    const probe = 'const x = t("settings.doesNotExist");';
    const [match] = [...probe.matchAll(translatorCall)];
    expect(match?.[1]).toBe("settings.doesNotExist");
    expect(lookup(es, "settings.doesNotExist")).toBeUndefined();
  });

  it.each([
    ["es", es],
    ["en", en],
  ])(
    "has every composed key in the %s catalog: rules, validation, upload refusals",
    (_, catalog) => {
      const rules = readFileSync(join(root, "core", "settings", "rules.ts"), "utf8");
      const ruleKeys = [...rules.matchAll(/issue\(\s*[^,]+,\s*"(\w+)"/g)].map(
        (match) => `settings.errors.${match[1]}`,
      );
      expect(ruleKeys.length).toBeGreaterThan(10);
      const composed = [
        ...ruleKeys,
        ...validationKeys.map((key) => `validation.${key}`),
        ...imageRefusals.map((reason) => `settings.company.logo.refused.${reason}`),
      ];
      expect(composed.filter((key) => typeof lookup(catalog, key) !== "string")).toEqual([]);
    },
  );
});
