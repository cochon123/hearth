/**
 * Rule `hearth/words-from-tables` (docs/rebuild/step6-layouts.md, 2.3): a sentence a person reads comes from the tables of `packages/words`, never from a literal in the code.
 *
 * In the UI folders the plan names (`READS` below), it refuses:
 * - JSX text with a letter in it;
 * - a literal (or a template with a letter in it) given to a person-facing attribute: `aria-label`, `aria-description`, `aria-valuetext`, `aria-roledescription`, `title`, `placeholder`, `alt`,
 *   `label`;
 * - a literal under a person-facing key: `label`, `title`, `message`, `description`, `suggestion`, `hint`, `notice`, `note`, `detail`, `buttons`;
 * - a literal given to `say()` (it takes a code and its parameters) or to a native dialog (`dialog.showErrorBox`, `showMessageBox`, `showOpenDialog`, `showSaveDialog`).
 * A literal on either side of a `?:`, `||` or `??` counts as given.
 *
 * What the tree held when the rule was switched on is on its allow-list (`eslint-rules/allowlists/words-from-tables.json`), by fingerprint of the text and count, file by file (`./ratchet.mjs`): a
 * literal not on it fails, even where an old one in the same file went, and a literal moved to another file fails too. The list only shrinks. While it is off, the rule reports nothing.
 */
import { ratchetFor } from "./ratchet.mjs";

export const RULE = "words-from-tables";

/** The folders whose words a person reads (the AI's own words, its prompt, skills and tool descriptions, stay out: the AI always reads English). Tests, fixtures and stories are not read. */
const READS = [/^src\/editor\//, /^src\/explore\//, /^src\/three\//, /^src\/systems\/.*\.tsx$/, /^src\/components\//, /^src\/shell\//, /^src\/platform\//, /^src\/agent\//, /^src\/service\//, /^desktop\//];
const SKIPS = [/\.(test|spec|stories)\.[cm]?[jt]sx?$/, /\.fixtures?\.[cm]?[jt]sx?$/, /\/(fixtures|__fixtures__|__golden__|__inventory__)\//, /^src\/agent\/prompt\.ts$/, /^src\/agent\/(skills|tools)\//, /guidance/, /^desktop\/(dist|resources)\//];

export const ATTRIBUTES = new Set(["aria-label", "aria-description", "aria-valuetext", "aria-roledescription", "title", "placeholder", "alt", "label"]);
export const KEYS = new Set(["label", "title", "message", "description", "suggestion", "hint", "notice", "note", "detail", "buttons"]);
const DIALOGS = new Set(["showErrorBox", "showMessageBox", "showMessageBoxSync", "showOpenDialog", "showOpenDialogSync", "showSaveDialog", "showSaveDialogSync"]);

const LETTER = /\p{L}/u;

/** Whether the rule reads a file, by its path from the repository's root. */
export function reads(file) {
  return READS.some((r) => r.test(file)) && !SKIPS.some((r) => r.test(file));
}

/** The literal texts an expression gives: itself, both sides of a `?:`, `||`, `??`, the items of an array; a template's text with `{}` where its expressions are. */
function textsOf(node) {
  if (!node) return [];
  switch (node.type) {
    case "Literal":
      return typeof node.value === "string" ? [{ node, text: node.value }] : [];
    case "TemplateLiteral":
      return [{ node, text: node.quasis.map((q) => q.value.cooked ?? q.value.raw).join("{}") }];
    case "ConditionalExpression":
      return [...textsOf(node.consequent), ...textsOf(node.alternate)];
    case "LogicalExpression":
      return [...textsOf(node.left), ...textsOf(node.right)];
    case "ArrayExpression":
      return node.elements.flatMap(textsOf);
    case "TSAsExpression":
    case "TSSatisfiesExpression":
    case "TSNonNullExpression":
      return textsOf(node.expression);
    case "JSXExpressionContainer":
      return textsOf(node.expression);
    default:
      return [];
  }
}

function keyName(property) {
  if (property.computed) return property.key.type === "Literal" ? String(property.key.value) : null;
  return property.key.type === "Identifier" ? property.key.name : property.key.type === "Literal" ? String(property.key.value) : null;
}

function calleeName(callee) {
  if (callee.type === "Identifier") return callee.name;
  if (callee.type === "MemberExpression" && !callee.computed && callee.property.type === "Identifier") return callee.property.name;
  return null;
}

/** @type {import("eslint").Rule.RuleModule} */
export const wordsFromTables = {
  meta: {
    type: "problem",
    docs: { description: "Sentences a person reads come from the tables of packages/words." },
    schema: [],
    messages: {
      literal: "\"{{text}}\" is written in the code: a person reads it, so it comes from the tables of packages/words ({{where}}).",
    },
  },
  create(context) {
    const settings = context.settings?.hearthRatchet ?? {};
    const root = settings.root;
    const ratchet = ratchetFor(RULE, context.filename, { ...(settings.dir ? { dir: settings.dir } : {}), ...(root ? { root } : {}) });
    if (!ratchet.on || !reads(ratchet.file)) return {};

    function check(found, where) {
      for (const { node, text } of found) {
        if (!LETTER.test(text)) continue;
        if (ratchet.allows(text)) continue;
        context.report({ node, messageId: "literal", data: { text: text.replace(/\s+/g, " ").trim().slice(0, 60), where } });
      }
    }

    return {
      JSXText(node) {
        check([{ node, text: node.value }], "text on screen");
      },
      JSXAttribute(node) {
        const name = node.name.type === "JSXIdentifier" ? node.name.name : null;
        if (name && ATTRIBUTES.has(name)) check(textsOf(node.value), `the ${name} attribute`);
      },
      Property(node) {
        const name = keyName(node);
        if (name && KEYS.has(name) && node.parent.type === "ObjectExpression") check(textsOf(node.value), `under "${name}"`);
      },
      CallExpression(node) {
        const name = calleeName(node.callee);
        if (name === "say") check(node.arguments.flatMap(textsOf), "given to say(), which takes a code");
        else if (name && DIALOGS.has(name)) check(node.arguments.flatMap(textsOf), `given to the native dialog ${name}`);
      },
    };
  },
};
