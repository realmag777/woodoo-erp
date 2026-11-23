// Local ESLint rule: a module may use another module's manifest.ts only for types (DIRECTRICES
// 1.3). Value imports would run that module's registration code and bypass its public API.
//
// Every module specifier is resolved to an absolute path without touching the file system:
// relative specifiers against the linted file, "@/" against the repository root (the only
// tsconfig path alias); `path.resolve` normalises "./", "//" and ".."; a trailing JS/TS
// extension and "/index" are dropped. When the result is `<module root>/<other module>/manifest`
// and the linted file belongs to a different module, every non-type use is reported:
// - `import …` unless `import type` or every specifier is an inline `type` specifier;
// - `export … from` / `export * from` unless type-only;
// - `import x = require(…)` unless `import type`;
// - dynamic `import(…)` and `require(…)`, always.
// Files outside module folders (such as the module list, modules/index.ts) are not checked.
import path from "node:path";

const EXTENSION = /\.(?:[cm]?js|jsx|[cm]?ts|tsx)$/i;

function resolveSpecifier(specifier, fromFile, rootDir) {
  if (specifier.startsWith("@/")) return path.resolve(rootDir, specifier.slice(2));
  if (specifier === "." || specifier === ".." || /^\.\.?\//.test(specifier)) {
    return path.resolve(path.dirname(fromFile), specifier);
  }
  return null; // a package: never a module of this repository
}

function normalise(resolved) {
  const withoutExtension = resolved.replace(EXTENSION, "");
  const base = path.basename(withoutExtension).toLowerCase();
  return base === "index" ? path.dirname(withoutExtension) : withoutExtension;
}

/** `{ root, folder }` of the module folder that contains `file`, or null. */
function moduleOf(file, rootDir, moduleRoots) {
  for (const root of moduleRoots) {
    const relative = path.relative(path.resolve(rootDir, root), file);
    if (relative === "" || relative.startsWith("..") || path.isAbsolute(relative)) continue;
    const [folder, ...rest] = relative.split(path.sep);
    if (folder && rest.length > 0) return { root, folder, rest };
  }
  return null;
}

function stringValue(node) {
  if (node?.type === "Literal" && typeof node.value === "string") return node.value;
  if (node?.type === "TemplateLiteral" && node.expressions.length === 0) {
    return node.quasis[0]?.value.cooked ?? null;
  }
  return null;
}

const typeOnlySpecifiers = (specifiers, kindKey) =>
  specifiers.length > 0 && specifiers.every((specifier) => specifier[kindKey] === "type");

const rule = {
  meta: {
    type: "problem",
    docs: {
      description: "Another module's manifest.ts may be imported only for types (DIRECTRICES 1.3).",
    },
    schema: [
      {
        type: "object",
        properties: {
          rootDir: { type: "string" },
          moduleRoots: { type: "array", items: { type: "string" } },
        },
        required: ["rootDir", "moduleRoots"],
        additionalProperties: false,
      },
    ],
    messages: {
      valueImport:
        "Another module's manifest.ts ({{module}}) may be imported only with `import type`; call its api.ts instead (DIRECTRICES 1.3).",
    },
  },

  create(context) {
    const { rootDir, moduleRoots } = context.options[0];
    const filename = path.resolve(context.physicalFilename ?? context.filename);
    const own = moduleOf(filename, rootDir, moduleRoots);
    if (!own) return {};

    const check = (sourceNode) => {
      const specifier = stringValue(sourceNode);
      if (specifier === null) return; // computed specifier: cannot be resolved statically
      const resolved = resolveSpecifier(specifier, filename, rootDir);
      if (!resolved) return;
      const target = moduleOf(normalise(resolved), rootDir, moduleRoots);
      if (!target || target.rest.length !== 1 || target.rest[0].toLowerCase() !== "manifest") {
        return;
      }
      if (target.root === own.root && target.folder === own.folder) return;
      context.report({
        node: sourceNode,
        messageId: "valueImport",
        data: { module: target.folder },
      });
    };

    return {
      ImportDeclaration(node) {
        if (node.importKind === "type" || typeOnlySpecifiers(node.specifiers, "importKind")) {
          return;
        }
        check(node.source);
      },
      ExportNamedDeclaration(node) {
        if (!node.source) return;
        if (node.exportKind === "type" || typeOnlySpecifiers(node.specifiers, "exportKind")) {
          return;
        }
        check(node.source);
      },
      ExportAllDeclaration(node) {
        if (node.exportKind !== "type") check(node.source);
      },
      TSImportEqualsDeclaration(node) {
        if (node.importKind === "type") return;
        if (node.moduleReference.type === "TSExternalModuleReference") {
          check(node.moduleReference.expression);
        }
      },
      ImportExpression(node) {
        check(node.source);
      },
      CallExpression(node) {
        if (node.callee.type === "Identifier" && node.callee.name === "require") {
          check(node.arguments[0]);
        }
      },
    };
  },
};

export default rule;
