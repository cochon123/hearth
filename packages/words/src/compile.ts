/**
 * How a source table becomes a compiled one (`scripts/compile.ts` writes them; `compile.test.ts` checks they are up to date). Only the build and the tests load this file and Lingui's compiler:
 * the studio loads the compiled tables.
 */
import { compileMessage } from "@lingui/message-utils/compileMessage";
import type { CompiledMessage, SourceTable } from "./types";

/** The languages that have source tables. The pseudo-locale has none: it is made from English when it is spoken. */
export const SOURCE_LANGUAGES = ["en"] as const;

/** A source table's messages, flat: each key the path to it, joined by dots. */
export function flatten(table: SourceTable, prefix = ""): [string, string][] {
  const out: [string, string][] = [];
  for (const [key, value] of Object.entries(table)) {
    if (typeof value === "string") out.push([`${prefix}${key}`, value]);
    else out.push(...flatten(value, `${prefix}${key}.`));
  }
  return out;
}

/**
 * A message compiled: plain text stays a string (it needs no formatting), anything else is Lingui's compiled form. A message with no placeholder must compile to its own text: an apostrophe or a brace
 * that ICU would read as syntax is a mistake in the table, not a quote.
 */
export function compile(code: string, text: string): CompiledMessage {
  const compiled = compileMessage(text) as unknown as CompiledMessage;
  if (typeof compiled === "string") return compiled;
  if (!compiled.every((p) => typeof p === "string")) return compiled;
  const plain = (compiled as string[]).join("");
  if (!/[{}]/.test(text) && plain !== text) throw new Error(`${code}: "${text}" does not compile to its own text (an apostrophe or brace read as ICU syntax).`);
  return plain;
}

/** The text of a compiled table's module. */
export function compiledTableSource(language: string, domain: string, source: SourceTable): string {
  const entries = flatten(source).map(([code, text]) => `  ${JSON.stringify(code)}: ${JSON.stringify(compile(`${language}/${domain}:${code}`, text))},`);
  return [
    `// Compiled from src/${language}/${domain}.ts by scripts/compile.ts. Do not edit: change the source table and run \`pnpm --filter @hearth/words compile\`.`,
    `import type { CompiledMessage, Leaves } from "../../types";`,
    `import type source from "../../${language}/${domain}";`,
    ``,
    `const table: Readonly<Record<Leaves<typeof source>, CompiledMessage>> = {`,
    ...entries,
    `};`,
    ``,
    `export default table;`,
    ``,
  ].join("\n");
}
