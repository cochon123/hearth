/**
 * Rule `hearth/no-desktop-bridge` (docs/rebuild/step6-layouts.md, 2.2): the desktop bridge is read in one place, the Platform (`src/platform/`). Everywhere else in `src/` and `desktop/` it refuses:
 * - the name `hearthDesktop` (`window.hearthDesktop`, `window["hearthDesktop"]`, the `data-hearth-desktop` attribute written through `dataset`): a part asks the Platform instead;
 * - a value import of the bridge's module (`@/desktop/bridge`, or a relative path to `src/desktop/bridge`), re-exports and `import()` included; its types may be imported anywhere;
 * - any import of `@/editor/experience/desktop*`, the accessors the Platform replaced.
 * The two ends of the bridge are left out: its own type file (`src/desktop/bridge.ts`) and the preload that hands it to the window (`desktop/preload.ts`).
 *
 * Its allow-list (`eslint-rules/allowlists/no-desktop-bridge.json`, `./ratchet.mjs`) is on and empty: nothing outside the Platform is let through, and the list only shrinks.
 */
import path from "node:path";
import { REPO, ratchetFor } from "./ratchet.mjs";

export const RULE = "no-desktop-bridge";

const READS = [/^src\//, /^desktop\//];
const SKIPS = [/^src\/platform\//, /^src\/desktop\/bridge\.ts$/, /^desktop\/preload\.ts$/, /^desktop\/(dist|resources)\//];

const BRIDGE = "src/desktop/bridge";
const OLD_ACCESSORS = /^src\/editor\/experience\/desktop[^/]*$/;

/** Whether the rule reads a file, by its path from the repository's root. */
export function reads(file) {
  return READS.some((r) => r.test(file)) && !SKIPS.some((r) => r.test(file));
}

/** The module an import names, as a path from the repository's root without its extension; null for a package. */
function target(specifier, file, root) {
  if (specifier.startsWith("@/")) return `src/${specifier.slice(2)}`.replace(/\.[cm]?[jt]sx?$/, "");
  if (!specifier.startsWith(".")) return null;
  const resolved = path.relative(root, path.resolve(root, path.dirname(file), specifier)).split(path.sep).join("/");
  return resolved.replace(/\.[cm]?[jt]sx?$/, "");
}

/** Whether an import or re-export brings a value (not only types) in. */
function bringsValue(node) {
  if (node.importKind === "type" || node.exportKind === "type") return false;
  const specifiers = node.specifiers ?? [];
  if (node.type === "ImportDeclaration" && specifiers.length === 0) return true;
  if (node.type === "ExportAllDeclaration") return true;
  return specifiers.length === 0 || specifiers.some((s) => s.importKind !== "type" && s.exportKind !== "type");
}

/** @type {import("eslint").Rule.RuleModule} */
export const noDesktopBridge = {
  meta: {
    type: "problem",
    docs: { description: "The desktop bridge is read only inside src/platform." },
    schema: [],
    messages: {
      name: "`hearthDesktop` is the desktop bridge, read only in src/platform: ask the Platform (`platform()`, `usePlatform()`) instead.",
      bridge: "A value from {{source}} is the desktop bridge, read only in src/platform: ask the Platform instead (its types may be imported anywhere).",
      accessors: "{{source}} was replaced by the Platform (`@/platform`).",
    },
  },
  create(context) {
    const settings = context.settings?.hearthRatchet ?? {};
    const root = settings.root ?? REPO;
    const ratchet = ratchetFor(RULE, context.filename, { ...(settings.dir ? { dir: settings.dir } : {}), root });
    if (!ratchet.on || !reads(ratchet.file)) return {};

    function report(node, messageId, data) {
      if (ratchet.allows(`${messageId}:${context.sourceCode.getText(node)}`)) return;
      context.report({ node, messageId, data });
    }

    function checkSource(node, source, value) {
      if (!source || typeof source.value !== "string") return;
      const module = target(source.value, ratchet.file, root);
      if (!module) return;
      if (OLD_ACCESSORS.test(module)) report(node, "accessors", { source: source.value });
      else if (module === BRIDGE && value) report(node, "bridge", { source: source.value });
    }

    return {
      Identifier(node) {
        // (a shorthand `{ hearthDesktop }` is one name, though its key and value are two nodes)
        if (node.name === "hearthDesktop" && !(node.parent?.type === "Property" && node.parent.shorthand && node.parent.value === node)) report(node, "name");
      },
      Literal(node) {
        if (node.value === "hearthDesktop") report(node, "name");
      },
      ImportDeclaration(node) {
        checkSource(node, node.source, bringsValue(node));
      },
      ExportNamedDeclaration(node) {
        if (node.source) checkSource(node, node.source, bringsValue(node));
      },
      ExportAllDeclaration(node) {
        checkSource(node, node.source, bringsValue(node));
      },
      ImportExpression(node) {
        if (node.source.type === "Literal") checkSource(node, node.source, true);
      },
    };
  },
};
