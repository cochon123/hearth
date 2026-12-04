/**
 * Rule `hearth/layout-reads` (docs/rebuild/step6-layouts.md, 2.1): nothing asks which layout is active. A part asks its layout for what differs (the arrangement, the actions, the profile, the
 * tools), and only the layouts turn the chosen mode into a layout. Everywhere in `src/` and `desktop/` it refuses:
 * - a read of `mode` from the experience store: `useExperienceStore.getState().mode`, a selector or a subscriber that reads `.mode` from the state it is given, and the same through a name the state
 *   was kept in or a destructuring of it;
 * - a read of a layout's `id` from `useLayout()`, `useChosenLayout()`, `currentLayout()` or `layoutFor()`, directly, through a name, or destructured;
 * - a read of the page's layout attribute (`data-hearth-layout`, and the old `data-hearth-mode`), by `dataset` or by its name.
 * Left out: the layouts (`src/shell/layouts/`), which make the choice; the mode setting (the experience store and the settings row); the onboarding chooser; tests, which check what was chosen. The
 * root and the provider in `src/shell/` may read the layout's id and write the attribute.
 *
 * Its allow-list (`eslint-rules/allowlists/layout-reads.json`, `./ratchet.mjs`) holds what the tree had when the rule was switched on, and only shrinks.
 */
import { ratchetFor, REPO } from "./ratchet.mjs";

export const RULE = "layout-reads";

const READS = [/^src\//, /^desktop\//];
const SKIPS = [
  /^src\/shell\/layouts\//,
  /^src\/editor\/experience\/store\.ts$/,
  /^src\/editor\/settings\/StudioSettings\.tsx$/,
  /^src\/editor\/onboarding\/(OnboardingFlow\.tsx|rules\.ts)$/,
  /\.test\.[cm]?[jt]sx?$/,
  /^desktop\/(dist|resources)\//,
];
/** The root and the provider hand the layout down and mark the page with it. */
const SHELL = /^src\/shell\//;

const STORE = "useExperienceStore";
const LAYOUT_CALLS = new Set(["useLayout", "useChosenLayout", "currentLayout", "layoutFor"]);
const ATTRIBUTES = new Set(["data-hearth-layout", "data-hearth-mode"]);
const DATASET_KEYS = new Set(["hearthLayout", "hearthMode"]);

/** Whether the rule reads a file, by its path from the repository's root. */
export function reads(file) {
  return READS.some((r) => r.test(file)) && !SKIPS.some((r) => r.test(file));
}

function propertyName(member) {
  if (!member.computed) return member.property.type === "Identifier" ? member.property.name : null;
  return member.property.type === "Literal" && typeof member.property.value === "string" ? member.property.value : null;
}

function keyName(property) {
  if (property.type !== "Property") return null;
  if (!property.computed && property.key.type === "Identifier") return property.key.name;
  return property.key.type === "Literal" && typeof property.key.value === "string" ? property.key.value : null;
}

const isIdentifier = (node, name) => node?.type === "Identifier" && node.name === name;

/** `useExperienceStore.<method>` */
function isStoreMember(node, method) {
  return node?.type === "MemberExpression" && isIdentifier(node.object, STORE) && propertyName(node) === method;
}

/** `useExperienceStore.getState()`, or `useExperienceStore()` with no selector: the whole state, mode included. */
function isWholeState(node) {
  if (node?.type !== "CallExpression") return false;
  return isStoreMember(node.callee, "getState") || (isIdentifier(node.callee, STORE) && node.arguments.length === 0);
}

function isLayoutCall(node) {
  return node?.type === "CallExpression" && node.callee.type === "Identifier" && LAYOUT_CALLS.has(node.callee.name);
}

const namesAttribute = (text) => [...ATTRIBUTES].some((attribute) => text.includes(attribute));

const isFunction = (node) => node?.type === "ArrowFunctionExpression" || node?.type === "FunctionExpression";

/** The functions a store call hands the state to: a selector (also one wrapped once, as in `useShallow(...)`) or a subscriber. */
function stateReaders(call) {
  const first = call.arguments[0];
  if (isFunction(first)) return [first];
  if (first?.type === "CallExpression" && isFunction(first.arguments[0])) return [first.arguments[0]];
  return [];
}

/** @type {import("eslint").Rule.RuleModule} */
export const layoutReads = {
  meta: {
    type: "problem",
    docs: { description: "Only the layouts read which mode is shown." },
    schema: [],
    messages: {
      mode: "Only the layouts read which mode is chosen (src/shell/layouts/). Ask the layout for what differs: useArrangement(), useActions(), useProfile(), useTools(), or currentLayout() outside React.",
      layoutId: "A part asks its layout for what differs (its arrangement, actions, profile or tools), never which layout it is.",
      attribute: "The page's layout attribute is for the checks that drive the studio from outside. Inside it, ask the layout for what differs.",
    },
  },
  create(context) {
    const settings = context.settings?.hearthRatchet ?? {};
    const root = settings.root ?? REPO;
    const ratchet = ratchetFor(RULE, context.filename, { ...(settings.dir ? { dir: settings.dir } : {}), root });
    if (!ratchet.on || !reads(ratchet.file)) return {};
    const inShell = SHELL.test(ratchet.file);
    const source = context.sourceCode;

    function report(node, messageId) {
      if (ratchet.allows(`${messageId}:${source.getText(node)}`)) return;
      context.report({ node, messageId });
    }

    /** Every `name.<prop>` read through the names `declared` brings in. */
    function checkUses(declared, prop, messageId) {
      for (const variable of source.getDeclaredVariables(declared)) {
        for (const ref of variable.references) {
          const use = ref.identifier.parent;
          if (use?.type === "MemberExpression" && use.object === ref.identifier && propertyName(use) === prop) report(use, messageId);
        }
      }
    }

    /** `{ <prop> }` taken out of a pattern, or uses of the name the value is kept in. */
    function checkBinding(pattern, declared, prop, messageId) {
      if (pattern.type === "ObjectPattern") {
        for (const property of pattern.properties) if (keyName(property) === prop) report(property, messageId);
      } else if (pattern.type === "Identifier") {
        checkUses(declared, prop, messageId);
      }
    }

    return {
      CallExpression(node) {
        if (!isIdentifier(node.callee, STORE) && !isStoreMember(node.callee, "subscribe")) return;
        for (const fn of stateReaders(node)) {
          for (const param of fn.params) {
            if (param.type === "ObjectPattern") checkBinding(param, fn, "mode", "mode");
          }
          checkUses(fn, "mode", "mode");
        }
      },
      MemberExpression(node) {
        const name = propertyName(node);
        if (name === "mode" && isWholeState(node.object)) report(node, "mode");
        else if (name === "id" && !inShell && isLayoutCall(node.object)) report(node, "layoutId");
        else if (name && DATASET_KEYS.has(name) && !inShell && node.object.type === "MemberExpression" && propertyName(node.object) === "dataset") {
          const written = node.parent?.type === "AssignmentExpression" && node.parent.left === node;
          if (!written) report(node, "attribute");
        }
      },
      VariableDeclarator(node) {
        if (isWholeState(node.init)) checkBinding(node.id, node, "mode", "mode");
        else if (!inShell && isLayoutCall(node.init)) checkBinding(node.id, node, "id", "layoutId");
      },
      Literal(node) {
        if (!inShell && typeof node.value === "string" && namesAttribute(node.value)) report(node, "attribute");
      },
      TemplateElement(node) {
        if (!inShell && namesAttribute(node.value.cooked ?? node.value.raw)) report(node, "attribute");
      },
    };
  },
};
