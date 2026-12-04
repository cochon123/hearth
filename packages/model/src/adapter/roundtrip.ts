/**
 * The round trip: an old house, imported, derived back into the old shape by the adapter, and compared with the original. What differs is reported, with numbers: no
 * names, no ids of anything personal, only counts and distances. Then the readiness ledger is run on both and every obligation that differs is counted by kind.
 */
import type { HouseElement } from "@hearth/engine/src/core/model/elements";
import { isDoor, isRoom, isRoof, isWall, isWindow } from "@hearth/engine/src/core/model/guards";
import type { HouseModel } from "@hearth/engine/src/core/model/types";
import { isPlumbingFixture } from "@hearth/engine/src/systems/plumbing/elements";
import { dist, type P } from "../geometry";
import type { History } from "../history";
import { toEngine } from "./engine";
import { wallRuns } from "../runs";
import type { IdMaps } from "./import";

export interface Spread {
  n: number;
  mean: number;
  max: number;
}

export interface RoundTrip {
  /** Element counts by kind: old, derived. */
  kinds: Record<string, [number, number]>;
  walls: { total: number; matched: number; lengthOld: number; lengthDerived: number; endShiftMm: Spread };
  rooms: { matched: number; areaChangePct: Spread; nameSame: number; typeSame: number };
  openings: { matched: number; widthChangeMm: Spread; centreShiftMm: Spread; heightSame: number };
  roofs: { old: number; derived: number };
  fixtures: { matched: number; shiftMm: Spread };
  ledger: {
    old: LedgerCounts;
    derived: LedgerCounts;
    /** Obligations that are in both and differ, by kind, then those only in one. */
    changed: Record<string, number>;
    worsened: Record<string, number>;
    closed: Record<string, number>;
    opened: Record<string, number>;
    added: Record<string, number>;
    removed: Record<string, number>;
    droppedWithoutProof: number;
    unchanged: number;
  };
}

export interface LedgerCounts {
  total: number;
  proven: number;
  failed: number;
  needsInput: number;
  provisional: number;
  ready: boolean;
}

const spread = (xs: number[]): Spread => ({ n: xs.length, mean: xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0, max: xs.length ? Math.max(...xs) : 0 });
const polyArea = (p: { x: number; y: number }[]): number => {
  let s = 0;
  p.forEach((a, i) => {
    const b = p[(i + 1) % p.length]!;
    s += a.x * b.y - b.x * a.y;
  });
  return Math.abs(s) / 2;
};

/** Everything of the round trip but the ledger, which is most of its cost: counts, shifts and widths. */
export function shapeRoundTrip(old: HouseModel, history: History, ids: IdMaps, derivedAlready?: HouseModel): Omit<RoundTrip, "ledger"> {
  const derived = derivedAlready ?? toEngine(history.head, { stamp: old.createdAt, id: old.id });
  const o = Object.values(old.elements) as HouseElement[];
  const d = Object.values(derived.elements) as HouseElement[];
  const kinds: RoundTrip["kinds"] = {};
  for (const e of o) kinds[e.kind] = [(kinds[e.kind]?.[0] ?? 0) + 1, 0];
  for (const e of d) kinds[e.kind] = [kinds[e.kind]?.[0] ?? 0, (kinds[e.kind]?.[1] ?? 0) + 1];

  // Walls: the pieces of each old wall, end to end.
  const lenOld = (w: { a: P; b: P }) => dist(w.a, w.b);
  let lengthOld = 0;
  let lengthDerived = 0;
  let matched = 0;
  const shifts: number[] = [];
  // (the model cuts a wall at its T-junctions and the derived shape joins the pieces again, as runs: an old wall is found by the run its pieces are in)
  const runs = wallRuns(history.head);
  const counted = new Set<string>();
  for (const w of o.filter(isWall)) {
    const found = [...new Set((ids.walls.get(w.id) ?? []).map((id) => runs.of.get(id as never)?.id ?? id))];
    const pieces = found.map((id) => derived.elements[id]).filter((e): e is typeof w => !!e && isWall(e));
    lengthOld += lenOld(w);
    if (pieces.length === 0) continue;
    matched++;
    lengthDerived += pieces.filter((p) => !counted.has(p.id)).reduce((s, p) => (counted.add(p.id), s + lenOld(p)), 0);
    // (the ends of the model's own pieces of this old wall: a run in the derived shape may run on past it)
    const own = (ids.walls.get(w.id) ?? []).flatMap((id) => history.head.walls[id as never] ? [history.head.walls[id as never]!.a, history.head.walls[id as never]!.b] : []);
    const ends = own.length > 0 ? own.map((n) => ({ x: history.head.nodes[n]!.at.x / 10, y: history.head.nodes[n]!.at.y / 10 })) : pieces.flatMap((p) => [p.a, p.b]);
    shifts.push(Math.max(Math.min(...ends.map((e) => dist(e, w.a))), Math.min(...ends.map((e) => dist(e, w.b)))));
  }

  // Rooms: the space of each old room, as the old shape draws it.
  const areaPct: number[] = [];
  let nameSame = 0;
  let typeSame = 0;
  let roomMatched = 0;
  for (const r of o.filter(isRoom)) {
    const id = ids.rooms.get(r.id);
    const dr = id ? derived.elements[id] : undefined;
    if (!dr || !isRoom(dr)) continue;
    roomMatched++;
    const a = polyArea(r.polygon);
    areaPct.push((Math.abs(polyArea(dr.polygon) - a) / (a || 1)) * 100);
    if ((dr.name ?? "") === (r.name ?? "")) nameSame++;
    if (dr.roomType === r.roomType) typeSame++;
  }

  // Openings: where the centre is in the plane, and how wide.
  const centre = (house: HouseModel, e: HouseElement & { wallId: string; offsetMm: number; widthMm: number }): P | null => {
    const w = house.elements[e.wallId];
    if (!w || !isWall(w)) return null;
    const len = dist(w.a, w.b) || 1;
    const t = (e.offsetMm + e.widthMm / 2) / len;
    return { x: w.a.x + (w.b.x - w.a.x) * t, y: w.a.y + (w.b.y - w.a.y) * t };
  };
  const widths: number[] = [];
  const shiftsO: number[] = [];
  let heightSame = 0;
  let openMatched = 0;
  for (const e of o.filter((x) => isDoor(x) || isWindow(x))) {
    const id = ids.openings.get(e.id);
    const de = id ? derived.elements[id] : undefined;
    if (!de) continue;
    openMatched++;
    const oe = e as HouseElement & { wallId: string; offsetMm: number; widthMm: number; heightMm: number };
    const dd = de as typeof oe;
    widths.push(Math.abs(dd.widthMm - oe.widthMm));
    const c1 = centre(old, oe);
    const c2 = centre(derived, dd);
    if (c1 && c2) shiftsO.push(dist(c1, c2));
    if (Math.abs(dd.heightMm - oe.heightMm) < 1) heightSame++;
  }

  const fx: number[] = [];
  let fxMatched = 0;
  for (const f of o.filter(isPlumbingFixture)) {
    const df = (ids.fixtures.has(f.id) ? derived.elements[ids.fixtures.get(f.id)!] : undefined) ?? derived.elements[f.id.toLowerCase().replace(/[^a-z0-9._-]/g, "_")] ?? derived.elements[f.id];
    if (!df || !isPlumbingFixture(df)) continue;
    fxMatched++;
    fx.push(dist(f.position, df.position));
  }

  return {
    kinds,
    walls: { total: o.filter(isWall).length, matched, lengthOld, lengthDerived, endShiftMm: spread(shifts) },
    rooms: { matched: roomMatched, areaChangePct: spread(areaPct), nameSame, typeSame },
    openings: { matched: openMatched, widthChangeMm: spread(widths), centreShiftMm: spread(shiftsO), heightSame },
    roofs: { old: o.filter(isRoof).length, derived: d.filter(isRoof).length },
    fixtures: { matched: fxMatched, shiftMm: spread(fx) },
  };
}

/** The ledger, on both. Obligations carry element ids, and the ids of what came across are the old ids, so what differs is what the import changed or left out. */
