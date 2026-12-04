import fs from "node:fs";
import path from "node:path";

/**
 * Packages never import from `src/`. Inside `packages/<name>/`, `@/` means the
 * package's own `src/`; a relative path must stay inside the package; and the
 * libraries named in `forbidden` (and their subpaths) are refused.
 *
 * Root tooling resolves `@/x` to `src/x` first, then `packages/engine/src/x`,
 * so a package file whose path also exists under `src/` would silently be
 * shadowed there. That is reported too.
 */
const EXTENSIONS = ["", ".ts", ".tsx", ".mts", ".js", ".mjs", ".json", "/index.ts", "/index.tsx"];

function exists(base) {
  return EXTENSIONS.some((ext) => {
    try {
      return fs.statSync(base + ext).isFile();
    } catch {
      return false;
    }
  });
}

function packageOf(filename) {
  const match = /^(.*)[\\/]packages[\\/]([^\\/]+)[\\/]/.exec(filename);
  if (!match) return null;
  const repo = match[1];
  const root = path.join(repo, "packages", match[2]);
  return { repo, root, src: path.join(root, "src") };
}

/** @type {import("eslint").Rule.RuleModule} */
export const packageBoundary = {
  meta: {
    type: "problem",
    docs: { description: "Keep packages independent of the app in src/." },
    schema: [
      {
        type: "object",
        properties: { forbidden: { type: "array", items: { type: "string" } } },
        additionalProperties: false,
      },
    ],
    messages: {
      intoSrc: "Packages never import from src/: \"{{source}}\" resolves to {{target}}.",
      outside: "\"{{source}}\" leaves this package ({{target}}). Packages never import from src/ or from each other by path.",
      forbidden: "\"{{source}}\" is not allowed in this package; it must run without a screen.",
      shadowed: "src/{{relative}} also exists, so root tooling resolves @/{{relative}} to src/ instead of this package. Rename one of them.",
    },
  },
  create(context) {
    const pkg = packageOf(context.filename);
    if (!pkg) return {};
    const forbidden = context.options[0]?.forbidden ?? [];

    function inside(target, dir) {
      return target === dir || target.startsWith(dir + path.sep);
    }

    /** Report a resolved path unless it stays inside `home`. */
    function mustStayInside(home, node, source, target) {
      if (inside(target, home)) return;
      const relative = path.relative(pkg.repo, target);
      const messageId = relative.split(path.sep)[0] === "src" ? "intoSrc" : "outside";
      context.report({ node, messageId, data: { source, target: relative } });
    }

    function check(node, source) {
      if (typeof source !== "string") return;
      if (forbidden.some((name) => source === name || source.startsWith(`${name}/`))) {
        context.report({ node, messageId: "forbidden", data: { source } });
        return;
      }
      if (source.startsWith("@/")) {
        // Resolve first: "@/../../../src/x" is an alias in name only.
        const target = path.resolve(pkg.src, source.slice(2));
        if (!inside(target, pkg.src)) {
          mustStayInside(pkg.root, node, source, target);
          return;
        }
        if (exists(target)) return;
        const app = path.join(pkg.repo, "src", path.relative(pkg.src, target));
        if (exists(app)) {
          context.report({ node, messageId: "intoSrc", data: { source, target: path.relative(pkg.repo, app) } });
        }
        return;
      }
      if (source.startsWith(".") || path.isAbsolute(source)) {
        mustStayInside(pkg.root, node, source, path.resolve(path.dirname(context.filename), source));
        return;
      }
      // A workspace package by name: "@hearth/engine/../../../src/x" must not climb out of it.
      const workspace = /^@hearth\/([^/]+)(\/.*)?$/.exec(source);
      if (workspace?.[2]) {
        const home = path.join(pkg.repo, "packages", workspace[1]);
        mustStayInside(home, node, source, path.resolve(home, `.${workspace[2]}`));
      }
    }

    /** The text of a string literal or of a template with no placeholders. */
    function staticText(node) {
      if (node?.type === "Literal") return node.value;
      if (node?.type === "TemplateLiteral" && node.expressions.length === 0) return node.quasis[0].value.cooked;
      return undefined;
    }

    return {
      Program(node) {
        if (!context.filename.startsWith(pkg.src + path.sep)) return;
        const relative = path.relative(pkg.src, context.filename).split(path.sep).join("/").replace(/\.(?:tsx?|mts|m?js)$/, "");
        // "@/core/bar" can mean bar.ts or bar/index.ts, so a file here collides
        // with either form in src/, and an index file also collides with src/<dir>.ts.
        const specifiers = relative.endsWith("/index") ? [relative, relative.slice(0, -"/index".length)] : [relative];
        if (specifiers.some((specifier) => exists(path.join(pkg.repo, "src", specifier)))) {
          context.report({ node, messageId: "shadowed", data: { relative: specifiers.at(-1) } });
        }
      },
      ImportDeclaration: (node) => check(node.source, node.source.value),
      ExportNamedDeclaration: (node) => node.source && check(node.source, node.source.value),
      ExportAllDeclaration: (node) => check(node.source, node.source.value),
      ImportExpression: (node) => check(node.source, staticText(node.source)),
      TSImportType: (node) => {
        const literal = node.argument?.type === "TSLiteralType" ? node.argument.literal : node.argument;
        if (literal?.type === "Literal") check(literal, literal.value);
      },
      CallExpression(node) {
        const [first] = node.arguments;
        const text = staticText(first);
        if (text === undefined) return;
        const callee = node.callee;
        const isRequire = callee.type === "Identifier" && callee.name === "require";
        const isMock = callee.type === "MemberExpression" && callee.object.type === "Identifier" && callee.object.name === "vi"
          && callee.property.type === "Identifier" && ["mock", "doMock", "importActual"].includes(callee.property.name);
        if (isRequire || isMock) check(first, text);
      },
    };
  },
};
