import { readDressingPick } from "@hearth/look/props/dressing-selection";
import { basementWindowWells, buildGroundTriangles, buildSite, buildVisitProps, readVisit, sampleGroundHeight } from "@hearth/scene";
import { afterEach, describe, expect, it } from "vitest";
import { Mesh, MeshBasicMaterial, Raycaster, Vector3 } from "three";
import { createEmptyHouse } from "@/core/samples/empty";
import { buildSampleHouse } from "@/systems/sample";
import { createFinishResolver } from "@/systems/finishes/resolve";
import type { HouseModel } from "@/core/model/types";
import type { LandscapePiece } from "@hearth/look";
import type { ExplorePiece } from "../contracts";
import { buildArchitecture } from "./architecture";
import { frontEntranceDoor, siteGrade } from "./entrance";
import { sampleWalkHeight } from "../render/controls/height";
import { resolveNavTarget } from "../render/controls/targets";
import { stepWalker, type WalkerPose } from "../render/controls/step";
import { canStandAt } from "../render/controls/collision";
import { LOOK } from "../render/look";
import { detectExploreChanges, hiddenSiteChanged } from "../render/changes";
import { compiledFor, walkWorldOf } from "./compiled-sync";

const allocated: (ExplorePiece | LandscapePiece)[] = [];
afterEach(() => { allocated.splice(0).forEach(p => p.geometry.dispose()); });

function fixture(): HouseModel {
  const model = createEmptyHouse();
  model.levels = [{ id: "main", name: "Main", elevationMm: 0, heightMm: 2700, order: 0 }, { id: "basement", name: "Basement", elevationMm: -2700, heightMm: 2700, order: -1 }];
  model.settings = { site: { foundation: "basement" } };
  const polygon = [{ x: 0, y: 0 }, { x: 4000, y: 0 }, { x: 4000, y: 4000 }, { x: 0, y: 4000 }];
  for (const level of model.levels) {
    model.elements[`${level.id}-room`] = { id: `${level.id}-room`, kind: "room", systemId: "architecture", levelId: level.id, roomType: level.id === "main" ? "lobby" : "living", polygon };
    for (let i = 0; i < 4; i++) {
      const id = `${level.id}-${i}`;
      model.elements[id] = { id, kind: "wall", systemId: "architecture", levelId: level.id, a: polygon[i]!, b: polygon[(i + 1) % 4]!, thicknessMm: 300, heightMm: 2700, wallRole: "external", isLoadBearing: true };
    }
  }
  model.elements.entry = { id: "entry", kind: "door", systemId: "architecture", levelId: "main", wallId: "main-2", offsetMm: 1500, widthMm: 1000, heightMm: 2100, doorType: "single", swing: "left" };
  model.elements.exit = { id: "exit", kind: "door", systemId: "architecture", levelId: "basement", wallId: "basement-0", offsetMm: 1500, widthMm: 1000, heightMm: 2100, doorType: "single", swing: "left" };
  model.elements.window = { id: "window", kind: "window", systemId: "architecture", levelId: "basement", wallId: "basement-3", offsetMm: 1500, widthMm: 1000, heightMm: 1200, sillHeightMm: 700 };
  return model;
}

function site(model: HouseModel): LandscapePiece[] {
  const pieces = buildSite(readVisit(compiledFor(model)), { quality: "smooth" });
  allocated.push(...pieces); return pieces;
}

function walk(model: HouseModel) {
  const world = walkWorldOf(model);
  world.groundTriangles = buildGroundTriangles(site(model));
  return world;
}

function terrainHeight(pieces: LandscapePiece[], x: number, z: number): number {
  const ground = pieces.find(p => p.elementId === "site:ground")!;
  return sampleGroundHeight(x, z, ground.geometry.getAttribute("position").array as Float32Array, -Infinity);
}

describe("below-grade walkthrough", () => {
  function dividedFloor(levelId: "basement" | "main") {
    const model = fixture();
    const room = model.elements[`${levelId}-room`];
    if (room.kind !== "room") throw new Error("Missing room");
    model.elements[room.id] = { ...room, polygon: [{ x: 0, y: 0 }, { x: 1850, y: 0 }, { x: 1850, y: 4000 }, { x: 0, y: 4000 }] };
    model.elements.other = { ...room, id: "other", polygon: [{ x: 2150, y: 0 }, { x: 4000, y: 0 }, { x: 4000, y: 4000 }, { x: 2150, y: 4000 }] };
    model.elements.partition = { id: "partition", kind: "wall", systemId: "architecture", levelId, a: { x: 2000, y: 0 }, b: { x: 2000, y: 4000 }, thicknessMm: 300, heightMm: 2700, wallRole: "internal", isLoadBearing: false };
    model.elements.threshold = { id: "threshold", kind: "door", systemId: "architecture", levelId, wallId: "partition", offsetMm: 1500, widthMm: 1000, heightMm: 2100, doorType: "single", swing: "left" };
    return model;
  }

  it.each(["basement", "main"] as const)("supports the %s doorway between room outlines without changing height or storey", (levelId) => {
    const model = dividedFloor(levelId), world = walkWorldOf(model);
    const feetY = model.levels.find(level => level.id === levelId)!.elevationMm / 1000;
    const pose: WalkerPose = { x: 2, z: 2, feetY, eyeY: feetY + LOOK.walk.eye, yaw: -Math.PI / 2, pitch: 0, vx: 0, vz: 0, levelId, roomId: null };
    for (let i = 0; i < 120; i++) {
      stepWalker(pose, { forward: 0, strafe: 0, up: 0, run: false }, 1 / 60, world, "walk", pose);
      expect(pose.levelId).toBe(levelId);
      expect(pose.feetY).toBeCloseTo(feetY, 5);
    }
    for (let i = 0; i < 40; i++) {
      stepWalker(pose, { forward: 1, strafe: 0, up: 0, run: false }, 1 / 60, world, "walk", pose);
      expect(pose.levelId).toBe(levelId);
      expect(pose.feetY).toBeCloseTo(feetY, 5);
    }
    expect(pose.x).toBeGreaterThan(2.8);
    expect(pose.roomId).toBe("other");
  });

  it("cannot step through a buried basement exit onto the yard above", () => {
    const world = walkWorldOf(fixture());
    const pose: WalkerPose = { x: 2, z: .3, feetY: -2.7, eyeY: -2.7 + LOOK.walk.eye, yaw: 0, pitch: 0, vx: 0, vz: 0, levelId: "basement", roomId: "basement-room" };
    for (let i = 0; i < 120; i++) stepWalker(pose, { forward: 1, strafe: 0, up: 0, run: false }, 1 / 60, world, "walk", pose);
    expect(pose.feetY).toBeCloseTo(-2.7, 5);
    expect(pose.levelId).toBe("basement");
    expect(pose.z).toBeGreaterThan(-.2);
    expect(pose.z).toBeLessThan(.3);
  });

  it("puts the yard below the main entry, retaining basement room elevations", () => {
    const model = fixture(), world = walkWorldOf(model);
    expect(siteGrade(model).y).toBe(-.2);
    expect(frontEntranceDoor(model)?.id).toBe("entry");
    expect(world.groundY).toBe(-.2);
    expect(world.groundLevelId).toBe("main");
    expect(world.colliders.groundLevelId).toBe("main");
    const height = sampleWalkHeight({ xMm: 2000, yMm: 2000, feetMm: -2700, ...world });
    expect(height).toMatchObject({ feetY: -2.7, levelId: "basement", roomId: "basement-room" });
  });

  it("keeps the nonnegative entry grade above a basement exit in a three-storey house", () => {
    const model = fixture();
    model.levels.push({ id: "lower", name: "Lower basement", elevationMm: -5400, heightMm: 2700, order: -2 });
    expect(walkWorldOf(model)).toMatchObject({ groundY: -.2, groundLevelId: "main" });
  });

  it("preserves slab-house grade and terrain even if a foundation is selected", () => {
    const model = buildSampleHouse("2026-10-06T00:00:00Z");
    const original = site(model), configured = site({ ...model, settings: { ...model.settings, site: { ...model.settings?.site, foundation: "basement" } } });
    expect(siteGrade(model).y).toBe(-.3);
    expect(walkWorldOf(model).groundY).toBe(-.3);
    expect(original.map(p => Array.from(p.geometry.getAttribute("position").array))).toEqual(configured.map(p => Array.from(p.geometry.getAttribute("position").array)));
    expect(terrainHeight(original, 6, 4)).toBeCloseTo(-.3);
  });

  it("uses the basement foundation when the whole house has a shifted datum", () => {
    const model = fixture();
    model.levels.forEach(level => { level.elevationMm -= 500; });
    expect(siteGrade(model)).toMatchObject({ y: -.7, basement: true, level: { id: "main" } });
    expect(frontEntranceDoor(model)?.id).toBe("entry");
  });

  it("rebuilds the yard when a well is edited, hidden, or the entry height changes", () => {
    const model = fixture(), window = model.elements.window;
    const moved = { ...model, elements: { ...model.elements, window: { ...window, offsetMm: 2000 } } };
    expect(detectExploreChanges(model, moved)).toMatchObject({ site: true });
    expect(hiddenSiteChanged(model, new Set(), new Set(["window"]))).toBe(true);
    const raised = { ...model, levels: model.levels.map(level => level.id === "main" ? { ...level, elevationMm: 500 } : level) };
    expect(detectExploreChanges(model, raised)).toEqual({ levels: null, site: true });
  });

  it("excavates rooms and wells without removing the surrounding lawn", () => {
    const model = fixture(), pieces = site(model), well = basementWindowWells(readVisit(compiledFor(model)))[0]!;
    expect(terrainHeight(pieces, 2, 2)).toBe(-Infinity);
    expect(terrainHeight(pieces, -.7, 2)).toBe(-Infinity);
    expect(terrainHeight(pieces, -2, 2)).toBeCloseTo(-.2);
    expect(terrainHeight(pieces, 2, 5.9)).toBeCloseTo(-.2);
    expect(well.bottomY).toBeCloseTo(-2.15);
    const hidden = buildSite(readVisit(compiledFor(model)), {
      quality: "smooth", hiddenIds: new Set(["window"]),
    });
    expect(hidden.some(p => p.elementId === "site:well-window")).toBe(false);
    expect(terrainHeight(hidden, -.7, 2)).toBeCloseTo(-.2);
    for (const piece of hidden) piece.geometry.dispose();
    const world = walkWorldOf(model);
    expect(canStandAt({ x: -.7, z: 2 }, world.colliders, { levelId: null, outdoors: true, bodyRadius: LOOK.walk.radius })).toBe(false);
    const high = model.elements.window;
    if (high.kind === "window") high.sillHeightMm = 2600;
    expect(basementWindowWells(readVisit(compiledFor(model)))).toEqual([]);
  });

  it("keeps the lawn in the outside corner of an L-shaped basement", () => {
    const model = fixture();
    const polygon = [{ x: 0, y: 0 }, { x: 4000, y: 0 }, { x: 4000, y: 1000 }, { x: 1000, y: 1000 }, { x: 1000, y: 4000 }, { x: 0, y: 4000 }];
    delete model.elements.window;
    for (const level of model.levels) {
      const room = model.elements[`${level.id}-room`]!;
      if (room.kind === "room") room.polygon = polygon;
      for (let i = 0; i < 6; i++) {
        const id = `${level.id}-${i}`;
        model.elements[id] = { id, kind: "wall", systemId: "architecture", levelId: level.id, a: polygon[i]!, b: polygon[(i + 1) % 6]!, thicknessMm: 300, heightMm: 2700, wallRole: "external", isLoadBearing: true };
      }
    }
    const pieces = site(model);
    expect(terrainHeight(pieces, .5, 3)).toBe(-Infinity);
    expect(terrainHeight(pieces, 3, 3)).toBeCloseTo(-.2);
  });

  it("lands at the entry approach and walks out over the stoop onto the new grade", () => {
    const model = fixture(), world = walk(model);
    const entrance = resolveNavTarget(model, world, { kind: "entrance" })!;
    expect(entrance.mode).toBe("walk");
    expect(entrance.levelId).toBeNull();
    expect(entrance.y - LOOK.walk.eye).toBeCloseTo(sampleGroundHeight(entrance.x, entrance.z, world.groundTriangles, world.groundY));
    expect(entrance.y - LOOK.walk.eye).toBeGreaterThan(-.21);
    let pose: WalkerPose = { x: 2, z: 3.6, yaw: Math.PI, pitch: 0, feetY: 0, eyeY: LOOK.walk.eye, vx: 0, vz: 0, roomId: "main-room", levelId: "main" };
    for (let i = 0; i < 160; i++) pose = stepWalker(pose, { forward: 1, strafe: 0, up: 0, run: false }, 1 / 60, world, "walk");
    expect(pose.z).toBeGreaterThan(6);
    expect(pose.levelId).toBeNull();
    expect(pose.feetY).toBeGreaterThan(-.21);
    expect(pose.feetY).toBeLessThan(.01);
    expect(pose.feetY).toBeCloseTo(sampleGroundHeight(pose.x, pose.z, world.groundTriangles, world.groundY), 1);
  });

  it.each(["main-2", "main-1"])("walks in and back out at %s over a wider basement", (wallId) => {
    const model = fixture();
    const entry = model.elements.entry!;
    if (entry.kind !== "door") throw new Error("Missing entry");
    // The basement projects past the outside face of the main-floor doors.
    const wider = ({ x, y }: { x: number; y: number }) => ({
      x: x === 4000 ? 4800 : x, y: y === 4000 ? 4800 : y,
    });
    for (const element of Object.values(model.elements)) {
      if (element.levelId !== "basement") continue;
      if (element.kind === "room") element.polygon = element.polygon.map(wider);
      if (element.kind === "wall") { element.a = wider(element.a); element.b = wider(element.b); }
    }
    model.elements.side = { ...entry, id: "side", wallId: "main-1" };
    const world = walk(model);
    const alongZ = wallId === "main-2";
    const at = (out: number) => alongZ ? { x: 2, z: 4 + out } : { x: 4 + out, z: 2 };
    const start = at(2);
    const feetY = sampleGroundHeight(start.x, start.z, world.groundTriangles, world.groundY);
    const pose: WalkerPose = { ...start, feetY, eyeY: feetY + LOOK.walk.eye, yaw: alongZ ? 0 : Math.PI / 2, pitch: 0, vx: 0, vz: 0, levelId: null, roomId: null };
    for (const forward of [1, -1]) {
      for (let i = 0; i < 100; i++) {
        stepWalker(pose, { forward, strafe: 0, up: 0, run: false }, 1 / 60, world, "walk", pose);
        expect(pose.levelId).not.toBe("basement");
        expect(pose.feetY).toBeGreaterThan(-.3);
      }
      expect(pose.levelId).toBe(forward === 1 ? "main" : null);
      expect(forward * (4 - (alongZ ? pose.z : pose.x))).toBeGreaterThan(.75);
    }
  });

  it("admits daylight through an entry bridge over a well while supporting the feet", () => {
    const model = fixture(), window = model.elements.window;
    if (window.kind === "window") window.wallId = "basement-2";
    const pieces = site(model);
    expect(pieces.some(p => p.elementId === "site:well-bridge-entry")).toBe(true);
    expect(terrainHeight(pieces, 2, 4.7)).toBe(-Infinity);
    const world = walk(model);
    for (let z = 4.2; z < 5.3; z += .012) expect(sampleGroundHeight(2.15, z, world.groundTriangles, world.groundY)).toBeCloseTo(-.004);
    expect(canStandAt({ x: 2, z: 4.7 }, world.colliders, { levelId: null, outdoors: true, bodyRadius: LOOK.walk.radius })).toBe(true);
  });

  it("rests the entrance mat on the stoop and both pots on the lawn", () => {
    const model = fixture();
    const groundTriangles = buildGroundTriangles(site(model));
    const { pieces } = buildVisitProps(compiledFor(model), "main", {
      finishes: createFinishResolver(model), quality: "smooth", groundTriangles,
    });
    allocated.push(...pieces);
    const entrance = pieces.filter(piece => readDressingPick(piece.elementId)?.roomId === null);
    const mat = entrance.filter(piece => piece.material.look === "carpet");
    const saucers = entrance.filter(piece => piece.surface === "accent");
    expect(mat).toHaveLength(1);
    expect(saucers).toHaveLength(2);
    for (const [piece, expected] of [...mat.map(p => [p, -.004] as const), ...saucers.map(p => [p, -.2] as const)]) {
      piece.geometry.computeBoundingBox();
      const box = piece.geometry.boundingBox!;
      const { x, z } = box.getCenter(new Vector3());
      expect(sampleGroundHeight(x, z, groundTriangles, -.2)).toBeCloseTo(expected, 4);
      expect(box.min.y).toBeCloseTo(expected, 4);
    }
  });

  it("leaves an open canopy underside instead of hanging attic walls over the entry", () => {
    const model = fixture();
    model.elements.canopy = { id: "canopy", kind: "roof", systemId: "architecture", levelId: "main", polygon: [{ x: 1100, y: 3900 }, { x: 2900, y: 3900 }, { x: 2900, y: 5500 }, { x: 1100, y: 5500 }], roofType: "shed", pitchDeg: 25 };
    const pieces = buildArchitecture({ model, level: model.levels[0]!, finishes: createFinishResolver(model), quality: "smooth", compiled: compiledFor(model) });
    allocated.push(...pieces);
    const material = new MeshBasicMaterial();
    const meshes = pieces.filter(p => p.elementId === "canopy").map(p => new Mesh(p.geometry, material));
    const ray = new Raycaster(new Vector3(0, 3.05, 5.3), new Vector3(1, 0, 0));
    expect(ray.intersectObjects(meshes).length).toBe(0);
    material.dispose();
  });
});
