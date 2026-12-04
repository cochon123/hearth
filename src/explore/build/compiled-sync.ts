/**
 * The compiler's building of an old house, made at once (the importer, then the compiler), for what builds the shell of a storey outside the studio's own flow: tests, the QA studies and the preview
 * scripts. The studio and `buildExploreHouse` ask `compiled-house.ts` (in an idle moment, one answer per house version) and load the compiler only when it is wanted; this one imports it up front, so
 * nothing in the app imports it.
 */
import { importHouse } from "@hearth/model/adapter";
import { compile } from "@hearth/compiler";
import type { HouseModel } from "@/core/model/types";
import { isRoom } from "@/core/model/guards";
import type { WallElement } from "@/core/model/elements";
import { compileHouse, type CompiledHouse } from "@/editor/compile-view";
import { buildWalkWorld, type WalkWorld } from "../render/controls/world";

/** The building of this house, or throws where the importer will not take it. */
export function compiledFor(house: HouseModel): CompiledHouse {
  const made = compileHouse({ importHouse, compile }, house);
  if (!made) throw new Error("the importer would not take this house");
  return made;
}

/** The walkable world of this house, from its building made at once: what the tests walk in. */
export function walkWorldOf(house: HouseModel, hidden: ReadonlySet<string> = new Set(), bodyRadius?: Parameters<typeof buildWalkWorld>[2]): WalkWorld {
  return buildWalkWorld(house, hidden, bodyRadius, compiledFor(house));
}

/**
 * A copy of a fixture house with walls round its rooms, for the tests that walk, light or measure one: the compiler makes a room only where walls enclose it, as a real house does. The walls
 * stand outside each room's outline (their inner face on it), mitred, `thicknessMm` thick (200 by default), outside walls; with `centred` they stand on the outline, and an edge that already has a wall
 * (the same two ends) gets none. A room already walled all round: leave it out with `except`.
 */
export function wallsAroundRooms(house: HouseModel, options: { thicknessMm?: number; except?: readonly string[]; centred?: boolean } = {}): HouseModel {
  const t = options.thicknessMm ?? 200, d = t / 2;
  const elements = { ...house.elements };
  for (const room of Object.values(house.elements).filter(isRoom)) {
    if (options.except?.includes(room.id) || room.polygon.length < 3) continue;
    const level = house.levels.find((l) => l.id === room.levelId);
    const ring = room.polygon;
    let area = 0;
    ring.forEach((p, i) => { const q = ring[(i + 1) % ring.length]!; area += p.x * q.y - q.x * p.y; });
    const sign = area > 0 ? 1 : -1;
    const unit = (a: { x: number; y: number }, b: { x: number; y: number }) => { const l = Math.hypot(b.x - a.x, b.y - a.y) || 1; return { x: (b.x - a.x) / l, y: (b.y - a.y) / l }; };
    const outward = (u: { x: number; y: number }) => ({ x: sign * u.y, y: -sign * u.x });
    const moved = options.centred ? ring.map((p) => ({ ...p })) : ring.map((p, i) => {
      const n1 = outward(unit(ring[(i + ring.length - 1) % ring.length]!, p)), n2 = outward(unit(p, ring[(i + 1) % ring.length]!));
      const k = d / (1 + n1.x * n2.x + n1.y * n2.y);
      return { x: p.x + (n1.x + n2.x) * k, y: p.y + (n1.y + n2.y) * k };
    });
    moved.forEach((a, i) => {
      const b = moved[(i + 1) % moved.length]!;
      const near = (p: { x: number; y: number }, q: { x: number; y: number }) => Math.hypot(p.x - q.x, p.y - q.y) < 1;
      if (options.centred && Object.values(house.elements).some((e) => e.kind === "wall" && e.levelId === room.levelId && ((near(e.a, a) && near(e.b, b)) || (near(e.a, b) && near(e.b, a))))) return;
      const id = `${room.id}-wall-${i}`;
      const wall: WallElement = { id, kind: "wall", systemId: "architecture", levelId: room.levelId, a, b, thicknessMm: t, heightMm: level ? Math.max(2400, level.heightMm - 300) : 2700, isLoadBearing: false, wallRole: "external" };
      elements[id] = wall;
    });
  }
  return { ...house, elements };
}
