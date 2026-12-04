/**
 * Readable, stable names for everything in a house.
 *
 * A name belongs to one piece and depends only on what that piece is called, where it is and its own id, so an
 * edit somewhere else in the house does not rename it. Names that are already readable ids are kept as they are.
 * The one time a name can change is when two pieces would otherwise share it: then both are told apart by a short
 * tail of their id. Rooms and other named pieces take their name; everything else is "<storey>_<kind>_<tail>".
 */
import type { HouseModel } from "@hearth/engine/src/core/model/types";
import { NAME, isReferenceKey, type Json } from "./value";

const RESERVED = new Set(["true", "false", "null", "house", "setting", "settings", "level", "hearth", "hearth_text"]);

/**
 * Ids that already read well: lower case, words and digits, and not the random tail Hearth itself puts on the ids it makes
 * (exactly ten hexadecimal characters after the last underscore). A name someone chose is never mistaken for one of those.
 */
function readableId(id: string): boolean {
  return /^[a-z][a-z0-9_]*$/.test(id) && !/_[0-9a-f]{10}$/.test(id) && !RESERVED.has(id);
}

export function slug(text: string): string {
  const out = text
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "");
  if (!out) return "";
  return /^[a-z]/.test(out) ? out : `n${out}`;
}

/** The random part of an id, for telling two alike pieces apart. */
function tailOf(id: string): string {
  const part = id.includes("_") ? id.slice(id.lastIndexOf("_") + 1) : id;
  const clean = part.toLowerCase().replace(/[^a-z0-9]/g, "");
  return clean || "x";
}

export interface Names {
  levels: Map<string, string>;
  elements: Map<string, string>;
}

/** Every text found where an id is expected but that is not the id of anything: these must never become a name. */
function strayReferences(model: HouseModel, known: ReadonlySet<string>): Set<string> {
  const stray = new Set<string>();
  const walk = (value: unknown, reference: boolean): void => {
    if (typeof value === "string") {
      if (reference && !known.has(value)) stray.add(value);
    } else if (Array.isArray(value)) {
      for (const item of value) walk(item, reference);
    } else if (value && typeof value === "object") {
      for (const [key, inner] of Object.entries(value as Record<string, unknown>)) walk(inner, isReferenceKey(key));
    }
  };
  for (const element of Object.values(model.elements)) {
    for (const [key, value] of Object.entries(element)) if (key !== "id") walk(value, isReferenceKey(key));
  }
  for (const level of model.levels) {
    for (const [key, value] of Object.entries(level)) if (key !== "id") walk(value, isReferenceKey(key));
  }
  return stray;
}

export function assignNames(model: HouseModel): Names {
  const levelIds = new Set(model.levels.map((l) => l.id));
  const known = new Set<string>([...levelIds, ...Object.keys(model.elements)]);
  // Text that sits where an id is expected but is not an id (a catalogue code, a dangling id) must never become a name,
  // or reading the text back could not tell the two apart.
  const taken = new Set<string>([...RESERVED, ...strayReferences(model, known)]);
  const selfNamed = (id: string) => readableId(id) && !taken.has(id);

  const levels = new Map<string, string>();
  const elements = new Map<string, string>();
  const selfNames = new Set<string>();
  for (const id of [...levelIds, ...Object.keys(model.elements)].sort()) {
    if (!selfNamed(id) || selfNames.has(id)) continue;
    selfNames.add(id);
    (levelIds.has(id) ? levels : elements).set(id, id);
  }
  for (const name of selfNames) taken.add(name);

  const claim = (wanted: string): string => {
    let name = wanted;
    let n = 2;
    while (taken.has(name)) name = `${wanted}_${n++}`;
    taken.add(name);
    return name;
  };

  // Storeys first, in id order so the result does not depend on how the list is arranged.
  const orderedLevels = [...model.levels].filter((l) => !levels.has(l.id)).sort((a, b) => (a.id < b.id ? -1 : 1));
  const levelBase = (l: HouseModel["levels"][number]) => slug(l.name) || `level_${l.order}`;
  const levelCount = new Map<string, number>();
  for (const level of orderedLevels) levelCount.set(levelBase(level), (levelCount.get(levelBase(level)) ?? 0) + 1);
  for (const level of orderedLevels) {
    const base = levelBase(level);
    levels.set(level.id, levelCount.get(base) === 1 && !taken.has(base) ? claim(base) : "");
  }
  for (const level of orderedLevels) if (!levels.get(level.id)) levels.set(level.id, claim(`${levelBase(level)}_${tailOf(level.id)}`));

  // Pieces: a named one tries its name, then "<storey>_<name>", then that with a tail; one without a name is always
  // "<storey>_<kind>_<tail>". A name wanted by two pieces goes to neither until the next, longer choice.
  const levelName = (levelId: string) => levels.get(levelId) ?? (slug(levelId) || "outside");
  const options = new Map<string, string[]>();
  for (const piece of Object.values(model.elements)) {
    if (elements.has(piece.id)) continue;
    const kind = slug(piece.kind.replace(/\./g, "_")) || "piece";
    const level = levelName(piece.levelId);
    const own = typeof piece.name === "string" ? slug(piece.name) : "";
    const tail = tailOf(piece.id);
    options.set(piece.id, own ? [own, `${level}_${own}`, `${level}_${own}_${tail}`] : [`${level}_${kind}_${tail}`]);
  }
  const pending = [...options.keys()].sort();
  for (let round = 0; pending.length > 0; round++) {
    const choice = (id: string) => options.get(id)![Math.min(round, options.get(id)!.length - 1)]!;
    const wanting = new Map<string, number>();
    for (const id of pending) wanting.set(choice(id), (wanting.get(choice(id)) ?? 0) + 1);
    for (const id of [...pending]) {
      const last = round >= options.get(id)!.length - 1;
      if (last || (wanting.get(choice(id)) === 1 && !taken.has(choice(id)))) {
        elements.set(id, claim(choice(id)));
        pending.splice(pending.indexOf(id), 1);
      }
    }
  }
  return { levels, elements };
}

/** A name for a new piece, which the person or the script did not give one. */
export function freshName(base: string, taken: ReadonlySet<string>): string {
  const stem = slug(base) || "piece";
  let n = 1;
  while (taken.has(`${stem}_${n}`)) n += 1;
  return `${stem}_${n}`;
}

export function isValidName(text: string): boolean {
  return NAME.test(text) && !RESERVED.has(text);
}

export type { Json };
