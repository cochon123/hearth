import { afterEach, describe, expect, it } from "vitest";
import { MeshStandardMaterial, Vector3 } from "three";
import { createEmptyHouse } from "@/core/samples/empty";
import type { DoorElement, WallElement } from "@/core/model/elements";
import { createFinishResolver } from "@/systems/finishes/resolve";
import type { ExploreHit, ExploreLight } from "../contracts";
import { buildOpenings } from "../build/openings";
import { Pieces } from "../build/mesh";
import { assemblePieces, disposeBatch } from "./assemble";
import { SceneAssembly } from "./scene-assembly";
import { ExploreInteractions } from "./interactions";
import { LOOK } from "./look";
import { canStandAt, slideBody } from "./controls/collision";
import { buildProps } from "../props/fixtures";
import { furnishingFixture } from "../props/fixtures";
import { compiledFor, walkWorldOf, wallsAroundRooms } from "../build/compiled-sync";

const cleanups: (() => void)[] = [];
/** Nothing in a visit shuts a door again; the leaf's way back is still covered. */
const shut = (interactions: ExploreInteractions) => { interactions.doors.set("door", false); interactions.revision += 1; };
afterEach(() => { cleanups.splice(0).forEach(clean => clean()); });
function fixture(type: DoorElement["doorType"] = "single", angle = 0) {
  const model = createEmptyHouse();
  model.levels = [{ id: "ground", name: "Ground", elevationMm: 0, heightMm: 3000, order: 0 }];
  const wall: WallElement = { id: "wall", kind: "wall", systemId: "architecture", levelId: "ground", a: { x: -2000 * Math.cos(angle), y: -2000 * Math.sin(angle) }, b: { x: 2000 * Math.cos(angle), y: 2000 * Math.sin(angle) }, thicknessMm: 200, heightMm: 2700, isLoadBearing: false, wallRole: "internal" };
  const door: DoorElement = { id: "door", kind: "door", systemId: "architecture", levelId: "ground", wallId: wall.id, offsetMm: 1200, widthMm: 1600, heightMm: 2100, doorType: type, swing: "left" };
  model.elements = { wall, door };
  const pieces = new Pieces();
  buildOpenings({ model, level: model.levels[0]!, finishes: createFinishResolver(model), quality: "smooth", compiled: compiledFor(model) }, pieces);
  const batches = assemblePieces(pieces.toPieces());
  const material = new MeshStandardMaterial();
  const interactions = new ExploreInteractions();
  const assembly = new SceneAssembly(batches, { get: () => material, prepare: async () => {}, dispose: () => {} }, "smooth", interactions);
  cleanups.push(() => { assembly.dispose(); batches.forEach(disposeBatch); material.dispose(); });
  const hit: ExploreHit = { elementId: "door", layer: "opening", point: [0, 1, 0], normal: [0, 0, -1], distanceM: 2 };
  return { model, assembly, interactions, hit, material, batches };
}

describe("trying the house", () => {
  it.each(["single", "double", "sliding"] as const)("starts %s doors closed, blocks the opening, then moves geometry and collision together", type => {
    const { model, assembly, interactions, hit } = fixture(type);
    const original = JSON.stringify(model);
    const world = walkWorldOf(model).colliders;
    world.walls.push(...assembly.doorColliders);
    const walk = () => slideBody({ x: .4, z: -1 }, { x: 0, z: 2 }, world, { levelId: "ground", outdoors: false, bodyRadius: LOOK.walk.radius });
    expect(walk().z).toBeLessThan(0);
    // A door opens by walking through it, never by a key.
    expect(interactions.action(model, [], hit, 1)).toBeNull();
    const leaf = assembly.pickMeshes.find(mesh => assembly.batchesByMesh.get(mesh)?.motion?.id !== "door:fixed" && assembly.batchesByMesh.get(mesh)?.motion)!;
    const before = leaf.matrixWorld.clone();
    interactions.openDoor("door");
    assembly.tick(.2);
    expect(leaf.matrixWorld.equals(before)).toBe(false);
    assembly.tick(1);
    expect(walk().z).toBeCloseTo(1);
    expect(interactions.action(model, [], hit, 1)).toBeNull();
    shut(interactions);
    assembly.tick(1);
    expect(leaf.matrixWorld.equals(before)).toBe(true);
    expect(walk().z).toBeLessThan(0);
    expect(JSON.stringify(model)).toBe(original);
  });

  it.each(["single", "double", "sliding"] as const)("lets the walker through a %s door immediately, throughout opening, and once open", type => {
    const { model, assembly, interactions } = fixture(type);
    const world = walkWorldOf(model).colliders;
    world.walls.push(...assembly.doorColliders);
    const options = { levelId: "ground", outdoors: false, bodyRadius: LOOK.walk.radius };
    const cross = () => slideBody({ x: .4, z: -.5 }, { x: 0, z: 1 }, world, options);
    expect(cross().z).toBeLessThan(0);
    interactions.openDoor("door");
    // Intent takes effect before animation advances, including landing checks.
    expect(cross().z).toBeCloseTo(.5);
    expect(canStandAt({ x: .4, z: 0 }, world, options)).toBe(true);
    assembly.tick(.01); expect(cross().z).toBeCloseTo(.5);
    assembly.tick(.15); expect(cross().z).toBeCloseTo(.5);
    assembly.tick(1); expect(cross().z).toBeCloseTo(.5);
    if (type === "sliding") expect(slideBody({ x: -.4, z: -.5 }, { x: 0, z: 1 }, world, options).z).toBeLessThan(0);
    else expect(slideBody({ x: -.4, z: -.5 }, { x: 0, z: 1 }, world, options).z).toBeCloseTo(.5);
    shut(interactions);
    // A closing leaf stays passable until it is fully shut.
    expect(cross().z).toBeCloseTo(.5);
    assembly.tick(1);
    expect(cross().z).toBeLessThan(0);
    expect(canStandAt({ x: .4, z: 0 }, world, options)).toBe(false);
  });

  it("rotates around the correct world hinge on angled walls and supports reduced motion", () => {
    const { assembly, interactions } = fixture("single", .7);
    const moving = assembly.pickMeshes.find(mesh => assembly.batchesByMesh.get(mesh)?.motion)!;
    const motion = assembly.batchesByMesh.get(moving)!.motion!;
    interactions.openDoor("door");
    assembly.tick(0, true);
    const pivot = new Vector3(...motion.pivot).applyMatrix4(moving.matrixWorld);
    expect(pivot.distanceTo(new Vector3(...motion.pivot))).toBeLessThan(1e-6);
    expect(moving.parent!.rotation.y).toBeCloseTo(motion.yaw);
    expect(assembly.tick(0, true)).toBe(false);
  });

  it.each(["single", "double", "sliding"] as const)("opens a shut %s door a few steps before the walker reaches it, and only on the way through", type => {
    const { model, assembly, interactions } = fixture(type);
    const world = walkWorldOf(model).colliders;
    world.walls.push(...assembly.doorColliders);
    const options = { levelId: "ground", outdoors: false, bodyRadius: LOOK.walk.radius };
    const cross = () => slideBody({ x: .4, z: -.5 }, { x: 0, z: 1 }, world, options);
    // Most of a metre short of the leaf, well before touching it.
    const body = { x: .4, z: -.85, levelId: "ground" };
    // Stepping away, standing far off, walking along the wall past it or
    // glancing at it, or heading for the wall beside it leaves it shut.
    expect(assembly.pushDoors(body, 0, -1)).toBe(false);
    expect(assembly.pushDoors({ ...body, z: -2 }, 0, 1)).toBe(false);
    expect(assembly.pushDoors({ ...body, z: -.4 }, 1, 0)).toBe(false);
    expect(assembly.pushDoors({ ...body, z: -.4 }, 1, .25)).toBe(false);
    expect(assembly.pushDoors({ ...body, x: 1.6 }, 0, 1)).toBe(false);
    expect(cross().z).toBeLessThan(0);
    expect(interactions.doors.get("door")).toBeUndefined();
    expect(assembly.pushDoors(body, 0, 1)).toBe(true);
    expect(cross().z).toBeCloseTo(.5);
    expect(interactions.doors.get("door")).toBe(true);
    // A door already giving way is not pushed again.
    expect(assembly.pushDoors(body, 0, 1)).toBe(false);
  });

  it("checks the whole movement for doors while keeping the approach and doorway rules", () => {
    const { assembly, interactions } = fixture();
    const body = { x: .4, z: -2, levelId: "ground" };
    expect(assembly.pushDoors(body, 0, -1, 3)).toBe(false);
    expect(assembly.pushDoors(body, 1, .25, 10)).toBe(false);
    expect(assembly.pushDoors({ ...body, x: 1.6 }, 0, 1, 3)).toBe(false);
    expect(assembly.pushDoors({ ...body, levelId: "upper" }, 0, 1, 3)).toBe(false);
    expect(interactions.doors.get("door")).toBeUndefined();
    expect(assembly.pushDoors(body, 0, 1, 3)).toBe(true);
    expect(interactions.doors.get("door")).toBe(true);
  });

  it("opens a shut door from either side, at a slant", () => {
    for (const z of [-.7, .7]) {
      const { assembly, interactions } = fixture();
      expect(assembly.pushDoors({ x: -.2, z, levelId: "ground" }, .5, -Math.sign(z))).toBe(true);
      expect(interactions.doors.get("door")).toBe(true);
    }
  });

  it("swings a door without asking for the rooms' light to be captured again", () => {
    const { assembly, interactions } = fixture();
    expect(assembly.pushDoors({ x: -.2, z: -.7, levelId: "ground" }, .5, 1)).toBe(true);
    expect(interactions.revision).toBe(0);
    // The swing needs frames, but the walls are not fading.
    expect(assembly.tick(.1)).toBe(true);
    expect(assembly.xrayFading).toBe(false);
  });

  it("keeps a closing door from moving through a person and resumes when they leave", () => {
    const { assembly, interactions } = fixture();
    interactions.openDoor("door"); assembly.tick(1);
    const leaf = assembly.pickMeshes.find(mesh => assembly.batchesByMesh.get(mesh)?.motion)!;
    const before = leaf.matrixWorld.clone();
    shut(interactions);
    assembly.tick(1, false, { x: 0, z: 0, levelId: "ground" });
    expect(leaf.matrixWorld.equals(before)).toBe(true);
    assembly.tick(1, false, { x: 0, z: -2, levelId: "ground" });
    expect(leaf.parent!.rotation.y).toBeCloseTo(0);
  });

  it("does not give a plain passage a leaf collider", () => {
    const { assembly } = fixture("opening");
    expect(assembly.doorColliders).toHaveLength(0);
  });

  it("isolates bulb materials so toggling one lamp does not extinguish its neighbour", () => {
    const { model, interactions, hit, material } = fixture();
    model.elements.room = {
      id: "room", kind: "room", systemId: "architecture", levelId: "ground", roomType: "other",
      polygon: [{ x: -2000, y: 0 }, { x: 2000, y: 0 }, { x: 2000, y: 4000 }, { x: -2000, y: 4000 }],
    };
    model.elements.a = { ...furnishingFixture("table-lamp"), id: "a", levelId: "ground", position: { x: 0, y: 1500 } };
    model.elements.b = { ...furnishingFixture("table-lamp"), id: "b", levelId: "ground", position: { x: 1200, y: 1500 } };
    const enclosed = wallsAroundRooms(model, { centred: true });
    const built = buildProps({ model: enclosed, level: enclosed.levels[0]!, finishes: createFinishResolver(enclosed), quality: "smooth" });
    const batches = assemblePieces(built.pieces);
    const assembly = new SceneAssembly(batches, { get: () => material, prepare: async () => {}, dispose: () => {} }, "smooth", interactions);
    cleanups.push(() => { assembly.dispose(); batches.forEach(disposeBatch); });
    const action = interactions.action(model, built.lights, { ...hit, elementId: "a" }, 1)!;
    expect(action.label).toBe("Turn off");
    expect(interactions.action(model, built.lights, { ...hit, elementId: "a", distanceM: 3.1 }, 1)).toBeNull();
    interactions.activate(action, 1); assembly.setLampGlow(1);
    const glow = (id: string) => assembly.pickMeshes.find(mesh => {
      const batch = assembly.batchesByMesh.get(mesh)!;
      return batch.materialKey.look === "emissive-warm" && batch.ranges[0]?.elementId === id;
    })!.material as MeshStandardMaterial;
    expect(glow("a").emissiveIntensity).toBe(0);
    expect(glow("b").emissiveIntensity).toBeGreaterThan(0);
    interactions.activate(interactions.action(model, built.lights, { ...hit, elementId: "a" }, .05)!, .05);
    expect(interactions.lightStrength("a", .05)).toBe(1);
    expect(interactions.lightStrength("b", .05)).toBe(.05);
  });

  it("uses explicit switch controls, reads legacy links, and never guesses or switches daylight", () => {
    const { model, interactions, hit } = fixture();
    const base = { kind: "electrical.device" as const, systemId: "electrical" as const, levelId: "ground", position: { x: 0, y: 0 }, mountHeightMm: 1200, wattsOrVa: 10 };
    model.elements.switch = { ...base, id: "switch", deviceType: "switch" };
    model.elements.a = { ...base, id: "a", deviceType: "ceiling-light", controlledByIds: ["switch"] };
    model.elements.b = { ...base, id: "b", deviceType: "ceiling-light" };
    model.elements.room = { id: "room", kind: "room", systemId: "architecture", levelId: "ground", roomType: "living", polygon: [{ x: -2000, y: -2000 }, { x: 2000, y: -2000 }, { x: 2000, y: 2000 }, { x: -2000, y: 2000 }] };
    model.elements.window = { id: "window", kind: "window", systemId: "architecture", levelId: "ground", wallId: "wall", offsetMm: 0, widthMm: 1000, heightMm: 1000, sillHeightMm: 900 };
    const lights: ExploreLight[] = ["a", "b", "window"].map(elementId => ({ elementId, levelId: "ground", roomId: "room", kind: "point", position: [0, 2, 0], color: "white", intensity: 1, distance: 6 }));
    const switchHit = { ...hit, elementId: "switch" };
    const configured = interactions.action(model, lights, switchHit, 1)!;
    expect(configured.ids).toEqual(["a"]);
    interactions.activate(configured, 1);
    expect(interactions.lightStrength("a", 1)).toBe(0);
    expect(interactions.lightStrength("b", 1)).toBe(1);
    model.elements.a = { ...model.elements.a, controlledByIds: [] };
    expect(interactions.action(model, lights, switchHit, 1)).toBeNull();
    model.elements.switch = { ...model.elements.switch, controlledByIds: ["b"] } as typeof model.elements.switch;
    expect(interactions.action(model, lights, switchHit, 1)?.ids).toEqual(["b"]);
    model.elements.switch = { ...model.elements.switch, controlledByIds: [] } as typeof model.elements.switch;
    expect(interactions.action(model, lights, switchHit, 1)).toBeNull();
    expect(interactions.action(model, lights, { ...hit, elementId: "window" }, 1)).toBeNull();
  });
});
