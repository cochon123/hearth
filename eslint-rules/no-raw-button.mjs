/**
 * Rule `hearth/no-raw-button` (docs/rebuild/step6-layouts.md, 2.4): no `<button>` outside `src/components/ui`.
 *
 * Every control is the kit's Button. The kit's own folder is the one place a `<button>` belongs, so those files are not read and are not on the allow-list. Everything else under `src/` and `desktop/` is read, tests included.
 *
 * What the tree held when the rule was switched on is on its allow-list (`eslint-rules/allowlists/no-raw-button.json`), by fingerprint of the whole element (its spaces folded) and count, file by file (`./ratchet.mjs`). A button not on the list fails, even where an old one in the same file went, and a button moved to another file fails too. The list only shrinks. While it is off, the rule reports nothing.
 */
import { ratchetFor } from "./ratchet.mjs";

export const RULE = "no-raw-button";

/** The design kit. A `<button>` here is the one Button, so the rule does not read it and does not record it. */
const KIT = /^src\/components\/ui\//;

/** Whether the rule reads a file, by its path from the repository's root. */
export function reads(file) {
  return !KIT.test(file);
}

/** @type {import("eslint").Rule.RuleModule} */
export const noRawButton = {
  meta: {
    type: "problem",
    docs: { description: "Every button is the design kit's Button." },
    schema: [],
    messages: {
      raw: "This is a raw <button>. Use the design kit's Button.",
    },
  },
  create(context) {
    const settings = context.settings?.hearthRatchet ?? {};
    const root = settings.root;
    const ratchet = ratchetFor(RULE, context.filename, { ...(settings.dir ? { dir: settings.dir } : {}), ...(root ? { root } : {}) });
    if (!ratchet.on || !reads(ratchet.file)) return {};

    return {
      JSXElement(node) {
        const name = node.openingElement?.name;
        if (!name || name.type !== "JSXIdentifier" || name.name !== "button") return;
        // The whole element, not the opening tag: a new button fails even when another in the file looks similar.
        const text = context.sourceCode.getText(node);
        if (ratchet.allows(text)) return;
        context.report({ node, messageId: "raw" });
      },
    };
  },
};
