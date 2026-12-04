/**
 * The ids a reader of the building is given for what the building's products are made from, found from the document alone.
 *
 * What a person selects, hides, names to the assistant, or paints a finish on is keyed by the id the app's shape of the house gives it (`toEngine`, `adapter/engine.ts`). That id is the document's own, with
 * two exceptions the shape makes and the document does not store: a wall of the shape is a *run* of the document's pieces (`wallRuns`, found, never stored), and a plumbing stack is one element for each
 * storey it crosses (`<stack>@<storey>`). A level is its storey (`toEngine` gives a level the storey's id). Nothing here is carried from an importer or from a shadow of an old house: it is the
 * document, asked.
 */
import type { Doc } from "../schema/shapes";
import { wallRuns } from "../runs";
import { stackStoreys } from "./engine";

export interface ShapeIds {
  /**
   * The id the shape gives a document entity (`walls/<id>`, `openings/<id>`, ...): the entity's own, a wall's run, a stack's first element. Null for a source that names no entity of the document (a soft line,
   * an id that is not there). It does **not** know which entities the shape leaves out (a room with no walls round it, a pipe the shape cannot place, a fitting of a kind it does not know): for those it gives
   * the id the shape would have given had it kept them, and the reader that asks finds no element by it. The shape's own rules for leaving a thing out are not copied here.
   */
  idOf(source: string): string | null;
  /** For an entity that is several elements of the shape (a stack is one on each storey it crosses): all of them; empty for every other. */
  idsOf(source: string): readonly string[];
  /** A level and the storey it is: the same id on both sides, for every storey of the document. */
  storeyOfLevel: ReadonlyMap<string, string>;
  levelOfStorey: ReadonlyMap<string, string>;
}

/** The collections of the document a source names, by the word the building's products use for them (a product cites `furnishings/<id>`; the visit asks for `furniture/<id>`: both). */
const COLLECTION: Record<string, keyof Doc> = {
  openings: "openings",
  spaces: "spaces",
  roofs: "roofs",
  furniture: "furnishings",
  furnishings: "furnishings",
  fixtures: "fixtures",
  posts: "posts",
  beams: "beams",
  runs: "runs",
  fittings: "fittings",
  lines: "lines",
};

const cache = new WeakMap<Doc, ShapeIds>();

export function shapeIdsOf(doc: Doc): ShapeIds {
  const held = cache.get(doc);
  if (held) return held;
  // found on first use: a house that only draws pieces asks for none of it, and the runs are the dear part
  let runs: ReturnType<typeof wallRuns> | null = null;
  const stackIds = (id: string): string[] => {
    const stack = doc.stacks[id];
    return stack ? stackStoreys(doc, stack).map((s) => `${id}@${s.id}`) : [];
  };
  const split = (source: string): [string, string] | null => {
    const slash = source.indexOf("/");
    return slash < 0 ? null : [source.slice(0, slash), source.slice(slash + 1)];
  };
  const idOf = (source: string): string | null => {
    const parts = split(source);
    if (!parts) return null;
    const [kind, id] = parts;
    if (kind === "walls") return (runs ??= wallRuns(doc)).of.get(id as never)?.id ?? null;
    if (kind === "stacks") return stackIds(id)[0] ?? null;
    const collection = COLLECTION[kind];
    return collection && (doc[collection] as Record<string, unknown>)[id] !== undefined ? id : null;
  };
  const idsOf = (source: string): readonly string[] => {
    const parts = split(source);
    return parts && parts[0] === "stacks" ? stackIds(parts[1]) : [];
  };
  const storeyOfLevel = new Map<string, string>();
  for (const id of Object.keys(doc.storeys)) storeyOfLevel.set(id, id);
  const made: ShapeIds = { idOf, idsOf, storeyOfLevel, levelOfStorey: storeyOfLevel };
  cache.set(doc, made);
  return made;
}
