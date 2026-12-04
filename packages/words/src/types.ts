/**
 * Everything Hearth says is a code and its parameters (docs/rebuild/step6-layouts.md, 2.3). The tables turn them into words in the person's language; the engine, the service and the desktop's main
 * process speak in codes.
 */

/** A language the tables can speak. `qps` is the pseudo-locale: English with every message wrapped and accented (`⟦Ŵàłł⟧`), so a sentence that skips the tables shows. */
export type Language = "en" | "qps";

/** A unit of a measured value: the ledger's closed list. */
export type Unit = "mm" | "mm2" | "m2" | "m3" | "percent" | "ratio" | "count" | "fixture-units" | "va" | "amp" | "awg" | "cfm" | "lps" | "watt" | "degree" | "u-value" | "yes-no";

/** A measured value: written in the house's units (metric or imperial) with the language's separators ("3,20 m" in French). */
export interface Measure {
  value: number;
  unit: Unit;
}

/** An amount of money: written in its currency with the language's format ("1 234,56 $" in fr-CA). */
export interface Money {
  amount: number;
  currency: string;
}

/** A moment, written relative to now by the language's own words ("yesterday at 11:42"). */
export interface When {
  at: number;
}

/** A thing of the house, written as its name from the house. Names are the person's data and are never translated; `kind` lets a language pick the article ("ce mur", "cette fenêtre"). */
export interface Ref {
  ref: "element" | "room" | "storey" | "house";
  id: string;
  kind?: string;
}

export type Param = string | number | Measure | Money | When | Ref;

/** How a house writes measures. */
export type DisplayUnits = "metric" | "imperial";

/**
 * A message as it is written in a table: ICU MessageFormat (plural, select, selectordinal, number, date). A source table is a tree of them; the compiled table is flat, its keys the paths joined by
 * dots.
 */
export interface SourceTable {
  readonly [key: string]: string | SourceTable;
}

/** The dotted paths of the messages of a source table. */
export type Leaves<T, P extends string = ""> = {
  [K in keyof T & string]: T[K] extends string ? `${P}${K}` : Leaves<T[K], `${P}${K}.`>;
}[keyof T & string];

/** A message compiled at build time (Lingui's compiled form): plain text, or text and placeholders. No message parser runs in the studio. */
export type CompiledMessage = string | readonly CompiledPart[];
export type CompiledPart = string | readonly [name: string, format?: string, options?: Readonly<Record<string, unknown>>];
