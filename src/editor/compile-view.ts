/**
 * The compiler's building of a house, made from what the app holds, and made again from the last one after an edit. React-free and store-free: a house and what it came from in, a
 * `CompiledHouse` out, so that a script can time it and a test can hold it to being the same as a whole compile (`compiled-house.ts` is the part that lives in the studio).
 *
 * Two ways in:
 *  - from the house alone (`compileHouse`): the old house goes through the model's importer and the compiler makes the building, whole. This is the way while the studio runs on the old house.
 *  - from the history (`compileLive`): the studio on the new model's history holds the document, so there is nothing to import. The first compile is whole; after an edit the compiler is given the
 *    entities the new entries' patches touched, as one net patch, and makes only the products those make out of date (`compileIncremental`: the same building, byte for byte, as a whole compile),
 *    and says which keys changed, so the scene drawn from the last building can replace only those meshes.
 */
import type { HouseModel } from "@/core/model/types";
import type { Compiled, ResolvedBuilding } from "@hearth/compiler";
import type { IdMaps } from "@hearth/model/adapter";
import type { Live } from "@hearth/model/live";

export interface CompiledHouse {
  /** The house this was made of: the version it answers for. */
  house: HouseModel;
  building: ResolvedBuilding;
  /** Old ids to the ids they became, for finding the old element behind a new product. */
  ids: IdMaps;
  /** Old level id to the new storey standing for it, and back. */
  storeyOfLevel: ReadonlyMap<string, string>;
  levelOfStorey: ReadonlyMap<string, string>;
  /** The old element a document entity (`walls/<id>`, `openings/<id>`, `roofs/<id>`...) came from, if it came from one. */
  oldIdOf(source: string): string | null;
  /** Merged native entities may correspond to several selectable elements. */
  oldIdsOf?(source: string): readonly string[];
  /**
   * Made from the history only: what the compiler left (for the next incremental compile), the history's tip at the time (the digest of its last entry, or of its start), the building this one
   * was made from by compiling only what changed, and the keys whose products are not what that one had. `parent` and `changed` are null for a house compiled whole.
   */
  compiled?: Compiled;
  tip?: string;
  parent?: CompiledHouse | null;
  changed?: ReadonlySet<string> | null;
}

export type Parts = {
  importHouse: typeof import("@hearth/model/adapter").importHouse;
  compile: typeof import("@hearth/compiler").compile;
  compileFull: typeof import("@hearth/compiler").compileFull;
  compileIncremental: typeof import("@hearth/compiler").compileIncremental;
  /** The history API of the model (`@hearth/model/live`, step 4): the place a history is at, and what changed since a place a reader saw. Pure; passed in so that this file loads none of the model. */
  revisionOf: typeof import("@hearth/model/live").revisionOf;
  changesSince: typeof import("@hearth/model/live").changesSince;
  /** The shape's ids for the document's entities, found from the document (`@hearth/model/live`): what a reader keys a pick, a hidden id and a finish by. */
  shapeIdsOf: typeof import("@hearth/model/live").shapeIdsOf;
  /** The plan painter, from the same module the compile came from: a reader that paints a plan takes it from here, so it loads the compiler once and never asks for it a second time. */
  planDrawing: typeof import("@hearth/compiler").planDrawing;
  planBody: typeof import("@hearth/compiler").planBody;
};

/** Levels and storeys, lowest first: the importer makes one storey per level in this order. */
export function pairStoreys(levels: HouseModel["levels"], storeys: ResolvedBuilding["storeys"]): { storeyOfLevel: Map<string, string>; levelOfStorey: Map<string, string> } {
  const lowLevels = [...levels].sort((a, b) => a.elevationMm - b.elevationMm || a.order - b.order);
  const lowStoreys = [...storeys].sort((a, b) => a.floor - b.floor || (a.id < b.id ? -1 : 1));
  const storeyOfLevel = new Map<string, string>(), levelOfStorey = new Map<string, string>();
  lowLevels.forEach((level, i) => {
    const storey = lowStoreys[i];
    if (!storey) return;
    storeyOfLevel.set(level.id, storey.id);
    levelOfStorey.set(storey.id, level.id);
  });
  return { storeyOfLevel, levelOfStorey };
}

function backMap(ids: IdMaps & { stacks?: ReadonlyMap<string, string> }) {
  const back = new Map<string, string>();
  for (const [old, now] of ids.walls) for (const id of now) back.set(`walls/${id}`, old);
  for (const [old, now] of ids.openings) back.set(`openings/${now}`, old);
  for (const [old, now] of ids.roofs) back.set(`roofs/${now}`, old);
  for (const [old, now] of ids.rooms) back.set(`spaces/${now}`, old);
  for (const [kind, map] of [["furniture", ids.furnishings], ["fixtures", ids.fixtures], ["posts", ids.posts], ["beams", ids.beams], ["runs", ids.runs], ["fittings", ids.services], ["lines", ids.services]] as const) {
    for (const [old, now] of map) back.set(`${kind}/${now}`, old);
  }
  const stacks = new Map<string, string[]>();
  for (const [old, now] of ids.stacks ?? []) {
    const key = `stacks/${now}`;
    stacks.set(key, [...(stacks.get(key) ?? []), old]);
  }
  return {
    oldIdOf: (source: string) => back.get(source) ?? stacks.get(source)?.[0] ?? null,
    oldIdsOf: (source: string) => stacks.get(source) ?? [],
  };
}

/** The building of an old house, by the importer and a whole compile. Null if the importer will not take it. */
export function compileHouse(parts: Pick<Parts, "importHouse" | "compile">, house: HouseModel): CompiledHouse | null {
  const imported = parts.importHouse(house);
  if (!imported.ok) return null;
  const building = parts.compile(imported.history.head);
  return { house, building, ids: imported.ids, ...pairStoreys(house.levels, building.storeys), ...backMap(imported.ids) };
}

/**
 * The building of a house the studio holds on the history. Whole where there is no earlier building of this house to go on; otherwise made from `prev` by compiling only what the entries since
 * it touched. Pure: the caller keeps `prev`.
 */
export function compileLive(parts: Parts, house: HouseModel, live: Live, prev: CompiledHouse | null): CompiledHouse {
  const doc = live.history.head;
  const tip = parts.revisionOf(live);
  let compiled: Compiled;
  let parent: CompiledHouse | null = null;
  let changed: ReadonlySet<string> | null = null;
  if (prev?.compiled && prev.tip !== undefined && prev.house.id === house.id) {
    parent = prev;
    // only one step back is ever read (the scene of the building this one was made from), so the chain stops here: without this every building of the session stays held
    prev.parent = null;
    if (prev.compiled.doc === doc) {
      // the same document (the house was derived again, nothing in the model changed): the same building
      compiled = prev.compiled;
      changed = new Set();
    } else {
      // what the entries since the last building touched, as one net patch; where its tip is not on this history (another house, a history that was replaced), what differs between the documents
      const since = parts.changesSince(live, prev.tip, prev.compiled.doc);
      compiled = parts.compileIncremental(prev.compiled, doc, since?.patch ?? []);
      changed = compiled.changed;
    }
  } else compiled = parts.compileFull(doc);
  // The ids the readers of the building use are the document's, asked: nothing is carried to them from the shadow of the old house. (`ids` is still the shadow's, for the plan's picking, which reads it.)
  const shape = parts.shapeIdsOf(doc);
  return { house, building: compiled.building, ids: live.shadow.ids, storeyOfLevel: shape.storeyOfLevel, levelOfStorey: shape.levelOfStorey, oldIdOf: shape.idOf, oldIdsOf: shape.idsOf, compiled, tip, parent, changed };
}
