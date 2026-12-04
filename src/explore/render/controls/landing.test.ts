import { describe, expect, it } from "vitest";
import { pointInPolygon } from "@/core/geometry/polygons";
import { createEmptyHouse } from "@/core/samples/empty";
import { canStandAt, slideBody } from "./collision";
import { findWalkLanding } from "./landing";
import { footprint } from "./world";
import { resolveNavTarget } from "./targets";
import { LOOK } from "../look";
import { walkWorldOf, wallsAroundRooms } from "../../build/compiled-sync";

const polygon = [{ x: 0, y: 0 }, { x: 4000, y: 0 }, { x: 4000, y: 4000 }, { x: 0, y: 4000 }];
const options = { levelId: "ground", outdoors: false, bodyRadius: LOOK.walk.radius };

function fixture() {
  const model = createEmptyHouse();
  model.levels = [{ id: "ground", name: "Ground", elevationMm: 0, heightMm: 3000, order: 0 }];
  model.elements.room = { id: "room", kind: "room", systemId: "architecture", levelId: "ground", roomType: "hall", polygon };
  const walled = wallsAroundRooms(model);
  return { model: walled, world: walkWorldOf(walled) };
}

describe("walking destinations", () => {
  it("keeps an unobstructed destination exactly where requested", () => {
    const { world } = fixture();
    expect(findWalkLanding({ x: 1, z: 2 }, world, "ground", polygon)).toEqual({ x: 1, z: 2 });
  });

  it("lands clear of a wall junction and rotated furniture before walking resumes", () => {
    const { world } = fixture();
    world.colliders.walls = [
      { ax: 0, az: 2, bx: 4, bz: 2, radius: 0.35, levelId: "ground" },
      { ax: 2, az: 0, bx: 2, bz: 4, radius: 0.35, levelId: "ground" },
    ];
    world.colliders.blockers = [{ corners: footprint({ x: 2500, y: 2500 }, 1800, 1800, 45), levelId: "ground" }];
    const landing = findWalkLanding({ x: 2, z: 2 }, world, "ground", polygon);
    expect(landing).not.toBeNull();
    expect(canStandAt(landing!, world.colliders, options)).toBe(true);
    expect(pointInPolygon({ x: landing!.x * 1000, y: landing!.z * 1000 }, polygon)).toBe(true);
    expect(slideBody(landing!, { x: 0, z: 0 }, world.colliders, options)).toEqual(landing);
  });

  it("stays in a concave room when the preferred doorway spot is blocked", () => {
    const { world } = fixture();
    const concave = [{ x: 0, y: 0 }, { x: 4000, y: 0 }, { x: 4000, y: 1000 }, { x: 1000, y: 1000 }, { x: 1000, y: 4000 }, { x: 0, y: 4000 }];
    world.colliders.blockers = [{ corners: footprint({ x: 2000, y: 500 }, 1100, 2500, 0), levelId: "ground" }];
    const landing = findWalkLanding({ x: 2, z: 0.5 }, world, "ground", concave);
    expect(landing).not.toBeNull();
    expect(pointInPolygon({ x: landing!.x * 1000, y: landing!.z * 1000 }, concave)).toBe(true);
    expect(canStandAt(landing!, world.colliders, options)).toBe(true);
  });

  it("clears blocked map destinations before returning the requested pose", () => {
    const { model, world } = fixture();
    world.colliders.walls = [{ ax: 0, az: 2, bx: 4, bz: 2, radius: 0.35, levelId: "ground" }];
    const pose = resolveNavTarget(model, world, { kind: "point", at: { x: 2000, y: 2000, levelId: "ground" } });
    expect(pose).not.toBeNull();
    expect(canStandAt(pose!, world.colliders, options)).toBe(true);
    expect(slideBody(pose!, { x: 0, z: 0 }, world.colliders, options)).toEqual({ x: pose!.x, z: pose!.z });
  });

  it("declines a room arrival when there is no space for the walking body", () => {
    const { model, world } = fixture();
    world.colliders.blockers = [{ corners: footprint({ x: 2000, y: 2000 }, 4000, 4000, 0), levelId: "ground" }];
    expect(resolveNavTarget(model, world, { kind: "room", roomId: "room" })).toBeNull();
  });
});
