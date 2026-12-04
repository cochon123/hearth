/**
 * `@hearth/words`: everything Hearth says, as data (docs/rebuild/step6-layouts.md, 2.3). A sentence is a code and its parameters (`Said`); the tables put it in words in the person's language.
 *
 * This entry holds what the first screen needs: the runtime, the formats, and the `shell` table. The other tables load with the screens that use them: `@hearth/words/findings`, `/ledger`,
 * `/feedback`, `/catalogue`, `/chat`, `/walkthrough`, `/views`. No React here: the studio's hook is `useWords()` in `src/words`.
 */
import type catalogueTable from "./compiled/en/catalogue";
import type chatTable from "./compiled/en/chat";
import type feedbackTable from "./compiled/en/feedback";
import type findingsTable from "./compiled/en/findings";
import type formatsTable from "./compiled/en/formats";
import type ledgerTable from "./compiled/en/ledger";
import shellTable from "./compiled/en/shell";
import type viewsTable from "./compiled/en/views";
import type walkthroughTable from "./compiled/en/walkthrough";
import { formatMeasure, formatMoney, formatWhen, type MeasureOptions } from "./format";
import { domain, language, message, type Values } from "./runtime";
import type { Param, Ref } from "./types";

export * from "./types";
export { LANGUAGES, intlLocale, isLanguage, language, setLanguage, onLanguage, message, hasMessage, register, domain, type Domain, type Values } from "./runtime";
export { formats, formatNumber, formatMoney, formatMeasure, formatSize, formatWhen, formatWhenFull, formatDateTime, pluralCategory, numberFormat, dateFormat, type FormatOptions, type MeasureOptions } from "./format";
export { accent, pseudoMessage, outsideTables, PSEUDO_OPEN, PSEUDO_CLOSE } from "./pseudo";

export const shell = domain("shell", shellTable);

type CodesOf<D extends string, T> = `${D}:${keyof T & string}`;

/** Every code a table has, as `domain:code`. */
export type Code =
  | CodesOf<"shell", typeof shellTable>
  | CodesOf<"formats", typeof formatsTable>
  | CodesOf<"findings", typeof findingsTable>
  | CodesOf<"ledger", typeof ledgerTable>
  | CodesOf<"feedback", typeof feedbackTable>
  | CodesOf<"catalogue", typeof catalogueTable>
  | CodesOf<"chat", typeof chatTable>
  | CodesOf<"walkthrough", typeof walkthroughTable>
  | CodesOf<"views", typeof viewsTable>;

/** Something Hearth says: a code and its parameters, put in words where it is read, in that reader's language. */
export interface Said<C extends Code = Code> {
  code: C;
  params?: Readonly<Record<string, Param>>;
}

/** What a reader knows that a `Said` needs: the language, the house's units, the names of the house's things, and now. */
export interface SayContext extends MeasureOptions {
  nameOf?: (ref: Ref) => string | undefined;
  now?: number;
}

function written(param: Param, context: SayContext): string | number {
  if (typeof param === "string" || typeof param === "number") return param;
  if ("unit" in param) return formatMeasure(param, context);
  if ("currency" in param) return formatMoney(param, context);
  if ("at" in param) return formatWhen(param, context);
  return context.nameOf?.(param) ?? param.id;
}

/** A `Said` in words. Its domain's table must be loaded (its module imported). */
export function say(said: Said, context: SayContext = {}): string {
  const at = said.code.indexOf(":");
  const values: Record<string, string | number> = {};
  for (const [name, param] of Object.entries(said.params ?? {})) values[name] = written(param, context);
  return message(said.code.slice(0, at), said.code.slice(at + 1), values as Values, context.lang ?? language());
}


