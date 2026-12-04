import { defineConfig, globalIgnores } from "eslint/config";
import react from "eslint-plugin-react";
import reactHooks from "eslint-plugin-react-hooks";
import jsxA11y from "eslint-plugin-jsx-a11y";
import tseslint from "typescript-eslint";
import globals from "globals";
import { packageBoundary } from "./eslint-rules/package-boundary.mjs";
import { step6Rules } from "./eslint-rules/step6.mjs";

/** Hearth's own rules, one plugin object for every block that uses them (a plugin may be named in several blocks only as the same object). */
const hearth = { rules: { "package-boundary": packageBoundary, ...step6Rules } };

/** Libraries the screen-free packages (engine, rules) may not use, even for types. */
const SCREEN_LIBRARIES = ["react", "react-dom", "next", "lucide-react", "zustand", "three", "@react-three"];

const eslintConfig = defineConfig([
  {
    // React, its hooks and the accessibility rules that matter most, over every source file.
    files: ["**/*.{js,jsx,mjs,ts,tsx,mts,cts}"],
    plugins: { react, "react-hooks": reactHooks, "jsx-a11y": jsxA11y },
    languageOptions: { sourceType: "module", globals: { ...globals.browser, ...globals.node } },
    settings: { react: { version: "detect" } },
    rules: {
      ...react.configs.recommended.rules,
      ...reactHooks.configs.recommended.rules,
      "react/no-unknown-property": "off",
      "react/react-in-jsx-scope": "off",
      "react/prop-types": "off",
      "react/jsx-no-target-blank": "off",
      "jsx-a11y/alt-text": ["warn", { elements: ["img"], img: ["Image"] }],
      "jsx-a11y/aria-props": "warn",
      "jsx-a11y/aria-proptypes": "warn",
      "jsx-a11y/aria-unsupported-elements": "warn",
      "jsx-a11y/role-has-required-aria-props": "warn",
      "jsx-a11y/role-supports-aria-props": "warn",
    },
  },
  ...tseslint.configs.recommended,
  { rules: { "@typescript-eslint/no-unused-vars": "warn", "@typescript-eslint/no-unused-expressions": "warn" } },
  {
    // New code lives in packages/, and packages never import from src/.
    files: ["packages/**/*.{ts,tsx,mts,js,mjs}"],
    plugins: { hearth },
    rules: { "hearth/package-boundary": "error" },
  },
  {
    // The four rules of step 6 (docs/rebuild/step6-layouts.md, section 3.1), registered once for the app and the desktop shell. Each slice fills its own module (eslint-rules/<rule>.mjs), decides
    // there which files it reads, and switches it on in its own allow-list (eslint-rules/allowlists/<rule>.json); this block does not change again.
    files: ["src/**/*.{ts,tsx,mts}", "desktop/**/*.{ts,tsx,mts,mjs}"],
    plugins: { hearth },
    rules: { "hearth/no-desktop-bridge": "error", "hearth/words-from-tables": "error", "hearth/no-raw-button": "error", "hearth/layout-reads": "error" },
  },
  {
    files: ["packages/engine/**/*.{ts,tsx,mts,js,mjs}", "packages/rules/**/*.{ts,tsx,mts,js,mjs}", "packages/model/**/*.{ts,tsx,mts,js,mjs}", "packages/compiler/**/*.{ts,tsx,mts,js,mjs}", "packages/quantities/**/*.{ts,tsx,mts,js,mjs}", "packages/checks/**/*.{ts,tsx,mts,js,mjs}"],
    rules: { "hearth/package-boundary": ["error", { forbidden: SCREEN_LIBRARIES }] },
  },
  {
    // The look is how Hearth looks, for every renderer: three.js and nothing else. No React, nothing of the app, and none of the other packages (it is read by them, it reads none).
    files: ["packages/look/**/*.{ts,tsx,mts,js,mjs}"],
    rules: { "hearth/package-boundary": ["error", { forbidden: SCREEN_LIBRARIES.filter((name) => name !== "three") }] },
  },
  {
    files: ["packages/look/src/**/*.ts"],
    ignores: ["packages/look/src/**/*.test.ts"],
    rules: {
      "no-restricted-imports": ["error", { patterns: [
        { group: ["@hearth/*"], message: "The look reads no other package: the packages read the look." },
      ] }],
    },
  },
  {
    // The scene is the one package that may use three.js, and only that: plain geometry and materials, no React and no renderer wrapper. It reads the building through the compiler's public
    // exports, never the model, the engine or the rules, and never the compiler's files.
    files: ["packages/scene/**/*.{ts,tsx,mts,js,mjs}"],
    rules: { "hearth/package-boundary": ["error", { forbidden: SCREEN_LIBRARIES.filter((name) => name !== "three") }] },
  },
  {
    files: ["packages/scene/src/**/*.ts"],
    ignores: ["packages/scene/src/**/*.test.ts"],
    rules: {
      "no-restricted-imports": ["error", { patterns: [
        { group: ["@hearth/compiler/src", "@hearth/compiler/src/*"], message: "The scene reads the building through the compiler's public exports." },
        { group: ["@hearth/model", "@hearth/model/*", "@hearth/engine", "@hearth/engine/*", "@hearth/rules", "@hearth/rules/*"], message: "The scene reads the resolved building, not the document or the old engine." },
      ] }],
    },
  },
  {
    // The quantities reader reads the building through the compiler's public exports, never the model, the engine, the rules or the compiler's files, and it has no screen: not even three.js.
    files: ["packages/quantities/src/**/*.ts"],
    ignores: ["packages/quantities/src/**/*.test.ts"],
    rules: {
      "no-restricted-imports": ["error", { patterns: [
        { group: ["@hearth/compiler/src", "@hearth/compiler/src/*"], message: "The quantities reader reads the building through the compiler's public exports." },
        { group: ["@hearth/model", "@hearth/model/*", "@hearth/engine", "@hearth/engine/*", "@hearth/rules", "@hearth/rules/*"], message: "The quantities reader reads the resolved building, not the document or the old engine." },
      ] }],
    },
  },
  {
    // The compiler reads public model exports and the engine's measured-facts entry points: plumbing, structure, services and heating.
    files: ["packages/compiler/src/**/*.ts"],
    ignores: ["packages/compiler/src/**/*.test.ts"],
    rules: {
      "no-restricted-imports": ["error", { patterns: [
        { group: ["@hearth/model/src", "@hearth/model/src/*"], message: "The compiler reads the model only through its public exports." },
        { regex: "^@hearth/(?:engine(?:$|/(?!(?:structure|plumbing|services|hvac|finishes)$))|rules(?:$|/))", message: "The compiler may reuse only the engine's public measured-facts algorithms, never its house adapter or checks." },
      ] }],
    },
  },
  {
    // The new model reaches the engine and the rules only through its adapter (packages/model/src/adapter).
    files: ["packages/model/src/**/*.ts"],
    ignores: ["packages/model/src/adapter/**", "packages/model/src/**/*.test.ts"],
    rules: {
      "no-restricted-imports": ["error", { patterns: [{ group: ["@hearth/engine", "@hearth/engine/*", "@hearth/rules", "@hearth/rules/*"], message: "The model reaches the engine and the rules only through src/adapter." }] }],
    },
  },
  globalIgnores([
    // Build output.
    "out/**",
    "build/**",
    "dist/**",
    "release/**",
    "desktop/dist/**",
    "desktop/resources/**",
    // Local profiling bundles are generated output, not application source.
    ".hearth-perf/**",
    // The landing page is its own Next app with its own install.
    "site/**",
    // Local AI evaluations and their generated reports.
    "eval/**",
    // The plan-heat research lab: scripts and experiments, not the engine.
    "work/**",
  ]),
]);

export default eslintConfig;
