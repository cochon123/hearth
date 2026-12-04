import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { pointInPolygon } from "./geometry";
const planToWorld = (x: number, y: number, z: number) => [x / 1000, z / 1000, y / 1000];
import type { FinishSurface } from "./contracts";
import type {
  ExploreBuildContext,
  ExploreLight,
  ExploreMaterialKey,
  ExplorePiece,
  ExplorePieceLayer,
} from "./contracts";
import { materialKeyString, objectMaterial } from "./contracts";
import { applyWorldUVs, keepMergeAttributes } from "./uv";

/** Element-local metres. Y up, +Z is the front (the way a sofa faces). */
export type Vec3 = [number, number, number];

export interface Solid {
  geo: THREE.BufferGeometry;
  at: Vec3;
  rotY?: number;
  rotX?: number;
  rotZ?: number;
  material: ExploreMaterialKey;
  /** Set when this solid shows the body's or the accent's finish. */
  surface?: FinishSurface;
  castShadow?: boolean;
  receiveShadow?: boolean;
  /** Rounded props project per face; flat panels keep a continuous grain. */
  uv?: "box" | "planar";
}

export interface LocalLight {
  at: Vec3;
  color: string;
  intensity: number;
  distance: number;
  kind?: "point" | "spot";
  target?: Vec3;
}

const _angles = new THREE.Euler(0, 0, 0, "YXZ");
const _local = new THREE.Matrix4();
const _world = new THREE.Matrix4();
const _point = new THREE.Vector3();
// A template's texture coordinates stay in object space. Chairs and cabinet
// parts can reuse them while each instance gets its own transformed positions.
const templateUVs = new WeakMap<THREE.BufferGeometry, THREE.BufferAttribute>();

export { unitHash } from "../hash";

export function part(
  geo: THREE.BufferGeometry,
  at: Vec3,
  material: ExploreMaterialKey,
  surface?: FinishSurface,
  opt?: { rotY?: number; rotX?: number; rotZ?: number; cast?: boolean; receive?: boolean; uv?: "box" | "planar" },
): Solid {
  return {
    geo,
    at,
    material,
    surface,
    rotY: opt?.rotY,
    rotX: opt?.rotX,
    rotZ: opt?.rotZ,
    castShadow: opt?.cast ?? true,
    receiveShadow: opt?.receive ?? true,
    uv: opt?.uv ?? "box",
  };
}

/** Furnishings: the kit faces +Z and yaw is the negated plan rotation. */
export function furnishingMatrix(
  position: { x: number; y: number },
  rotationDeg: number,
  floorMm: number,
): THREE.Matrix4 {
  const [x, y, z] = planToWorld(position.x, position.y, floorMm);
  const matrix = new THREE.Matrix4();
  matrix.makeRotationY((-rotationDeg * Math.PI) / 180);
  matrix.setPosition(x, y, z);
  return matrix;
}

/**
 * Plumbing fixtures: plan rotation is the heading the fixture faces.
 * The kit's +Z is turned onto that heading.
 */
export function fixtureMatrix(
  position: { x: number; y: number },
  rotationDeg: number,
  floorMm: number,
): THREE.Matrix4 {
  const [x, y, z] = planToWorld(position.x, position.y, floorMm);
  const matrix = new THREE.Matrix4();
  matrix.makeRotationY(Math.PI / 2 - (rotationDeg * Math.PI) / 180);
  matrix.setPosition(x, y, z);
  return matrix;
}

/** Arbitrary yaw at a world point. Yaw 0 leaves local +Z on world +Z. */
export function placedMatrix(world: Vec3, yaw: number): THREE.Matrix4 {
  const matrix = new THREE.Matrix4();
  matrix.makeRotationY(yaw);
  matrix.setPosition(world[0], world[1], world[2]);
  return matrix;
}

export function roomIdAt(facts: import("./contracts").PropFacts, levelId: string, planX: number, planY: number): string | undefined {
  const point = { x: planX, y: planY };
  return facts.rooms.find(r => r.levelId === levelId && pointInPolygon(point, r.polygon) && !r.holes.some(h => pointInPolygon(point,h)))?.id;
}

function groupKey(solid: Solid): string {
  return [
    materialKeyString(objectMaterial(solid.material)),
    solid.surface ?? "",
    solid.uv ?? "box",
    solid.castShadow ? "1" : "0",
    solid.receiveShadow ? "1" : "0",
  ].join("|");
}

/**
 * Bake every solid into world space and merge solids that share a material,
 * so a sofa is a handful of meshes rather than one per cushion.
 */
export function compose(
  solids: readonly Solid[],
  lights: readonly LocalLight[],
  matrix: THREE.Matrix4,
  elementId: string,
  levelId: string | null,
  layer: ExplorePieceLayer,
  roomId?: string,
): { pieces: ExplorePiece[]; lights: ExploreLight[] } {
  const groups = new Map<string, Solid[]>();
  for (const solid of solids) {
    const key = groupKey(solid);
    const list = groups.get(key);
    if (list) list.push(solid);
    else groups.set(key, [solid]);
  }

  const pieces: ExplorePiece[] = [];
  for (const list of groups.values()) {
    const baked: THREE.BufferGeometry[] = [];
    for (const solid of list) {
      let clone = solid.geo.clone();
      const cachedUVs = templateUVs.get(solid.geo);
      if (cachedUVs && !clone.index) clone.setAttribute("uv", cachedUVs);
      else {
        clone = applyWorldUVs(clone, { mode: "box" });
        templateUVs.set(solid.geo, clone.getAttribute("uv") as THREE.BufferAttribute);
      }
      _local.makeRotationFromEuler(_angles.set(solid.rotX ?? 0, solid.rotY ?? 0, solid.rotZ ?? 0));
      _local.setPosition(solid.at[0], solid.at[1], solid.at[2]);
      _world.multiplyMatrices(matrix, _local);
      clone.applyMatrix4(_world);
      baked.push(clone);
    }
    const first = baked[0];
    if (!first) continue;
    const merged = baked.length === 1 ? first : mergeGeometries(baked, false);
    if (!merged) {
      for (const geometry of baked) geometry.dispose();
      throw new Error(`Incompatible prop geometry for ${elementId}`);
    }
    if (merged !== first) {
      for (const geometry of baked) geometry.dispose();
    }
    const uv = keepMergeAttributes(merged);
    const sample = list[0]!;
    pieces.push({
      elementId,
      surface: sample.surface,
      levelId,
      layer,
      geometry: uv,
      material: objectMaterial(sample.material),
      castShadow: sample.castShadow ?? true,
      receiveShadow: sample.receiveShadow ?? true,
    });
  }

  const worldLights: ExploreLight[] = lights.map((light) => {
    _point.set(light.at[0], light.at[1], light.at[2]).applyMatrix4(matrix);
    const position: Vec3 = [_point.x, _point.y, _point.z];
    let target: Vec3 | undefined;
    if (light.target) {
      _point.set(light.target[0], light.target[1], light.target[2]).applyMatrix4(matrix);
      target = [_point.x, _point.y, _point.z];
    }
    return {
      elementId,
      levelId: levelId ?? "",
      roomId,
      kind: light.kind ?? "point",
      position,
      target,
      color: light.color,
      intensity: light.intensity,
      distance: light.distance,
    };
  });

  return { pieces, lights: worldLights };
}

export function finishOf(
  ctx: ExploreBuildContext,
  elementId: string,
  surface: "body" | "accent",
  fallback: ExploreMaterialKey,
): { material: ExploreMaterialKey; surface: "body" | "accent" } {
  const chosen = ctx.finishes.surface(elementId, surface).find((band) => band.source === "chosen");
  if (chosen) return { material: { look: chosen.materialId, color: chosen.color }, surface };
  return { material: fallback, surface };
}

/** Fit a reusable kit to the stored box, including soft bulges and asymmetric shades. */
export function fitFurnishingMatrix(solids: readonly Solid[], matrix: THREE.Matrix4, width: number, depth: number, height: number): THREE.Matrix4 {
  const bounds = new THREE.Box3();
  const point = new THREE.Vector3();
  for (const solid of solids) {
    _local.makeRotationFromEuler(_angles.set(solid.rotX ?? 0, solid.rotY ?? 0, solid.rotZ ?? 0));
    _local.setPosition(...solid.at);
    // Rotated AABBs overestimate an airy leaf or a leaning shade. Measure
    // the silhouette itself so fitting doesn't shrink the real object.
    const positions = solid.geo.getAttribute("position");
    for (let i = 0; i < positions.count; i++) bounds.expandByPoint(point.fromBufferAttribute(positions, i).applyMatrix4(_local));
  }
  if (bounds.isEmpty()) return matrix;
  const size = bounds.getSize(new THREE.Vector3());
  const scale = new THREE.Matrix4().makeScale(width / Math.max(size.x, 0.001), height / Math.max(size.y, 0.001), depth / Math.max(size.z, 0.001));
  scale.setPosition(-(bounds.min.x + bounds.max.x) * 0.5 * width / size.x, -bounds.min.y * height / size.y, -(bounds.min.z + bounds.max.z) * 0.5 * depth / size.z);
  return matrix.multiply(scale);
}
