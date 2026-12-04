/**
 * The walkthrough's floors and ceilings read from the compiler's building: the outline of each room (the space the walls enclose, face to face) and the plates of each storey's slab (flush with the outside faces of the walls, with the holes of the building: a courtyard, a double-height void). Data only: nothing here loads the
 * compiler, it reads what the building already holds.
 *
 * Stairwells are read with the stairs in building-stairs.ts. Here they are removed from the slab holes before those same wells are cut with the small finish tuck.
 */
import type { Point2 } from "@/core/geometry/points";
import type { Level } from "@/core/model/types";
import type { ExploreShellContext } from "../contracts";

const mm = (p: { x: number; y: number }): Point2 => ({ x: p.x / 10, y: p.y / 10 });
const ringKey = (ring: readonly { x: number; y: number }[]): string => ring.map((p) => `${Math.round(p.x)},${Math.round(p.y)}`).sort().join(";");

/** The outline (millimetres) of each room of the storey in the building, by old room id; a room the building has no space for (no walls enclose it) is not in the map. */
export function roomOutlines(ctx: ExploreShellContext, level: Level): Map<string, Point2[]> {
  const out = new Map<string, Point2[]>();
  const { compiled } = ctx;
  const storey = compiled.storeyOfLevel.get(level.id);
  if (!storey) return out;
  for (const room of compiled.building.rooms) {
    // `own`: the space on the storey it belongs to; `upper` is the footprint of a void on the storey above, where there is no floor
    if (room.storey !== storey || room.part !== "own" || room.ring.length < 3) continue;
    const old = compiled.oldIdOf(`spaces/${room.space}`);
    if (old && !out.has(old)) out.set(old, room.ring.map(mm));
  }
  return out;
}

/**
 * The plates of the storey's slab in the building, with the holes it has apart from its stairwells (those are cut by the stair reader with the finish tuck). The slab's underside is the building's, so its
 * thickness is too.
 */
export function slabPlates(ctx: ExploreShellContext, level: Level): { outer: Point2[]; holes: Point2[][]; bottom: number }[] {
  const { compiled } = ctx;
  const storey = compiled.storeyOfLevel.get(level.id);
  if (!storey) return [];
  return compiled.building.floors.filter((f) => f.storey === storey && f.outer.length >= 3).map((plate) => {
    const stairwells = new Set(plate.openings.filter((o) => o.kind === "stairwell").map((o) => ringKey(o.ring)));
    return { outer: plate.outer.map(mm), holes: plate.holes.filter((h) => !stairwells.has(ringKey(h))).map((h) => h.map(mm)), bottom: plate.z0 * 1e-4 };
  });
}
