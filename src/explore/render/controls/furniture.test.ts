import { describe, expect, it } from "vitest";
import { createEmptyHouse } from "@/core/samples/empty";
import type { RoomElement } from "@/core/model/elements";
import type { HouseModel } from "@/core/model/types";
import { furnishingFixture, plumbingFixture } from "../../props/fixtures";
import { canStandAt, overlapsBlocker, slideBody } from "./collision";
import { FurnitureNavigation } from "./furniture";
import { findWalkLanding } from "./landing";
import { LOOK } from "../look";
import type { WalkerPose } from "./step";
import { walkWorldOf, wallsAroundRooms } from "../../build/compiled-sync";

/** The walkable world of a fixture house, with walls round its rooms as the compiler wants them. */
const walk = (model: HouseModel, hidden?: ReadonlySet<string>) => walkWorldOf(wallsAroundRooms(model), hidden);
const options = { levelId: "ground", outdoors: false, bodyRadius: LOOK.walk.radius };
const pose = (x = 0, z = 0, eyeY: number = LOOK.walk.eye): WalkerPose => ({ x, z, eyeY, feetY: eyeY - LOOK.walk.eye, yaw: 0, pitch: 0, vx: 0, vz: 0, levelId: "ground", roomId: "room" });

function house() {
  const model = createEmptyHouse();
  model.levels = [{ id: "ground", name: "Ground", elevationMm: 0, heightMm: 3000, order: 0 }];
  const room: RoomElement = { id: "room", kind: "room", systemId: "architecture", levelId: "ground", roomType: "living", polygon: [{ x: -4000, y: -4000 }, { x: 4000, y: -4000 }, { x: 4000, y: 4000 }, { x: -4000, y: 4000 }] };
  model.elements.room = room;
  const table = { ...furnishingFixture("coffee-table"), id: "table", levelId: "ground", widthMm: 2000, depthMm: 2000, heightMm: 600 };
  model.elements.table = table;
  return { model, table, room };
}

describe("furniture visibility and movement", () => {
  it("removes hidden furniture from movement and destinations, while keeping fixtures and walls solid", () => {
    const { model } = house();
    model.elements.sink = { ...plumbingFixture("lavatory"), id: "sink", levelId: "ground", position: { x: 3000, y: 0 } };
    model.elements.wall = { id: "wall", kind: "wall", systemId: "architecture", levelId: "ground", a: { x: -4000, y: 3000 }, b: { x: 4000, y: 3000 }, thicknessMm: 200, heightMm: 2700, isLoadBearing: false, wallRole: "partition" };
    const source = walk(model);
    const furniture = new FurnitureNavigation();
    const world = furniture.world(source, false);
    expect(slideBody({ x: 0, z: -2 }, { x: 0, z: 4 }, world.colliders, options).z).toBeCloseTo(2);
    expect(findWalkLanding({ x: 0, z: 0 }, world, "ground")).toEqual({ x: 0, z: 0 });
    expect(canStandAt({ x: 3, z: 0 }, world.colliders, options)).toBe(false);
    expect(slideBody({ x: 0, z: 2 }, { x: 0, z: 2 }, world.colliders, options).z).toBeLessThan(3);
    expect(canStandAt({ x: 0, z: 0 }, source.colliders, options)).toBe(false);
  });

  it.each([0, 45, 90])("lets the body leave restored furniture without a jump, then blocks re-entry (rotation %s)", rotation => {
    const { model, table } = house(); table.rotation = rotation;
    const source = walk(model);
    const furniture = new FurnitureNavigation();
    expect(furniture.restore(source, pose())).toBeNull();
    const world = furniture.world(source, true);
    expect(slideBody(pose(), { x: 0, z: 0 }, world.colliders, options)).toEqual({ x: 0, z: 0 });
    const outside = slideBody(pose(), { x: 0, z: 2.5 }, world.colliders, options);
    expect(outside.x).toBeCloseTo(0);
    expect(outside.z).toBeCloseTo(2.5);
    expect(world.colliders.passThroughFurniture?.size).toBe(0);
    const back = slideBody(outside, { x: 0, z: -4 }, world.colliders, options);
    expect(overlapsBlocker(back, source.colliders.blockers[0]!, LOOK.walk.radius - 0.00001)).toBe(false);
    expect(Math.hypot(back.x, back.z + 1.5)).toBeGreaterThan(0.5);
  });

  it("allows a partially overlapping body to leave and keeps other pieces solid", () => {
    const { model, table } = house();
    model.elements.other = { ...table, id: "other", position: { x: 3000, y: 0 } };
    const source = walk(model), furniture = new FurnitureNavigation();
    const start = pose(1.1);
    expect(furniture.restore(source, start)).toBeNull();
    const world = furniture.world(source, true);
    const outside = slideBody(start, { x: 3, z: 0 }, world.colliders, options);
    expect(outside.x).toBeGreaterThan(1.1);
    expect(outside.x).toBeLessThanOrEqual(2 - LOOK.walk.radius);
    expect(slideBody(outside, { x: -3, z: 0 }, world.colliders, options).x).toBeGreaterThanOrEqual(1 + LOOK.walk.radius);
  });

  it("expires each overlapping piece separately and does not consume allowances while finding a destination", () => {
    const { model, table } = house();
    model.elements.other = { ...table, id: "other", position: { x: 1000, y: 0 } };
    const source = walk(model), furniture = new FurnitureNavigation();
    furniture.restore(source, pose(0.5));
    const world = furniture.world(source, true);
    findWalkLanding({ x: 2, z: 0 }, world, "ground");
    expect(world.colliders.passThroughFurniture?.size).toBe(2);
    const between = slideBody(pose(0.5), { x: 1, z: 0 }, world.colliders, options);
    expect(world.colliders.passThroughFurniture).toEqual(new Set(["other"]));
    expect(slideBody(between, { x: -1, z: 0 }, world.colliders, options).x).toBeGreaterThanOrEqual(1 + LOOK.walk.radius);
  });

  it.each(["ground", "upper"])("teleports an enclosed camera clear of tall rotated furniture on %s, without crossing a room wall", levelId => {
    const { model, table, room } = house();
    if (levelId === "upper") model.levels.push({ id: "upper", name: "Upper", elevationMm: 3000, heightMm: 3000, order: 1 });
    room.levelId = levelId;
    table.levelId = levelId; table.heightMm = 2200; table.rotation = 45;
    model.elements.wall = { id: "wall", kind: "wall", systemId: "architecture", levelId, a: { x: -4000, y: -1600 }, b: { x: 4000, y: -1600 }, thicknessMm: 200, heightMm: 2700, isLoadBearing: false, wallRole: "partition" };
    room.polygon = [{ x: -4000, y: -1500 }, { x: 4000, y: -1500 }, { x: 4000, y: 4000 }, { x: -4000, y: 4000 }];
    const source = walk(model), furniture = new FurnitureNavigation();
    const start = { ...pose(0, 0, levelId === "upper" ? 4.65 : 1.65), levelId };
    const landing = furniture.restore(source, start);
    expect(landing).not.toBeNull();
    expect(canStandAt(landing!, source.colliders, { ...options, levelId })).toBe(true);
    expect(landing!.z).toBeGreaterThan(-1.5 + LOOK.walk.radius);
    expect(furniture.world(source, true).colliders.passThroughFurniture?.size).toBe(0);
  });

  it("also clears a flying camera inside suspended furniture that does not block walking", () => {
    const { model, table } = house(); table.elevationMm = 1800; table.heightMm = 1200;
    const source = walk(model), furniture = new FurnitureNavigation();
    expect(source.colliders.blockers.filter((b) => "furnitureId" in b)).toHaveLength(0);
    const landing = furniture.restore(source, { ...pose(0, 0, 2.4), levelId: null });
    expect(landing).not.toBeNull();
    expect(overlapsBlocker(landing!, source.furniture[0]!, 0.06)).toBe(false);
  });

  it("never restores individually hidden pieces and clears old allowances on repeated toggles", () => {
    const { model } = house();
    const furniture = new FurnitureNavigation();
    const source = walk(model);
    furniture.restore(source, pose());
    furniture.hide();
    expect(furniture.world(source, false).colliders.passThroughFurniture?.size).toBe(0);
    const hidden = walk(model, new Set(["table"]));
    expect(hidden.furniture).toHaveLength(0);
    expect(furniture.restore(hidden, pose())).toBeNull();
    expect(furniture.world(hidden, true).colliders.passThroughFurniture?.size).toBe(0);
  });
});
