/**
 * What an obligation is, said the same on every run, for freezing a ledger and holding another to it (`ledger-freeze.ts`, `ledger-frozen.test.ts`).
 *
 * A sample house mints random ids for some of its things (`elcirc_a8c0469e34`), so the same house is a different set of ids each time. Collapsing every such id to `_#` makes a frozen row the same on
 * every run and loses which thing the row is about: three circuits become one row three times over, and swapping which of them fails changes nothing. Here a random id is named by what the thing is
 * and where it is: its element, whole, with every random id inside it (the circuit's panel, the opening's wall, the level) named the same way one step down. Two things that agree in every
 * property and every place are interchangeable, and are told apart only by their order (`.1`, `.2`), which cannot matter between them.
 */
import { createHash } from "node:crypto";
import type { HouseModel } from "@hearth/engine/src/core/model/types";
import type { Obligation } from "../../packages/rules/src/index";

/** The ids a house makes up at random: a word, an underscore, and eight to twelve hex digits. */
export const RANDOM_ID = /(?<![A-Za-z0-9_])[a-z]+(?:_[a-z]+)*_[0-9a-f]{8,12}(?![0-9a-z])/g;

const sorted = (value: unknown): unknown =>
  Array.isArray(value) ? value.map(sorted)
    : value && typeof value === "object" ? Object.fromEntries(Object.entries(value as Record<string, unknown>).sort(([a], [b]) => (a < b ? -1 : 1)).map(([k, v]) => [k, sorted(v)]))
      : value;
const hash = (text: string): string => createHash("sha1").update(text).digest("hex").slice(0, 8);
const prefixOf = (id: string): string => id.replace(/_[0-9a-f]{8,12}$/, "");

/** `id`s of a house, as `named(text)` says them: every random id in `text` replaced by what the thing is. Throws on a random id of a thing the house does not have (it would be collapsed, silently). */
export function identityOf(house: HouseModel): ((text: string) => string) & { names: ReadonlyMap<string, string> } {
  const names = new Map<string, string>();
  const levels = [...house.levels].sort((a, b) => a.order - b.order);
  levels.forEach((l, i) => { if (RANDOM_ID.test(l.id)) names.set(l.id, `level#${i}`); RANDOM_ID.lastIndex = 0; });
  const elements = Object.values(house.elements).filter((e) => { const r = RANDOM_ID.test(e.id); RANDOM_ID.lastIndex = 0; return r; });
  const body = (value: unknown, say: (id: string) => string): string => JSON.stringify(sorted(value)).replace(RANDOM_ID, (id) => say(id));
  // the first step: each element with every random id inside it left as `_#` (so it does not depend on what another is called)
  const first = new Map(elements.map((e) => [e.id, hash(body(e, (id) => names.get(id) ?? "_#"))]));
  // the second: the same with each random id inside it named by the first step's name of the thing it points at. Every one is worked out before any is given, so that no name depends on the
  // order the ids happen to sort in (they are random).
  const second = new Map(elements.map((e) => [e.id, `${prefixOf(e.id)}~${hash(body(e, (id) => names.get(id) ?? (first.has(id) ? `${prefixOf(id)}~${first.get(id)}` : "_#")))}`]));
  // two things that agree in everything are told apart by their order, which cannot matter between them
  const count = new Map<string, number>();
  for (const name of second.values()) count.set(name, (count.get(name) ?? 0) + 1);
  const given = new Map<string, number>();
  for (const e of [...elements].sort((a, b) => (a.id < b.id ? -1 : 1))) {
    const name = second.get(e.id)!;
    const n = (given.get(name) ?? 0) + 1;
    given.set(name, n);
    names.set(e.id, count.get(name)! === 1 ? name : `${name}.${n}`);
  }
  const say = (text: string) => text.replace(RANDOM_ID, (id) => {
    // a stack of the building is named `stack_<the drawn stack>` by the importer: it is the same thing, said as the building says it
    const named = names.get(id) ?? (id.startsWith("stack_") && names.has(id.slice("stack_".length)) ? `stack_${names.get(id.slice("stack_".length))}` : undefined);
    if (!named) throw new Error(`The id ${id} names nothing this house has, so it cannot be told apart from another: it would be collapsed.`);
    return named;
  });
  return Object.assign(say, { names: names as ReadonlyMap<string, string> });
}

export const classOf = (o: Obligation): string =>
  o.state === "failed" ? "failed" : o.state === "needs-input" ? "needs-input" : o.provisional ? "provisional" : o.basis.jurisdiction === "us" ? "proven-us" : "proven";

/**
 * One obligation as a frozen row: which one it is (its id, the elements it is about, the storey and the room), where it stands (state and class), and what it rests on (the kind of basis, the
 * clause, whose rule, the record, the stand-in). A row changes when any of them does.
 */
/** Slice 3 measures these debts on the compiled building. The old freeze predates the numbers. */
export const STRUCTURE_KINDS = new Set([
  "structure.footing", "structure.load-path", "structure.floor-span", "structure.roof-span",
  "structure.roof-edge-support", "structure.stair-opening-support", "structure.lateral-bracing",
  "structure.lintel", "structure.lintel-size", "structure.lintel-bearing",
  "structure.beam-support", "structure.beam-bearing", "structure.beam-span", "structure.beam-size",
  "structure.post-size", "structure.post-height",
]);

export function rowOf(o: Obligation, said: (text: string) => string): string {
  return [
    said(o.id),
    o.elementIds.map(said).sort().join(","),
    o.levelId ? said(o.levelId) : "",
    o.roomId ? said(o.roomId) : "",
    o.state,
    classOf(o),
    o.basis.kind,
    o.basis.source ?? "",
    o.basis.jurisdiction ?? "",
    o.basis.record ?? "",
    o.basis.standIn ?? "",
    ...(STRUCTURE_KINDS.has(o.kind) ? [String(o.measured ?? ""), String(o.required ?? "")] : []),
  ].join("\t");
}

/** The row's older form, what `ledger-old.json` held first: the id with every random id collapsed, the state and the class. Used to show that a richer freeze is the same ledger. */
export const oldRowOf = (o: Obligation): string => `${o.id.replace(/_[0-9a-f]{8,12}(?![0-9a-z])/g, "_#")}\t${o.state}\t${classOf(o)}`;
