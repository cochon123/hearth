import { describe, expect, it } from "vitest";
import { pointInPolygon } from "@/core/geometry/polygons";
import { getLevel } from "@/core/model/types";
import { buildSampleHouse } from "@/systems/sample";
import { forwardXZ } from "../controls/angles";
import { bearingDirection, bearingOf, frameShot, LENS_FOV_DEG, type ShotPose } from "./framing";
import { walkWorldOf } from "../../build/compiled-sync";

const model = buildSampleHouse();
const world = walkWorldOf(model);
const bounds = { minX: 0, minY: 0, minZ: 0, maxX: 12, maxY: 7.5, maxZ: 10 };
const ctx = { model, world, bounds };
const plan = (pose: ShotPose) => ({ x: pose.x * 1000, y: pose.z * 1000 });
const room = (id: string) => world.rooms.find((item) => item.id === id)!;
const floorOf = (levelId: string) => (getLevel(model, levelId)?.elevationMm ?? 0) / 1000;
/** A plan point `metres` ahead of the camera. */
const ahead = (pose: ShotPose, metres: number) => {
  const f = forwardXZ(pose.yaw);
  return { x: (pose.x + f.x * metres) * 1000, y: (pose.z + f.z * metres) * 1000 };
};

describe("picture framing", () => {
  it("bearings run clockwise from the top of the plan", () => {
    expect(bearingDirection(0).y).toBeCloseTo(-1);
    expect(bearingDirection(90).x).toBeCloseTo(1);
    expect(bearingOf({ x: 0, y: 1 })).toBeCloseTo(180);
    expect(bearingOf(bearingDirection(250))).toBeCloseTo(250);
  });

  it("shoots a room from inside it, below eye height, looking across it with a wide lens", () => {
    const living = room("gf_room_living");
    const pose = frameShot(ctx, { kind: "room", roomId: living.id })!;
    expect(pose.roomId).toBe(living.id);
    expect(pointInPolygon(plan(pose), living.polygon)).toBe(true);
    expect(pointInPolygon(ahead(pose, 2), living.polygon)).toBe(true);
    expect(pose.y - floorOf(living.levelId)).toBeCloseTo(1.4);
    expect(pose.pitch).toBeLessThan(0);
    expect(pose.pitch).toBeGreaterThan(-0.3);
    expect(pose.fovDeg).toBe(LENS_FOV_DEG.wide);
  });

  it("stands on the asked side of the room", () => {
    const living = room("gf_room_living");
    const xs = living.polygon.map((p) => p.x);
    const middle = (Math.min(...xs) + Math.max(...xs)) / 2;
    expect(plan(frameShot(ctx, { kind: "room", roomId: living.id, angleDeg: 90 })!).x).toBeGreaterThan(middle);
    expect(plan(frameShot(ctx, { kind: "room", roomId: living.id, angleDeg: 270 })!).x).toBeLessThan(middle);
  });

  it("looks down the length of a corridor", () => {
    const pose = frameShot(ctx, { kind: "room", roomId: "l1_room_hall" })!;
    expect(Math.abs(forwardXZ(pose.yaw).x)).toBeGreaterThan(0.9);
  });

  it("frames a piece of furniture from its front, in its room, aimed at it", () => {
    const sofa = Object.values(model.elements).find((el) => el.kind === "furnishings.object" && el.objectType === "sofa-3")!;
    const pose = frameShot(ctx, { kind: "element", elementId: sofa.id })!;
    const at = (sofa as { position: { x: number; y: number } }).position;
    expect(pose.roomId).toBe("gf_room_living");
    const toward = { x: at.x - plan(pose).x, y: at.y - plan(pose).y };
    const length = Math.hypot(toward.x, toward.y);
    const f = forwardXZ(pose.yaw);
    expect((toward.x * f.x + toward.y * f.z) / length).toBeGreaterThan(0.95);
    expect(length).toBeGreaterThan(1200);
  });

  it("frames a window from the room it lights", () => {
    const window = Object.values(model.elements).find((el) => el.kind === "window")!;
    const pose = frameShot(ctx, { kind: "element", elementId: window.id })!;
    expect(pose.levelId).toBe(window.levelId);
    expect(world.rooms.some((item) => item.levelId === window.levelId && pointInPolygon(plan(pose), item.polygon))).toBe(true);
  });

  it("stands in the yard for the outside, facing the house, on the asked side", () => {
    const front = frameShot(ctx, { kind: "outside" })!;
    const east = frameShot(ctx, { kind: "outside", angleDeg: 90 })!;
    for (const pose of [front, east]) {
      expect(pose.levelId).toBeNull();
      const inside = pose.x > bounds.minX && pose.x < bounds.maxX && pose.z > bounds.minZ && pose.z < bounds.maxZ;
      expect(inside).toBe(false);
      const f = forwardXZ(pose.yaw);
      const toCentre = { x: 6 - pose.x, z: 5 - pose.z };
      expect((f.x * toCentre.x + f.z * toCentre.z) / Math.hypot(toCentre.x, toCentre.z)).toBeGreaterThan(0.99);
    }
    expect(east.x).toBeGreaterThan(bounds.maxX);
  });

  it("keeps the camera off the far side of a hedge, but lets it back onto the street at the front", () => {
    // The sample house has no lot: the scenery's yard runs 8 m out, hedged on the sides and back, open to the street.
    const back = frameShot(ctx, { kind: "outside", angleDeg: 0 })!;
    expect(back.z).toBeGreaterThan(bounds.minZ - 8);
    const front = frameShot(ctx, { kind: "outside", angleDeg: 180 })!;
    expect(front.z).toBeGreaterThan(bounds.maxZ + 8);
  });

  /** A tree's crown as a column: plan centre and radius (metres), from `low` to `high` above the ground. */
  const crown = (x: number, z: number, radius: number, low: number, high: number) =>
    (from: { x: number; y: number; z: number }, to: { x: number; y: number; z: number }) => {
      for (let i = 1; i < 60; i += 1) {
        const t = i / 60;
        const p = { x: from.x + (to.x - from.x) * t, y: from.y + (to.y - from.y) * t, z: from.z + (to.z - from.z) * t };
        if (Math.hypot(p.x - x, p.z - z) < radius && p.y > low && p.y < high) return false;
      }
      return true;
    };
  const seesHouse = (pose: ShotPose, clear: ReturnType<typeof crown>) =>
    [0.4, 0.75].every((rise) => clear(pose, { x: 6, y: bounds.maxY * rise, z: 5 }));

  it("steps around a tree standing between the street and the house", () => {
    const open = frameShot(ctx, { kind: "outside" })!;
    // Halfway between where the camera would stand and the front of the house.
    const tree = crown((open.x + 6) / 2, (open.z + bounds.maxZ) / 2, 2.2, 0, 9);
    expect(seesHouse(open, tree)).toBe(false);
    const pose = frameShot({ ...ctx, sightClear: tree }, { kind: "outside" })!;
    expect(seesHouse(pose, tree)).toBe(true);
  });

  it("notices a crown that hides only the upper storey", () => {
    const open = frameShot(ctx, { kind: "outside" })!;
    const tree = crown((open.x + 6) / 2, (open.z + bounds.maxZ) / 2, 2.6, 2.9, 10);
    expect(seesHouse(open, tree)).toBe(false);
    const pose = frameShot({ ...ctx, sightClear: tree }, { kind: "outside" })!;
    expect(seesHouse(pose, tree)).toBe(true);
  });

  it("looks down on the whole house from the air", () => {
    const pose = frameShot(ctx, { kind: "overview" })!;
    expect(pose.y).toBeGreaterThan(bounds.maxY);
    expect(pose.pitch).toBeLessThan(-0.3);
  });

  it("returns nothing for what is not in the house", () => {
    expect(frameShot(ctx, { kind: "room", roomId: "nowhere" })).toBeNull();
    expect(frameShot(ctx, { kind: "element", elementId: "nowhere" })).toBeNull();
    expect(frameShot(ctx, { kind: "view" })).toBeNull();
  });
});
