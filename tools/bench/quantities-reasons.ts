/**
 * Why a line of the material list moved between the old list (counted off the house shape) and the building's, and how each reason is checked.
 *
 * The old list is recomputed, not trusted: `old-quantities/` is the code that counted it, and the frozen list (`packages/quantities/fixtures/lines-old.json`) is what it gave. A reason reads BOTH sides
 * on its own: the figure before from the old code on the old house (and it must be the frozen one: a "before" of 10,000 m² fails), the figure after from the building's own solids and products.
 *
 * What moved is then split in two, so that each part is held to what can bear it out:
 *
 *   what the importer did   The old house as the building has it (`asBuilt`): every piece the importer left out is taken out, every room it redefined by its walls and every roof it made again has the
 *                           outline the building has, every space it made a room of is a room, and a wall the building finds is not outside is not. The old code counts that house too. The difference
 *                           between the two old lists is the importer's, and is exact: each piece it covers must be owed in the ledger as a failed debt (`house.element-kept`, #187), or the reason
 *                           does not hold. A smaller list because the importer left something out is never "measured better".
 *   what the method did     The rest: the building measures the faces of a wall's solid, the space a room's walls enclose, the roof's planes in space, a pipe's path. That is held to a bound for the kind of
 *                           line (a count has none: it is the same count), and the figure after is recomputed from the building's solids and checked.
 *
 * Each row is `<house> <line> <before> <after>`: `before` is what the old code counted, `asBuilt` what it counts of the house as the building has it, `after` the list now.
 */
import { openOld, type Live } from "../../packages/model/src/adapter/live";
import { importHouse, type IdMaps } from "../../packages/model/src/adapter";
import { buildingOfDoc, quantityLines } from "../../packages/checks/src/index";
import type { ResolvedBuilding, WallSolid } from "../../packages/compiler/src/index";
import { unionRings } from "../../packages/compiler/src/geom";
import { locateIn } from "../../packages/compiler/src/geom";
import { buildContext, buildingIdsOf, buildLedger, LOSSES, type Ledger } from "../../packages/rules/src/index";
import { pipeJunctions } from "../../packages/quantities/src/index";
import type { HouseModel } from "@hearth/engine/src/core/model/types";
import type { RoofElement, RoomElement, WallElement } from "@hearth/engine/src/core/model/elements";
import { isRoof, isRoom, isWall } from "@hearth/engine/src/core/model/guards";
import type { QuantityLine } from "@hearth/engine/src/core/quantities";
import { polylineLength } from "@hearth/engine/src/core/geometry/points";
import { oldQuantities } from "./old-quantities/index";

export interface OldLine { id: string; systemId: string; kind: string; label: string; quantity: number; unit: string; unitCostUsd?: number; priced?: boolean; elements: number }

export interface Row {
  house: string;
  id: string;
  /** What happened to the line. */
  change: "moved" | "gone" | "new";
  /** What the old code counted of the house as drawn (the frozen figure). */
  before: number | null;
  /** What the old code counts of the house as the building has it: the importer's part of the move is `before` to `asBuilt`. */
  asBuilt: number | null;
  /** The list now. */
  after: number | null;
  unit: string;
  /** The line's price before and after (the line's own rate times its quantity; a line that is listed and priced elsewhere is 0). */
  priceBefore: number;
  priceAfter: number;
  /** The debts of the ledger the importer's part rests on, by id. */
  cites: string[];
  reason: string;
}

/** A thing the importer did to the house, and the debt that owes it. */
export interface Change {
  what: "left-out" | "outline" | "roof" | "space" | "role";
  id: string;
  /** The importer's own code, or the reason the building's reading differs. */
  code: string;
  /** The failed debt in the ledger that owes it; null where there is none (the reason then does not hold). */
  debt: string | null;
  /** False for what the building does by its method and not by losing something of the drawing (a wall that is outside along one piece and inside along the next): no debt is owed for it. */
  owed?: boolean;
}

export interface House {
  label: string;
  old: HouseModel;
  live: Live;
  building: ResolvedBuilding;
  ledger: Ledger;
  was: OldLine[];
  now: QuantityLine[];
  /** The old code on the old house, recomputed. */
  oldAll: QuantityLine[];
  /** The old code on the house as the building has it. */
  oldBuilt: QuantityLine[];
  changes: Change[];
}

export const calm = (id: string): string => id.replace(/_[0-9a-f]{8,12}(?![0-9a-z])/g, "_#");

/** A line by a key that is its own: two storeys with random ids are `lvl_#` twice, and the second is `lvl_#~2` (the lists are in the order of the storeys, on both sides). */
export function keyed<T extends { id: string }>(lines: readonly T[]): Map<string, T> {
  const out = new Map<string, T>();
  const seen = new Map<string, number>();
  for (const l of lines) {
    const id = calm(l.id);
    const n = (seen.get(id) ?? 0) + 1;
    seen.set(id, n);
    out.set(n === 1 ? id : `${id}~${n}`, l);
  }
  return out;
}
const price = (l: { quantity: number; unitCostUsd?: number; priced?: boolean } | undefined): number => (!l || l.priced === false ? 0 : Math.round(l.quantity * (l.unitCostUsd ?? 0)));
const sum = (xs: readonly number[]): number => xs.reduce((n, x) => n + x, 0);
const near = (a: number, b: number, tol: number, abs = 0.06): boolean => Math.abs(a - b) <= Math.max(abs, tol * Math.max(Math.abs(a), Math.abs(b)));

/** The importer's codes that redefine a piece the building keeps (the others take the piece out). */

const mmRing = (ring: readonly { x: number; y: number }[]) => ring.map((p) => ({ x: p.x / 10, y: p.y / 10 }));

/**
 * The old house as the building has it, and what the importer did to get there, each with the debt that owes it. The pieces: the ones the importer left out (taken out), the rooms it redefined (they
 * take the outline of their space), the roofs it made again (the outline of what the building roofs), the spaces it made a room of (rooms of the type `other`, on their outline), and the walls the
 * building does not find outside (their role is the geometry's: the importer stores none).
 */
function asBuilt(old: HouseModel, live: Live, ids: IdMaps, building: ResolvedBuilding, ledger: Ledger): { shape: HouseModel; changes: Change[] } {
  const forward = buildingIdsOf(live.model)?.forward ?? ((id: string) => id);
  const shape = structuredClone(old);
  const changes: Change[] = [];
  const debtOfElement = (id: string) => ledger.obligations.find((o) => o.kind === "house.element-kept" && o.state === "failed" && o.elementIds[0] === forward(id))?.id ?? null;
  const debtOfStorey = (code: string, level: string) => ledger.obligations.find((o) => o.kind === "house.element-kept" && o.state === "failed" && o.id === `house.element-kept:${code}:${forward(level)}`)?.id ?? null;

  const taken = new Set<string>();
  for (const loss of live.history.losses) {
    if (!loss.at.startsWith("elements/") || !(loss.code in LOSSES) || LOSSES[loss.code]!.stays) continue;
    const id = loss.at.slice("elements/".length);
    if (!shape.elements[id] || taken.has(id)) continue;
    taken.add(id);
    delete shape.elements[id];
    changes.push({ what: "left-out", id, code: loss.code, debt: debtOfElement(id) });
  }
  for (const loss of live.history.losses) {
    if (loss.code === "room.polygon-off") {
      const id = loss.at.slice("elements/".length);
      const room = shape.elements[id];
      const space = ids.rooms.get(id);
      const ring = space ? building.rooms.find((r) => r.space === space && r.part === "own")?.ring : undefined;
      if (room && isRoom(room) && ring) {
        shape.elements[id] = { ...room, polygon: mmRing(ring) } as RoomElement;
        changes.push({ what: "outline", id, code: loss.code, debt: debtOfElement(id) });
      }
    } else if (loss.code === "roof.outline-rederived") {
      const id = loss.at.slice("elements/".length);
      const roof = shape.elements[id];
      const solid = building.roofs.find((r) => r.roof === (ids.roofs.get(id) ?? id));
      if (roof && isRoof(roof) && solid) {
        const outline = unionRings(solid.planes.filter((p) => p.kind !== "unresolved").map((p) => p.ring.map((q) => ({ x: q.x, y: q.y }))))[0];
        if (outline) {
          shape.elements[id] = { ...roof, polygon: mmRing(outline.outer) } as RoofElement;
          changes.push({ what: "roof", id, code: loss.code, debt: debtOfElement(id) });
        }
      }
    }
  }
  // a room that shares its space with another (`room.shares-face`): the building keeps one room to a space, and it is the whole space; the other is out, and owed
  for (const loss of live.history.losses) {
    if (loss.code !== "room.shares-face") continue;
    const dropped = loss.at.slice("elements/".length);
    const main = /the room (\S+);/.exec(loss.detail)?.[1];
    const room = main ? shape.elements[main] : undefined;
    const space = main ? ids.rooms.get(main) : undefined;
    const ring = space ? building.rooms.find((r) => r.space === space && r.part === "own")?.ring : undefined;
    if (main && room && isRoom(room) && ring) {
      shape.elements[main] = { ...room, polygon: mmRing(ring) } as RoomElement;
      changes.push({ what: "outline", id: main, code: "room.shares-face", debt: debtOfElement(dropped) });
    }
  }
  // a space the walls close in that the drawing gave no room: the building has a room there
  const drawn = new Set([...ids.rooms.values()]);
  const levelOf = (storey: string): string => [...live.shadow.storeys].find(([, s]) => s === storey)?.[0] ?? storey;
  for (const r of building.rooms.filter((x) => x.part === "own" && !drawn.has(x.space))) {
    const level = levelOf(r.storey);
    const id = `built_${r.space}`;
    shape.elements[id] = { id, kind: "room", systemId: "architecture", levelId: level, name: id, roomType: "other", polygon: mmRing(r.ring) } as unknown as RoomElement;
    changes.push({ what: "space", id, code: "face.no-room", debt: debtOfStorey("face.no-room", level) });
  }
  // the walls: the building finds a wall outside from what is round it, piece by piece
  const outside = new Set(building.outside);
  const openingHome = new Map<string, string>();
  for (const w of building.walls) for (const o of w.openings) openingHome.set(o.id, w.wall);
  for (const el of Object.values(shape.elements)) {
    if (!isWall(el)) continue;
    const pieces = (ids.walls.get(el.id) ?? []).map((p) => building.walls.find((w) => w.wall === p)).filter((w): w is WallSolid => !!w);
    if (pieces.length === 0) continue;
    const flags = pieces.map((p) => outside.has(p.wall));
    if (flags.some((x) => x) && flags.some((x) => !x)) {
      // outside along one piece and inside along the next: the old wall had one role, the building has a role for each piece. The wall is counted as its pieces, each with its own role.
      delete shape.elements[el.id];
      for (const p of pieces) {
        const id = `${el.id}~${p.wall}`;
        shape.elements[id] = { ...el, id, a: { x: p.axis[0].x / 10, y: p.axis[0].y / 10 }, b: { x: p.axis[1].x / 10, y: p.axis[1].y / 10 }, wallRole: outside.has(p.wall) ? "external" : el.wallRole === "external" ? "internal" : el.wallRole } as WallElement;
      }
      for (const o of Object.values(shape.elements)) {
        if (o.kind !== "door" && o.kind !== "window") continue;
        const opening = o as unknown as { wallId: string; id: string };
        if (opening.wallId !== el.id) continue;
        const home = openingHome.get(ids.openings.get(opening.id) ?? "");
        if (home) shape.elements[opening.id] = { ...o, wallId: `${el.id}~${home}` } as typeof o;
      }
      changes.push({ what: "role", id: el.id, code: "outside-by-piece", debt: null, owed: false });
      continue;
    }
    const now = flags[0] ? "external" : el.wallRole === "external" ? "internal" : el.wallRole;
    if (now !== el.wallRole) {
      shape.elements[el.id] = { ...el, wallRole: now } as WallElement;
      // the drawing's role is a fact the model does not store: the importer says each wall it finds the other way (`wall.role-differs`), and it is owed
      changes.push({ what: "role", id: el.id, code: "wall.role-differs", debt: debtOfElement(el.id) });
    }
  }
  return { shape, changes };
}

/** The studio's house, as the studio opens it (`openOld`), with the building the checks and the list read. Null where the studio would not open it. */
export function houseOf(label: string, old: HouseModel, was: OldLine[]): House | null {
  const opened = openOld(old);
  if (!opened.ok) return null;
  const live = opened.live;
  // (the studio opens the house with this very call: its ids say which pieces of the building each old wall, room and roof became, which the studio's own ids, found again from the shape, do not)
  const imported = importHouse(old, { snapMm: 60 });
  if (!imported.ok) return null;
  const building = buildingOfDoc(live.history.head);
  const ledger = buildLedger(live.model, buildContext(live.model));
  const { shape, changes } = asBuilt(old, live, imported.ids, building, ledger);
  return { label, old, live, building, ledger, was, now: quantityLines(live.model), oldAll: oldQuantities(old), oldBuilt: oldQuantities(shape), changes };
}

/** The rows: every line that is not the same figure (more than 2% apart, or gone, or new), in the order of the old list and then the new lines. */
export function rowsOf(h: House): Omit<Row, "reason" | "cites">[] {
  const now = keyed(h.now);
  const built = keyed(h.oldBuilt);
  const rows: Omit<Row, "reason" | "cites">[] = [];
  for (const [key, a] of keyed(h.was)) {
    const b = now.get(key);
    const c = built.get(key);
    if (!b) rows.push({ house: h.label, id: key, change: "gone", before: a.quantity, asBuilt: c?.quantity ?? null, after: null, unit: a.unit, priceBefore: price(a), priceAfter: 0 });
    else if (!near(a.quantity, b.quantity, 0.02, 0.05) || (b.unitCostUsd ?? 0) !== (a.unitCostUsd ?? 0)) rows.push({ house: h.label, id: key, change: "moved", before: a.quantity, asBuilt: c?.quantity ?? null, after: b.quantity, unit: a.unit, priceBefore: price(a), priceAfter: price(b) });
  }
  const had = new Set(keyed(h.was).keys());
  for (const [id, l] of now) if (!had.has(id)) rows.push({ house: h.label, id, change: "new", before: null, asBuilt: built.get(id)?.quantity ?? null, after: l.quantity, unit: l.unit, priceBefore: 0, priceAfter: price(l) });
  return rows;
}

// ---- Recomputing from the building's own numbers ---------------------------------------------------------------------------------------------

const ringArea = (r: readonly { x: number; y: number }[]): number => Math.abs(r.reduce((s, p, i) => s + p.x * r[(i + 1) % r.length]!.y - r[(i + 1) % r.length]!.x * p.y, 0)) / 2;
const inRing = (ring: readonly { x: number; y: number }[], p: { x: number; y: number }): boolean => {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const a = ring[i]!, b = ring[j]!;
    if (a.y > p.y !== b.y > p.y && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) inside = !inside;
  }
  return inside;
};

/** The area of a wall's faces, in square metres, split by what they look at: net of its openings (each piece's own outline), as the solid has it. */
export function faceAreas(b: ResolvedBuilding, wall: WallSolid): { room: number; outside: number } {
  const [a, c] = wall.axis;
  const len = Math.hypot(c.x - a.x, c.y - a.y);
  const out = { room: 0, outside: 0 };
  if (len === 0) return out;
  const dx = (c.x - a.x) / len, dy = (c.y - a.y) / len;
  const sky = new Set(b.labels.filter((l) => l.intent === "open-to-sky").map((l) => l.space));
  const rooms = b.rooms.filter((r) => r.storey === wall.storey && (r.part === "upper" || !sky.has(r.space)));
  for (const piece of wall.pieces) {
    for (let i = 0; i < piece.ring.length; i++) {
      const p = piece.ring[i]!, q = piece.ring[(i + 1) % piece.ring.length]!;
      const ex = q.x - p.x, ey = q.y - p.y, l = Math.hypot(ex, ey);
      if (l < 1 || Math.abs(ex * dy - ey * dx) / l > 1e-3) continue;
      const mid = { x: (p.x + q.x) / 2, y: (p.y + q.y) / 2 };
      const side = (mid.x - a.x) * -dy + (mid.y - a.y) * dx >= 0 ? 1 : -1;
      const probe = { x: mid.x - dy * side * 100, y: mid.y + dx * side * 100 };
      const looksAtRoom = rooms.some((r) => inRing(r.ring, probe) && !r.holes.some((h) => inRing(h, probe)));
      out[looksAtRoom ? "room" : "outside"] += (l * (piece.z1 - piece.z0)) / 1e8;
    }
  }
  return out;
}

function area3(ring: { x: number; y: number; z: number }[]): number {
  // the area of a planar polygon in space: half the length of the sum of cross products about the first corner
  let cx = 0, cy = 0, cz = 0;
  for (let i = 1; i + 1 < ring.length; i++) {
    const a = { x: ring[i]!.x - ring[0]!.x, y: ring[i]!.y - ring[0]!.y, z: ring[i]!.z - ring[0]!.z };
    const b = { x: ring[i + 1]!.x - ring[0]!.x, y: ring[i + 1]!.y - ring[0]!.y, z: ring[i + 1]!.z - ring[0]!.z };
    cx += a.y * b.z - a.z * b.y;
    cy += a.z * b.x - a.x * b.z;
    cz += a.x * b.y - a.y * b.x;
  }
  return Math.hypot(cx, cy, cz) / 2;
}

/**
 * The figure of a line recomputed from the building's own solids and products, apart from the takeoff: null for a line this has no recomputation for (the electrical and heating counts, which are the
 * products' own and are held to the old code by the importer's part alone).
 */
function recomputed(h: House, id: string): number | null {
  const b = h.building;
  const outside = new Set(b.outside);
  const own = b.rooms.filter((r) => r.part === "own");
  const stairs = new Set(b.labels.filter((l) => l.use === "stair").map((l) => l.space));
  const roomM2 = (r: { area2: number }) => Math.abs(r.area2) / 2 / 1e8;
  if (/^arch\.qty\.walls\.(ext|int)\.area$/.test(id)) {
    const ext = id.includes(".ext.");
    return sum(b.walls.filter((w) => outside.has(w.wall) === ext).map((w) => {
      const f = faceAreas(b, w);
      return ext ? f.outside || (f.room + f.outside) / 2 : (f.room + f.outside) / 2;
    }));
  }
  if (id === "arch.qty.walls.gable.area") return sum(b.crowns.filter((c) => c.kind === "wall" && c.faces).map((c) => ringArea(c.ring) * 0 + gableFaceM2(c)));
  if (id === "arch.qty.foundation") {
    const lowest = [...b.storeys].sort((p, q) => p.floor - q.floor)[0];
    return sum(b.walls.filter((w) => outside.has(w.wall) && w.storey === lowest?.id).map((w) => Math.hypot(w.axis[1].x - w.axis[0].x, w.axis[1].y - w.axis[0].y) / 10 / 1000));
  }
  if (/^arch\.qty\.floor\./.test(id)) {
    // the floor lines are in the order of the storeys that have rooms; a random level id is `lvl_#` for each, told apart by their order (`keyed`)
    const seen = new Map<string, number>();
    for (const s of [...b.storeys].sort((p, q) => p.floor - q.floor)) {
      if (own.filter((r) => r.storey === s.id && !stairs.has(r.space)).length === 0) continue;
      const base = calm(`arch.qty.floor.${[...h.live.shadow.storeys].find(([, st]) => st === s.id)?.[0] ?? s.id}`);
      const n = (seen.get(base) ?? 0) + 1;
      seen.set(base, n);
      if ((n === 1 ? base : `${base}~${n}`) === id) return sum(own.filter((r) => r.storey === s.id && !stairs.has(r.space)).map(roomM2));
    }
    return null;
  }
  const surf = /^finishes\.qty\.(floor|ceiling)\.(.+)$/.exec(id);
  if (surf) {
    const hosts = b.finishes.surfaces.filter((s) => s.of === "spaces" && s.surface === surf[1] && s.material === surf[2]).map((s) => s.host);
    return sum(own.filter((r) => hosts.includes(r.space)).map(roomM2));
  }
  const planes = (r: ResolvedBuilding["roofs"][number]) => sum(r.planes.filter((p) => p.kind !== "unresolved").map((p) => area3(p.ring) - sum(p.holes.map(area3)))) / 1e8;
  const roofLine = /^arch\.qty\.roof\.(.+)$/.exec(id);
  if (roofLine) {
    const back = buildingIdsOf(h.live.model)?.back ?? ((x: string) => x);
    return sum(b.roofs.filter((r) => calm(back(r.roof)) === roofLine[1]).map(planes));
  }
  const covering = /^finishes\.qty\.roof\.(.+)$/.exec(id);
  if (covering) {
    const hosts = b.finishes.surfaces.filter((s) => s.of === "roofs" && s.material === covering[1]).map((s) => s.host);
    return sum(b.roofs.filter((r) => hosts.includes(r.roof)).map(planes));
  }
  if (id === "arch.qty.stairs") return b.stairs.length;
  const door = /^arch\.qty\.doors\.(.+)$/.exec(id);
  if (door) {
    return sum(b.walls.map((w) => w.openings.filter((o) => o.kind === "door" && doorClass(o.style, outside.has(w.wall)) === door[1]).length));
  }
  const win = /^arch\.qty\.windows\.(\d+)x(\d+)$/.exec(id);
  if (win) {
    return sum(b.walls.map((w) => w.openings.filter((o) => o.kind === "window" && Math.round(Math.hypot(o.b.x - o.a.x, o.b.y - o.a.y) / 10) === Number(win[1]) && Math.round((o.head - o.sill) / 10) === Number(win[2])).length));
  }
  if (id === "plumb.qty.tees") return pipeJunctions(b.pipes).count;
  const pipe = /^plumb\.qty\.pipe\.([^.]+)\.([^.]+)\.(.+)$/.exec(id);
  if (pipe) {
    const [, system, material, size] = pipe;
    return sum(b.pipes.filter((p) => p.system === system && p.material === material && String(p.diameter / 10) === size).map((p) => polylineLength(mmRing(p.path)))) / 1000;
  }
  return null;
}

const doorClass = (style: string, outside: boolean): string => (style === "opening" ? "opening" : outside ? "exterior" : style === "double" ? "double" : style === "sliding" ? "sliding" : "single");

/** A gable's face: the area under the line of its top, from the top of its wall up to the roof, one face of it. */
function gableFaceM2(c: { top?: { s: number; z: number }[]; z0: number }): number {
  const top = c.top ?? [];
  let area = 0;
  for (let i = 0; i + 1 < top.length; i++) area += ((top[i]!.s === top[i + 1]!.s ? 0 : top[i + 1]!.s - top[i]!.s) * (Math.max(0, top[i]!.z - c.z0) + Math.max(0, top[i + 1]!.z - c.z0))) / 2;
  return area / 1e8;
}

/**
 * How far the method (faces, spaces, planes, paths) may move a figure from what the old code counts of the house as the building has it, as a share of it. A count has none. The bounds are the measured
 * residuals of the 25 houses, rounded up: with the importer's part taken out, a wall is 9% off at most (the face of its solid, not its centreline), a floor 2%, a roof 0.1%, a wall finish 19% (4 m² at most on a small line: which room a face looks into is the old polygons' reading against the walls').
 */
function bound(id: string, unit: string): number {
  if (unit === "ea") return 0;
  if (/^arch\.qty\.walls\./.test(id)) return 0.12;
  if (/^finishes\.qty\.wall\./.test(id)) return 0.2;
  if (/^arch\.qty\.floor\./.test(id)) return 0.04;
  if (/^finishes\.qty\.(floor|ceiling)\./.test(id)) return 0.08;
  if (/roof/.test(id)) return 0.02;
  if (id === "arch.qty.foundation") return 0.02;
  if (/^struct\./.test(id)) return 0.08;
  if (/^plumb\.qty\.pipe\./.test(id)) return 0.08;
  return 0.1;
}

/** What else the method may add or take, in the line's own unit: a pipe's two ends are at a port and a stack, a few centimetres from where it was drawn (a quarter of a metre a pipe at most); a tee is found where three paths meet. */
function allowance(id: string): number {
  if (/^plumb\.qty\.pipe\./.test(id)) return 0.3;
  if (id === "plumb.qty.tees") return 3;
  if (/^finishes\.qty\.wall\./.test(id)) return 4;
  return 0.06;
}

export interface Reason {
  words: string;
  holds(row: Omit<Row, "reason" | "cites">, h: House): boolean;
}

const lineIn = <T extends { id: string }>(lines: readonly T[], key: string): T | undefined => keyed(lines).get(key);

/** The row's own figures are the ones the two sides say: the frozen old figure, the old code's figures, and the list now. */
function figuresTrue(row: Omit<Row, "reason" | "cites">, h: House): boolean {
  const was = lineIn(h.was, row.id);
  const all = lineIn(h.oldAll, row.id);
  const now = lineIn(h.now, row.id);
  const built = lineIn(h.oldBuilt, row.id);
  if (row.change !== "new" && (!was || was.quantity !== row.before || !all || all.quantity !== was.quantity)) return false;
  if (row.change === "new" && (was || all)) return false;
  if (row.change === "gone" ? now !== undefined : !now || now.quantity !== row.after) return false;
  return (built?.quantity ?? null) === row.asBuilt;
}

/** Every change the importer made is owed: the debts of the pieces that account for what moved between the old list and the old list of the house as built. */
function importerPart(row: Omit<Row, "reason" | "cites">, h: House): { backed: boolean; cites: string[] } {
  const moved = (row.before ?? 0) !== (row.asBuilt ?? 0);
  if (!moved) return { backed: true, cites: [] };
  const cites = [...new Set(h.changes.filter((c) => c.debt !== null).map((c) => c.debt!))];
  // every change must be owed, or the house is not shown to be what the importer says
  return { backed: h.changes.every((c) => c.debt !== null || c.owed === false), cites };
}

export const REASONS: Record<string, Reason> = {
  "counted-as-built": {
    words: "The old code counts the old house; it counts it again as the building has it (what the importer left out taken out, the rooms and roofs it redefined on their new outlines, the spaces it made a room of added); the list now is the building's own measure. Each piece the importer changed is owed in the ledger as a failed debt, and what is left is the method's (faces, spaces, planes, paths), bounded, with the figure recomputed from the building's own solids.",
    holds(row, h) {
      if (row.change === "new") return false;
      if (!figuresTrue(row, h)) return false;
      const part = importerPart(row, h);
      if (!part.backed) return false;
      const built = row.asBuilt ?? 0;
      const after = row.after ?? 0;
      if (!near(after, built, bound(row.id, row.unit), allowance(row.id))) return false;
      const own = recomputed(h, row.id);
      return own === null || row.after === null ? true : near(own, after, 0.02, 0.1);
    },
  },
  "gable-ends": {
    words: "The gable ends the roof makes above the top plates are wall too: the old list had no figure for them. The figure is recomputed from the crowns' own lines, and no gable stands under a storey above (a roof never raises the walls of the storey below into it).",
    holds(row, h) {
      if (row.id !== "arch.qty.walls.gable.area" || row.change !== "new" || !figuresTrue(row, h)) return false;
      const above = new Map(h.building.storeys.map((s) => [s.id, h.building.storeys.find((o) => o.floor === s.top)?.id] as const));
      const clear = h.building.crowns.every((c) => {
        const up = above.get(c.storey);
        if (!up) return true;
        const at = { x: c.ring.reduce((n, p) => n + p.x, 0) / c.ring.length, y: c.ring.reduce((n, p) => n + p.y, 0) / c.ring.length };
        return h.building.floors.filter((f) => f.storey === up).every((p) => locateIn(at, p.outer, p.holes) === "outside");
      });
      const own = recomputed(h, row.id);
      return clear && own !== null && near(own, row.after!, 0.03, 0.1);
    },
  },
  "bearing-of-the-building": {
    words: "The walls the building must have carry load are listed from the building's own structure (`bearing`); the old list listed the walls someone flagged as load bearing (a flag the model does not store). Both figures are recomputed: the old one from the flagged walls of the old house, the new one from the building's bearing walls.",
    holds(row, h) {
      if (row.id !== "struct.qty.lb-walls" || row.change === "gone" || !figuresTrue(row, h)) return false;
      const flagged = sum(Object.values(h.old.elements).filter((e): e is WallElement => isWall(e) && e.isLoadBearing).map((w) => Math.hypot(w.b.x - w.a.x, w.b.y - w.a.y) / 1000));
      const length = sum(h.building.walls.filter((w) => h.building.bearing.includes(w.wall)).map((w) => Math.hypot(w.axis[1].x - w.axis[0].x, w.axis[1].y - w.axis[0].y) / 10 / 1000));
      return near(length, row.after!, 0.03) && (row.change === "new" ? flagged === 0 : near(flagged, row.before!, 0.01));
    },
  },
  "line-of-the-building": {
    words: "A line the old code had no figure for on the house as drawn but has on the house as the building has it (a class of wall or door the importer's reading of the house makes), counted by the building and held to the old code on that house.",
    holds(row, h) {
      if (row.change !== "new") return false;
      const built = lineIn(h.oldBuilt, row.id);
      if (!built || row.after === null) return false;
      const part = importerPart({ ...row, before: 0, asBuilt: built.quantity }, h);
      const own = recomputed(h, row.id);
      return part.backed && near(built.quantity, row.after, bound(row.id, row.unit)) && (own === null || near(own, row.after, 0.02, 0.1));
    },
  },
};

/** The first reason that holds for the row, or null. */
export function explain(row: Omit<Row, "reason" | "cites">, h: House): string | null {
  for (const [name, reason] of Object.entries(REASONS)) if (reason.holds(row, h)) return name;
  return null;
}

/** The debts the importer's part of a row rests on. */
export function citesOf(row: Omit<Row, "reason" | "cites">, h: House): string[] {
  return importerPart(row, h).cites;
}
