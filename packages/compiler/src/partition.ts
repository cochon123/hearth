/**
 * A check, not a product: the floor of a storey is made of pieces (the rooms, the walls that bound them, the corners between) that must meet along their edges and
 * nowhere overlap, and leave no gap. If they do not overlap, the area of the pieces added up is the area of the union; if they leave a gap it is a hole in the floor.
 */
import { facesOf, type Doc } from "@hearth/model";
import { compileFloor, compileFloorByBoundary, compileRooms } from "./floors";
import { area2 } from "./geom";
import { DEFAULT_POLICY } from "./policy";
import { compileStoreyWalls, looseWalls } from "./walls";
import type { ResolvedStorey } from "./types";

const area = (r: readonly { x: number; y: number }[]) => Math.abs(area2(r)) / 2;

export interface Partition {
  /** How far the area of the parts is from the area of the floor, as a fraction of it: an overlap makes it positive. */
  error: number;
  /** Holes in the floor that are not the footprint of a void: a gap between the parts. */
  strayHoles: number;
}

export function partitionError(doc: Doc): Map<string, Partition> {
  const out = new Map<string, Partition>();
  const elevation = (d: string) => doc.datums[d]?.elevation ?? 0;
  const storeys = Object.values(doc.storeys);
  for (const st of storeys) {
    const rs: ResolvedStorey = { id: st.id, name: st.name, floor: elevation(st.floor), top: elevation(st.top), slabBottom: elevation(st.floor) - DEFAULT_POLICY.slab };
    const found = facesOf(doc, st.id);
    const loose = looseWalls(doc, st.id, found.dangling);
    const walls = compileStoreyWalls(doc, { id: st.id, floor: rs.floor, top: rs.top, slabAbove: false }, DEFAULT_POLICY, [], loose);
    const rooms = compileRooms(doc, rs, found.faces, walls);
    const plates = compileFloor(rs, rooms, walls);
    const plate = plates.reduce((n, p) => n + area(p.outer) - p.holes.reduce((m, h) => m + area(h), 0), 0);
    const bounding = new Set<string>();
    let parts = 0;
    for (const f of rooms.floored) {
      if (f.upper) continue;
      parts += area(f.ring) - f.holes.reduce((m, h) => m + area(h), 0);
      for (const w of f.face.walls) bounding.add(w);
    }
    // A hole of a room is a room of its own or a wall standing free: its area is in `plate` only if it is floored, and is counted by the room that fills it.
    for (const w of walls.solids) if (bounding.has(w.wall)) parts += area(w.footprint);
    for (const c of walls.caps) if (c.walls.some((w) => bounding.has(w))) parts += area(c.ring);
    // the walls round a hole are bounding walls of two faces, and counted once in the set
    const holes = plates.reduce((n, pl) => n + pl.holes.length, 0);
    out.set(st.id, { error: plate === 0 ? 0 : Math.abs(parts / plate - 1), strayHoles: holes - rooms.floored.filter((f) => f.upper).length });
  }
  return out;
}

/** The plates of every storey made by union of pieces and made from the boundary of the wall graph: the two must be the same. */
export function platesBothWays(doc: Doc): { label: string; a: unknown; b: unknown }[] {
  const out: { label: string; a: unknown; b: unknown }[] = [];
  const elevation = (d: string) => doc.datums[d]?.elevation ?? 0;
  for (const st of Object.values(doc.storeys)) {
    const rs = { id: st.id, name: st.name, floor: elevation(st.floor), top: elevation(st.top), slabBottom: elevation(st.floor) - DEFAULT_POLICY.slab };
    const found = facesOf(doc, st.id);
    const walls = compileStoreyWalls(doc, { id: st.id, floor: rs.floor, top: rs.top, slabAbove: false }, DEFAULT_POLICY, [], looseWalls(doc, st.id, found.dangling));
    const rooms = compileRooms(doc, rs, found.faces, walls);
    out.push({ label: st.id, a: compileFloor(rs, rooms, walls), b: compileFloorByBoundary(rs, rooms, walls) });
  }
  return out;
}
