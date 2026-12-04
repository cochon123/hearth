/**
 * The takeoff: every product measured, the measures added into lines. A line is a group of facts of one unit, with the products and the document entities they come from; a fact is one
 * product's measure of one thing.
 *
 * Incremental. A product is measured again only when the compiler says its key changed (`Compiled.changed`); a wall also looks at the rooms of its storey and at what they are (a space open to the sky is outside), so it is
 * measured again when the rooms' key or the labels' key of that storey changed too. The lines are then added up again from the facts, in the order of the building's own lists: the same facts in the same order as a takeoff made
 * from nothing, so the same numbers to the last digit.
 */
import type { ResolvedBuilding, ResolvedRoom } from "@hearth/compiler";
import { measureFitting, measureFixture, measureFurniture, measureLine, measurePipe, measureRoofFinish, measureRoomFinishes, measureStack, measureWallFinishes, pipeJunctions } from "./trades";
import { measureBeam, measureCap, measureCrown, measureFloor, measurePost, measureRoof, measureRoom, measureStair, measureWall, type Measure, type Unit } from "./measure";

/** One product's measure of one thing. */
export interface Fact extends Measure {
  /** The product's id (`solid/g_ext_0`, `floor/s_ground`, `beam/b_living`...). */
  product: string;
  /** The key it is rebuilt under. */
  key: string;
  /** The document entities the product comes from. */
  source: readonly string[];
}

/** A line of the takeoff: everything measured under one group name, added up. */
export interface Line {
  /** `<kind>/<what>...`, for instance `wall.area/wt_ext/outside`, `floor.area/s_ground`, `opening/window/casement/900x1200`. */
  group: string;
  /** The part before the first `/`: `wall.area`, `floor.area`... */
  kind: string;
  unit: Unit;
  quantity: number;
  /** The products measured into it, by id. */
  products: string[];
  /** The document entities those products come from. */
  source: string[];
  /** How many facts it adds up. */
  facts: number;
}

interface Measured {
  /** What it was measured from, and what it also read. */
  deps: string[];
  facts: Fact[];
}

export interface Takeoff {
  /** Every fact, in the building's order. */
  facts: Fact[];
  /** The lines, by group name. */
  lines: Line[];
  /** What was measured, by product id (kept for the next update). */
  measured: Map<string, Measured>;
}

export const EMPTY: Takeoff = { facts: [], lines: [], measured: new Map() };

/** The keys a wall's faces look at: the rooms of its storey, and what they are (the labels say which are open to the sky). */
const roomsKey = (storey: string): string => `faces/${storey}`;
const labelsKey = (storey: string): string => `labels/${storey}`;

/** The measure of every product of the building. `changed` is what the compiler says changed since `previous` was made; without it, everything is measured. */
export function updateTakeoff(previous: Takeoff, b: ResolvedBuilding, changed?: ReadonlySet<string>): Takeoff {
  const roomsOf = new Map<string, ResolvedRoom[]>();
  for (const r of b.rooms) roomsOf.set(r.storey, [...(roomsOf.get(r.storey) ?? []), r]);
  // the spaces that are open to the sky: a face that looks at one looks outside
  const openToSky = new Set(b.labels.filter((l) => l.intent === "open-to-sky").map((l) => l.space));
  const measured = new Map<string, Measured>();
  const facts: Fact[] = [];
  const take = (id: string, key: string, source: readonly string[], deps: string[], run: () => Measure[]) => {
    const old = previous.measured.get(id);
    // kept when nothing it reads changed; the compiler's keys are the whole account of what changed
    const kept = changed && old && old.deps.length === deps.length && old.deps.every((d, i) => d === deps[i]) && !deps.some((d) => changed.has(d));
    const entry: Measured = kept ? old : { deps, facts: run().map((x) => ({ ...x, product: id, key, source })) };
    measured.set(id, entry);
    for (const f of entry.facts) facts.push(f);
  };
  for (const w of b.walls) take(w.id, w.key, w.source, [w.key, roomsKey(w.storey), labelsKey(w.storey)], () => measureWall(w, roomsOf.get(w.storey) ?? [], openToSky));
  for (const c of b.joins) take(c.id, c.key, c.source, [c.key], () => measureCap(c));
  for (const c of b.crowns) take(c.id, c.key, c.source, [c.key], () => measureCrown(c));
  for (const r of b.rooms) take(r.id, r.key, r.source, [r.key], () => measureRoom(r));
  for (const f of b.floors) take(f.id, f.key, f.source, [f.key], () => measureFloor(f));
  for (const r of b.roofs) take(r.id, r.key, r.source, [r.key], () => measureRoof(r));
  for (const s of b.stairs) take(s.id, s.key, s.source, [s.key], () => measureStair(s));
  for (const p of b.posts) take(p.id, p.key, p.source, [p.key], () => measurePost(p));
  for (const x of b.beams) take(x.id, x.key, x.source, [x.key], () => measureBeam(x));
  // The trades' products are not keyed: they are counted every time.
  const count = (id: string, key: string, source: readonly string[], measures: Measure[]) => {
    for (const x of measures) facts.push({ ...x, product: id, key, source });
  };
  for (const p of b.pipes) count(p.id, p.key, p.source, measurePipe(p));
  const junctions = pipeJunctions(b.pipes);
  if (junctions.count > 0) {
    const met = new Set(junctions.pipes);
    count("pipes/junctions", "pipes/junctions", b.pipes.filter((p) => met.has(p.pipe)).flatMap((p) => p.source), [{ group: "pipe.tee", unit: "ea", quantity: junctions.count }]);
  }
  for (const s of b.stacks) count(s.id, s.key, s.source, measureStack());
  for (const f of b.fixtures) count(f.id, f.key, f.source, measureFixture(f));
  for (const f of b.fittings) count(f.id, f.key, f.source, measureFitting(f));
  for (const l of b.lines) count(l.id, l.key, l.source, measureLine(l));
  for (const f of b.furniture) take(f.id, f.key, f.source, [f.key], () => measureFurniture(f));
  // What the surfaces wear: the finishes product (every face's stretches and bands, every room's floor and ceiling, every roof's covering) is read against the solids it lays on.
  const finishes = b.finishes;
  const facesOf = new Map<string, typeof finishes.faces>();
  for (const f of finishes.faces) facesOf.set(f.wall, [...(facesOf.get(f.wall) ?? []), f]);
  for (const w of b.walls) take(`finishes/${w.id}`, w.key, w.source, [w.key, finishes.key], () => measureWallFinishes(w, facesOf.get(w.wall) ?? []));
  for (const r of b.rooms) take(`finishes/${r.id}`, r.key, r.source, [r.key, finishes.key], () => measureRoomFinishes(r, finishes.surfaces));
  for (const r of b.roofs) take(`finishes/${r.id}`, r.key, r.source, [r.key, finishes.key], () => measureRoofFinish(r, finishes.surfaces.find((s) => s.of === "roofs" && s.host === r.roof), measureRoof(r).find((x) => x.group.startsWith("roof.surface/"))?.quantity ?? 0));
  return { facts, lines: addUp(facts), measured };
}

/** A takeoff made from nothing. */
export const measure = (b: ResolvedBuilding): Takeoff => updateTakeoff(EMPTY, b);

function addUp(facts: readonly Fact[]): Line[] {
  const lines = new Map<string, { line: Line; products: Set<string>; source: Set<string> }>();
  for (const f of facts) {
    let e = lines.get(f.group);
    if (!e) {
      e = { line: { group: f.group, kind: f.group.split("/")[0]!, unit: f.unit, quantity: 0, products: [], source: [], facts: 0 }, products: new Set(), source: new Set() };
      lines.set(f.group, e);
    }
    e.line.quantity += f.quantity;
    e.line.facts++;
    e.products.add(f.product);
    for (const s of f.source) e.source.add(s);
  }
  return [...lines.values()]
    .map(({ line, products, source }) => ({ ...line, products: [...products].sort(), source: [...source].sort() }))
    .sort((p, q) => (p.group < q.group ? -1 : p.group > q.group ? 1 : 0));
}

/** The line of a group, or undefined. */
export const lineOf = (t: Takeoff, group: string): Line | undefined => t.lines.find((l) => l.group === group);

/** The total of every line of a kind (`wall.area`, `floor.area`...), in the unit they share. */
export const totalOf = (t: Takeoff, kind: string): number => t.lines.filter((l) => l.kind === kind).reduce((n, l) => n + l.quantity, 0);

/** The text a takeoff is compared as: every line, every number as it is. Two takeoffs are equal when this is. */
export const takeoffText = (t: Takeoff): string => JSON.stringify(t.lines);
