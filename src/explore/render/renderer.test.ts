import { describe, expect, it, vi } from "vitest";
import { BoxGeometry, Mesh, MeshBasicMaterial, MeshLambertMaterial, MeshStandardMaterial, Raycaster, Texture, Vector3, WebGLRenderTarget } from "three";
import { Pass } from "postprocessing";
import { createEmptyHouse } from "@/core/samples/empty";
import type { HouseModel } from "@/core/model/types";
import type { WallElement, DoorElement, WindowElement, RoomElement } from "@/core/model/elements";
import type { ExplorePiece, ExploreStairFlight, XraySpec } from "../contracts";
import { assemblePieces, disposeBatch, extractTriangleRanges, lookupTriangle } from "./assemble";
import { acceleratedRaycast, buildBatchBvh } from "./bvh";
import { detectExploreChanges, hiddenLevelIds, hiddenSiteChanged } from "./changes";
import { slideBody } from "./controls/collision";
import { footprint } from "./controls/world";
import { sampleWalkHeight } from "./controls/height";
import { easeInOut, sampleGlide } from "./controls/glide";
import { resolveNavTarget } from "./controls/targets";
import { stepWalker, type WalkerPose } from "./controls/step";
import { assignLightPool } from "./lights";
import { nightAmount, sunFromTime } from "./sun";
import { buildGroundTriangles, sampleGroundHeight } from "@hearth/scene";
import { onlyFinishChanges, updateFinishBatches } from "./finishes";
import { createFinishResolver } from "@/systems/finishes/resolve";
import { CULLED_LAYER, liteMaterial, SceneAssembly } from "./scene-assembly";
import { readVisit } from "@hearth/scene";
import { compiledFor, walkWorldOf, wallsAroundRooms } from "../build/compiled-sync";
import { buildWindowLights } from "./window-light";
import { fitRoomLights } from "./room-light";
import { LOOK, dprCap } from "./look";
import { configureAmbientPass } from "./ao-lifecycle";
import { buildProps } from "../props/fixtures";
import { furnishingFixture } from "../props/fixtures";

function house(): HouseModel {
  const model = createEmptyHouse();
  model.levels = [
    { id: "ground", name: "Ground", order: 0, elevationMm: 0, heightMm: 3000 },
    { id: "upper", name: "Upper", order: 1, elevationMm: 3000, heightMm: 3000 },
  ];
  const wall: WallElement = { id: "wall", kind: "wall", systemId: "architecture", levelId: "ground", a: { x: -3000, y: 0 }, b: { x: 3000, y: 0 }, thicknessMm: 200, heightMm: 2700, isLoadBearing: false, wallRole: "external" };
  const room: RoomElement = { id: "room", kind: "room", systemId: "architecture", levelId: "ground", roomType: "living", polygon: [{ x: -3000, y: 0 }, { x: 3000, y: 0 }, { x: 3000, y: 5000 }, { x: -3000, y: 5000 }] };
  model.elements = { wall, room };
  return wallsAroundRooms(model, { centred: true });
}
function opening(kind: "door" | "window"): DoorElement | WindowElement {
  const base = { id: kind, systemId: "architecture" as const, levelId: "ground", wallId: "wall", offsetMm: 2500, widthMm: 1000, heightMm: 2100 };
  return kind === "door" ? { ...base, kind, doorType: "single", swing: "left" } : { ...base, kind, sillHeightMm: 900 };
}
const body = LOOK.walk.radius;
/** Where a walk toward the 200 mm wall stops: a body's width short of its face. */
const stopped = -(0.1 + body);
function slide(model: HouseModel, x = 0) {
  return slideBody({ x, z: -1 }, { x: 0, z: 2 }, walkWorldOf(model).colliders, { levelId: null, outdoors: true, bodyRadius: body });
}
function piece(id: string, x: number, indexed = true): ExplorePiece {
  const box = new BoxGeometry(1, 1, 1).translate(x, 0, 0);
  const geometry = indexed ? box : box.toNonIndexed();
  if (!indexed) box.dispose();
  return { elementId: id, levelId: "ground", layer: "wall", geometry, material: { look: "paint-matte" }, castShadow: true, receiveShadow: true };
}

describe("walk collisions", () => {
  it("walks through doors but never through windows, hidden doors, or solid walls", () => {
    const model = house();
    expect(slide(model).z).toBeCloseTo(stopped);
    const door = opening("door"); model.elements[door.id] = door;
    expect(slide(model).z).toBeCloseTo(1);
    expect(slide(model, 0.8).z).toBeCloseTo(stopped);
    const hidden = walkWorldOf(model, new Set(["door"]));
    expect(slideBody({ x: 0, z: -1 }, { x: 0, z: 2 }, hidden.colliders, { levelId: null, outdoors: true, bodyRadius: body }).z).toBeLessThan(0);
    delete model.elements.door; const window = opening("window"); model.elements[window.id] = window;
    expect(slide(model).z).toBeCloseTo(stopped);
  });
  it("slides diagonally alongside walls without tunnelling at running speed", () => {
    const world = walkWorldOf(house()).colliders;
    const next = slideBody({ x: -1, z: -0.8 }, { x: 1, z: 2 }, world, { levelId: "ground", outdoors: false, bodyRadius: body });
    expect(next.x).toBeCloseTo(0); expect(next.z).toBeCloseTo(stopped);
  });
  it("uses rotated furniture footprints and keeps walkers inside a lot margin", () => {
    const corners = footprint({ x: 0, y: 0 }, 1000, 2000, 90);
    expect(Math.max(...corners.map((p) => p.x))).toBeCloseTo(0.5);
    const world = { ...walkWorldOf(house()).colliders, walls: [], lot: [{ x: -2, z: -2 }, { x: 2, z: -2 }, { x: 2, z: 2 }, { x: -2, z: 2 }], lotMargin: 1 };
    expect(slideBody({ x: 0, z: 0 }, { x: 10, z: 0 }, world, { levelId: null, outdoors: true, bodyRadius: body }).x).toBeCloseTo(3);
    world.blockers = [{ levelId: "ground", corners: footprint({ x: 0, y: 0 }, 1000, 2000, 0) }];
    const hit = slideBody({ x: 0, z: -2 }, { x: 0, z: 3 }, world, { levelId: "ground", outdoors: false, bodyRadius: body });
    expect(hit.z).toBeCloseTo(-0.5 - body);
  });
  it("normalizes diagonal walk speed and supports allocation-free in-place movement", () => {
    const model = house(); const world = walkWorldOf(model); world.colliders.walls = [];
    const pose: WalkerPose = { x: 0, eyeY: 1.65, z: 2, feetY: 0, yaw: 0, pitch: 0, vx: 0, vz: 0, levelId: "ground", roomId: "room" };
    for (let i = 0; i < 100; i++) stepWalker(pose, { forward: 1, strafe: 1, up: 0, run: false }, 0.01, world, "walk", pose);
    expect(Math.hypot(pose.vx, pose.vz)).toBeCloseTo(2, 3);
  });
});

describe("heights and destinations", () => {
  it("chooses the highest reachable floor, exterior ground, and a continuous stair height", () => {
    const model = house(); const world = walkWorldOf(model);
    const lower = world.rooms[0]!; world.rooms.push({ ...lower, id: "up-room", levelId: "upper" });
    const query = { xMm: 0, yMm: 2000, feetMm: 0, levels: world.levels, rooms: world.rooms, stairs: [] as ExploreStairFlight[] };
    expect(sampleWalkHeight(query).levelId).toBe("ground");
    expect(sampleWalkHeight({ ...query, feetMm: 2700 }).levelId).toBe("upper");
    expect(sampleWalkHeight({ ...query, xMm: 9000 }).levelId).toBeNull();
    const stair: ExploreStairFlight = { roomId: "stairs", fromLevelId: "ground", toLevelId: "upper", footprint: lower.polygon.slice(), heightAt: (point) => point.y >= 0 && point.y <= 3000 ? point.y : null };
    const height = sampleWalkHeight({ ...query, feetMm: 2000, stairs: [stair] });
    expect(height.feetY).toBe(2); expect(height.stair).toBe(true); expect(height.levelId).toBe("ground");
    expect(sampleWalkHeight({ ...query, yMm: 2700, feetMm: 2700, stairs: [stair] }).levelId).toBe("upper");
  });
  it("glides slowly at both ends and rotates across the shortest yaw arc", () => {
    expect(easeInOut(-2)).toBe(0); expect(easeInOut(2)).toBe(1); expect(easeInOut(0.5)).toBe(0.5); expect(easeInOut(0.25)).toBeLessThan(0.25);
    const midpoint = sampleGlide({ x: 0, y: 0, z: 0, yaw: Math.PI - 0.1, pitch: 0 }, { x: 4, y: 2, z: 6, yaw: -Math.PI + 0.1, pitch: 0.2 }, 0.5);
    expect(midpoint.x).toBe(2); expect(midpoint.yaw).toBeCloseTo(Math.PI);
  });
  it("resolves storey-relative points and places the entrance outside an external door", () => {
    const model = house(); const door = opening("door"); model.elements[door.id] = door;
    const world = walkWorldOf(model);
    const point = resolveNavTarget(model, world, { kind: "point", at: { x: 1000, y: 2000, levelId: "upper", heightMm: 1650 } });
    expect(point?.y).toBeCloseTo(4.65); expect(point?.levelId).toBe("upper");
    const entrance = resolveNavTarget(model, world, { kind: "entrance" });
    expect(entrance?.z).toBeLessThan(-3); expect(entrance?.mode).toBe("walk");
    expect(entrance?.levelId).toBeNull(); expect(entrance?.y).toBeCloseTo(1.35);
  });
  it("chooses the hall entrance without a lot and uses the surveyed street when present", () => {
    const model = house(); const front = opening("door"); model.elements[front.id] = front;
    const room = model.elements.room as RoomElement; model.elements.room = { ...room, roomType: "hall" };
    model.elements.terraceWall = { ...(model.elements.wall as WallElement), id: "terraceWall", a: { x: -3000, y: 5000 }, b: { x: 3000, y: 5000 } };
    model.elements.terrace = { ...front, id: "terrace", wallId: "terraceWall" };
    // Both doors border a hall in this fixture: disambiguate with the street.
    model.settings = { site: { boundary: [{ x: -6000, y: -6000 }, { x: 6000, y: -6000 }, { x: 6000, y: 12000 }, { x: -6000, y: 12000 }], streetEdge: 0 } };
    expect(resolveNavTarget(model, walkWorldOf(model), { kind: "entrance" })?.z).toBeLessThan(-3);
    expect(detectExploreChanges(model, { ...model, settings: { ...model.settings, site: { ...model.settings!.site!, streetEdge: 2 } } })).toEqual({ levels: ["ground"], site: true });
    model.settings.site!.streetEdge = 2;
    expect(resolveNavTarget(model, walkWorldOf(model), { kind: "entrance" })?.z).toBeGreaterThan(8);
  });
  it("follows a raised sloped site path while preserving the yard height", () => {
    const site = { ...piece("site:path", 0), levelId: null, layer: "site" as const };
    const position = site.geometry.getAttribute("position");
    for (let i = 0; i < position.count; i++) position.setY(i, position.getY(i) * 0.05 - 0.2 + position.getZ(i) * 0.1);
    const triangles = buildGroundTriangles([site]);
    expect(sampleGroundHeight(0, 0, triangles, -0.3)).toBeCloseTo(-0.175);
    expect(sampleGroundHeight(0, 0.4, triangles, -0.3)).toBeCloseTo(-0.135);
    expect(sampleGroundHeight(4, 4, triangles, -0.3)).toBe(-0.3);
    const world = walkWorldOf(house());
    expect(sampleWalkHeight({ xMm: 8000, yMm: 8000, feetMm: 0, ...world }).feetY).toBe(-0.3);
    site.geometry.dispose();
  });

  it("walks on reachable ground beneath a higher bridge and blocks an unreachable surface", () => {
    const triangle = (y: number) => [-1, y, -1, 1, y, -1, 0, y, 1];
    const triangles = new Float32Array([...triangle(-3), ...triangle(0)]);
    expect(sampleGroundHeight(0, 0, triangles, -.2)).toBe(0);
    expect(sampleGroundHeight(0, 0, triangles, -.2, -2.6)).toBe(-3);
    const query = { xMm: 0, yMm: 0, feetMm: -3000, levelId: "basement", levels: [], rooms: [], stairs: [], groundY: -.2 };
    expect(sampleWalkHeight({ ...query, groundTriangles: triangles })).toMatchObject({ feetY: -3, blocked: false });
    expect(sampleWalkHeight({ ...query, groundTriangles: new Float32Array(triangle(0)) })).toMatchObject({ feetY: -3, levelId: "basement", blocked: true });
  });
});

describe("merged picking", () => {
  it("merges indexed and unindexed pieces, maps boundaries, and keeps BVH hits in builder order", () => {
    const batches = assemblePieces([piece("first", 8), piece("second", 0, false), piece("third", -8)]);
    expect(batches).toHaveLength(1); const batch = batches[0]!;
    expect(lookupTriangle(batch.ranges, 11)?.elementId).toBe("first");
    expect(lookupTriangle(batch.ranges, 12)?.elementId).toBe("second");
    expect(lookupTriangle(batch.ranges, 36)).toBeNull(); expect(lookupTriangle(batch.ranges, -1)).toBeNull();
    buildBatchBvh(batch.geometry);
    const material = new MeshBasicMaterial(); const mesh = new Mesh(batch.geometry, material); mesh.raycast = acceleratedRaycast; mesh.updateMatrixWorld();
    const ray = new Raycaster(new Vector3(0, 0, 4), new Vector3(0, 0, -1)); ray.firstHitOnly = true;
    const hit = ray.intersectObject(mesh)[0]!;
    expect(lookupTriangle(batch.ranges, hit.faceIndex!)?.elementId).toBe("second");
    const overlay = extractTriangleRanges(batch.geometry, batch.ranges.filter((range) => range.elementId === "second"))!;
    overlay.computeBoundingBox(); expect(overlay.boundingBox!.max.x).toBe(0.5); expect(overlay.getAttribute("position").count).toBe(36);
    overlay.dispose(); material.dispose(); disposeBatch(batch);
    expect(batch.geometry.boundsTree).toBeNull();
  });
});

describe("incremental changes and light", () => {
  it("disposes AO's nested shaders and direct targets once", () => {
    const material = new MeshBasicMaterial(), target = new WebGLRenderTarget(2, 2);
    const shaderDispose = vi.spyOn(material, "dispose"), targetDispose = vi.spyOn(target, "dispose");
    const pass = Object.assign(new Pass(), { configuration: { gammaCorrection: true, transparencyAware: true }, shaderQuad: { material }, target });
    configureAmbientPass(pass);
    expect(pass.configuration).toEqual({ gammaCorrection: false, transparencyAware: false });
    pass.dispose(); pass.dispose();
    expect(shaderDispose).toHaveBeenCalledOnce(); expect(targetDispose).toHaveBeenCalledOnce();
  });
  it("splits only a recoloured surface and retains untouched geometry and picking", () => {
    const before = house();
    const key = createFinishResolver(before).surface("wall", "right")[0]!;
    const changed = { ...piece("wall", 0), surface: "right" as const, material: { look: key.materialId, color: key.color } };
    const untouched = { ...piece("other", 5), layer: "furniture" as const };
    const batches = assemblePieces([changed, untouched]);
    const after = { ...before, elements: { ...before.elements, finish: { id: "finish", kind: "finishes.finish" as const, systemId: "finishes" as const, levelId: "ground", hostId: "wall", surface: "right" as const, materialId: key.materialId, color: "#87ceeb" } } };
    expect(onlyFinishChanges(before, after)).toBe(true);
    const update = updateFinishBatches(before, after, batches)!;
    expect(update.created).toHaveLength(1);
    expect(update.created[0]!.materialKey.color).toBe("#87ceeb");
    expect(update.batches.find((batch) => batch.prop)).toBe(batches.find((batch) => batch.prop));
    expect(lookupTriangle(update.created[0]!.ranges, 0)?.surface).toBe("right");
    const banded = { ...after, elements: { ...after.elements, finish: { ...after.elements.finish, upToMm: 1200 } } };
    expect(updateFinishBatches(after, banded, update.batches)).toBeNull();
    for (const batch of new Set([...batches, ...update.created])) disposeBatch(batch);
  });
  it("keeps other storeys solid and pickable when X-ray is scoped to one floor", () => {
    const batches = assemblePieces([piece("wall", 0)]);
    const material = new MeshBasicMaterial();
    const assembly = new SceneAssembly(batches, { get: () => material, prepare: async () => {}, dispose: () => {} });
    const mesh = assembly.pickMeshes[0]!;
    expect((mesh.material as MeshBasicMaterial).transparent).toBe(false);
    expect(mesh.userData.treatAsOpaque).toBe(true);
    assembly.setXray({ on: true, layers: [], wallOpacity: 0.2, scope: "level" }, "upper"); assembly.tick(0.15);
    expect(assembly.isPickable(mesh)).toBe(true);
    expect((mesh.material as MeshBasicMaterial).opacity).toBe(1);
    assembly.setXray({ on: false, layers: [], wallOpacity: 0.2, scope: "all" }, "ground"); assembly.tick(1);
    expect((mesh.material as MeshBasicMaterial).transparent).toBe(false);
    assembly.dispose(); material.dispose(); for (const batch of batches) disposeBatch(batch);
  });
  it("draws only the storeys near the person indoors, and every storey outdoors", () => {
    const at = (levelId: string, height: number): ExplorePiece => {
      const box = new BoxGeometry(1, 1, 1).translate(0, height, 0);
      return { elementId: `wall-${levelId}`, levelId, layer: "wall", geometry: box, material: { look: "paint-matte" }, castShadow: true, receiveShadow: true };
    };
    const batches = assemblePieces([0, 1, 2, 3, 4, 5].map((n) => at(`l${n}`, n * 3)));
    const material = new MeshBasicMaterial();
    const assembly = new SceneAssembly(batches, { get: () => material, prepare: async () => {}, dispose: () => {} });
        const roots = () => assembly.pickMeshes.slice(0, 6);
    assembly.tick(0.01, false, { x: 0, z: 0, levelId: "l0", roomId: "room" });
    expect(roots().map((mesh) => mesh.layers.isEnabled(0))).toEqual([true, true, true, false, false, false]);
    // Left out of the picture, not out of the shadows.
    expect(roots().every((mesh) => mesh.visible && mesh.layers.isEnabled(CULLED_LAYER) === !mesh.layers.isEnabled(0))).toBe(true);
    assembly.tick(0.01, false, { x: 0, z: 0, levelId: "l3", roomId: "room" });
    expect(roots().map((mesh) => mesh.layers.isEnabled(0))).toEqual([false, true, true, true, true, true]);
    // Outside, or with X-ray looking through floors, nothing is left out.
    assembly.tick(0.01, false, { x: 0, z: 0, levelId: "l3", roomId: null });
    expect(roots().every((mesh) => mesh.layers.isEnabled(0))).toBe(true);
    assembly.dispose(); material.dispose(); for (const batch of batches) disposeBatch(batch);
  });
  it("draws without a GPU on a diffuse surface that keeps the finish's colour and picture", () => {
    const map = new Texture();
    const standard = new MeshStandardMaterial({ color: "#873e26", map, roughness: 0.43, transparent: true, opacity: 0.5 });
    const lite = liteMaterial(standard) as MeshLambertMaterial;
    expect(lite.isMeshLambertMaterial).toBe(true);
    expect(lite.map).toBe(map);
    expect(lite.color.equals(standard.color)).toBe(true);
    expect(lite.transparent).toBe(true);
    expect(lite.opacity).toBe(0.5);
    const batches = assemblePieces([piece("wall", 0)]);
    const assembly = new SceneAssembly(batches, { get: () => standard, prepare: async () => {}, dispose: () => {} }, "smooth", undefined, true);
    expect((assembly.pickMeshes[0]!.material as MeshLambertMaterial).isMeshLambertMaterial).toBe(true);
    assembly.dispose(); for (const batch of batches) disposeBatch(batch);
  });
  it.each([0, 0.25, 0.99, 1])("renders the original finishes at %s wall opacity", (wallOpacity) => {
    const batches = assemblePieces([piece("wall", 0), { ...piece("ceiling", 2), layer: "ceiling" }, { ...piece("roof", 4), layer: "roof" }]);
    const map = new Texture();
    const material = new MeshStandardMaterial({ color: "#873e26", map, roughness: 0.43 });
    const assembly = new SceneAssembly(batches, { get: () => material, prepare: async () => {}, dispose: () => {} });
    assembly.setXray({ on: true, layers: [], wallOpacity, scope: "all" }, "ground");
    expect(assembly.tick(1)).toBe(false);
    for (const mesh of assembly.pickMeshes) {
      const surface = mesh.material as MeshStandardMaterial;
      expect(surface.opacity).toBeCloseTo(wallOpacity);
      expect(surface.map).toBe(map);
      expect(surface.color.equals(material.color)).toBe(true);
      expect(surface.roughness).toBe(material.roughness);
      expect(surface.alphaHash).toBe(false);
      expect(surface.transparent).toBe(wallOpacity < 1);
      expect(surface.depthWrite).toBe(true);
      expect(mesh.userData.treatAsOpaque).toBe(true);
      expect(mesh.renderOrder).toBe(0);
      expect(mesh.visible).toBe(wallOpacity > 0);
    }
    assembly.dispose(); material.dispose(); map.dispose(); batches.forEach(disposeBatch);
  });
  it("restores the normal house at 100% after transparency, floor scoping and furniture desaturation", () => {
    const batches = assemblePieces([
      piece("wall", 0),
      { ...piece("upper-wall", 2), levelId: "upper" },
      { ...piece("chair", 4), layer: "furniture" },
      { ...piece("window", 6), layer: "glass", material: { look: "glass-window" } },
    ]);
    const solid = new MeshStandardMaterial({ color: "#873e26" });
    const glass = new MeshStandardMaterial({ color: "#c8e5ee", transparent: true, opacity: 0.3, depthWrite: false });
    const assembly = new SceneAssembly(batches, { get: (key) => key.look === "glass-window" ? glass : solid, prepare: async () => {}, dispose: () => {} });
    const spec: XraySpec = { on: false, layers: [], wallOpacity: 0.2, scope: "level", focusIds: ["wall"] };
    assembly.setXray(spec, "ground");
    assembly.setHighlights([{ elementId: "upper-wall", color: "#ffffff", strength: 0.5 }]);
    const appearance = () => {
      const state: unknown[] = [];
      assembly.group.traverse((object) => {
        const mesh = object as Mesh;
        const material = mesh.material as MeshStandardMaterial | undefined;
        state.push({ visible: object.visible, renderOrder: object.renderOrder, opaque: object.userData.treatAsOpaque,
          opacity: material?.opacity, transparent: material?.transparent, depthWrite: material?.depthWrite, color: material?.color?.getHex() });
      });
      return state;
    };
    assembly.tick(1);
    const normal = appearance();
    assembly.setXray({ ...spec, on: true }, "ground");
    assembly.tick(1);
    expect(appearance()).not.toEqual(normal);
    assembly.setXray({ ...spec, on: true, wallOpacity: 1 }, "ground");
    expect(assembly.tick(0.05)).toBe(true);
    expect(assembly.tick(1)).toBe(false);
    expect(appearance()).toEqual(normal);
    assembly.dispose(); solid.dispose(); glass.dispose(); batches.forEach(disposeBatch);
  });
  it("fades only the chosen floor and eases both floors when the choice changes", () => {
    const batches = assemblePieces([
      piece("ground-wall", 0),
      { ...piece("upper-wall", 2), levelId: "upper" },
      { ...piece("site-wall", 4), levelId: null },
      { ...piece("upper-chair", 6), levelId: "upper", layer: "furniture" },
    ]);
    const material = new MeshStandardMaterial({ color: "#873e26" });
    const assembly = new SceneAssembly(batches, { get: () => material, prepare: async () => {}, dispose: () => {} });
    const [ground, upper, site, chair] = assembly.pickMeshes.map(mesh => mesh.material as MeshStandardMaterial);
    const spec: XraySpec = { on: true, layers: [], wallOpacity: 0.2, scope: "level" };
    assembly.setXray(spec, "ground");
    assembly.setHighlights([{ elementId: "upper-wall", color: "#ffffff", strength: 0.5 }]);
    assembly.tick(1);
    expect(ground!.opacity).toBeCloseTo(0.2);
    expect(upper!.opacity).toBe(1);
    expect(site!.opacity).toBe(1);
    expect(chair!.color.equals(material.color)).toBe(true);
    expect(assembly.pickMeshes.every(mesh => assembly.isPickable(mesh))).toBe(true);
    expect(assembly.group.children.every(root => root.visible)).toBe(true);
    assembly.setXray(spec, "upper");
    expect(assembly.tick(0.05)).toBe(true);
    expect(ground!.opacity).toBeGreaterThan(0.2);
    expect(ground!.opacity).toBeLessThan(1);
    expect(upper!.opacity).toBeGreaterThan(0.2);
    expect(upper!.opacity).toBeLessThan(1);
    assembly.tick(1);
    expect(ground!.opacity).toBe(1);
    expect(upper!.opacity).toBeCloseTo(0.2);
    expect(chair!.color.equals(material.color)).toBe(false);
    assembly.setXray({ ...spec, scope: "all" }, "upper");
    assembly.tick(1);
    expect([ground, upper, site].map(surface => surface!.opacity)).toEqual([expect.closeTo(0.2), expect.closeTo(0.2), expect.closeTo(0.2)]);
    assembly.setFurnitureVisible(false);
    expect(assembly.pickMeshes[3]!.parent?.visible).toBe(false);
    expect(assembly.isPickable(assembly.pickMeshes[3]!)).toBe(false);
    expect(assembly.isPickable(assembly.pickMeshes[0]!)).toBe(true);
    assembly.setFurnitureVisible(true);
    expect(assembly.pickMeshes[3]!.parent?.visible).toBe(true);
    assembly.setXray(spec, null);
    assembly.tick(1);
    expect([ground, upper, site].map(surface => surface!.opacity)).toEqual([1, 1, 1]);
    assembly.dispose(); material.dispose(); batches.forEach(disposeBatch);
  });
  it("hides furniture even when it shares a look with a fixture", () => {
    const batches = assemblePieces([
      { ...piece("chair", 0), layer: "furniture" },
      { ...piece("tap", 2), layer: "fixture" },
    ]);
    expect(batches).toHaveLength(2);
    const material = new MeshStandardMaterial();
    const assembly = new SceneAssembly(batches, { get: () => material, prepare: async () => {}, dispose: () => {} });
    assembly.setFurnitureVisible(false);
    expect(assembly.pickMeshes[0]!.parent?.visible).toBe(false);
    expect(assembly.pickMeshes[1]!.parent?.visible).toBe(true);
    expect(assembly.isPickable(assembly.pickMeshes[0]!)).toBe(false);
    expect(assembly.isPickable(assembly.pickMeshes[1]!)).toBe(true);
    assembly.dispose(); material.dispose(); batches.forEach(disposeBatch);
  });
  it("prepares the incoming X-ray floor without restoring the outgoing floor until arrival", () => {
    const batches = assemblePieces([piece("ground-wall", 0), { ...piece("upper-wall", 2), levelId: "upper" }, { ...piece("top-wall", 4), levelId: "top" }]);
    const material = new MeshStandardMaterial();
    const assembly = new SceneAssembly(batches, { get: () => material, prepare: async () => {}, dispose: () => {} });
    const [ground, upper, top] = assembly.pickMeshes.map(mesh => mesh.material as MeshStandardMaterial);
    const spec: XraySpec = { on: true, layers: [], wallOpacity: 0.16, scope: "level" };
    assembly.setXray(spec, "ground"); assembly.tick(1);
    assembly.setXray(spec, "ground", "upper"); assembly.tick(0.15);
    expect(ground!.opacity).toBeCloseTo(0.16);
    expect(upper!.opacity).toBeLessThan(1);
    expect(top!.opacity).toBe(1);
    assembly.tick(0.15);
    expect(upper!.opacity).toBeCloseTo(0.16);
    assembly.setXray(spec, "upper"); assembly.tick(0);
    expect(upper!.opacity).toBeCloseTo(0.16);
    expect(ground!.opacity).toBeCloseTo(0.16);
    assembly.tick(0.05);
    expect(ground!.opacity).toBeGreaterThan(0.16);
    expect(upper!.opacity).toBeCloseTo(0.16);
    assembly.tick(0.3);
    expect(ground!.opacity).toBe(1);
    assembly.setXray(spec, "upper", "top"); assembly.tick(0.3);
    assembly.setXray(spec, "upper"); assembly.tick(0.3);
    expect(top!.opacity).toBe(1);
    expect(upper!.opacity).toBeCloseTo(0.16);
    expect(assembly.group.children.every(root => root.visible)).toBe(true);
    assembly.dispose(); material.dispose(); batches.forEach(disposeBatch);
  });
  it("updates furniture timber finishes without replacing its grain with floor planks", () => {
    const before = house();
    const console = { ...furnishingFixture("console-table"), levelId: "ground", position: { x: 0, y: 1400 } };
    before.elements[console.id] = console;
    const built = buildProps({ model: before, level: before.levels[0]!, finishes: createFinishResolver(before), quality: "smooth" });
    const batches = assemblePieces(built.pieces);
    expect(batches.some(b => b.materialKey.look === "timber-oak")).toBe(true);
    const finish = { id: "finish", kind: "finishes.finish" as const, systemId: "finishes" as const, levelId: "ground", hostId: console.id, surface: "body" as const, materialId: "wood-walnut" as const, color: "#73533a" };
    const after = { ...before, elements: { ...before.elements, finish } };
    const update = updateFinishBatches(before, after, batches)!;
    expect(update.created.some(b => b.materialKey.look === "timber-walnut" && b.materialKey.color === "#73533a")).toBe(true);
    expect(update.batches.some(b => b.materialKey.look === "wood-walnut")).toBe(false);
    for (const batch of new Set([...batches, ...update.created])) disposeBatch(batch);
  });
  it("rebuilds a chosen role when the object's default uses a different physical look", () => {
    const before = house(); const bed = { ...furnishingFixture("bed-queen"), levelId: "ground", position: { x: 0, y: 1700 } }; before.elements[bed.id] = bed;
    const built = buildProps({ model: before, level: before.levels[0]!, finishes: createFinishResolver(before), quality: "smooth" });
    const batches = assemblePieces(built.pieces);
    const finish = { id: "finish", kind: "finishes.finish" as const, systemId: "finishes" as const, levelId: "ground", hostId: bed.id, surface: "accent" as const, materialId: "fabric-linen" as const, color: "#668877" };
    expect(updateFinishBatches(before, { ...before, elements: { ...before.elements, finish } }, batches)).toBeNull();
    batches.forEach(disposeBatch);
  });
  it("rebuilds a moved element's old and new storeys and propagates wall changes upward", () => {
    const prev = house(); const wall = prev.elements.wall!;
    const next = { ...prev, elements: { ...prev.elements, wall: { ...wall, levelId: "upper" } } };
    expect(new Set(detectExploreChanges(prev, next)?.levels)).toEqual(new Set(["ground", "upper"]));
    expect(detectExploreChanges(prev, prev)).toBeNull();
    expect(hiddenLevelIds(prev, new Set(), new Set(["wall"]))).toEqual(["ground", "upper"]);
    expect(hiddenSiteChanged(prev, new Set(), new Set(["wall"]))).toBe(true);
  });
  it.each(["door", "window"] as const)("resolves a clear destination facing a %s", kind => {
    const model = house();
    const el = opening(kind); model.elements[el.id] = el;
    const world = walkWorldOf(model);
    const target = resolveNavTarget(model, world, { kind: "element", elementId: el.id });
    expect(target).not.toBeNull();
    expect(target?.levelId).toBe("ground");
    expect(target?.z).toBeGreaterThan(0.5);
  });

  it("does not pick a wall that X-ray has made invisible", () => {
    const batches = assemblePieces([piece("wall", 0)]);
    const material = new MeshBasicMaterial();
    const assembly = new SceneAssembly(batches, { get: () => material, prepare: async () => {}, dispose: () => {} });
    assembly.setXray({ on: true, layers: [], wallOpacity: 0, scope: "all" }, "ground");
    assembly.tick(1);
    expect(assembly.isPickable(assembly.pickMeshes[0]!)).toBe(false);
    assembly.dispose(); material.dispose(); batches.forEach(disposeBatch);
  });

  it("rebuilds a finish host's storey without rebuilding the site", () => {
    const prev = house();
    const finish = { id: "finish", kind: "finishes.finish" as const, systemId: "finishes" as const, levelId: "upper", hostId: "wall", surface: "left" as const, materialId: "paint-matte" as const, color: "#334455" };
    const next = { ...prev, elements: { ...prev.elements, finish } };
    expect(detectExploreChanges(prev, next)).toEqual({ levels: ["ground"], site: false });
    expect(detectExploreChanges(prev, { ...prev, settings: { units: "imperial" } })?.site).toBe(true);
  });
  it("puts the sun east in the morning, west in the evening, and follows true north", () => {
    const morning = sunFromTime(8, 0); const noon = sunFromTime(12, 0); const evening = sunFromTime(18, 0);
    expect(morning.direction[0]).toBeGreaterThan(0); expect(evening.direction[0]).toBeLessThan(0); expect(noon.altitude).toBeGreaterThan(morning.altitude);
    const rotated = sunFromTime(8, 90);
    expect(rotated.direction[0]).toBeCloseTo(-morning.direction[2]); expect(rotated.direction[2]).toBeCloseTo(morning.direction[0]);
    expect(sunFromTime(0, 0).altitude).toBeLessThan(0); expect(nightAmount(20)).toBe(1); expect(nightAmount(12)).toBe(0);
  });
  it("assigns the nearest lamp slots deterministically and respects the quality cap", () => {
    const lamps = [{ position: [10, 0, 0] as [number, number, number] }, { position: [1, 0, 0] as [number, number, number] }, { position: [-1, 0, 0] as [number, number, number] }];
    expect(assignLightPool(lamps, [0, 0, 0], 2)).toEqual([1, 2]); expect(assignLightPool(lamps, [0, 0, 0], 0)).toEqual([]);
    expect(assignLightPool(lamps, [0, 0, 0], 2, (index) => index !== 1)).toEqual([2, 0]);
  });
  it("places window bounce inside its room on the host storey", () => {
    const model = house(); const window = opening("window"); model.elements[window.id] = window;
    const lights = buildWindowLights(readVisit(compiledFor(model)));
    expect(lights).toHaveLength(1); expect(lights[0]?.roomId).toBe("room");
    // the window (0.9 m sill, 2.1 m high) is lowered by the compiler to the 2.7 m wall: its middle is at 1.8 m
    expect(lights[0]?.position).toEqual([0, 1.8, 0.55]);
    expect(lights[0]?.source).toBe("window");
    // (whether a wall is an outside wall is the compiler's reading of the plan, not a label on the old wall)
  });
  it("keeps a ceiling light below the actual finished ceiling and retains floor lamps", () => {
    const ceiling = { ...piece("room", 0), layer: "ceiling" as const };
    ceiling.geometry.translate(0, 3, 0);
    const high = { levelId: "ground", roomId: "room", kind: "point" as const, position: [0, 2.9, 0] as [number, number, number], color: "#ffffff", intensity: 1, distance: 6 };
    const floor = { ...high, position: [1, 1.5, 1] as [number, number, number] };
    const fitted = fitRoomLights([high, floor], [ceiling]);
    expect(fitted[0]?.position[1]).toBeCloseTo(2.5 - LOOK.lamps.ceilingClearance); expect(fitted[1]).toBe(floor);
    ceiling.geometry.dispose();
  });
});


describe("walkthrough material sharing", () => {
  it("shares identical finishes without coupling storey fades and disposes each owned material once", () => {
    const batches = assemblePieces([
      piece("wall-a", 0), { ...piece("wall-b", 2), castShadow: false },
      { ...piece("wall-upstairs", 4), levelId: "upper" },
    ]);
    const base = new MeshStandardMaterial({ color: "#927856" });
    const assembly = new SceneAssembly(batches, { get: () => base, prepare: async () => {}, dispose: () => {} });
    const [a, b, upper] = assembly.pickMeshes.map(mesh => mesh.material as MeshStandardMaterial);
    expect(a).toBe(b);
    expect(a).not.toBe(base);
    expect(upper).not.toBe(a);
    assembly.setXray({ on: true, layers: [], wallOpacity: .16, scope: "level" }, "ground");
    assembly.tick(1);
    expect(a!.opacity).toBeCloseTo(.16);
    expect(upper!.opacity).toBe(1);
    const dispose = vi.spyOn(a!, "dispose");
    assembly.dispose();
    expect(dispose).toHaveBeenCalledTimes(1);
    base.dispose(); batches.forEach(disposeBatch);
  });

  it("keeps individually controlled lamp finishes independent", () => {
    const batches = assemblePieces([
      { ...piece("lamp-a", 0), layer: "device", material: { look: "emissive-warm" } },
      { ...piece("lamp-b", 2), layer: "device", material: { look: "emissive-warm" } },
    ]);
    const base = new MeshStandardMaterial();
    const assembly = new SceneAssembly(batches, { get: () => base, prepare: async () => {}, dispose: () => {} });
    assembly.interactions.lights.set("lamp-a", false);
    assembly.interactions.lights.set("lamp-b", true);
    assembly.setLampGlow(1);
    const [a, b] = assembly.pickMeshes.map(mesh => mesh.material as MeshStandardMaterial);
    expect(a).not.toBe(b);
    expect(a!.emissiveIntensity).toBe(0);
    expect(b!.emissiveIntensity).toBeGreaterThan(0);
    assembly.dispose(); base.dispose(); batches.forEach(disposeBatch);
  });
});


it("recovers native sharpness without supersampling beyond the display", () => {
  expect(dprCap("beautiful", 1)).toBe(1);
  expect(dprCap("beautiful", 2)).toBe(1.5);
  expect(dprCap("smooth", 2)).toBe(1);
});
