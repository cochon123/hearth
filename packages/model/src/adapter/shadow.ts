/**
 * Stage 2 of the switch-over (docs/rebuild/step4-switch.md): shadow editing. The old house is still the truth; beside it a history on the new model follows every command, so
 * that the history holds the real edits, and after each command the house derived from it is judged against the live one by the rules of the stage 1 cross-check.
 *
 * What is translated is a command's effect, not its payload: the elements it added, removed and changed (the live house before and after). The old reducer is where the meaning of a
 * command lives (a moved wall drags the walls joined to it, an auto-wiring adds forty elements); copying that into a second place would drift from it. An effect is one of
 *   - translated: operations on the new model, committed as one transaction;
 *   - outside the model: it touches only what the model does not hold (electrical, ducts, furniture, finishes, a wall's load-bearing flag), so there is nothing to commit and the
 *     carried part must be exactly as it was;
 *   - uncovered: something the translation does not do yet. The shadow is then made again from a fresh import of the live house, and the reason is counted. The count, by command
 *     type, is the progress bar.
 * A record holds counts and codes only; no name, id or position.
 */
import type { HouseElement } from "@hearth/engine/src/core/model/elements";
import { OPEN_TO_SKY_TAG } from "@hearth/engine/src/systems/services/open-air";
import { isBeam, isDoor, isPost, isRoof, isRoom, isWall, isWindow } from "@hearth/engine/src/core/model/guards";
import { isFinish } from "@hearth/engine/src/systems/finishes/elements";
import { isFurnishing } from "@hearth/engine/src/systems/furnishings/elements";
import { analyzeFraming } from "@hearth/engine/src/core/structure/framing";
import type { HouseModel } from "@hearth/engine/src/core/model/types";
import { isPlumbingFixture, isPlumbingRun, isPlumbingStack } from "@hearth/engine/src/systems/plumbing/elements";
import { VALIDITY } from "../tolerances";
import { area2, dist, intersectLines, interiorPoints, projectOnSegment, roundHalfAway, type P } from "../geometry";
import { applyTransaction } from "../transaction";
import { patchBetween } from "../document";
import { seal, tip } from "../history";
import { commit } from "../history";
import { facesOf, inFace } from "../faces";
import type { History, Loss } from "../history";
import { HEIGHT_SURFACES, ID_GRAMMAR, type Doc, type Finish, type Named, type Run, type Space } from "../schema/shapes";
import type { Operation } from "../schema/operations";
import { digestText } from "../hash";
import { canonical } from "../document";
import type { Reason } from "../reasons";
import { specOf } from "../catalogue";
import { lintelOf, placeRun, runSpecOf, bestFace, claimRoofs, dividingSegments, importHouse, placeBeams, postHead, USE, wantedServices, type BeamSpec, type IdMaps, type PostSpec, type RRoom } from "./import";
import { isService } from "./services";
import { clearanceOf, fitOpening, movedDetail, type Around } from "./opening-fit";
import { postStoreys } from "../structure";
import { tapsOf } from "../pipes";
import { ROOM_TYPE, toEngine } from "./engine";
import { shapeRoundTrip } from "./roundtrip";
import { judge } from "./oracle";

export const SHADOW_VERSION = 1 as const;

/** What a logged break says it could not follow: one code for each way a step ends in a restart. */
export const BREAK_CODE: Partial<Record<string, string>> = { uncovered: "uncovered", rejected: "rejected", mismatch: "mismatch", unjudged: "unjudged", backlog: "backlog", restarted: "restarted" };
/** Corners this close (tenths of a millimetre) are one corner: the importer's snap radius. */
const SNAP = 600;

export interface Shadow {
  history: History;
  ids: ShadowIds;
  /** Old level id to storey id. */
  storeys: Map<string, string>;
  /** Transactions committed to this history so far (the next one's number). */
  seq: number;
  /** How many times the shadow has been made again, by a fresh import of the live house. */
  segments: number;
}

export interface ShadowIds extends IdMaps {
  stacks: Map<string, string>;
  runs: Map<string, string>;
}

/**
 * Posts and beams (v1.4) are followed by being worked out again where anything they depend on changed: the beams of every storey a wall, post or beam of the step stands on are taken out
 * before the other operations and put back after them, each on what the importer would rest it on in the house as the operations leave it. `storeys` are those storeys; `excluded` are
 * beams the model refused to hold (left out, as the importer leaves out one it cannot place).
 */
interface MemberPlan {
  storeys: Set<string>;
  excluded: Set<string>;
}

/**
 * How a step ended. `outside`: it touches only what the model does not hold. `dropped`: nothing was committed because the importer would not carry what it made (a duplicate wall, a
 * fixture standing in no space, a drain whose ends did not come across): the same loss, listed. `backlog` and `restarted` are not steps: the first is work given up because the
 * shadow fell behind, the second a break in the house's continuity (an undo, another house).
 */
export type Outcome = "translated" | "outside" | "dropped" | "unchanged" | "uncovered" | "rejected" | "mismatch" | "unjudged" | "backlog" | "restarted";


export interface StepRecord {
  v: typeof SHADOW_VERSION;
  at: string;
  /** Where the commands came from: a person at the editor, the AI, or a replay. */
  origin: "editor" | "agent" | "replay";
  house: string;
  /** The commands of the step, by type. */
  commands: Record<string, number>;
  outcome: Outcome;
  /** Why it was not translated or was refused: a fixed code (`wall.t-junction`, `wall.crosses`, ...). */
  reason?: string;
  /** What the judge found wrong with the derived house, as codes. */
  problems: string[];
  ops: number;
  /** Things in the step that the importer would not carry and the shadow left out, as it does. */
  dropped?: number;
  /** The shadow was made again afterwards. */
  resynced: boolean;
  /** The history says so: a logged break was appended (a re-import of the live house, with the code of what could not be followed). */
  broke?: string;
  ms: { translate: number; commit: number; judge: number; resync?: number };
}

const now = (): number => (typeof performance !== "undefined" ? performance.now() : Date.now());
const ms = (t0: number): number => Math.round((now() - t0) * 10) / 10;
const mm = (v: number): number => roundHalfAway(v * 10);
const pt = (p: { x: number; y: number }): P => ({ x: mm(p.x), y: mm(p.y) });

/** The importer's way of making an id legal (without its collision handling, which the shadow does against the document). */
function norm(raw: string, prefix: string): string {
  let id = raw.toLowerCase().replace(/[^a-z0-9._-]/g, "_");
  if (!/^[a-z]/.test(id)) id = `${prefix}${id}`;
  return id.slice(0, 58);
}

function fresh(doc: Doc, taken: Set<string>, raw: string, prefix: string): string {
  const base = norm(raw, prefix);
  let id = base;
  for (let k = 2; taken.has(id) || exists(doc, id); k++) id = `${base.slice(0, 54)}_${k}`;
  taken.add(id);
  return id;
}

function exists(doc: Doc, id: string): boolean {
  return !!(doc.walls[id] || doc.nodes[id] || doc.openings[id] || doc.spaces[id] || doc.fixtures[id] || doc.storeys[id] || doc.datums[id] || doc.wallTypes[id] || doc.stacks[id] || doc.runs[id] || doc.retired[id]);
}

// ---- Starting ------------------------------------------------------------------------------------------------------------

/** A shadow made from a fresh import of the live house. Null where the house cannot be imported at all. */
export function startShadow(old: HouseModel, segments = 0): Shadow | null {
  const made = importHouse(old, { snapMm: 60 });
  if (!made.ok) return null;
  const doc = made.history.head;
  const storeys = new Map<string, string>();
  for (const lv of old.levels) {
    const id = norm(lv.id, "s");
    if (doc.storeys[id]) storeys.set(lv.id, id);
  }
  // Ids that had to be made apart from each other differ from the plain form: fall back to the order of the floors.
  if (storeys.size !== old.levels.length) {
    const byOld = [...old.levels].sort((a, b) => a.elevationMm - b.elevationMm || a.order - b.order);
    const byNew = Object.values(doc.storeys).sort((a, b) => doc.datums[a.floor]!.elevation - doc.datums[b.floor]!.elevation || (a.id < b.id ? -1 : 1));
    storeys.clear();
    byOld.forEach((lv, i) => {
      if (byNew[i]) storeys.set(lv.id, byNew[i]!.id);
    });
  }
  const roofs = new Map<string, string>();
  for (const e of Object.values(old.elements) as HouseElement[]) {
    if (!isRoof(e)) continue;
    const id = norm(e.id, "r");
    if (doc.roofs[id]) roofs.set(e.id, id);
  }
  // A stack of the old house stands where a stack of the new one is (the importer merges those within 400 mm).
  const stacks = new Map<string, string>();
  // The pipes are named as the importer named them: two old ids that differ only in case are two pipes (a plain lower-casing would give them one id).
  const runs = new Map<string, string>(made.ids.runs);
  for (const e of Object.values(old.elements) as HouseElement[]) {
    if (isPlumbingStack(e)) {
      const at = pt(e.position);
      const home = Object.values(doc.stacks).find((k) => dist(k.at, at) <= 4000);
      if (home) stacks.set(e.id, home.id);
    }
  }
  return { history: made.history, ids: { ...made.ids, fixtures: new Map(made.ids.fixtures), roofs, stacks, runs }, storeys, seq: 1, segments };
}

// ---- The effect of a command ----------------------------------------------------------------------------------------------

const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);

interface Effects {
  added: HouseElement[];
  removed: HouseElement[];
  changed: { before: HouseElement; after: HouseElement }[];
  levels: { added: HouseModel["levels"]; removed: HouseModel["levels"]; changed: HouseModel["levels"] };
}

function effectsOf(before: HouseModel, after: HouseModel): Effects {
  const b = before.elements as Record<string, HouseElement>;
  const a = after.elements as Record<string, HouseElement>;
  const out: Effects = { added: [], removed: [], changed: [], levels: { added: [], removed: [], changed: [] } };
  for (const id of Object.keys(a)) {
    if (!b[id]) out.added.push(a[id]!);
    else if (b[id] !== a[id] && !same(b[id], a[id])) out.changed.push({ before: b[id]!, after: a[id]! });
  }
  for (const id of Object.keys(b)) if (!a[id]) out.removed.push(b[id]!);
  const bl = new Map(before.levels.map((l) => [l.id, l]));
  const al = new Map(after.levels.map((l) => [l.id, l]));
  for (const [id, l] of al) {
    if (!bl.has(id)) out.levels.added.push(l);
    else if (!same(bl.get(id), l)) out.levels.changed.push(l);
  }
  for (const [id, l] of bl) if (!al.has(id)) out.levels.removed.push(l);
  return out;
}

// ---- Translating ----------------------------------------------------------------------------------------------------------

class Uncovered extends Error {
  constructor(readonly reason: string) {
    super(reason);
  }
}
const no = (reason: string): never => {
  throw new Uncovered(reason);
};

/** The wall fields the model holds: everything else a wall carries (load-bearing, role, name) is outside it. */
const WALL_FIELDS = ["levelId", "a", "b", "thicknessMm", "heightMm"] as const;
const OPENING_FIELDS = ["levelId", "wallId", "offsetMm", "widthMm", "heightMm", "swing", "doorType", "sillHeightMm", "lintel"] as const;
const ROOM_FIELDS = ["levelId", "polygon", "name", "roomType", "dressing"] as const;
const heldStackChanged = (a: HouseElement, b: HouseElement): boolean => heldFieldsChanged(a, b, ["levelId", "position", "diameterMm"]).length > 0;
const ROOF_FIELDS = ["levelId", "polygon", "pitchDeg", "roofType"] as const;
const FIXTURE_FIELDS = ["levelId", "position", "rotation", "fixtureType", "fuel", "venting", "elevationMm"] as const;
/** What a fixture leaves to the house (v1.7): a heater's fuel and venting, as the importer keeps them. */
const traitsOf = (e: HouseElement): Record<string, string> => {
  const f = e as unknown as { fuel?: string; venting?: string };
  const out: Record<string, string> = {};
  if (f.fuel && ID_GRAMMAR.test(f.fuel)) out["fuel"] = f.fuel;
  if (f.venting && ID_GRAMMAR.test(f.venting)) out["venting"] = f.venting;
  return out;
};

const heldFieldsChanged = (a: HouseElement, b: HouseElement, fields: readonly string[]): string[] =>
  fields.filter((f) => !same((a as unknown as Record<string, unknown>)[f], (b as unknown as Record<string, unknown>)[f]));

/**
 * The operations for what a command did, on the shadow's head. Throws `Uncovered` for anything it does not do yet. `ids` is a copy that the caller keeps only when the step is
 * accepted.
 */
function translate(shadow: Shadow, ids: ShadowIds, before: HouseModel, after: HouseModel, txId: string, notes: { dropped: number; quiet?: Set<string>; losses?: Loss[]; why?: string[] }, plan: MemberPlan): Operation[] {
  const doc = shadow.history.head;
  const fx = effectsOf(before, after);
  const ops: Operation[] = [];
  const taken = new Set<string>();
  const plannedStacks: { id: string; at: P }[] = [];
  /**
   * When taking a wall out joins two spaces into one, which of them the merged space is. The model keeps one of the two (and its name) unless told; the one to tell it is the space of the
   * room that has the joined area: of the rooms standing in the two, the one with the larger outline, as the importer keeps one room to a space by the share of its outline.
   */
  const survivorOf = (house: Doc, wallId: string): { survivor: never } | Record<string, never> => {
    const w = house.walls[wallId];
    if (!w) return {};
    const spaces = facesOf(house, w.storey as never).faces
      .filter((f) => f.walls.includes(wallId as never))
      .map((f) => Object.values(house.spaces).find((sp) => sp.storey === w.storey && inFace(f, sp.anchor))?.id)
      .filter((x): x is string => !!x);
    if (new Set(spaces).size < 2) return {};
    const size = (space: string): number => {
      const room = [...ids.rooms].find(([, v]) => v === space)?.[0];
      const el = room ? after.elements[room] : undefined;
      return el && isRoom(el) ? Math.abs(area2(el.polygon.map(pt))) : -1;
    };
    const best = [...new Set(spaces)].sort((x, y) => size(y) - size(x) || (x < y ? -1 : 1))[0]!;
    return size(best) >= 0 ? { survivor: best as never } : {};
  };

  // Overlay of what the operations so far have done to the walls and corners, for placing what comes after them.
  const nodeAt = new Map<string, P>();
  const wallEnds = new Map<string, { storey: string; a: string; b: string }>();
  const gone = new Set<string>();
  const nodeOf = (id: string): P | undefined => nodeAt.get(id) ?? doc.nodes[id]?.at;
  const wallOf = (id: string): { storey: string; a: string; b: string } | undefined => (gone.has(id) ? undefined : wallEnds.get(id) ?? (doc.walls[id] ? { storey: doc.walls[id]!.storey, a: doc.walls[id]!.a, b: doc.walls[id]!.b } : undefined));
  const storeyOf = (levelId: string): string => shadow.storeys.get(levelId) ?? no("level.unknown");
  // (A level added in this step is not in the document yet: its height is the one it was given.)
  const newHeights = new Map<string, number>();
  const storeyHeight = (storey: string): number => {
    const s = doc.storeys[storey];
    if (!s) return newHeights.get(storey) ?? no("level.new-and-used");
    return doc.datums[s.top]!.elevation - doc.datums[s.floor]!.elevation;
  };

  // -- Levels: a level added is a storey with its datums; a level changed or taken away is not done yet.
  if (fx.levels.changed.length > 0) no("level.update");
  if (fx.levels.removed.length > 0) no("level.remove");
  for (const lv of fx.levels.added) {
    const floor = mm(lv.elevationMm);
    const top = floor + mm(lv.heightMm);
    const storey = fresh(doc, taken, lv.id, "s");
    const datumAt = (elev: number, name: string): string => {
      const have = Object.values(doc.datums).find((d) => d.elevation === elev);
      if (have) return have.id;
      const id = fresh(doc, taken, `d_${storey}_${elev}`, "d");
      ops.push({ op: "datum.add", id: id as never, name: name.slice(0, 80), elevation: elev as never });
      return id;
    };
    const f = datumAt(floor, lv.name || "Floor");
    const t = datumAt(top, `Top of ${lv.name || "level"}`);
    ops.push({ op: "storey.add", id: storey as never, name: (lv.name || "Level").slice(0, 80), floor: f as never, top: t as never });
    shadow.storeys.set(lv.id, storey);
    newHeights.set(storey, mm(lv.heightMm));
  }


  // -- Posts and beams (v1.4). The beams of every storey the step touches come out first (deepest first: a beam on a beam goes before the one under it) and are put back at the end, on
  // the house the operations make; the posts are followed one by one.
  for (const e of [...fx.added, ...fx.removed, ...fx.changed.flatMap((c) => [c.before, c.after])]) {
    if (!(isWall(e) || isPost(e) || isBeam(e))) continue;
    const s = shadow.storeys.get(e.levelId);
    if (s) plan.storeys.add(s);
  }
  for (const c of fx.changed) if (isPost(c.after)) for (const e of [c.before, c.after]) {
    const id = ids.posts.get(e.id);
    if (id && doc.posts[id]) for (const s of postStoreys(doc, doc.posts[id]!)) plan.storeys.add(s);
  }
  for (const e of fx.removed) if (isPost(e)) {
    const id = ids.posts.get(e.id);
    if (id && doc.posts[id]) for (const s of postStoreys(doc, doc.posts[id]!)) plan.storeys.add(s);
  }
  if (plan.storeys.size > 0) {
    const depth = new Map<string, number>();
    const depthOf = (id: string, seen = new Set<string>()): number => {
      if (depth.has(id)) return depth.get(id)!;
      if (seen.has(id)) return 0;
      const b = doc.beams[id];
      const d = 1 + Math.max(0, ...(b?.supports ?? []).filter((x): x is { beam: never } => "beam" in x).map((x) => depthOf(x.beam, new Set(seen).add(id))));
      depth.set(id, d);
      return d;
    };
    const out = Object.values(doc.beams).filter((b) => plan.storeys.has(b.storey)).sort((x, y) => depthOf(y.id) - depthOf(x.id) || (x.id < y.id ? -1 : 1));
    for (const b of out) ops.push({ op: "beam.remove", id: b.id as never });
  }
  const postSpec = (e: HouseElement): PostSpec => {
    const p = e as unknown as { position: { x: number; y: number }; sizeMm: number; material: "timber" | "steel"; heightMm: number };
    return { id: "", old: e.id, storey: storeyOf((e as unknown as { levelId: string }).levelId), at: pt(p.position), size: mm(p.sizeMm), material: p.material, height: mm(p.heightMm) };
  };
  for (const e of fx.removed) {
    if (!isPost(e)) continue;
    const id = ids.posts.get(e.id);
    if (id && doc.posts[id]) ops.push({ op: "post.remove", id: id as never });
    ids.posts.delete(e.id);
  }
  const postHeadOf = (spec: PostSpec): string => postHead(doc, spec, []) ?? no("post.storey");
  for (const e of fx.added) {
    if (!isPost(e)) continue;
    const id = fresh(doc, taken, e.id, "p");
    const spec = postSpec(e);
    ops.push({ op: "post.add", id: id as never, storey: spec.storey as never, at: spec.at as never, size: spec.size as never, material: spec.material, to: postHeadOf(spec) as never });
    ids.posts.set(e.id, id);
  }
  for (const { before: b, after: a } of fx.changed) {
    if (!isPost(a)) continue;
    if (heldFieldsChanged(b, a, ["levelId", "position", "sizeMm", "heightMm", "material"]).length === 0) continue;
    if (heldFieldsChanged(b, a, ["levelId"]).length > 0) no("post.level");
    const spec = postSpec(a);
    const id = ids.posts.get(a.id);
    if (!id || !doc.posts[id]) {
      // One the importer did not carry that has changed may be carried now.
      const made = fresh(doc, taken, a.id, "p");
      ops.push({ op: "post.add", id: made as never, storey: spec.storey as never, at: spec.at as never, size: spec.size as never, material: spec.material, to: postHeadOf(spec) as never });
      ids.posts.set(a.id, made);
      continue;
    }
    const cur = doc.posts[id]!;
    const to = postHeadOf(spec);
    const set: Record<string, unknown> = {};
    if (cur.at.x !== spec.at.x || cur.at.y !== spec.at.y) set.at = spec.at;
    if (cur.size !== spec.size) set.size = spec.size;
    if (cur.material !== spec.material) set.material = spec.material;
    if (cur.to !== to) set.to = to;
    if (Object.keys(set).length > 0) ops.push({ op: "post.set", id: id as never, ...set } as never);
  }


  // -- Furniture (v1.5): a piece is a piece; it stands in the space its place is in, whichever space that becomes.
  const furnSpec = (e: HouseElement): { kind: string; at: P; rotation: number; width: number; depth: number; height: number; elevation: number; openStorage?: boolean } => {
    const f = e as unknown as { objectType: string; position: { x: number; y: number }; rotation: number; widthMm: number; depthMm: number; heightMm: number; elevationMm: number; tags?: string[] };
    return { kind: String(f.objectType).toLowerCase().replace(/[^a-z0-9._-]/g, "_"), at: pt(f.position), rotation: rotationOf(f.rotation), width: mm(f.widthMm), depth: mm(f.depthMm), height: mm(f.heightMm), elevation: mm(f.elevationMm), openStorage: f.tags?.includes("open-storage") ?? false };
  };
  for (const e of fx.removed) {
    if (!isFurnishing(e)) continue;
    const id = ids.furnishings.get(e.id);
    if (id && doc.furnishings[id]) ops.push({ op: "furnishing.remove", id: id as never });
    ids.furnishings.delete(e.id);
  }
  for (const e of fx.added) {
    if (!isFurnishing(e)) continue;
    const id = fresh(doc, taken, e.id, "f");
    const f = furnSpec(e);
    ops.push({ op: "furnishing.add", id: id as never, storey: storeyOf(e.levelId) as never, kind: f.kind, at: f.at as never, rotation: f.rotation, width: f.width as never, depth: f.depth as never, height: f.height as never, elevation: f.elevation as never, openStorage: f.openStorage });
    ids.furnishings.set(e.id, id);
  }
  for (const { before: b, after: a } of fx.changed) {
    if (!isFurnishing(a)) continue;
    if (heldFieldsChanged(b, a, ["levelId", "objectType", "position", "rotation", "widthMm", "depthMm", "heightMm", "elevationMm", "tags"]).length === 0) continue;
    if (heldFieldsChanged(b, a, ["levelId"]).length > 0) no("furnishing.level");
    const f = furnSpec(a);
    const id = ids.furnishings.get(a.id);
    if (!id || !doc.furnishings[id]) {
      // One the importer did not carry (it stood in no room) that has changed may be carried now.
      const made = fresh(doc, taken, a.id, "f");
      ops.push({ op: "furnishing.add", id: made as never, storey: storeyOf(a.levelId) as never, kind: f.kind, at: f.at as never, rotation: f.rotation, width: f.width as never, depth: f.depth as never, height: f.height as never, elevation: f.elevation as never, openStorage: f.openStorage });
      ids.furnishings.set(a.id, made);
      continue;
    }
    const cur = doc.furnishings[id]!;
    const set: Record<string, unknown> = {};
    if ((cur.openStorage ?? false) !== f.openStorage) set.openStorage = f.openStorage;
    if (cur.kind !== f.kind) set.kind = f.kind;
    if (cur.at.x !== f.at.x || cur.at.y !== f.at.y) set.at = f.at;
    if (cur.rotation !== f.rotation) set.rotation = f.rotation;
    if (cur.width !== f.width) set.width = f.width;
    if (cur.depth !== f.depth) set.depth = f.depth;
    if (cur.height !== f.height) set.height = f.height;
    if (cur.elevation !== f.elevation) set.elevation = f.elevation;
    if (Object.keys(set).length > 0) ops.push({ op: "furnishing.set", id: id as never, ...set } as never);
  }

  // Runs that go (or are put again) come out before the fixtures they leave from.
  const removeRun = (oldId: string): void => {
    const id = ids.runs.get(oldId);
    if (id && doc.runs[id] && !ops.some((o) => o.op === "run.remove" && o.id === id)) ops.push({ op: "run.remove", id: id as never });
    ids.runs.delete(oldId);
  };
  // (every other change to a pipe, or to what it ends at, is made good by `runOps` on the house the operations make)

  // -- Stacks that change or go (contract v1.3). Old stacks within 400 mm of each other are one stack in the model, with the size and place of the first of them (by id): so a stack of the model
  // is worked out again from the old stacks that are left in it, set where that differs from what it is, and taken away when none is left.
  const affected = new Set<string>();
  for (const { before: b, after: a } of fx.changed) if (isPlumbingStack(a) && heldStackChanged(b, a)) {
    const id = ids.stacks.get(a.id);
    if (!id || !doc.stacks[id]) no("stack.unmapped");
    affected.add(id!);
  }
  for (const e of fx.removed) {
    if (!isPlumbingStack(e)) continue;
    const id = ids.stacks.get(e.id);
    ids.stacks.delete(e.id);
    if (id && doc.stacks[id]) affected.add(id);
  }
  for (const id of affected) {
    const members = [...ids.stacks].filter(([, n]) => n === id).map(([o]) => after.elements[o]).filter((e): e is HouseElement => !!e && isPlumbingStack(e)).sort((x, y) => (x.id < y.id ? -1 : 1));
    const k = doc.stacks[id]!;
    if (members.length === 0) {
      // The drains joined to it go first.
      for (const [oldRun, runId] of [...ids.runs]) {
        const run = doc.runs[runId];
        if (run && [run.from, run.to].some((e) => "stack" in e && e.stack === id)) removeRun(oldRun);
      }
      // (and the pipes that tap those, in the same transaction: the pipes made again by `runOps` come back with an open end where the stack was)
      for (const [, runId] of [...ids.runs]) if (doc.runs[runId] && [doc.runs[runId]!.from, doc.runs[runId]!.to].some((e) => "stack" in e && e.stack === id)) for (const t of tapsOf(doc, runId)) if (!ops.some((o) => o.op === "run.remove" && o.id === t)) ops.push({ op: "run.remove", id: t as never });
      ops.push({ op: "stack.remove", id: id as never });
      continue;
    }
    const first = members[0] as HouseElement & { position: { x: number; y: number }; diameterMm: number };
    const at = pt(first.position);
    const diameter = mm(first.diameterMm);
    const moves = at.x !== k.at.x || at.y !== k.at.y;
    const widens = diameter !== k.diameter;
    if (moves || widens) ops.push({ op: "stack.set", id: id as never, ...(moves ? { at: at as never } : {}), ...(widens ? { diameter: diameter as never } : {}) });
  }

  // -- Openings that go, first: their walls may go with them.
  const openingGone = new Set<string>();
  const removeOpening = (oldId: string): void => {
    const id = ids.openings.get(oldId);
    if (id && doc.openings[id] && !openingGone.has(id)) {
      ops.push({ op: "opening.remove", id: id as never });
      openingGone.add(id);
    }
    ids.openings.delete(oldId);
  };
  for (const e of fx.removed) if (isDoor(e) || isWindow(e)) removeOpening(e.id);
  // An opening changed in a way the model holds is taken out and put again (or moved, below).
  const reopen: HouseElement[] = [];
  const moveOnly: { id: string; after: HouseElement }[] = [];
  // an opening whose header alone changed (v1.9): the header is set, the opening stays
  const relintel: { id: string; after: HouseElement }[] = [];
  for (const { before: b, after: a } of fx.changed) {
    if (!(isDoor(a) || isWindow(a))) continue;
    const changed = heldFieldsChanged(b, a, OPENING_FIELDS);
    if (changed.length === 0) continue;
    const wall = a as unknown as { wallId: string };
    const wallChanged = !same(before.elements[wall.wallId], after.elements[wall.wallId]);
    if (changed.length === 1 && changed[0] === "offsetMm" && !wallChanged) moveOnly.push({ id: a.id, after: a });
    else if (changed.length === 1 && changed[0] === "lintel" && !wallChanged) relintel.push({ id: a.id, after: a });
    else {
      removeOpening(a.id);
      reopen.push(a);
    }
  }
  // An opening on a wall that changes shape moves with the wall's pieces: it is put again.
  for (const { before: b, after: a } of fx.changed) {
    if (!isWall(a)) continue;
    if (heldFieldsChanged(b, a, ["a", "b"]).length === 0) continue;
    for (const o of Object.values(after.elements) as HouseElement[]) {
      if (!(isDoor(o) || isWindow(o)) || (o as unknown as { wallId: string }).wallId !== a.id) continue;
      if (reopen.some((x) => x.id === o.id) || fx.added.some((x) => x.id === o.id)) continue;
      removeOpening(o.id);
      reopen.push(o);
      const at = moveOnly.findIndex((m) => m.id === o.id);
      if (at >= 0) moveOnly.splice(at, 1);
      const lt = relintel.findIndex((m) => m.id === o.id);
      if (lt >= 0) relintel.splice(lt, 1);
    }
  }

  // -- Fixtures.
  const refix: HouseElement[] = [];
  for (const e of fx.removed) {
    if (!isPlumbingFixture(e)) continue;
    const id = ids.fixtures.get(e.id);
    if (id && doc.fixtures[id]) ops.push({ op: "fixture.remove", id: id as never });
    ids.fixtures.delete(e.id);
  }
  for (const { before: b, after: a } of fx.changed) {
    if (!isPlumbingFixture(a)) continue;
    const changed = heldFieldsChanged(b, a, FIXTURE_FIELDS);
    if (changed.length === 0) continue;
    if (changed.some((f) => f === "levelId" || f === "fixtureType")) no("fixture.kind-or-level");
    const id = ids.fixtures.get(a.id);
    // One the importer did not carry that has changed may be carried now (it is put as a new one, below).
    if (!id || !doc.fixtures[id]) {
      refix.push(a);
      continue;
    }
    if (changed.some((f) => f === "position" || f === "rotation" || f === "elevationMm")) ops.push({ op: "fixture.move", id: id as never, at: pt(a.position) as never, rotation: rotationOf(a.rotation) as never, ...(Number.isFinite(a.elevationMm) ? { elevation: mm(a.elevationMm) as never } : {}) });
    if (changed.some((f) => f === "fuel" || f === "venting")) ops.push({ op: "fixture.set", id: id as never, traits: traitsOf(a) as never });
  }

  // -- Walls that go.
  for (const e of fx.removed) {
    if (!isWall(e)) continue;
    for (const id of ids.walls.get(e.id) ?? []) {
      if (!doc.walls[id] || gone.has(id)) continue;
      ops.push({ op: "wall.remove", id: id as never, ...survivorOf(doc, id) });
      gone.add(id);
    }
    ids.walls.delete(e.id);
  }

  const typeOf = (thickness: number): string => {
    const tenths = Math.max(mm(thickness), VALIDITY.minWallThickness);
    const id = `wt_${tenths}`;
    if (!doc.wallTypes[id] && !ops.some((o) => o.op === "wallType.add" && o.id === id)) ops.push({ op: "wallType.add", id: id as never, name: `${Math.round(tenths / 10)} mm`, thickness: tenths as never });
    return id;
  };
  // -- Walls changed: a corner that moved, a height.
  const moved = new Map<string, P>();
  for (const { before: b, after: a } of fx.changed) {
    if (!isWall(a) || !isWall(b)) continue;
    const changed = heldFieldsChanged(b, a, WALL_FIELDS);
    if (changed.length === 0) continue;
    if (changed.includes("levelId")) no("wall.level");
    const pieces = (ids.walls.get(a.id) ?? []).filter((id) => doc.walls[id] && !gone.has(id));
    if (pieces.length === 0) no("wall.unmapped");
    if (changed.includes("thicknessMm")) {
      // The type of one wall: its thickness is what the type says.
      const type = typeOf(a.thicknessMm);
      for (const id of pieces) if (doc.walls[id]!.type !== type) ops.push({ op: "wall.setType", id: id as never, type: type as never });
    }
    if (changed.includes("a") || changed.includes("b")) {
      // The old wall is one or several pieces in the model: the corners along it (its ends, and the ones where other walls meet it) each keep their place along it, on the new line.
      const bA = pt(b.a);
      const bB = pt(b.b);
      const nA = pt(a.a);
      const nB = pt(a.b);
      const length = dist(bA, bB);
      if (length === 0) no("wall.degenerate");
      const corners = new Set<string>();
      for (const id of pieces) {
        corners.add(doc.walls[id]!.a);
        corners.add(doc.walls[id]!.b);
      }
      for (const node of corners) {
        const here = nodeOf(node)!;
        const { distance, along } = projectOnSegment(here, bA, bB);
        if (distance > SNAP || along < -SNAP || along > length + SNAP) no("wall.not-at-its-corner");
        const to =
          along <= SNAP
            ? nA
            : along >= length - SNAP
              ? nB
              : { x: roundHalfAway(nA.x + ((nB.x - nA.x) * along) / length), y: roundHalfAway(nA.y + ((nB.y - nA.y) * along) / length) };
        if (same(here, to)) continue;
        const already = moved.get(node);
        if (already && dist(already, to) > 1) no("node.conflict");
        moved.set(node, to);
      }
    }
    if (changed.includes("heightMm")) {
      const h = mm(a.heightMm);
      const sh = storeyHeight(doc.walls[pieces[0]!]!.storey);
      for (const id of pieces) ops.push({ op: "wall.setHeight", id: id as never, height: (Math.abs(h - sh) > 10 && h > 0 && h <= sh * VALIDITY.maxWallHeightRatio ? h : null) as never });
    }
  }
  for (const [node, to] of moved) {
    ops.push({ op: "node.move", id: node as never, to: to as never });
    nodeAt.set(node, to);
  }

  // -- Walls that come.
  const cornerFor = (storey: string, at: P, name: string): { node: string } | { at: P; as: string } => {
    let best: { id: string; d: number } | null = null;
    for (const [id, n] of Object.entries(doc.nodes)) {
      if (n.storey !== storey || gone.has(id)) continue;
      const d = dist(nodeOf(id) ?? n.at, at);
      if (d <= SNAP && (!best || d < best.d)) best = { id, d };
    }
    for (const [id, p] of nodeAt) if (doc.nodes[id]?.storey === storey && dist(p, at) <= SNAP && (!best || dist(p, at) < best.d)) best = { id, d: dist(p, at) };
    if (best) return { node: best.id };
    // A corner drawn a little off the inside of a wall is put on the wall (the importer's snap); the model then splits that wall there itself, and takes its openings along.
    let onto: { at: P; d: number } | null = null;
    for (const [id, w] of Object.entries(doc.walls)) {
      if (w.storey !== storey || gone.has(id)) continue;
      const a = nodeOf(w.a)!;
      const b = nodeOf(w.b)!;
      const { distance, along } = projectOnSegment(at, a, b);
      const length = dist(a, b);
      if (distance <= SNAP && along > SNAP && along < length - SNAP && (!onto || distance < onto.d)) onto = { at: { x: roundHalfAway(a.x + ((b.x - a.x) * along) / length), y: roundHalfAway(a.y + ((b.y - a.y) * along) / length) }, d: distance };
    }
    return { at: onto ? onto.at : at, as: fresh(doc, taken, `${name}_n`, "n") };
  };
  const nodesAcross = (storey: string, a: P, b: P, skip: Set<string>): string[] => {
    const found: { id: string; along: number }[] = [];
    const length = dist(a, b);
    for (const [id, n] of Object.entries(doc.nodes)) {
      if (n.storey !== storey || gone.has(id) || skip.has(id)) continue;
      const at = nodeOf(id) ?? n.at;
      const { distance, along } = projectOnSegment(at, a, b);
      if (distance <= SNAP && along > SNAP && along < length - SNAP) found.push({ id, along });
    }
    return found.sort((x, y) => x.along - y.along).map((f) => f.id);
  };
  const walls = (): [string, { storey: string; a: string; b: string }, string | undefined][] => [
    ...Object.entries(doc.walls).filter(([wid]) => !gone.has(wid) && !wallEnds.has(wid)).map(([wid, w]) => [wid, { storey: w.storey, a: w.a, b: w.b }, w.role.kind] as [string, { storey: string; a: string; b: string }, string | undefined]),
    ...[...wallEnds].map(([wid, w]) => [wid, w, "wall"] as [string, { storey: string; a: string; b: string }, string | undefined]),
  ];
  /** Whether the stretch from `pa` to `pb` lies along the wall from `wa` to `wb` (both ends within the snap radius of it and between its ends). */
  const lays = (pa: P, pb: P, wa: P, wb: P): boolean => {
    const length = dist(wa, wb);
    const x = projectOnSegment(pa, wa, wb);
    const y = projectOnSegment(pb, wa, wb);
    return x.distance <= SNAP && y.distance <= SNAP && x.along >= -SNAP && y.along >= -SNAP && x.along <= length + SNAP && y.along <= length + SNAP;
  };
  for (const e of fx.added) {
    if (!isWall(e)) continue;
    const storey = storeyOf(e.levelId);
    const id = fresh(doc, taken, e.id, "w");
    const a = pt(e.a);
    const b = pt(e.b);
    if (dist(a, b) < VALIDITY.minWallLength) no("wall.too-short");
    const refA = cornerFor(storey, a, `${id}a`);
    const refB = cornerFor(storey, b, `${id}b`);
    const nodeName = (r: { node: string } | { at: P; as: string }): string => ("node" in r ? r.node : r.as);
    if (nodeName(refA) === nodeName(refB)) no("wall.too-short");
    const h = mm(e.heightMm);
    const sh = storeyHeight(storey);
    const height = Math.abs(h - sh) > 10 && h > 0 && h <= sh * VALIDITY.maxWallHeightRatio ? { height: h as never } : {};
    const type = typeOf(e.thicknessMm);
    // It runs through corners that stand on its way: it is the pieces between them.
    const through = nodesAcross(storey, a, b, new Set([nodeName(refA), nodeName(refB)]));
    // Where it crosses a wall that stands, there is a corner on both (the importer splits the two there): a corner made at the crossing splits that wall in the model.
    const crossings: { at: P; along: number }[] = [];
    for (const [wid, w] of Object.entries(doc.walls)) {
      if (w.storey !== storey || gone.has(wid)) continue;
      const p = nodeOf(w.a)!;
      const q = nodeOf(w.b)!;
      const hit = intersectLines(a, b, p, q);
      if (!hit) continue;
      const hitOn = { x: roundHalfAway(hit.x), y: roundHalfAway(hit.y) };
      const onOld = projectOnSegment(hitOn, p, q);
      const onNew = projectOnSegment(hitOn, a, b);
      if (onOld.distance > 5 || onNew.distance > 5 || onOld.along <= SNAP || onOld.along >= dist(p, q) - SNAP || onNew.along <= SNAP || onNew.along >= dist(a, b) - SNAP) continue;
      if (through.some((n) => dist(nodeOf(n)!, hitOn) <= SNAP) || crossings.some((c) => dist(c.at, hitOn) <= SNAP)) continue;
      crossings.push({ at: hitOn, along: onNew.along });
    }
    const along = (id: string): number => projectOnSegment(nodeOf(id)!, a, b).along;
    const between: { ref: { node: string } | { at: P; as: string }; along: number }[] = [
      ...through.map((node) => ({ ref: { node } as { node: string } | { at: P; as: string }, along: along(node) })),
      ...crossings.map((c) => ({ ref: { at: c.at, as: fresh(doc, taken, `${id}x${Math.round(c.along)}_n`, "n") } as { node: string } | { at: P; as: string }, along: c.along })),
    ].sort((x, y) => x.along - y.along);
    const chain: ({ node: string } | { at: P; as: string })[] = [refA, ...between.map((x) => x.ref), refB];
    const pieces: string[] = [];
    const made = new Set<string>();
    const refAt = (r: { node: string } | { at: P; as: string }): P => ("node" in r ? nodeOf(r.node)! : r.at);
    for (let i = 0; i + 1 < chain.length; i++) {
      const pid = i === 0 ? id : fresh(doc, taken, `${e.id}_${i + 1}`, "w");
      const first = chain[i]!;
      const second = chain[i + 1]!;
      // A stretch drawn over a wall that stands is left out, and the importer says so (`wall.overlaps`): the model cannot hold two walls in one place.
      const over = walls().find(([, w, role]) => role !== "soft" && w.storey === storey && lays(refAt(first), refAt(second), nodeOf(w.a)!, nodeOf(w.b)!));
      if (over) {
        dropNote(notes, "wall.overlaps");
        continue;
      }
      // Two corners that already have a wall between them: a line the importer drew between open-plan rooms becomes this wall; a real wall there is a duplicate and is left out.
      const x = nodeName(first);
      const y = nodeName(second);
      const twin = walls().find(([, w]) => w.storey === storey && ((w.a === x && w.b === y) || (w.a === y && w.b === x)));
      if (twin) {
        if (twin[2] !== "soft") dropNote(notes, "wall.duplicate");
        if (twin[2] === "soft") {
          ops.push({ op: "wall.setRole", id: twin[0] as never, role: { kind: "wall" } as never });
          if (!doc.walls[twin[0]] || doc.walls[twin[0]]!.type !== type) {
            /* the line keeps the type it was drawn with; the thickness of a wall is what the model reads from its type */
          }
          pieces.push(twin[0]);
        }
        continue;
      }
      // A corner is made where it first appears and named after that.
      ops.push({ op: "wall.add", id: pid as never, storey: storey as never, a: ("as" in first && !made.has(first.as) ? first : { node: nodeName(first) }) as never, b: second as never, type: type as never, ...height });
      for (const r of [first, second]) if ("as" in r) {
        nodeAt.set(r.as, r.at);
        made.add(r.as);
      }
      wallEnds.set(pid, { storey, a: nodeName(first), b: nodeName(second) });
      pieces.push(pid);
    }
    if (pieces.length > 0) ids.walls.set(e.id, pieces);
  }

  // -- Openings that come, or come again, or move: placed on the piece that holds their centre.
  // Where an opening of the old house stands on the pieces of its wall: its centre as the old house draws it, put on the piece nearest to it (as the importer does), clamped by the
  // importer's own allowance. `nodeP` and `wallP` say where the corners and the pieces are (on the document as the operations so far leave it, or as they leave it once applied).
  // `onDoc`: the document whose walls (and their thicknesses) stand round the piece, where the operations so far have made it; by default the one before the step.
  const placeWith = (o: HouseElement, nodeP: (id: string) => P | undefined, wallP: (id: string) => { a: string; b: string } | undefined, onDoc: Doc = doc): { wall: string; from: number; to: number } => {
    const raw = o as unknown as { wallId: string; offsetMm: number; widthMm: number };
    const oldWall = after.elements[raw.wallId];
    if (!oldWall || !isWall(oldWall)) return no("opening.no-wall");
    const A = pt(oldWall.a);
    const B = pt(oldWall.b);
    const length = dist(A, B) || 1;
    const along0 = mm(raw.offsetMm) + mm(raw.widthMm) / 2;
    const centre = { x: A.x + ((B.x - A.x) / length) * along0, y: A.y + ((B.y - A.y) / length) * along0 };
    let best: { id: string; d: number; along: number; length: number; a: string; b: string } | null = null;
    for (const id of ids.walls.get(raw.wallId) ?? []) {
      const w = wallP(id);
      if (!w) continue;
      const a = nodeP(w.a);
      const b = nodeP(w.b);
      if (!a || !b) continue;
      const { distance, along } = projectOnSegment(centre, a, b);
      if (!best || distance < best.d) best = { id, d: distance, along, length: dist(a, b), a: w.a, b: w.b };
    }
    // The wall the opening was set in has no piece in the model at all (it was left out): the importer leaves the opening out too. A wall that has pieces but none near the opening is
    // not that, and is not decided here.
    if (!best && (ids.walls.get(raw.wallId) ?? []).filter((w) => wallP(w)).length === 0) return no("opening.wall-not-carried");
    if (!best || best.d > 1500) return no("opening.no-wall");
    const width = Math.max(mm(raw.widthMm), VALIDITY.minOpeningWidth);
    const from = roundHalfAway(best.along - width / 2);
    const pieceLength = Math.round(best.length);
    // the importer's own rule (`fitOpening`): moved onto the piece and clear of the wall that meets that end, and the move listed as the importer lists it (`opening.clamped`); one that does not
    // fit is left as it is, and the model refuses it
    const piece = best;
    const around: Around = {
      walls: () => Object.entries(onDoc.walls).map(([id, w]) => ({ id, a: w.a, b: w.b, thickness: onDoc.wallTypes[w.type]?.thickness ?? 0 })),
      at: nodeP,
    };
    const fitted = fitOpening(from, width, pieceLength, () => clearanceOf({ id: piece.id, a: piece.a, b: piece.b }, around));
    if (fitted && fitted.moved > 0) notes.losses?.push({ code: "opening.clamped", at: `elements/${o.id}`, detail: movedDetail(fitted.moved, from < 0) });
    return { wall: best.id, from: fitted ? fitted.from : from, to: (fitted ? fitted.from : from) + width };
  };
  const place = (o: HouseElement): { wall: string; from: number; to: number } => placeWith(o, nodeOf, wallOf);
  const openingOps = (o: HouseElement): Operation => openingOpsOn(o, place(o));
  /** Put an opening on its wall; one whose wall did not come across is left out, as the importer leaves it out (`opening.no-wall`). */
  const tryOpening = (o: HouseElement, placed?: { wall: string; from: number; to: number }): void => {
    try {
      ops.push(placed ? openingOpsOn(o, placed) : openingOps(o));
    } catch (x) {
      if (x instanceof Uncovered && x.reason === "opening.wall-not-carried") dropNote(notes, "opening.no-wall");
      else throw x;
    }
  };
  const lintelFor = (o: HouseElement) => lintelOf((o as unknown as { lintel?: unknown }).lintel, (code, detail) => notes.losses?.push({ code, at: `elements/${o.id}`, detail }));
  const openingOpsOn = (o: HouseElement, placed: { wall: string; from: number; to: number }): Operation => {
    const { wall, from, to } = placed;
    const id = fresh(doc, taken, o.id, "o");
    const raw = o as unknown as { heightMm: number; sillHeightMm?: number; doorType?: string; swing?: "left" | "right" };
    // (the header, and what is said of it where the model cannot hold it as it is: the importer says it, so the shadow does)
    const header = lintelFor(o);
    ids.openings.set(o.id, id);
    return {
      op: "opening.add",
      id: id as never,
      wall: wall as never,
      kind: (isDoor(o) ? "door" : "window") as never,
      style: (isDoor(o) ? (raw.doorType === "double" ? "double" : raw.doorType === "sliding" ? "sliding" : raw.doorType === "opening" ? "opening" : "single") : "fixed") as never,
      from: from as never,
      to: to as never,
      sill: (isDoor(o) ? 0 : mm(raw.sillHeightMm ?? 0)) as never,
      head: (isDoor(o) ? mm(raw.heightMm) : mm((raw.sillHeightMm ?? 0) + raw.heightMm)) as never,
      swing: (raw.swing ?? "left") as never,
      ...(header ? { lintel: header as never } : {}),
    };
  };
  for (const e of fx.added) if (isDoor(e) || isWindow(e)) tryOpening(e);
  for (const e of reopen) tryOpening(e);
  for (const m of moveOnly) {
    const id = ids.openings.get(m.id);
    // One the importer did not carry (it was left out before) that has changed: it may be carried now.
    if (!id || !doc.openings[id]) {
      tryOpening(m.after);
      continue;
    }
    let placed: { wall: string; from: number; to: number };
    try {
      placed = place(m.after);
    } catch (x) {
      if (x instanceof Uncovered && x.reason === "opening.wall-not-carried") {
        removeOpening(m.id);
        dropNote(notes, "opening.no-wall");
        continue;
      }
      throw x;
    }
    const { wall, from, to } = placed;
    if (wall !== doc.openings[id!]!.wall) {
      // It moved into another piece of its wall: out of this one and into that.
      removeOpening(m.id);
      tryOpening(m.after, placed);
      continue;
    }
    ops.push({ op: "opening.move", id: id as never, from: from as never, to: to as never });
  }
  for (const m of relintel) {
    const id = ids.openings.get(m.id);
    if (!id || !doc.openings[id]) {
      tryOpening(m.after);
      continue;
    }
    const want = lintelFor(m.after);
    if (canonical(want ?? null) !== canonical(doc.openings[id]!.lintel ?? null)) ops.push({ op: "opening.setLintel", id: id as never, lintel: (want ?? null) as never });
  }

  // -- Fixtures that come.
  for (const e of [...fx.added, ...refix]) {
    if (!isPlumbingFixture(e)) continue;
    const storey = storeyOf(e.levelId);
    const id = fresh(doc, taken, e.id, "f");
    ops.push({ op: "fixture.add", id: id as never, storey: storey as never, ...(Number.isFinite(e.elevationMm) ? { elevation: mm(e.elevationMm) as never } : {}), kind: e.fixtureType.toLowerCase().replace(/[^a-z0-9._-]/g, "_") as never, at: pt(e.position) as never, rotation: rotationOf(e.rotation) as never, ...(Object.keys(traitsOf(e)).length > 0 ? { traits: traitsOf(e) as never } : {}) });
    ids.fixtures.set(e.id, id);
  }

  // -- Stacks that come: one more stack where none stands within 400 mm, else the one that does.
  for (const e of fx.added) {
    if (!isPlumbingStack(e)) continue;
    const at = pt(e.position);
    const home = [...Object.values(doc.stacks).map((k) => ({ id: k.id, at: k.at })), ...plannedStacks].find((k) => dist(k.at, at) <= 4000);
    if (home) {
      ids.stacks.set(e.id, home.id);
      continue;
    }
    const storeysAll = Object.values(doc.storeys);
    const floors = storeysAll.map((st) => doc.datums[st.floor]!.elevation);
    const tops = storeysAll.map((st) => doc.datums[st.top]!.elevation);
    if (floors.length === 0) no("stack.no-storey");
    const datumAt = (elev: number, name: string): string => {
      const have = Object.values(doc.datums).find((d) => d.elevation === elev) ?? null;
      if (have) return have.id;
      const planned = ops.find((o) => o.op === "datum.add" && o.elevation === elev);
      if (planned && planned.op === "datum.add") return planned.id;
      const id = fresh(doc, taken, `d_${name}`, "d");
      ops.push({ op: "datum.add", id: id as never, name, elevation: elev as never });
      return id;
    };
    const low = datumAt(Math.min(...floors) - 18000, "Below the lowest floor");
    const high = datumAt(Math.max(...tops) + 28000, "Above the roof");
    const id = fresh(doc, taken, `stack_${e.id}`, "k");
    ops.push({ op: "stack.add", id: id as never, at: at as never, from: low as never, to: high as never, diameter: mm(e.diameterMm) as never });
    plannedStacks.push({ id, at });
    ids.stacks.set(e.id, id);
  }
  // -- Rooms. They are the spaces the walls enclose, so they are looked at on the house the operations above make.
  const roomsTouched = fx.added.some(isRoom) || fx.removed.some(isRoom) || fx.changed.some(({ before, after }) =>
    isRoom(after) && (
      heldFieldsChanged(before, after, ROOM_FIELDS).length > 0 ||
      (before.tags?.includes(OPEN_TO_SKY_TAG) ?? false) !== (after.tags?.includes(OPEN_TO_SKY_TAG) ?? false)
    ));
  // (asked again where it matters: the dividing lines and the openings put back add wall operations of their own)
  const wallOps = (): boolean => ops.some((o) => o.op.startsWith("wall.") || o.op.startsWith("node."));
  const anyWallChange = wallOps();
  const roofStoreys = new Set<string>();
  for (const e of fx.added) if (isRoof(e)) roofStoreys.add(storeyOf(e.levelId));
  for (const e of fx.removed) if (isRoof(e)) roofStoreys.add(storeyOf(e.levelId));
  for (const { before: b, after: a } of fx.changed) {
    if (!isRoof(a) || heldFieldsChanged(b, a, ROOF_FIELDS).length === 0) continue;
    roofStoreys.add(storeyOf((a as unknown as { levelId: string }).levelId));
    roofStoreys.add(storeyOf((b as unknown as { levelId: string }).levelId));
  }
  if (roomsTouched || anyWallChange || roofStoreys.size > 0) {
    // The operations so far, applied to a trial copy: what the walls and rooms come to. The model will not split a wall through an opening, so an opening in the way is taken out first and
    // put again, clamped into the piece it mostly lies in, as the importer does (`opening.clamped`).
    const readd = new Set<string>();
    const trial = (): { doc: Doc; effects: readonly { code: string; at: string | null; params: Record<string, string | number> }[] } => {
      for (let attempt = 0; attempt < 8; attempt++) {
        const t = ops.length === 0 ? ({ ok: true as const, doc, effects: [] } as const) : applyTransaction(doc, { id: txId, at: "2026-01-01T00:00:00.000Z", author: { person: "shadow" }, ops });
        if (t.ok) return { doc: t.doc, effects: t.effects };
        if (dropRefused(t.reasons, ops, ids, notes, doc)) continue;
        const blocking = t.reasons.filter((r) => r.code === "opening.straddles-split").map((r) => r.at?.split("/")[1]).filter((id): id is string => !!id && !!doc.openings[id] && !ops.some((o) => o.op === "opening.remove" && o.id === id));
        if (blocking.length === 0) {
          if (typeof process !== "undefined" && process.env?.HEARTH_SHADOW_DEBUG) console.error("SHADOW", JSON.stringify(t.reasons.slice(0, 3)), JSON.stringify(ops.slice(0, 14)));
          return no(`rejected.${t.reasons[0]?.code ?? "unknown"}`);
        }
        for (const id of blocking) {
          ops.unshift({ op: "opening.remove", id: id as never });
          const old = [...ids.openings].find(([, v]) => v === id)?.[0];
          if (old) {
            readd.add(old);
            ids.openings.delete(old);
          }
        }
      }
      return no("rejected.opening.straddles-split");
    };
    // A wall the model split on its own (a corner on it) has a new piece: the old wall it belongs to has two now.
    const absorb = (effects: readonly { code: string; at: string | null; params: Record<string, string | number> }[]): void => {
      for (const effect of effects) {
        const piece = effect.at?.startsWith("walls/") ? effect.at.slice("walls/".length) : undefined;
        const added = effect.code === "wall.split" ? String(effect.params.newWall) : undefined;
        if (!piece || !added) continue;
        for (const [old, list] of ids.walls) if (list.includes(piece) && !list.includes(added)) ids.walls.set(old, [...list, added]);
      }
    };
    let tried = trial();
    let next = tried.doc;
    absorb(tried.effects);
    const spaceIn = (f: ReturnType<typeof facesOf>["faces"][number], storey: string): string | undefined => Object.values(next.spaces).find((s) => s.storey === storey && inFace(f, s.anchor))?.id;
    const rroom = (e: HouseElement & { name?: string }, storey: string): RRoom | null => {
      if (!isRoom(e)) return null;
      const r = e;
      const ring = r.polygon.map(pt).filter((p, i, arr) => i === 0 || dist(p, arr[i - 1]!) > 0);
      let s2 = 0;
      ring.forEach((p, i) => {
        const q = ring[(i + 1) % ring.length]!;
        s2 += p.x * q.y - q.x * p.y;
      });
      const area2 = Math.abs(s2);
      if (ring.length < 3 || area2 < VALIDITY.minFaceArea * 2) return null;
      return { id: e.id, old: e.id, storey, name: e.name ?? "", use: USE[r.roomType] ?? "other", dressing: r.dressing ? r.dressing : undefined, intent: e.tags?.includes(OPEN_TO_SKY_TAG) ? "open-to-sky" : "covered", ring, area2 };
    };
    const claimed = new Set(ids.rooms.values());
    // A space this transaction makes is named by where it stands (contract v1.2); one that stands already, by its id.
    const handleOf = (space: string): { storey: never; at: never } => ({ storey: next.spaces[space]!.storey as never, at: next.spaces[space]!.anchor as never });
    // A straight line from `a` to `b` on a document, as the corners it is drawn between: each end joins a corner within the snap radius or is put on the wall it falls on (and the model
    // splits that wall there); the corners that stand along it are stops, and so is every wall it crosses (the importer splits both there).
    const chainOn = (house: Doc, st: string, a: P, b: P, tag: string): ({ node: string } | { at: P; as: string })[] | null => {
      const end = (p: P, name: string): { node: string } | { at: P; as: string } => {
        let best: { id: string; d: number } | null = null;
        for (const [id, n] of Object.entries(house.nodes)) if (n.storey === st && dist(n.at, p) <= SNAP && (!best || dist(n.at, p) < best.d)) best = { id, d: dist(n.at, p) };
        if (best) return { node: best.id };
        let onto: { at: P; d: number } | null = null;
        for (const w of Object.values(house.walls)) {
          if (w.storey !== st) continue;
          const wa = house.nodes[w.a]!.at;
          const wb = house.nodes[w.b]!.at;
          const { distance, along } = projectOnSegment(p, wa, wb);
          const length = dist(wa, wb);
          if (distance <= SNAP && along > SNAP && along < length - SNAP && (!onto || distance < onto.d)) onto = { at: { x: roundHalfAway(wa.x + ((wb.x - wa.x) * along) / length), y: roundHalfAway(wa.y + ((wb.y - wa.y) * along) / length) }, d: distance };
        }
        return { at: onto ? onto.at : p, as: fresh(doc, taken, `${name}_n`, "n") };
      };
      const ra = end(a, `${tag}a`);
      const rb = end(b, `${tag}b`);
      const at = (r: { node: string } | { at: P; as: string }): P => ("node" in r ? house.nodes[r.node]!.at : r.at);
      const nm = (r: { node: string } | { at: P; as: string }): string => ("node" in r ? r.node : r.as);
      if (nm(ra) === nm(rb)) return null;
      const A = at(ra);
      const B = at(rb);
      const length = dist(A, B);
      if (length < VALIDITY.minWallLength) return null;
      const stops: { ref: { node: string } | { at: P; as: string }; along: number }[] = [];
      for (const [id, n] of Object.entries(house.nodes)) {
        if (n.storey !== st || id === nm(ra) || id === nm(rb)) continue;
        const { distance, along } = projectOnSegment(n.at, A, B);
        if (distance <= SNAP && along > SNAP && along < length - SNAP) stops.push({ ref: { node: id }, along });
      }
      for (const w of Object.values(house.walls)) {
        if (w.storey !== st) continue;
        const p = house.nodes[w.a]!.at;
        const q = house.nodes[w.b]!.at;
        const hit = intersectLines(A, B, p, q);
        if (!hit) continue;
        const h = { x: roundHalfAway(hit.x), y: roundHalfAway(hit.y) };
        const onWall = projectOnSegment(h, p, q);
        const onLine = projectOnSegment(h, A, B);
        if (onWall.distance > 5 || onLine.distance > 5 || onWall.along <= SNAP || onWall.along >= dist(p, q) - SNAP || onLine.along <= SNAP || onLine.along >= length - SNAP) continue;
        if (stops.some((x) => dist(at(x.ref as { node: string } | { at: P; as: string }) , h) <= SNAP)) continue;
        stops.push({ ref: { at: h, as: fresh(doc, taken, `${tag}x${stops.length}_n`, "n") }, along: onLine.along });
      }
      return [ra, ...stops.sort((x, y) => x.along - y.along).map((x) => x.ref), rb];
    };
    // -- The lines that divide an open-plan space between its rooms. Where two or more rooms stand in one space the old house told them apart only by their outlines; the importer
    // draws a `soft` line where each outline runs through the space, and the shadow keeps those lines as the importer would make them: added where a room needs one, taken out where none does.
    const softStoreys = new Set<string>();
    for (const e of fx.added) if (isRoom(e)) softStoreys.add(storeyOf(e.levelId));
    for (const e of fx.removed) if (isRoom(e) && shadow.storeys.has(e.levelId)) softStoreys.add(storeyOf(e.levelId));
    for (const { before: b, after: a } of fx.changed) if (isRoom(a) && heldFieldsChanged(b, a, ["polygon", "levelId"]).length > 0 && shadow.storeys.has(a.levelId)) softStoreys.add(storeyOf(a.levelId));
    if (anyWallChange) for (const st of Object.keys(next.storeys)) softStoreys.add(st);
    let softChanged = false;
    for (const st of softStoreys) {
      if (!next.storeys[st]) continue;
      const rs = (Object.values(after.elements) as HouseElement[]).filter(isRoom).filter((e) => shadow.storeys.get(e.levelId) === st).map((e) => rroom(e, st)).filter((r): r is RRoom => !!r);
      const existing = Object.entries(next.walls).filter(([, w]) => w.storey === st && w.role.kind === "soft");
      if (rs.length < 2 && existing.length === 0) continue;
      const hardWalls = Object.fromEntries(Object.entries(next.walls).filter(([, w]) => !(w.storey === st && w.role.kind === "soft")));
      const hard = Object.values(hardWalls).filter((w) => w.storey === st).map((w) => ({ a: next.nodes[w.a]!.at, b: next.nodes[w.b]!.at }));
      if (hard.length === 0) continue;
      const reach = Math.max(...Object.values(next.wallTypes).map((t) => t.thickness)) / 2 + 2500;
      const want = dividingSegments(hard, rs, facesOf({ ...next, walls: hardWalls }, st as never).faces, reach);
      if (typeof process !== "undefined" && process.env?.HEARTH_SHADOW_DEBUG === "rooms" && !(globalThis as { __shown?: number }).__shown) console.error("SOFTSTEP storey", st, "rooms", rs.length, "walls", hard.length, "want", want.length, JSON.stringify(want.map((w) => [Math.round(w.a.x / 10), Math.round(w.a.y / 10), Math.round(w.b.x / 10), Math.round(w.b.y / 10)])), "existing", existing.length);
      const mid = (a: P, b: P): P => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
      const pieces = existing.map(([id, w]) => ({ id, a: next.nodes[w.a]!.at, b: next.nodes[w.b]!.at }));
      for (const piece of pieces) if (!want.some((seg) => lays(piece.a, piece.b, seg.a, seg.b))) {
        ops.push({ op: "wall.remove", id: piece.id as never, ...survivorOf(next, piece.id) });
        softChanged = true;
      }
      if (softChanged) {
        tried = trial();
        next = tried.doc;
        absorb(tried.effects);
      }
      const type = Object.keys(next.wallTypes)[0]!;
      let k = 0;
      for (const seg of want) {
        // What stands now (the lines already drawn in this step count): a line that is already there is not drawn again.
        // (A line, or a wall, that already covers a stretch of it takes that stretch: it is checked piece by piece below.)
        const tag = `soft_${st}_${k++}`;
        const chain = chainOn(next, st, seg.a, seg.b, tag);
        if (!chain) continue;
        // The room that already had the space keeps it (and its name) on its side of the line.
        const f = facesOf(next, st as never).faces.find((face) => inFace(face, mid(seg.a, seg.b)));
        const held = f ? spaceIn(f, st) : undefined;
        // The room that already had the space keeps it on its side of the line: a point inside that room's own outline (the space's anchor may lie on the other side).
        const holder = held && claimed.has(held) ? [...ids.rooms].find(([, sp]) => sp === held)?.[0] : undefined;
        const holderRing = holder ? rs.find((r) => r.old === holder)?.ring : undefined;
        const inside = f && holderRing ? interiorPoints(holderRing).find((p) => inFace(f, p)) : undefined;
        const keep = held && claimed.has(held) && next.spaces[held] ? { keepPieceAt: (inside ?? next.spaces[held]!.anchor) as never } : {};
        const nm = (r: { node: string } | { at: P; as: string }): string => ("node" in r ? r.node : r.as);
        const madeHere = new Set<string>();
        for (let i = 0; i + 1 < chain.length; i++) {
          // Between two corners that already have a wall (the line runs along one): nothing to draw there.
          const x = nm(chain[i]!);
          const y = nm(chain[i + 1]!);
          if (Object.values(next.walls).some((w) => w.storey === st && ((w.a === x && w.b === y) || (w.a === y && w.b === x)))) continue;
          // A stretch that lies along a wall that stands (a real one, or a line drawn a moment ago) is that wall's.
          const at = (r: { node: string } | { at: P; as: string }): P => ("node" in r ? next.nodes[r.node]!.at : r.at);
          if (Object.values(next.walls).some((w) => w.storey === st && lays(at(chain[i]!), at(chain[i + 1]!), next.nodes[w.a]!.at, next.nodes[w.b]!.at))) continue;
          ops.push({
            op: "wall.add",
            id: fresh(doc, taken, i === 0 ? tag : `${tag}_${i + 1}`, "w") as never,
            storey: st as never,
            a: (!("node" in chain[i]!) && !madeHere.has(nm(chain[i]!)) ? chain[i] : { node: nm(chain[i]!) }) as never,
            b: chain[i + 1] as never,
            type: type as never,
            role: { kind: "soft" } as never,
            ...(ops.some((o) => o.op === "wall.add" && o.id.startsWith(tag)) ? {} : keep),
          });
          for (const r of [chain[i]!, chain[i + 1]!]) if (!("node" in r)) madeHere.add(r.as);
        }
        softChanged = true;
        tried = trial();
        next = tried.doc;
        absorb(tried.effects);
      }
    }
    // The openings taken out of the way of a split, put again where they now belong.
    for (const old of readd) {
      const el = after.elements[old];
      if (!el || !(isDoor(el) || isWindow(el))) continue;
      let target: { wall: string; from: number; to: number } | null = null;
      try {
        target = placeWith(el, (n) => next.nodes[n]?.at, (w) => (next.walls[w] ? { a: next.walls[w]!.a, b: next.walls[w]!.b } : undefined), next);
      } catch (x) {
        if (!(x instanceof Uncovered && x.reason === "opening.wall-not-carried")) throw x;
        dropNote(notes, "opening.no-wall");
      }
      if (target) ops.push(openingOpsOn(el, target));
    }

    // -- Rooms. A room is the space its walls enclose, and the importer gives each space to the room that stands in it with the largest share of its outline (then the lower id), and leaves
    // a space no room stands in unassigned. The same rule on the faces as the operations leave them, for every storey a room or a wall changed on: whatever the walls did to the spaces
    // (split one, joined two, moved a corner), each space ends with the name and use of the room that has it.
    const settle = new Set<string>(softStoreys);
    for (const e of fx.added) if (isRoom(e) && shadow.storeys.has(e.levelId)) settle.add(storeyOf(e.levelId));
    for (const e of fx.removed) if (isRoom(e) && shadow.storeys.has(e.levelId)) settle.add(storeyOf(e.levelId));
    for (const { after: a } of fx.changed) if (isRoom(a) && shadow.storeys.has(a.levelId)) settle.add(storeyOf(a.levelId));
    for (const st of settle) {
      if (!next.storeys[st]) continue;
      const faces = facesOf(next, st as never).faces;
      const mine = (Object.values(after.elements) as HouseElement[]).filter(isRoom).filter((e) => shadow.storeys.get(e.levelId) === st);
      const take = new Map<string, { room: RRoom; shared: number }[]>();
      for (const e of mine) {
        const r = rroom(e, st);
        const best = r ? bestFace(r, faces) : null;
        if (r && best) take.set(best.f.key, [...(take.get(best.f.key) ?? []), { room: r, shared: best.shared }]);
      }
      const wanted = new Map<string, RRoom | null>();
      const desired = new Map<string, string>();
      for (const f of faces) {
        const space = spaceIn(f, st);
        if (!space) continue;
        const got = (take.get(f.key) ?? []).sort((x, y) => y.shared - x.shared || (x.room.old < y.room.old ? -1 : 1));
        wanted.set(space, got[0]?.room ?? null);
        if (got[0]) desired.set(got[0].room.old, space);
      }
      for (const [space, room] of wanted) {
        const now = next.spaces[space]!;
        const name = room ? room.name.slice(0, 80) : "";
        const use = room ? room.use : "unassigned";
        // The old room can express open sky, but it has no tag for a void through the floor above.
        const intent = room && (now.intent !== "void" || room.intent === "open-to-sky") ? room.intent : now.intent;
        // (three uses are one room type in today's shape: unassigned, outdoor and other are all "other", so a space read back from its room is not changed by reading it)
        const dressingChanged = room !== null && canonical(now.dressing) !== canonical(room.dressing);
        if (!dressingChanged && now.name === name && now.intent === intent && (now.use === use || ROOM_TYPE[now.use as Space["use"]] === ROOM_TYPE[use as Space["use"]])) continue;
        ops.push({
          op: "space.set",
          ...(doc.spaces[space] ? { id: space as never } : { where: handleOf(space) }),
          name, use, intent,
          ...(dressingChanged ? { dressing: room?.dressing ?? null } : {}),
          ...(now.intent === "void" && intent !== "void" ? { span: null } : {}),
        });
      }
      for (const e of mine) {
        ids.rooms.delete(e.id);
        const space = desired.get(e.id);
        if (space) ids.rooms.set(e.id, space);
        // A room drawn in this step that the importer would not keep (no space of its own to stand in) is left out, and it says so.
        else if (fx.added.some((x) => x.id === e.id)) dropNote(notes, "room.no-face");
      }
      void claimed;
    }
    for (const e of fx.removed) if (isRoom(e)) ids.rooms.delete(e.id);

    // -- Openings once more, on the walls as the operations leave them. The old house says where an opening is by its distance along its wall; the importer puts it where that is in
    // the world (the centre as drawn, on the piece nearest it). The model moves an opening with its piece, which is the same place while the pieces are as they were, and another when
    // a corner has moved or been joined. The old house is what the person drew, so its place is the right one: the openings are put there.
    if (wallOps()) {
      for (const [old, id] of [...ids.openings]) {
        const el = after.elements[old];
        const cur = next.openings[id];
        if (!el || !cur || !(isDoor(el) || isWindow(el))) continue;
        let target: { wall: string; from: number; to: number };
        try {
          target = placeWith(el, (n) => next.nodes[n]?.at, (w) => (next.walls[w] ? { a: next.walls[w]!.a, b: next.walls[w]!.b } : undefined), next);
        } catch (x) {
          // Its wall is not there any more where it stood: the importer leaves such an opening out.
          if (!(x instanceof Uncovered && x.reason === "opening.wall-not-carried")) throw x;
          ops.push({ op: "opening.remove", id: id as never });
          ids.openings.delete(old);
          dropNote(notes, "opening.no-wall");
          continue;
        }
        if (target.wall === cur.wall && Math.abs(target.from - cur.from) <= 1 && Math.abs(target.to - cur.to) <= 1) continue;
        if (target.wall === cur.wall) ops.push({ op: "opening.move", id: id as never, from: target.from as never, to: target.to as never });
        else {
          ops.push({ op: "opening.remove", id: id as never });
          ops.push(openingOpsOn(el, target));
        }
      }
    }

    // -- Roofs: which roof covers which space is decided between the roofs of a storey, so every roof of a touched storey is worked out again, as the importer does.
    for (const storey of roofStoreys) {
      const mine = (Object.values(after.elements) as HouseElement[]).filter(isRoof).filter((e) => shadow.storeys.get(e.levelId) === storey);
      const named = mine.map((e) => ({ el: e, id: ids.roofs.get(e.id) ?? fresh(doc, taken, e.id, "r") }));
      const faces = facesOf(next, storey as never).faces;
      const spaces = Object.values(next.spaces).filter((sp) => sp.storey === storey);
      const faceOfSpace = (id: string) => faces.find((f) => inFace(f, next.spaces[id]!.anchor));
      const { claimed } = claimRoofs(named.map((n) => ({ id: n.id, ring: (n.el as unknown as { polygon: { x: number; y: number }[] }).polygon.map(pt) })), faceOfSpace, spaces.map((sp) => sp.id));
      for (const { el, id } of named) {
        const spaceIds = claimed.get(id);
        const r = el as unknown as { pitchDeg: number; roofType: "gable" | "hip" | "flat" | "shed" };
        if (spaceIds && spaceIds.length > 0) {
          const pitch = Math.max(0, Math.min(VALIDITY.maxPitchPermille, roundHalfAway(Math.tan((r.pitchDeg * Math.PI) / 180) * 1000)));
          ops.push({ op: "roof.set", id: id as never, storey: storey as never, form: r.roofType as never, pitch: pitch as never, overhang: 4500 as never, spaces: [...spaceIds].sort().map((sp) => (doc.spaces[sp] ? sp : handleOf(sp))) as never });
          ids.roofs.set(el.id, id);
        } else {
          // Nothing of the storey lies under it: the importer leaves such a roof out and says so.
          if (fx.added.some((x) => x.id === el.id) || fx.changed.some((c) => c.after.id === el.id)) dropNote(notes, "roof.nothing-to-cover");
          if (next.roofs[id]) ops.push({ op: "roof.remove", id: id as never });
          ids.roofs.delete(el.id);
        }
      }
    }
    // A roof the command took away.
    for (const e of fx.removed) {
      if (!isRoof(e)) continue;
      const id = ids.roofs.get(e.id);
      if (id && next.roofs[id] && !ops.some((o) => o.op === "roof.remove" && o.id === id)) ops.push({ op: "roof.remove", id: id as never });
      ids.roofs.delete(e.id);
    }
  }
  // -- Furniture the importer did not carry because no room held it, in a house whose walls have changed: it may stand in a room now. Tried; left out again, quietly, where it still does not.
  const stray = wallOps() ? (Object.values(after.elements) as HouseElement[]).filter((e) => isFurnishing(e) && !ids.furnishings.has(e.id) && !fx.added.some((x) => x.id === e.id)) : [];
  if (stray.length > 0) {
    notes.quiet ??= new Set();
    const trialMade = applyTransaction(doc, { id: txId, at: "2026-01-01T00:00:00.000Z", author: { person: "shadow" }, ops });
    for (const e of stray) {
      const level = shadow.storeys.get(e.levelId);
      if (!level || !trialMade.ok) continue;
      const f = furnSpec(e);
      // Only a piece that a room of the house as the operations leave it holds is tried.
      if (!facesOf(trialMade.doc, level as never).faces.some((face) => inFace(face, f.at))) continue;
      const made = fresh(doc, taken, e.id, "f");
      ops.push({ op: "furnishing.add", id: made as never, storey: level as never, kind: f.kind, at: f.at as never, rotation: f.rotation, width: f.width as never, depth: f.depth as never, height: f.height as never, elevation: f.elevation as never, openStorage: f.openStorage });
      ids.furnishings.set(e.id, made);
      notes.quiet.add(made);
    }
  }
  return ops;
}

const rotationOf = (r: number): number => {
  let rot = Math.round(r) % 360;
  if (rot < 0) rot += 360;
  return rot;
};

// ---- Judging against the importer ----------------------------------------------------------------------------------------

type Fresh = Extract<ReturnType<typeof importHouse>, { ok: true }>;

/** Where an opening stands in the world (its centre, millimetres), in a derived house. */
function openingCentre(h: HouseModel, id: string): P | null {
  const e = h.elements[id];
  if (!e || !(isDoor(e) || isWindow(e))) return null;
  const o = e as unknown as { wallId: string; offsetMm: number; widthMm: number };
  const w = h.elements[o.wallId];
  if (!w || !isWall(w)) return null;
  const length = dist(w.a, w.b) || 1;
  const t = (o.offsetMm + o.widthMm / 2) / length;
  return { x: w.a.x + (w.b.x - w.a.x) * t, y: w.a.y + (w.b.y - w.a.y) * t };
}

/**
 * Where the shadow's openings and fixtures stand against where a fresh import of the live house puts them. The importer may put an opening up to a handful of centimetres from
 * where it was drawn (a wall that was a little short, a corner snapped), so there is no fixed distance to hold the shadow to; what is held is that it agrees with the importer: the
 * same openings at the same place to a millimetre, the same fixtures in the same number and place.
 */
function placeProblems(derived: HouseModel, ids: ShadowIds, fresh_: Fresh, live: HouseModel): string[] {
  const problems: string[] = [];
  const reference = toEngine(fresh_.history.head, { stamp: live.createdAt, id: live.id });
  // The same openings, not only the same number of them: a door the importer left out kept here, and a window it kept left out here, add up to the same count.
  const mine = [...ids.openings.keys()].sort();
  const theirs = [...fresh_.ids.openings.keys()].sort();
  if (mine.length !== theirs.length || mine.some((x, i) => x !== theirs[i])) problems.push("openings.set");
  for (const [old, id] of ids.openings) {
    const other = fresh_.ids.openings.get(old);
    if (!other) continue;
    const a = openingCentre(derived, id);
    const b = openingCentre(reference, other);
    if (a && b && dist(a, b) > 1) {
      if (typeof process !== "undefined" && process.env?.HEARTH_SHADOW_DEBUG) console.error("PLACE", Math.round(dist(a, b)), "mm apart; shadow", JSON.stringify(a), "importer", JSON.stringify(b), "live centre", JSON.stringify(openingCentre(live, old)));
      problems.push("opening.place");
      break;
    }
  }
  // The same header over each opening both carry (v1.9).
  for (const [old, id] of ids.openings) {
    const other = fresh_.ids.openings.get(old);
    const a = derived.elements[id] as unknown as { lintel?: unknown } | undefined;
    const b = other ? (reference.elements[other] as unknown as { lintel?: unknown } | undefined) : undefined;
    if (a && b && canonical(a.lintel ?? null) !== canonical(b.lintel ?? null)) {
      problems.push("opening.lintel");
      break;
    }
  }
  // The same posts and the same beams, not only as many.
  for (const [what, a, b] of [["posts.set", ids.posts, fresh_.ids.posts], ["beams.set", ids.beams, fresh_.ids.beams]] as const) {
    const mine = [...a.keys()].sort();
    const theirs = [...b.keys()].sort();
    if (mine.length !== theirs.length || mine.some((x, i) => x !== theirs[i])) problems.push(what);
  }
  // The same pieces of furniture, and the same finishes on the same things.
  const furn = [...ids.furnishings.keys()].sort();
  const furnFresh = [...fresh_.ids.furnishings.keys()].sort();
  if (furn.length !== furnFresh.length || furn.some((x, i) => x !== furnFresh[i])) problems.push("furnishings.set");
  const sa = serviceKeys(derived, ids);
  const sb = serviceKeys(reference, fresh_.ids);
  if (sa.length !== sb.length) problems.push("services.count");
  else if (sa.some((x, i) => x !== sb[i])) problems.push("services.set");
  // The same pipes, each by the old pipe it is (an old pipe and an old fixture may have the same id in the old house; here they are told apart, and every pipe is held to the importer's: same ends, same route)
  const ra = runKeys(derived, ids);
  const rb = runKeys(reference, fresh_.ids);
  if (ra.length !== rb.length) problems.push("runs.count");
  else if (ra.some((x, i) => x !== rb[i])) problems.push("runs.set");
  const fa = finishKeys(derived, ids);
  const fb = finishKeys(reference, fresh_.ids);
  if (fa.length !== fb.length || fa.some((x, i) => x !== fb[i])) problems.push("finishes.set");
  const fixtures = (h: HouseModel): HouseElement[] => (Object.values(h.elements) as HouseElement[]).filter(isPlumbingFixture);
  if (fixtures(derived).length !== fixtures(reference).length) problems.push("fixtures.count");
  for (const [old, id] of ids.fixtures) {
    const other = fresh_.ids.fixtures.get(old);
    const a = derived.elements[id];
    const b = other ? reference.elements[other] : undefined;
    if (!a || !b || !isPlumbingFixture(a) || !isPlumbingFixture(b)) continue;
    if (dist(a.position, b.position) > 1 || Math.round(a.rotation) !== Math.round(b.rotation)) {
      problems.push("fixture.place");
      break;
    }
  }
  return problems;
}

/** The shadow's derived house against the live one: the cross-check rules, and the placement of what the importer places. */
function judgeAgainstFresh(live: HouseModel, history: History, ids: ShadowIds, fresh_: Fresh): { problems: string[]; derived: HouseModel; rt: ReturnType<typeof shapeRoundTrip> } {
  const derived = toEngine(history.head, { stamp: live.createdAt, id: live.id });
  const rt = shapeRoundTrip(live, history, ids, derived);
  const { problems } = judge(derived, rt, fresh_.report.came, fresh_.report.losses, true);
  problems.push(...placeProblems(derived, ids, fresh_, live));
  return { problems, derived, rt };
}

/**
 * The importer leaves out a fixture that stands in no space, and an opening that overlaps another or does not fit its wall, and says so. When the model refuses an operation for one of
 * those, the same is done here: an add is dropped, a move becomes a removal (the thing is no longer carried). True where something was dropped.
 */
/** A thing the importer would not carry was left out of the step: counted, and the first reason kept (a fixed code) for the person to be told in words. */
function dropNote(notes: { dropped: number; why?: string[] }, code: string): void {
  notes.dropped++;
  notes.why?.push(code);
}

function dropRefused(reasons: readonly Reason[], ops: Operation[], ids: ShadowIds, notes: { dropped: number; quiet?: Set<string>; why?: string[] }, doc: Doc): boolean {
  const named = (o: Operation): string | undefined => (o.op === "fixture.add" || o.op === "fixture.move" || o.op === "opening.add" || o.op === "opening.move" || o.op === "post.add" || o.op === "post.set" || o.op === "furnishing.add" || o.op === "furnishing.set" ? o.id : undefined);
  for (const bad of reasons) {
    if (bad.code !== "fixture.outside-space" && bad.code !== "opening.overlap" && bad.code !== "opening.outside-wall" && !/^post\.(size|order|reach|outside-storey)$/.test(bad.code) && !/^furnishing\.(size|outside-space)$/.test(bad.code)) continue;
    // Of two openings that overlap the importer keeps the earlier (by place, then by id) and leaves out the later, whichever of the two was drawn last: its loss reads "overlaps another
    // opening in the same wall". The reason names the earlier in `at` and the later in `other`. The later one goes, even when it is one that stood before this step and is not in its operations.
    if (bad.code === "opening.overlap" && bad.params.other !== undefined) {
      const later = String(bad.params.other);
      if (!ops.some((o) => (o.op === "opening.add" || o.op === "opening.move") && o.id === later) && doc.openings[later] && !ops.some((o) => o.op === "opening.remove" && o.id === later)) {
        ops.unshift({ op: "opening.remove", id: later as never });
        for (const [old, mapped] of [...ids.openings]) if (mapped === later) ids.openings.delete(old);
        { notes.dropped++; notes.why?.push(bad.code); }
        return true;
      }
    }
    // A piece of furniture that stood in a room and no longer does (a wall moved, a room changed) is not carried by the importer either: it goes, even though this step did not name it.
    if (bad.code === "furnishing.outside-space" && bad.at) {
      const stranded = bad.at.split("/")[1]!;
      if (!ops.some((o) => (o.op === "furnishing.add" || o.op === "furnishing.set") && o.id === stranded) && doc.furnishings[stranded] && !ops.some((o) => o.op === "furnishing.remove" && o.id === stranded)) {
        ops.unshift({ op: "furnishing.remove", id: stranded as never });
        for (const [old, mapped] of [...ids.furnishings]) if (mapped === stranded) ids.furnishings.delete(old);
        { notes.dropped++; notes.why?.push(bad.code); }
        return true;
      }
    }
    // The reason names the thing refused, or (for an overlap) the other opening, which may be the new one.
    const candidates = [bad.code === "opening.overlap" && bad.params.other !== undefined ? String(bad.params.other) : undefined, bad.at?.split("/")[1], bad.params.other !== undefined ? String(bad.params.other) : undefined, bad.op !== null ? named(ops[bad.op] as Operation) : undefined];
    const id = candidates.find((c) => c && ops.some((o) => named(o) === c));
    const at = id ? ops.findIndex((o) => named(o) === id) : -1;
    if (at < 0) continue;
    const o = ops[at]!;
    if (o.op === "opening.move") ops.splice(at, 1, { op: "opening.remove", id: id as never });
    else if (o.op === "fixture.move") ops.splice(at, 1, { op: "fixture.remove", id: id as never });
    else if (o.op === "post.set") ops.splice(at, 1, { op: "post.remove", id: id as never });
    else if (o.op === "furnishing.set") ops.splice(at, 1, { op: "furnishing.remove", id: id as never });
    else ops.splice(at, 1);
    const quiet = !!id && !!notes.quiet?.has(id);
    for (const [old, mapped] of [...ids.posts]) if (mapped === id) ids.posts.delete(old);
    for (const [old, mapped] of [...ids.furnishings]) if (mapped === id) ids.furnishings.delete(old);
    for (const [old, mapped] of [...ids.fixtures]) if (mapped === id) ids.fixtures.delete(old);
    for (const [old, mapped] of [...ids.openings]) if (mapped === id) ids.openings.delete(old);
    // (a piece of furniture tried again because walls changed, and still in no room, was not made in this step: nothing is lost by leaving it out)
    if (!quiet) { notes.dropped++; notes.why?.push(bad.code); }
    return true;
  }
  return false;
}

/**
 * The beams to put back on the storeys of the plan, on the house the operations so far make (`made`): each of the live house's beams there, rested by the importer's rule on what the old
 * engine counts as load bearing, as the walls now stand. Returns the operations; `ids.beams` is left saying which beams are carried.
 */
function memberOps(made: Doc, ids: ShadowIds, after: HouseModel, shadow: Shadow, plan: MemberPlan, notes: { dropped: number; why?: string[] }, before: HouseModel): Operation[] {
  if (plan.storeys.size === 0) return [];
  const storeyIds = shadow.storeys;
  const wanted = (Object.values(after.elements) as HouseElement[]).filter(isBeam).filter((e) => plan.storeys.has(storeyIds.get(e.levelId) ?? ""));
  // Beams of these storeys that are carried no longer, until they are found again below (their ids are kept, for the ones that go back).
  const prev = new Map(ids.beams);
  for (const [old, id] of [...ids.beams]) if (plan.storeys.has(shadow.history.head.beams[id]?.storey ?? "")) ids.beams.delete(old);
  if (wanted.length === 0) return [];
  const bearingOld = new Set<string>();
  try {
    for (const id of analyzeFraming(after).bearingWallIds) for (const w of ids.walls.get(id) ?? []) bearingOld.add(w);
  } catch {
    for (const e of Object.values(after.elements) as HouseElement[]) if (isWall(e) && (e.isLoadBearing || e.wallRole === "external")) for (const w of ids.walls.get(e.id) ?? []) bearingOld.add(w);
  }
  const taken = new Set<string>(Object.keys(made.beams));
  const specs: BeamSpec[] = [];
  for (const e of wanted) {
    const b = e as unknown as { a: { x: number; y: number }; b: { x: number; y: number }; widthMm: number; depthMm: number; material: "timber" | "steel" | "lvl" };
    const was = prev.get(e.id);
    const id = was && !taken.has(was) ? was : fresh(made, taken, e.id, "b");
    taken.add(id);
    if (plan.excluded.has(e.id)) {
      continue;
    }
    specs.push({ id, old: e.id, storey: storeyIds.get((e as unknown as { levelId: string }).levelId)!, a: pt(b.a), b: pt(b.b), width: mm(b.widthMm), depth: mm(b.depthMm), material: b.material });
  }
  const copy = { ...made, beams: { ...made.beams } } as Doc;
  const left = placeBeams(copy, specs, (w) => bearingOld.has(w.id), []);
  const ops: Operation[] = [];
  const order = specs.filter((sp) => copy.beams[sp.id]).sort((x, y) => (x.id < y.id ? -1 : 1));
  // A beam that rests on another goes after it.
  const done = new Set<string>(Object.keys(made.beams));
  for (let progress = true; progress && order.length > 0; ) {
    progress = false;
    for (const sp of [...order]) {
      const beam = copy.beams[sp.id]!;
      if (!beam.supports.every((x) => !("beam" in x) || done.has(x.beam))) continue;
      ops.push({ op: "beam.add", id: sp.id as never, storey: beam.storey as never, a: beam.a as never, b: beam.b as never, width: beam.width as never, depth: beam.depth as never, material: beam.material, supports: beam.supports as never });
      done.add(sp.id);
      ids.beams.set(sp.old, sp.id);
      order.splice(order.indexOf(sp), 1);
      progress = true;
    }
  }
  // The importer lists a beam it cannot rest; one the live house has newly made or changed, and that stays out here, is counted as left out.
  const changedNow = new Set<string>([...(Object.values(after.elements) as HouseElement[]).filter(isBeam).filter((e) => !same(before.elements[e.id], e)).map((e) => e.id)]);
  for (const sp of left) if (changedNow.has(sp.old)) dropNote(notes, "beam.unsupported");
  return ops;
}

/**
 * The importer leaves out a post that stands too far from its storey or has no legal section, and a beam the model cannot hold, and says so. When the model refuses one here, the same is
 * done: a post's add is dropped (its move becomes a removal), a beam is left out of the ones put back. True where something was dropped.
 */
function dropRefusedBeam(reasons: readonly Reason[], full: Operation[], ids: ShadowIds, plan: MemberPlan, notes: { dropped: number; why?: string[] }, after: HouseModel): boolean {
  void full;
  void after;
  for (const bad of reasons) {
    const [coll, id] = (bad.at ?? "").split("/");
    if (coll === "beams" && bad.code.startsWith("beam.") && id) {
      const old = [...ids.beams].find(([, v]) => v === id)?.[0];
      if (!old || plan.excluded.has(old)) continue;
      plan.excluded.add(old);
      ids.beams.delete(old);
      dropNote(notes, "beam.unsupported");
      return true;
    }
  }
  return false;
}


/** Does the live house hold any finish (so that the finishes of the shadow have to be looked at)? */
const hasFinishes = (h: HouseModel): boolean => (Object.values(h.elements) as HouseElement[]).some(isFinish);

/**
 * The operations that make the finishes of the house `made` (the shadow after the other operations) what the live house's are, by the importer's rules: each finish onto what it covers (a room's
 * onto its space, a wall's onto each of its pieces, and so on); what is there and is not wanted is taken off. A space the operations make is named by the place it stands.
 */
function finishOps(made: Doc, base: Doc, ids: ShadowIds, after: HouseModel): Operation[] {
  type Want = Record<string, Finish>;
  const want = new Map<string, Want>();
  const put = (key: string, surface: string, f: Finish): void => {
    want.set(key, { ...(want.get(key) ?? {}), [surface]: f });
  };
  for (const el of Object.values(after.elements) as HouseElement[]) {
    if (!isFinish(el)) continue;
    const host = after.elements[el.hostId];
    if (!host) continue;
    const wallish = (HEIGHT_SURFACES as readonly string[]).includes(el.surface);
    let rotation: number | undefined;
    if (el.rotationDeg !== undefined) rotation = rotationOf(el.rotationDeg);
    const f: Finish = { material: el.materialId, ...(el.color ? { color: el.color.toLowerCase() } : {}), ...(el.upToMm !== undefined && wallish ? { upTo: mm(el.upToMm) } : {}), ...(rotation !== undefined ? { rotation } : {}) } as Finish;
    if (isRoom(host)) {
      const sp = ids.rooms.get(host.id);
      if (sp && made.spaces[sp] && (el.surface === "floor" || el.surface === "ceiling" || el.surface === "walls")) put(`spaces/${sp}`, el.surface, f);
    } else if (isWall(host)) {
      if (el.surface !== "left" && el.surface !== "right") continue;
      for (const w of ids.walls.get(host.id) ?? []) {
        const piece = made.walls[w];
        if (!piece || piece.role.kind === "soft") continue;
        const a = made.nodes[piece.a]?.at;
        const b = made.nodes[piece.b]?.at;
        const flipped = !!a && !!b && (b.x - a.x) * (host.b.x - host.a.x) + (b.y - a.y) * (host.b.y - host.a.y) < 0;
        put(`walls/${w}`, flipped ? (el.surface === "left" ? "right" : "left") : el.surface, f);
      }
    } else if (isDoor(host) || isWindow(host)) {
      const o = ids.openings.get(host.id);
      if (o && made.openings[o] && (el.surface === "leaf" || el.surface === "frame")) put(`openings/${o}`, el.surface, f);
    } else if (isRoof(host)) {
      const r = ids.roofs.get(host.id);
      if (r && made.roofs[r] && el.surface === "covering") put(`roofs/${r}`, el.surface, f);
    } else if (isPlumbingFixture(host)) {
      const x = ids.fixtures.get(host.id);
      if (x && made.fixtures[x] && specOf(made.fixtures[x]!.kind) && (el.surface === "body" || el.surface === "accent")) put(`fixtures/${x}`, el.surface, f);
    } else if (isFurnishing(host)) {
      const x = ids.furnishings.get(host.id);
      if (x && made.furnishings[x] && (el.surface === "body" || el.surface === "accent")) put(`furnishings/${x}`, el.surface, f);
    }
  }
  const have = new Map<string, Want>();
  for (const c of ["spaces", "walls", "openings", "roofs", "fixtures", "furnishings"] as const) {
    for (const e of Object.values(made[c] as Record<string, { id: string; finishes?: Want }>)) if (e.finishes) have.set(`${c}/${e.id}`, e.finishes);
  }
  const ops: Operation[] = [];
  const hostOf = (key: string): Record<string, string | { storey: string; at: unknown }> => {
    const cut = key.indexOf("/");
    const c = key.slice(0, cut);
    const id = key.slice(cut + 1);
    if (c === "spaces") {
      // A space that stood before this step is named by its id; one the operations make, by the place it stands.
      if (base.spaces[id]) return { space: id };
      const sp = made.spaces[id]!;
      return { spaceAt: { storey: sp.storey, at: sp.anchor } };
    }
    return { [c === "walls" ? "wall" : c === "openings" ? "opening" : c === "roofs" ? "roof" : c === "fixtures" ? "fixture" : "furnishing"]: id };
  };
  for (const key of [...new Set([...want.keys(), ...have.keys()])].sort()) {
    const w = want.get(key) ?? {};
    const h = have.get(key) ?? {};
    for (const surface of [...new Set([...Object.keys(w), ...Object.keys(h)])].sort()) {
      const a = w[surface];
      const b = h[surface];
      if (a && b && canonical(a) === canonical(b)) continue;
      if (a) ops.push({ op: "finish.set", on: hostOf(key), surface, material: a.material, ...(a.color ? { color: a.color } : {}), ...(a.upTo !== undefined ? { upTo: a.upTo } : {}), ...(a.rotation !== undefined ? { rotation: a.rotation } : {}) } as never);
      else ops.push({ op: "finish.clear", on: hostOf(key), surface } as never);
    }
  }
  return ops;
}

const hasRuns = (h: HouseModel): boolean => (Object.values(h.elements) as HouseElement[]).some(isPlumbingRun);

/**
 * The operations that make the pipes of the house `made` (the shadow after the other operations) what the live house's are, by the importer's rules (`runSpecOf`, `placeRun`): every old pipe set
 * in the document, its ends as ends of the model; a pipe that differs, or whose end (a fixture, a stack, a pipe it taps) differs, is taken away (the pipes that tap it first) and put again (the
 * pipe it taps first). Ids are kept for what was there.
 */
function runOps(made: Doc, ids: ShadowIds, after: HouseModel, storeys: Map<string, string>, notes: Loss[] = []): Operation[] {
  const olds = (Object.values(after.elements) as HouseElement[]).filter(isPlumbingRun).sort((a, b) => (a.id < b.id ? -1 : 1));
  const taken = new Set<string>([...Object.keys(made.runs), ...ids.runs.values()]);
  const runIdOf = new Map<string, string>();
  for (const e of olds) runIdOf.set(e.id, ids.runs.get(e.id) ?? fresh(made, taken, e.id, "p"));
  // what the conversion says of each pipe (an end that is open for want of what it named, a route simplified): kept, as the importer keeps it, once for each pipe that is put in this step
  const said = new Map<string, Loss[]>();
  const specs = olds.flatMap((e) => {
    const mine: Loss[] = [];
    said.set(e.id, mine);
    const s = runSpecOf(e, {
      storeyOf: (lv) => storeys.get(lv),
      fixtureOf: (old) => {
        const id = ids.fixtures.get(old);
        return id && made.fixtures[id] ? id : undefined;
      },
      stackOf: (old) => {
        const id = ids.stacks.get(old);
        return id && made.stacks[id] ? id : undefined;
      },
      runOf: (old) => runIdOf.get(old),
      id: runIdOf.get(e.id)!,
      say: (code, detail) => mine.push({ code, at: `elements/${e.id}`, detail }),
    });
    return s ? [s] : [];
  });
  const known = new Set(specs.map((s) => s.id));
  const specStorey = new Map(specs.map((s) => [s.id, s.storey]));
  const wanted = new Map<string, Run>();
  const oldOf = new Map<string, string>();
  for (const s of specs) {
    const placed = placeRun(made, s, known, (code, detail) => said.get(s.old)!.push({ code, at: `elements/${s.old}`, detail }), (id) => specStorey.get(id));
    if (placed) {
      wanted.set(s.id, placed);
      oldOf.set(s.old, s.id);
    }
  }
  const same = (a: unknown, b: unknown): boolean => canonical(a) === canonical(b);
  const remove = new Set<string>();
  for (const id of Object.keys(made.runs)) if (!wanted.has(id) || !same(made.runs[id], wanted.get(id))) remove.add(id);
  for (const id of [...remove]) for (const t of tapsOf(made, id)) remove.add(t);
  const ops: Operation[] = [];
  // taps first
  const left = new Set(remove);
  while (left.size > 0) {
    const pick = [...left].sort().find((id) => ![...left].some((o) => o !== id && ("run" in made.runs[o]!.from && (made.runs[o]!.from as { run: string }).run === id || "run" in made.runs[o]!.to && (made.runs[o]!.to as { run: string }).run === id)));
    const id = pick ?? [...left].sort()[0]!;
    left.delete(id);
    ops.push({ op: "run.remove", id: id as never });
  }
  // the pipe tapped first
  const toAdd = [...wanted.keys()].filter((id) => !made.runs[id] || remove.has(id)).sort();
  const addedOld = new Set(specs.filter((s) => toAdd.includes(s.id)).map((s) => s.old));
  for (const [old, list] of said) if (addedOld.has(old)) for (const l of list) if (!notes.some((n) => n.code === l.code && n.at === l.at)) notes.push(l);
  const added = new Set<string>();
  while (added.size < toAdd.length) {
    const next = toAdd.find((id) => !added.has(id) && [wanted.get(id)!.from, wanted.get(id)!.to].every((e) => !("run" in e) || !toAdd.includes(e.run) || added.has(e.run)));
    const id = next ?? toAdd.find((x) => !added.has(x))!;
    added.add(id);
    const r = wanted.get(id)!;
    ops.push({ op: "run.add", id: id as never, system: r.system as never, from: r.from as never, to: r.to as never, path: r.path as never, drop: r.drop as never, diameter: r.diameter as never, material: r.material as never, ...(r.elevation !== undefined ? { elevation: r.elevation as never } : {}), ...(r.storey ? { storey: r.storey as never } : {}) });
  }
  ids.runs = new Map(olds.filter((e) => oldOf.has(e.id)).map((e) => [e.id, oldOf.get(e.id)!]));
  return ops;
}

const hasServices = (h: HouseModel): boolean => (Object.values(h.elements) as HouseElement[]).some(isService) || !!h.settings;

/**
 * The operations that make the services of the house `made` (the shadow after the other operations) what the live house's are, by the importer's rules: a fitting, a line, a circuit, a zone put,
 * changed or taken away, and the house record's parts. Ids are kept for what was there; what is new is given one. (A line has no `set`: it is taken away and put again.)
 */
function serviceOps(made: Doc, ids: ShadowIds, after: HouseModel, storeys: Map<string, string>): Operation[] {
  const want = wantedServices(after, made, ids, storeys);
  ids.services = want.serviceIds;
  const w = want.doc;
  const ops: Operation[] = [];
  const num = (n: unknown): unknown => n;
  void num;
  // Taken away first: what is no longer wanted (and what must change its kind of thing).
  for (const id of Object.keys(made.zones).sort()) if (!w.zones[id]) ops.push({ op: "zone.remove", id: id as never });
  for (const id of Object.keys(made.lines).sort()) if (!w.lines[id] || canonical(w.lines[id]) !== canonical(made.lines[id])) ops.push({ op: "line.remove", id: id as never });
  for (const id of Object.keys(made.fittings).sort()) if (!w.fittings[id] || w.fittings[id]!.system !== made.fittings[id]!.system) ops.push({ op: "fitting.remove", id: id as never });
  for (const id of Object.keys(made.circuits).sort()) if (!w.circuits[id]) ops.push({ op: "circuit.remove", id: id as never });
  for (const id of Object.keys(w.circuits).sort()) if (canonical(w.circuits[id]) !== canonical(made.circuits[id])) {
    const c = w.circuits[id]!;
    ops.push({ op: "circuit.set", id: id as never, panel: c.panel, amps: c.amps, poles: c.poles, gauge: c.gauge, protection: c.protection, label: c.label, slot: c.slot });
  }
  for (const id of Object.keys(w.fittings).sort()) {
    const f = w.fittings[id]!;
    const had = made.fittings[id];
    if (had && had.system === f.system) {
      if (canonical(had) === canonical(f)) continue;
      const set: Record<string, unknown> = { op: "fitting.set", id };
      for (const k of ["kind", "at", "rotation", "elevation", "width", "depth", "numbers"] as const) if (canonical(had[k]) !== canonical(f[k])) set[k] = f[k];
      for (const k of ["label", "circuit", "controls", "zone", "host"] as const) if (canonical(had[k]) !== canonical(f[k])) set[k] = f[k] === undefined ? null : f[k];
      ops.push(set as never);
    } else {
      ops.push({ op: "fitting.add", id: id as never, storey: f.storey, system: f.system, kind: f.kind, at: f.at, rotation: f.rotation, elevation: f.elevation, width: f.width, depth: f.depth, numbers: f.numbers, ...(f.label ? { label: f.label } : {}), ...(f.circuit ? { circuit: f.circuit } : {}), ...(f.controls ? { controls: f.controls } : {}), ...(f.zone ? { zone: f.zone } : {}), ...(f.host ? { host: f.host } : {}) } as never);
    }
  }
  for (const id of Object.keys(w.lines).sort()) {
    if (made.lines[id] && canonical(made.lines[id]) === canonical(w.lines[id])) continue;
    const l = w.lines[id]!;
    ops.push({ op: "line.add", id: id as never, storey: l.storey, system: l.system, kind: l.kind, path: l.path, elevation: l.elevation, width: l.width, height: l.height, material: l.material, numbers: l.numbers, ...(l.from ? { from: l.from } : {}), ...(l.to ? { to: l.to } : {}), ...(l.circuit ? { circuit: l.circuit } : {}) } as never);
  }
  for (const id of Object.keys(w.zones).sort()) {
    const z = w.zones[id]!;
    // A zone follows its rooms by itself; what is asked of it here is only what the live house says over that.
    if (canonical(z) !== canonical(made.zones[id])) ops.push({ op: "zone.set", id: id as never, name: z.name, spaces: z.spaces, ...(z.equipment ? { equipment: z.equipment } : { equipment: null }) } as never);
  }
  const hw = w.house["house"];
  const hh = made.house["house"];
  const part: Record<string, unknown> = {};
  for (const k of ["site", "envelope", "climate", "currency", "units", "buildingCode", "location", "engineering", "approval", "entranceDressing"] as const) {
    if (canonical(hw?.[k]) !== canonical(hh?.[k])) part[k] = hw?.[k] === undefined ? null : hw[k];
  }
  if (Object.keys(part).length > 0 || (hw && !hh)) ops.push({ op: "house.set", ...part } as never);
  if (ops.length > 480) throw new Uncovered("services.too-many-operations");
  return ops;
}

const OP_COLLECTION: Record<string, Named> = { wall: "walls", opening: "openings", fixture: "fixtures", stack: "stacks", run: "runs", post: "posts", beam: "beams", roof: "roofs", furnishing: "furnishings", line: "lines" };

/**
 * The names (v1.10) the house should have once `ops` are made, against the names it has: an operation for each thing whose name differs. A thing is named only if it stands after the operations
 * (it is in the document and is not taken away by them, or they add it): a name for anything else would be refused. The name of a wall is set on every piece of it the translator knows.
 */
function nameOps(head: Doc, ids: ShadowIds, after: HouseModel, ops: readonly Operation[]): Operation[] {
  const added = new Set<string>();
  const removed = new Set<string>();
  for (const o of ops) {
    const [kind, verb] = o.op.split(".") as [string, string];
    const c = OP_COLLECTION[kind];
    const id = (o as { id?: string }).id;
    if (!c || !id) continue;
    if (verb === "add") {
      added.add(`${c}.${id}`);
      removed.delete(`${c}.${id}`);
    } else if (verb === "remove") {
      removed.add(`${c}.${id}`);
      added.delete(`${c}.${id}`);
    }
  }
  const stands = (c: Named, id: string): boolean => added.has(`${c}.${id}`) || (!!(head[c] as Record<string, unknown>)[id] && !removed.has(`${c}.${id}`));
  const readded = (c: Named, id: string): boolean => added.has(`${c}.${id}`) && !!(head[c] as Record<string, unknown>)[id];
  const wanted = new Map<string, { of: Named; id: string; name: string | null }>();
  const want = (of: Named, id: string, old: string | readonly string[]): void => {
    if (!stands(of, id)) return;
    let name: string | null = null;
    for (const o of typeof old === "string" ? [old] : old) {
      const n = (after.elements[o] as { name?: unknown } | undefined)?.name;
      if (typeof n === "string" && n.trim()) {
        name = n.trim().slice(0, 80);
        break;
      }
    }
    wanted.set(`${of}.${id}`, { of, id, name });
  };
  for (const [old, pieces] of ids.walls) for (const p of pieces) want("walls", p, old);
  for (const [old, id] of ids.openings) want("openings", id, old);
  for (const [old, id] of ids.fixtures) want("fixtures", id, old);
  const stackOlds = new Map<string, string[]>();
  for (const [old, id] of [...ids.stacks].sort((a, b) => (a[0] < b[0] ? -1 : 1))) stackOlds.set(id, [...(stackOlds.get(id) ?? []), old]);
  for (const [id, olds] of stackOlds) want("stacks", id, olds);
  for (const [old, id] of ids.runs) want("runs", id, old);
  for (const [old, id] of ids.posts) want("posts", id, old);
  for (const [old, id] of ids.beams) want("beams", id, old);
  for (const [old, id] of ids.furnishings) want("furnishings", id, old);
  for (const [old, id] of ids.roofs) want("roofs", id, old);
  for (const [old, id] of ids.services) if (stands("lines", id)) want("lines", id, old);
  const out: Operation[] = [];
  for (const [key, w] of [...wanted].sort((a, b) => (a[0] < b[0] ? -1 : 1))) {
    const have = readded(w.of, w.id) ? undefined : head.names[key]?.name;
    if ((w.name ?? undefined) === have) continue;
    // (a name that is not there and is not wanted is nothing to take away)
    out.push({ op: "name.set", of: w.of, id: w.id as never, name: w.name } as never);
  }
  return out;
}

/** Every service of a derived house with each id it names put back to the old house's, and nothing about the wall it hangs on (which depends on how the walls were cut): what two derived houses must agree on. */
function serviceKeys(derived: HouseModel, ids: IdMaps): string[] {
  const back = new Map<string, string>();
  for (const [k, v] of ids.rooms) back.set(v, k);
  for (const [k, v] of ids.services) back.set(v, k);
  const swap = (v: unknown): unknown => (typeof v === "string" ? (back.get(v) ?? v) : Array.isArray(v) ? v.map(swap) : v);
  const drop = new Set(["wallId", "offsetMm", "hostId"]);
  return (Object.values(derived.elements) as HouseElement[])
    .filter(isService)
    .map((e) => canonical(Object.fromEntries(Object.entries(e).filter(([k]) => !drop.has(k)).map(([k, v]) => [k, ["id", "circuitId", "panelId", "fromId", "toId", "controlledByIds", "zoneId", "equipmentId", "roomIds", "roomId"].includes(k) ? swap(v) : v]))))
    .sort();
}

/** Every pipe of a derived house, as the old pipe it is with the ends it names put back to the old fixtures and pipes: what two derived houses must agree on. A pipe not in the maps is its own key (one nothing named). */
function runKeys(derived: HouseModel, ids: IdMaps): string[] {
  const fx = new Map<string, string>();
  for (const [k, v] of ids.fixtures) fx.set(v, k);
  const rn = new Map<string, string>();
  for (const [k, v] of ids.runs) rn.set(v, k);
  const end = (v: string | undefined): string => (v === undefined ? "" : rn.has(v) ? `pipe:${rn.get(v)}` : fx.has(v) ? `fixture:${fx.get(v)}` : v);
  return (Object.values(derived.elements) as HouseElement[])
    .filter(isPlumbingRun)
    .map((r) => canonical({ old: rn.get(r.id) ?? `?${r.id}`, type: r.runType, from: end(r.fromId), to: end(r.toId), points: r.points, d: r.diameterMm, m: r.material, s: r.slopePercent === undefined ? null : Math.round(r.slopePercent * 1000), e: r.elevationMm, l: r.levelId }))
    .sort();
}

/** Every finish of a derived house, as the old host it covers, the surface and the look: what two derived houses must agree on. */
function finishKeys(derived: HouseModel, ids: IdMaps): string[] {
  const back = new Map<string, string>();
  for (const [k, v] of ids.rooms) back.set(v, k);
  for (const [k, list] of ids.walls) for (const v of list) back.set(v, k);
  for (const [k, v] of ids.openings) back.set(v, k);
  for (const [k, v] of ids.fixtures) back.set(v, k);
  for (const [k, v] of ids.furnishings) back.set(v, k);
  for (const [k, v] of ids.roofs) back.set(v, k);
  return (Object.values(derived.elements) as HouseElement[])
    .filter(isFinish)
    .map((f) => `${back.get(f.hostId) ?? `?${f.hostId}`}|${f.surface}|${f.materialId}|${f.color ?? ""}|${f.upToMm ?? ""}|${f.rotationDeg ?? ""}`)
    .sort();
}

// ---- A step -----------------------------------------------------------------------------------------------------------------

export interface StepOptions {
  origin?: StepRecord["origin"];
  /** The time of the transaction (time is an input); default: now. */
  at?: string;
  author?: { person: string } | { ai: string };
  /** What the transaction is called in the history (what undo shows); default: the types of the commands. */
  note?: string;
  /**
   * Whether to hold the result against a fresh import of the live house (default: yes, which is what the stage 2 log needs). The studio on the history does not: a fresh import is the cost of
   * most of a step, and what it would catch (a translation that drifted) shows in the house the person sees.
   */
  judge?: boolean;
}

const copyIds = (ids: ShadowIds): ShadowIds => ({
  rooms: new Map(ids.rooms),
  walls: new Map([...ids.walls].map(([k, v]) => [k, [...v]])),
  openings: new Map(ids.openings),
  fixtures: new Map(ids.fixtures),
  roofs: new Map(ids.roofs),
  stacks: new Map(ids.stacks),
  runs: new Map(ids.runs),
  posts: new Map(ids.posts),
  beams: new Map(ids.beams),
  furnishings: new Map(ids.furnishings),
  services: new Map(ids.services),
});

const countCommands = (commands: readonly { type: string }[]): Record<string, number> => {
  const out: Record<string, number> = {};
  for (const c of commands) out[c.type] = (out[c.type] ?? 0) + 1;
  return out;
};

/** The entry that renames a house: a break with no patch, carrying the name. (`renameLive` in `live.ts` uses it too.) */
export function nameEntry(h: History, name: string, at: string, id: string, note: string) {
  return seal({ kind: "break" as const, seq: h.entries.length + 1, parent: tip(h), id, at, why: "house.name", patch: [], name, note: note.slice(0, 200) });
}

/**
 * Follow one batch of commands: `before` and `after` are the live house either side of it. Returns the shadow to keep (made again where the step could not be followed) and the
 * record of the step. Never throws.
 */
export function shadowStep(shadow: Shadow, before: HouseModel, commands: readonly { type: string }[], after: HouseModel, options: StepOptions = {}): { shadow: Shadow | null; record: StepRecord } {
  const out = followStep(shadow, before, commands, after, options);
  // The house's name is not in any collection of the model, so no operation holds it: a rename is its own entry (a break with no patch, `why: "house.name"`) that names the house after it, and that
  // undo takes back exactly like any other. A house imported again for another reason has the name already.
  if (!out.shadow || before.name === after.name) return out;
  const name = after.name.slice(0, 80);
  const h = out.shadow.history;
  if (h.head.name === name) return out;
  const entry = nameEntry(h, name, out.record.at, `name${out.shadow.seq}`, options.note ?? "Rename the house");
  out.record.ops += 1;
  if (out.record.outcome === "unchanged" || out.record.outcome === "outside") out.record.outcome = "translated";
  return { shadow: { ...out.shadow, history: { ...h, entries: [...h.entries, entry], head: { ...h.head, name } }, seq: out.shadow.seq + 1 }, record: out.record };
}

function followStep(shadow: Shadow, before: HouseModel, commands: readonly { type: string }[], after: HouseModel, options: StepOptions): { shadow: Shadow | null; record: StepRecord } {
  const record: StepRecord = {
    v: SHADOW_VERSION,
    at: options.at ?? new Date().toISOString(),
    origin: options.origin ?? "editor",
    house: digestText(after.id).slice(0, 8),
    commands: countCommands(commands),
    outcome: "unchanged",
    problems: [],
    ops: 0,
    resynced: false,
    ms: { translate: 0, commit: 0, judge: 0 },
  };
  const again = (reason: Outcome, why?: string): { shadow: Shadow | null; record: StepRecord } => {
    const t = now();
    const made = startShadow(after, shadow.segments + 1);
    record.outcome = reason;
    if (why) record.reason = why;
    record.resynced = true;
    // Stage 4's rule: an edit the shadow cannot follow is never refused and the history never starts over; it goes on, with a logged break (a re-import of the house as it now is, recorded as one entry
    // whose patch is the whole difference). The code says why, from a closed list. With no live old house to fall back on, this is what keeps an edit that used to work working.
    let next: Shadow | null = made;
    if (made) {
      const code = BREAK_CODE[reason] ?? "unfollowed";
      const entry = seal({ kind: "break" as const, seq: shadow.history.entries.length + 1, parent: tip(shadow.history), id: `brk${shadow.seq}`, at: record.at, why: code, patch: patchBetween(shadow.history.head, made.history.head), ...(made.history.head.name !== shadow.history.head.name ? { name: made.history.head.name } : {}), note: (options.note ?? Object.keys(record.commands).join(", ")).slice(0, 200) });
      next = { ...made, history: { ...shadow.history, entries: [...shadow.history.entries, entry], head: made.history.head, losses: made.history.losses }, seq: shadow.seq + 1 };
      record.broke = code;
    }
    record.ms.resync = ms(t);
    return { shadow: next, record };
  };
  try {
    if (before === after || same(before.elements, after.elements) && same(before.levels, after.levels) && same(before.settings, after.settings)) {
      // Nothing in the elements, the levels or the settings changed (the name, if it did, is an entry of its own): nothing to follow.
      return { shadow, record };
    }
    let t = now();
    const ids = copyIds(shadow.ids);
    const storeys = new Map(shadow.storeys);
    const probe: Shadow = { ...shadow, ids, storeys };
    const txId = `sh${shadow.seq}`;
    let ops: Operation[];
    const notes: { dropped: number; losses: Loss[]; why: string[] } = { dropped: 0, losses: [], why: [] };
    const plan: MemberPlan = { storeys: new Set(), excluded: new Set() };
    try {
      ops = translate(probe, ids, before, after, txId, notes, plan);
    } catch (e) {
      record.ms.translate = ms(t);
      if (e instanceof Uncovered) return again("uncovered", e.reason);
      return again("uncovered", `threw.${(e as Error)?.name ?? "Error"}`);
    }
    record.ms.translate = ms(t);
    record.ops = ops.length;

    let history = shadow.history;
    const finishesAbout = hasFinishes(before) || hasFinishes(after);
    const servicesAbout = hasServices(before) || hasServices(after);
    const runsAbout = hasRuns(before) || hasRuns(after);
    // (the names of things are worked out at every step: a name changed in the inspector touches no field the model holds, and is only found by looking at the names)
    if (true) {
      t = now();
      // The importer leaves out a fixture that stands in no space, and an opening that overlaps another or does not fit its wall, and says so; the same refusal here leaves
      // it out too (up to a few times, one at a time).
      // The beams go back after the other operations, on the house they make (and, once more, if the operations change because something was dropped).
      let full: Operation[] = ops;
      const finishWork = hasFinishes(before) || hasFinishes(after);
      const serviceWork = servicesAbout;
      const runWork = hasRuns(before) || hasRuns(after);
      const runNotes: Loss[] = [];
      const submit = (): ReturnType<typeof commit> => {
        const input = (list: Operation[]) => ({ id: txId, at: options.at ?? record.at, author: options.author ?? { person: "shadow" }, ops: list, note: (options.note ?? Object.keys(record.commands).join(", ")).slice(0, 200) }) as never;
        full = ops;
        // (the house the operations make; no operations make the house as it is)
        const made = (list: Operation[]): { ok: true; doc: Doc } | { ok: false } => (list.length === 0 ? { ok: true, doc: history.head } : applyTransaction(history.head, input(list)));
        if (plan.storeys.size > 0) {
          const dry = made(ops);
          // (the beams that stay out are told apart from the ones that go back by the ids kept in `ids.beams`)
          if (dry.ok) full = [...ops, ...memberOps(dry.doc, ids, after, probe, plan, notes, before)];
        }
        // Finishes: made what the live house's are, on the house the operations so far make.
        if (finishWork) {
          const dry = made(full);
          if (dry.ok) full = [...full, ...finishOps(dry.doc, history.head, ids, after)];
        }
        // Services: made what the live house's are, on the house everything above makes.
        if (serviceWork) {
          const dry = made(full);
          if (dry.ok) full = [...full, ...serviceOps(dry.doc, ids, after, storeys)];
        }
        // Pipes: every old pipe set in the document the operations so far make.
        if (runWork) {
          const dry = made(full);
          runNotes.length = 0;
          if (dry.ok) full = [...full, ...runOps(dry.doc, ids, after, storeys, runNotes)];
        }
        // Names, last: every pass above may take a thing out and put it back (a pipe resized, a beam on a storey that changed, a duct), and taking a thing out takes its name; the things that stand after
        // all of them are called what the live house calls them (v1.10).
        full = [...full, ...nameOps(history.head, ids, after, full)];
        if (full.length === 0) return { ok: true, history, entry: undefined as never };
        // Beams taken out and put back where nothing changed (a wall's load-bearing flag, say) are no change at all.
        if (plan.storeys.size > 0 || finishWork || serviceWork || runWork) {
          const dry = made(full);
          if (dry.ok && canonical(dry.doc) === canonical(history.head)) return { ok: true, history, entry: undefined as never };
        }
        return commit(history, input(full));
      };
      let done = submit();
      for (let attempt = 0; attempt < 8 && !done.ok; attempt++) {
        if (dropRefusedBeam(done.reasons, full, ids, plan, notes, after)) {
          done = submit();
          continue;
        }
        if (!dropRefused(done.reasons, ops, ids, notes, shadow.history.head)) break;
        record.ops = ops.length;
        done = ops.length === 0 && plan.storeys.size === 0 && !finishesAbout && !servicesAbout && !runsAbout ? { ok: true, history, entry: undefined as never } : submit();
      }
      record.ms.commit = ms(t);
      if (!done.ok && typeof process !== "undefined" && process.env?.HEARTH_SHADOW_DEBUG) console.error("SHADOW", JSON.stringify(done.reasons.slice(0, 3)), JSON.stringify(ops.slice(0, 12)));
      if (!done.ok) return again("rejected", done.reasons[0]?.code ?? "unknown");
      history = done.history;
      // what the conversion of the pipes said is kept with the history, as the importer keeps it (once for each thing said of each pipe)
      const fresh_ = runNotes.filter((n) => !history.losses.some((l) => l.code === n.code && l.at === n.at));
      if (fresh_.length > 0) history = { ...history, losses: [...history.losses, ...fresh_] };
      // what the conversion of the headers said, once for each thing said of each opening
      const said = notes.losses.filter((n, i) => notes.losses.findIndex((m) => m.code === n.code && m.at === n.at) === i && !history.losses.some((l) => l.code === n.code && l.at === n.at));
      if (said.length > 0) history = { ...history, losses: [...history.losses, ...said] };
    }

    t = now();
    const fresh_ = options.judge === false ? null : importHouse(after, { snapMm: 60 });
    if (fresh_ && !fresh_.ok) {
      record.ms.judge = ms(t);
      return again("unjudged", "import");
    }
    const judged = fresh_ && fresh_.ok ? judgeAgainstFresh(after, history, ids, fresh_) : null;
    const { problems, rt } = judged ?? { problems: [] as string[], rt: undefined as never };
    record.ms.judge = ms(t);
    if (fresh_ && fresh_.ok && problems.length > 0) {
      if (typeof process !== "undefined" && process.env?.HEARTH_SHADOW_DEBUG === "openings" && (problems.includes("openings.count") || problems.includes("openings.set"))) {
        const mine = new Set(ids.openings.keys());
        const theirs = new Set(fresh_.ids.openings.keys());
        const onlyMine = [...mine].filter((x) => !theirs.has(x));
        const onlyTheirs = [...theirs].filter((x) => !mine.has(x));
        const why = (id: string) => fresh_.history.losses.filter((l) => l.at === `elements/${id}`).map((l) => `${l.code}: ${l.detail.slice(0, 90)}`).join("+") || "no loss";
        console.error("OPENINGS", JSON.stringify(Object.keys(record.commands)), "only shadow:", onlyMine.map((x) => `${x}[importer: ${why(x)}]`).join(","), "| only importer:", onlyTheirs.join(","));
      }
      if (typeof process !== "undefined" && process.env?.HEARTH_SHADOW_DEBUG === "rooms" && problems.includes("rooms.count") && ((globalThis as { __seen?: number }).__seen = ((globalThis as { __seen?: number }).__seen ?? 0) + 1) === Number(process.env.HEARTH_SHADOW_NTH ?? 1)) {
        const segs = (d: Doc): string => Object.values(d.walls).filter((w) => w.role.kind === "soft").map((w) => `(${Math.round(d.nodes[w.a]!.at.x / 10)},${Math.round(d.nodes[w.a]!.at.y / 10)})-(${Math.round(d.nodes[w.b]!.at.x / 10)},${Math.round(d.nodes[w.b]!.at.y / 10)})`).sort().join(" ");
        const spaces = (d: Doc): string => Object.values(d.spaces).map((sp) => `${sp.name || "-"}@(${Math.round(sp.anchor.x / 10)},${Math.round(sp.anchor.y / 10)})`).sort().join(" ");
        console.error("ROOMS cmd", JSON.stringify(Object.keys(record.commands)));
        console.error("ROOMS shadow soft:", segs(history.head));
        console.error("ROOMS fresh  soft:", segs(fresh_.history.head));
        console.error("ROOMS shadow spaces:", spaces(history.head));
        console.error("ROOMS fresh  spaces:", spaces(fresh_.history.head));
        const mine = [...ids.rooms.keys()].sort().join(",");
        const theirs = [...fresh_.ids.rooms.keys()].sort().join(",");
        console.error("ROOMS shadow rooms:", mine, "\nROOMS fresh rooms: ", theirs);
      }
      if (typeof process !== "undefined" && process.env?.HEARTH_SHADOW_DEBUG && problems.includes("room.name")) {
        const d = toEngine(history.head, { stamp: after.createdAt, id: after.id });
        console.error("NAMES", [...ids.rooms].map(([old, sp]) => `${old}->${sp}:${(d.elements[sp] as { name?: string } | undefined)?.name ?? "(none)"} (live ${(after.elements[old] as { name?: string }).name})`).join(" | "), "soft", Object.values(history.head.walls).filter((w) => w.role.kind === "soft").length, "ops", JSON.stringify(ops.map((o) => o.op)));
      }
      if (typeof process !== "undefined" && process.env?.HEARTH_SHADOW_DEBUG === "furnishings" && (problems.includes("furnishings.count") || problems.includes("furnishings.set"))) {
        const mine = new Set(ids.furnishings.keys());
        const theirs = new Set(fresh_.ids.furnishings.keys());
        const why = (id: string) => fresh_.history.losses.filter((l) => l.at === `elements/${id}`).map((l) => `${l.code}`).join("+") || "no loss";
        console.error("FURNISHINGS", JSON.stringify(Object.keys(record.commands)), "only shadow:", [...mine].filter((x) => !theirs.has(x)).map((x) => `${x}[importer: ${why(x)}]`).join(","), "| only importer:", [...theirs].filter((x) => !mine.has(x)).map((x) => {
          const e = after.elements[x] as unknown as { position: { x: number; y: number }; levelId: string };
          const near = (Object.values(after.elements) as HouseElement[]).filter(isWall).filter((w) => w.levelId === e.levelId).map((w) => projectOnSegment(pt(e.position), pt(w.a), pt(w.b)).distance / 10);
          return `${x}@${Math.round(e.position.x)},${Math.round(e.position.y)} nearest wall ${Math.round(Math.min(...near))} mm`;
        }).join(","));
      }
      if (typeof process !== "undefined" && process.env?.HEARTH_SHADOW_DEBUG) console.error("MISMATCH", problems.join(","), "walls", rt.walls.matched, fresh_.report.came.walls, "rooms", rt.rooms.matched, fresh_.report.came.rooms, "openings", rt.openings.matched, fresh_.report.came.openings, "roofs", rt.roofs.derived, fresh_.report.came.roofs, JSON.stringify(Object.keys(record.commands)), JSON.stringify(Object.fromEntries(Object.entries(fresh_.report.losses).filter(([k]) => /^(wall|soft|room|opening|face)/.test(k)))));
      record.problems = problems;
      return again("mismatch");
    }
    if (notes.dropped > 0) {
      record.dropped = notes.dropped;
      // why the step left something out: the first reason the model gave (a fixed code, `opening.overlap`, `fixture.outside-space`...), for the person to be told in words
      if (notes.why[0]) record.reason = notes.why[0];
    }
    const committed = history !== shadow.history;
    record.ops = committed ? record.ops : 0;
    record.outcome = committed ? "translated" : notes.dropped > 0 ? "dropped" : "outside";
    return { shadow: { history, ids, storeys, seq: shadow.seq + 1, segments: shadow.segments }, record };
  } catch (e) {
    const out = again("uncovered", `threw.${(e as Error)?.name ?? "Error"}`);
    return out;
  }
}

/** The house the shadow derives against the live one, by the rules of the cross-check (with the importer's own account of what it carries): the problems, or null where the live house cannot be imported to say. */
export function checkShadow(shadow: Shadow, live: HouseModel): string[] | null {
  const fresh_ = importHouse(live, { snapMm: 60 });
  if (!fresh_.ok) return null;
  return judgeAgainstFresh(live, shadow.history, shadow.ids, fresh_).problems;
}
