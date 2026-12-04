/**
 * What the outside of an old-model house is made of: which face of each outside
 * wall looks outdoors and what it is clad in, and what each roof is covered with.
 * The old app's reading of its own model; how a face is laid with a look
 * (texture coordinates, the split of a wall) is `@hearth/look`'s, shared with
 * every renderer.
 */

import { topBand, type OutdoorFace } from "@hearth/look";
import { createFinishResolver } from "@/systems/finishes/resolve";
import { classifyWall, houseCenter } from "@/explore/build/query";
import { wallLeftNormal, type WallSide } from "@/systems/finishes/types";
import { isRoof, isRoom, isWall } from "@/core/model/guards";
import type { RoomElement, WallElement } from "@/core/model/elements";
import type { HouseModel } from "@/core/model/types";
import type { ExploreMaterialKey } from "@/explore/contracts";

/** The outdoor face of a wall and what it is clad in. */
export interface ExteriorFace extends OutdoorFace {
  key: ExploreMaterialKey;
}

const facesByElements = new WeakMap<object, Map<string, ExteriorFace>>();
const coveringsByElements = new WeakMap<object, Map<string, ExploreMaterialKey>>();

/** Every level asks; the house is read once per edit, whichever level asks first. */
export function exteriorFacesOf(model: HouseModel): Map<string, ExteriorFace> {
  let faces = facesByElements.get(model.elements);
  if (!faces) {
    faces = exteriorFaces(model);
    facesByElements.set(model.elements, faces);
  }
  return faces;
}

export function roofCoveringsOf(model: HouseModel): Map<string, ExploreMaterialKey> {
  let coverings = coveringsByElements.get(model.elements);
  if (!coverings) {
    coverings = roofCoverings(model);
    coveringsByElements.set(model.elements, coverings);
  }
  return coverings;
}

/**
 * Every outside wall with the face that looks outdoors. The faces are told apart
 * the way the walkthrough tells them: the side that looks into a room is inside,
 * and a wall with a room on neither side faces away from the house's centre.
 */
export function exteriorFaces(model: HouseModel): Map<string, ExteriorFace> {
  const out = new Map<string, ExteriorFace>();
  const resolver = createFinishResolver(model);
  const byLevel = new Map<string, { walls: WallElement[]; rooms: RoomElement[] }>();
  for (const element of Object.values(model.elements)) {
    if (!isWall(element) && !isRoom(element)) continue;
    const entry = byLevel.get(element.levelId) ?? { walls: [], rooms: [] };
    if (isWall(element)) entry.walls.push(element);
    else entry.rooms.push(element);
    byLevel.set(element.levelId, entry);
  }
  for (const { walls, rooms } of byLevel.values()) {
    const center = houseCenter(rooms, walls);
    for (const wall of walls) {
      if (wall.wallRole !== "external") continue;
      const sides = classifyWall(wall, rooms, center);
      // Both or neither outdoors (data in between): leave it flat.
      if (sides.leftIsExterior === sides.rightIsExterior) continue;
      const side: WallSide = sides.leftIsExterior ? "left" : "right";
      const band = topBand(resolver.surface(wall.id, side));
      if (!band) continue;
      const n = wallLeftNormal(wall.a, wall.b);
      out.set(wall.id, {
        side,
        normal: side === "left" ? n : { x: -n.x, y: -n.y },
        key: { look: band.materialId, color: band.color },
      });
    }
  }
  return out;
}

/** What a roof is covered with, if the model says. */
export function roofCoverings(model: HouseModel): Map<string, ExploreMaterialKey> {
  const out = new Map<string, ExploreMaterialKey>();
  const resolver = createFinishResolver(model);
  for (const element of Object.values(model.elements)) {
    if (!isRoof(element)) continue;
    const band = topBand(resolver.surface(element.id, "covering"));
    if (band) out.set(element.id, { look: band.materialId, color: band.color });
  }
  return out;
}
