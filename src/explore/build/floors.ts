import { finishedCeilingForRoomMm } from "@/systems/placement-surfaces";
import type { Point2 } from "@/core/geometry/points";
import { pointInPolygon } from "@/core/geometry/polygons";
import type { RoomElement } from "@/core/model/elements";
import type { HouseModel, Level } from "@/core/model/types";
import { FINISH_MATERIALS } from "@/systems/finishes/catalog";
import type { ExploreShellContext } from "../contracts";
import { type Pieces } from "./mesh";
import { cleanRing, offsetPolygon } from "./shapes";
import { levelRooms } from "./query";
import { stairsOf, wellsArriving, wellsLeaving } from "./building-stairs";
import { addMaskedHorizontal, addMaskedPlate, addMaskedPlateSides, triangulateRing } from "./clipping";
import { roomOutlines, slabPlates } from "./building-floors";

export const FLOOR_LIFT_M = 0.02;
/** Tuck the finish under the wall face so the junction does not show a crack. */
const FLOOR_OUTSET_MM = 110;
/**
 * The stairwell is cut flush with the stair room's wall faces. Drawn there,
 * the slab's cut edge and the finish edges would lie on the wall below in
 * the very same plane and stripe as you walk past; cut this much wider, they
 * sit just inside the wall instead. Walking keeps the exact opening.
 */
const STAIRWELL_TUCK_MM = 6;

const CONCRETE = { look: "concrete-raw" as const, color: FINISH_MATERIALS["concrete-raw"].defaultColor };

/**
 * Finished floors and ceilings per room, plus a structural slab under the
 * storey. Upper floors and the ceilings they leave behind are cut open at
 * the stairwell.
 */
export function buildFloors(ctx: ExploreShellContext, pieces: Pieces): void {
  const { model, level } = ctx;
  // a room is its space in the compiler's building: a room no wall encloses has no floor
  const outlinesOf = roomOutlines(ctx, level);
  const rooms = levelRooms(model, level.id).filter(room => outlinesOf.has(room.id)).sort((a, b) => a.id.localeCompare(b.id));
  const yFloor = level.elevationMm * 0.001;
  // the holes the stairs of the building make: in this floor where one arrives, in its ceiling where one climbs through the floor above
  const stairs = stairsOf(ctx.compiled);
  const arriving = grown(wellsArriving(stairs, level.id), STAIRWELL_TUCK_MM);
  const leaving = grown(wellsLeaving(stairs, level.id), STAIRWELL_TUCK_MM);
  const outlines = rooms.map(room => {
    const core = cleanRing(outlinesOf.get(room.id)!);
    const grown = cleanRing(offsetPolygon(core, FLOOR_OUTSET_MM) ?? core);
    return { core, grown, coreCuts: triangulateRing(core), grownCuts: triangulateRing(grown) };
  });
  const allCores = outlines.flatMap(outline => outline.coreCuts);
  const previousCores: Point2[][] = [];
  const previousOutsets: Point2[][] = [];

  for (const [index, room] of rooms.entries()) {
    const outline = outlines[index]!;
    if (outline.core.length < 3) continue;
    // Room interiors own their finish. The extra coverage under walls gets
    // only the remaining space, with one owner at shared thresholds. Rendering
    // both expanded room rings on the same plane caused striped z-fighting.
    const addFinish = (surf: Parameters<typeof addMaskedHorizontal>[0], holes: Point2[][], y: number, normalY: 1 | -1) => {
      addMaskedHorizontal(surf, outline.core, [...previousCores, ...holes], y, normalY);
      addMaskedHorizontal(surf, outline.grown, [...allCores, ...previousOutsets, ...holes], y, normalY);
      const y0 = normalY === 1 ? yFloor - .004 : y;
      const y1 = normalY === 1 ? y : y + .008;
      addMaskedPlateSides(surf, outline.core, [...previousCores, ...holes], y0, y1);
      addMaskedPlateSides(surf, outline.grown, [...allCores, ...previousOutsets, ...holes], y0, y1);
    };
    // the finishes are cut by convex pieces
    const floorHoles = arriving.flatMap(triangulateRing);
    const ceilHoles = leaving.flatMap(triangulateRing);
    const stack = ctx.finishes.surface(room.id, "floor");
    const finish = stack[stack.length - 1] ?? stack[0];
    if (finish) {
      const surf = pieces.surf({
        elementId: room.id,
        surface: "floor",
        levelId: level.id,
        layer: "floor",
        material: { look: finish.materialId, color: finish.color },
        castShadow: false,
        receiveShadow: true,
        rotationRad: ((finish.rotationDeg ?? 0) * Math.PI) / 180,
      });
      addFinish(surf, floorHoles, yFloor + FLOOR_LIFT_M, 1);
    }
    const ceilStack = ctx.finishes.surface(room.id, "ceiling");
    const ceil = ceilStack[ceilStack.length - 1] ?? ceilStack[0];
    const ceilY = ceilingY(model, level, room);
    if (ceil && ceilY > yFloor + 0.4) {
      const surf = pieces.surf({
        elementId: room.id,
        surface: "ceiling",
        levelId: level.id,
        layer: "ceiling",
        material: { look: ceil.materialId, color: ceil.color },
        castShadow: false,
        receiveShadow: true,
      });
      addFinish(surf, ceilHoles, ceilY, -1);
    }
    previousCores.push(...outline.coreCuts);
    previousOutsets.push(...outline.grownCuts);
  }

  // The building's plates and stairwells, with the same small tuck as the finishes.
  const stairHoles = arriving;
  const plates = slabPlates(ctx, level).map(plate => ({ outer: plate.outer, holes: [...plate.holes, ...stairHoles], bottom: plate.bottom }));
  if (plates.length === 0) return;
  const slabTop = yFloor - 0.004;
  const slab = pieces.surf({
    elementId: `slab:${level.id}`,
    levelId: level.id,
    layer: "floor",
    material: CONCRETE,
    castShadow: true,
    receiveShadow: true,
  });
  for (const plate of plates) addMaskedPlate(slab, plate.outer, plate.holes, plate.bottom, slabTop);
}

/** World height (m) of the finished ceiling over a plan point, matching the built ceiling surface. */
export function finishedCeilingM(model: HouseModel, level: Level, at: Point2): number {
  const room = levelRooms(model, level.id).find(r => pointInPolygon(at, r.polygon)) ?? null;
  return ceilingY(model, level, room);
}

function ceilingY(model: HouseModel, level: Level, room: RoomElement | null): number {
  return finishedCeilingForRoomMm(model, level, room) / 1000;
}

/** The rings of the holes, each grown a little (millimetres), so that the finish and the slab are cut just inside the stair room's wall faces and not along them. */
function grown(rings: Point2[][], growMm: number): Point2[][] {
  return rings.filter(ring => ring.length >= 3).map(ring => cleanRing(offsetPolygon(ring, growMm) ?? ring));
}
