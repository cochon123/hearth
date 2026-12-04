"use client";

/**
 * Batched architecture renderer: the frontier viewport in miniature.
 *
 * The old path renders every wall, window pane, door leaf, frame and sill as
 * its own mesh with its own material (~1400 meshes for architecture alone on
 * the Roosevelt house, each wrapped in a pointer-event group). The GPU idles
 * while the CPU feeds it one wall at a time, and every pointermove raycasts
 * thousands of objects.
 *
 * The new path splits the level into three layers with different update rates:
 *
 * - Static shells: all walls merged into 2 meshes (external/internal), all
 *   window/door boxes into a handful of InstancedMeshes. Rebuilt only when
 *   wall geometry actually changes (per-wall geometry cache), never on
 *   select/hover. Materials are shared; meshes never raycast.
 * - Pick proxies: one invisible InstancedMesh per level. One draw call that
 *   draws nothing, one raycast target instead of thousands.
 * - Overlay: the existing detailed WallSolids/WindowPane/DoorSet, rendered
 *   only for selected/hovered/agent-highlighted elements, with polygon offset
 *   so they sit cleanly above the coplanar static base, and inert (no pointer
 *   handlers) so picking stays single-owner.
 */

import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import * as THREE from "three";
import type { ThreeEvent } from "@react-three/fiber";
import { midpoint } from "@/core/geometry/points";
import { pointAlongSegment, segmentLength } from "@/core/geometry/segments";
import { wallRunPolygon, type WallJoin } from "@/core/geometry/walls";
import type { DoorElement, WallElement, WindowElement } from "@/core/model/elements";
import { useDocumentTheme } from "@/editor/use-document-theme";
import { planToWorld, wallBoxesMinusOpenings, type OpeningCut } from "./geometry";
import {
  DoorSet,
  WindowPane,
  WallSolids,
  extrudePlanFootprint,
  quatAlong,
  sameCuts,
  sameJoin,
} from "./meshes";
import {
  sharedBoxGeometry,
  sharedGlassMaterial,
  sharedPickMaterial,
  sharedStandardMaterial,
} from "./kit";
import { windowInstances, doorInstances, openingDetail, type UnitBoxInstance } from "./opening-parts";

export { SLIDER_STILE_MM, windowInstances, doorInstances } from "./opening-parts";
import { useSelectableActions } from "./selectable";
import { scheduleHoverCommit } from "./hover-coalesce";
import { scenePaintFor } from "./scene-paint";
import { splitFacing } from "@hearth/look";
import type { ExteriorFace } from "./look/exterior";
import { useCladding } from "./look/use-cladding";
import { materialKeyString, type ExploreMaterialKey } from "@/explore/contracts";

export const EMPTY_CUTS: OpeningCut[] = [];

const dummy = new THREE.Object3D();

interface PickProxyItem {
  id: string;
  position: [number, number, number];
  quaternion: [number, number, number, number];
  scale: [number, number, number];
}

function proxyItem(
  id: string,
  position: [number, number, number],
  q: THREE.Quaternion,
  scale: [number, number, number],
): PickProxyItem {
  return { id, position, quaternion: [q.x, q.y, q.z, q.w], scale };
}

/** One invisible pick box per wall / opening. Zero GPU output, one raycast owner. */
export function architecturePickItems(input: {
  walls: readonly WallElement[];
  windows: readonly { win: WindowElement; wall: WallElement }[];
  doors: readonly { door: DoorElement; wall: WallElement }[];
  levelElevationMm: number;
}): PickProxyItem[] {
  const { walls, windows, doors, levelElevationMm } = input;
  const items: PickProxyItem[] = [];
  for (const wall of walls) {
    const len = Math.max(segmentLength(wall.a, wall.b) * 0.001, 0.05);
    const h = Math.max(wall.heightMm * 0.001, 0.05);
    const thick = Math.max(wall.thicknessMm * 0.001, 0.05);
    const mid = midpoint(wall.a, wall.b);
    items.push(
      proxyItem(
        wall.id,
        planToWorld(mid.x, mid.y, levelElevationMm + wall.heightMm / 2),
        quatAlong(wall.a, wall.b),
        [len, h, thick],
      ),
    );
  }
  for (const { win, wall } of windows) {
    const p = pointAlongSegment(wall.a, wall.b, win.offsetMm + win.widthMm / 2);
    items.push(
      proxyItem(
        win.id,
        planToWorld(p.x, p.y, levelElevationMm + win.sillHeightMm + win.heightMm / 2),
        quatAlong(wall.a, wall.b),
        [
          Math.max(win.widthMm * 0.001, 0.1),
          Math.max(win.heightMm * 0.001, 0.1),
          Math.max(wall.thicknessMm * 0.001, 0.3),
        ],
      ),
    );
  }
  for (const { door, wall } of doors) {
    const p = pointAlongSegment(wall.a, wall.b, door.offsetMm + door.widthMm / 2);
    items.push(
      proxyItem(
        door.id,
        planToWorld(p.x, p.y, levelElevationMm + door.heightMm / 2),
        quatAlong(wall.a, wall.b),
        [
          Math.max(door.widthMm * 0.001, 0.1),
          Math.max(door.heightMm * 0.001, 0.1),
          Math.max(wall.thicknessMm * 0.001, 0.3),
        ],
      ),
    );
  }
  return items;
}

// --- Static wall shells (persistent buffers, cached per wall) ---

interface WallStaticInput {
  wall: WallElement;
  openings: OpeningCut[];
  joinA?: WallJoin;
  joinB?: WallJoin;
  levelElevationMm: number;
}

interface WallStaticEntry {
  wall: WallElement;
  openings: OpeningCut[];
  joinA?: WallJoin;
  joinB?: WallJoin;
  levelElevationMm: number;
  role: "external" | "internal";
  geoms: THREE.BufferGeometry[];
}

/**
 * The exact geometry WallSolids would build for this wall (extrudes for
 * full-height join-corrected runs, oriented boxes otherwise), already in world
 * space so the merge step is a pure concatenation.
 */
export function buildWallStaticGeometries(input: WallStaticInput): Omit<WallStaticEntry, "wall" | "openings" | "joinA" | "joinB" | "levelElevationMm"> {
  const { wall, openings, joinA, joinB, levelElevationMm } = input;
  const geoms: THREE.BufferGeometry[] = [];
  const boxes = wallBoxesMinusOpenings(segmentLength(wall.a, wall.b), wall.heightMm, openings);
  const m = new THREE.Matrix4();
  const pos = new THREE.Vector3();
  const scl = new THREE.Vector3(1, 1, 1);
  for (const box of boxes) {
    const h = box.topMm - box.bottomMm;
    const fullHeight = box.bottomMm <= 0.5 && Math.abs(box.topMm - wall.heightMm) < 0.5;
    if (fullHeight && box.endMm - box.startMm >= 8 && h >= 0.5) {
      const poly = wallRunPolygon(wall.a, wall.b, wall.thicknessMm, box.startMm, box.endMm, joinA, joinB);
      const geom = extrudePlanFootprint(poly, levelElevationMm + box.bottomMm, h);
      if (geom) {
        geoms.push(geom);
        continue;
      }
    }
    const a = pointAlongSegment(wall.a, wall.b, box.startMm);
    const b = pointAlongSegment(wall.a, wall.b, box.endMm);
    const len = segmentLength(a, b);
    if (len < 8) continue;
    const mid = midpoint(a, b);
    const p = planToWorld(mid.x, mid.y, levelElevationMm + box.bottomMm + h / 2);
    const q = quatAlong(a, b);
    pos.set(p[0], p[1], p[2]);
    m.compose(pos, q, scl);
    const geom = new THREE.BoxGeometry(len * 0.001, h * 0.001, wall.thicknessMm * 0.001);
    geom.applyMatrix4(m);
    geoms.push(geom.toNonIndexed());
    geom.dispose();
  }
  return { role: wall.wallRole === "external" ? "external" : "internal", geoms };
}

/**
 * Per-wall geometry cache: while Hearth streams a turn, only the walls the
 * turn touches rebuild their ExtrudeGeometry; the rest (and the merge inputs)
 * are reused by reference. Disposal is explicit — three has no GC for GPU
 * buffers.
 */
export class WallStaticCache {
  private entries = new Map<string, WallStaticEntry>();

  acquire(input: WallStaticInput): WallStaticEntry {
    const prev = this.entries.get(input.wall.id);
    if (
      prev &&
      prev.wall === input.wall &&
      prev.levelElevationMm === input.levelElevationMm &&
      sameCuts(prev.openings, input.openings) &&
      sameJoin(prev.joinA, input.joinA) &&
      sameJoin(prev.joinB, input.joinB)
    ) {
      return prev;
    }
    if (prev) {
      for (const geom of prev.geoms) geom.dispose();
    }
    const built = buildWallStaticGeometries(input);
    const next: WallStaticEntry = { ...built, ...input };
    this.entries.set(input.wall.id, next);
    return next;
  }

  prune(keepIds: ReadonlySet<string>): void {
    for (const [id, entry] of this.entries) {
      if (!keepIds.has(id)) {
        for (const geom of entry.geoms) geom.dispose();
        this.entries.delete(id);
      }
    }
  }

  dispose(): void {
    for (const entry of this.entries.values()) {
      for (const geom of entry.geoms) geom.dispose();
    }
    this.entries.clear();
  }
}

interface WallBufferSlot {
  start: number;
  reserved: number;
}

interface FreeWallBufferSlot {
  start: number;
  count: number;
}

function nextPowerOfTwo(value: number): number {
  let result = 1;
  while (result < value) result *= 2;
  return result;
}

// Every slot must begin on a triangle boundary because this geometry is
// non-indexed and rendered as TRIANGLES.
function reserveVertexCount(value: number): number {
  return Math.ceil(nextPowerOfTwo(value) / 3) * 3;
}

/** Persistent GPU vertex storage. A changed wall rewrites only its own range. */
class DynamicWallBuffer {
  readonly geometry = new THREE.BufferGeometry();
  private positions = new Float32Array(0);
  private normals = new Float32Array(0);
  /** Metre texture coordinates, only for buffers whose faces carry a textured look. */
  private uvs = new Float32Array(0);
  private slots = new Map<string, WallBufferSlot>();
  private free: FreeWallBufferSlot[] = [];
  private highWater = 0;

  constructor(readonly withUv = false) {
    this.attachStorage(this.positions, this.normals, this.uvs);
    this.geometry.setDrawRange(0, 0);
  }

  /** Vertices currently inside the draw range (live slots plus free gaps). */
  get drawnVertexCount(): number {
    return this.highWater;
  }

  setWall(id: string, sourceGeometries: readonly THREE.BufferGeometry[]): void {
    const prepared: Array<{ geometry: THREE.BufferGeometry; owned: boolean }> = [];
    let vertexCount = 0;
    for (const source of sourceGeometries) {
      const geometry = source.index ? source.toNonIndexed() : source;
      prepared.push({ geometry, owned: geometry !== source });
      if (!geometry.getAttribute("normal")) geometry.computeVertexNormals();
      vertexCount += geometry.getAttribute("position").count;
    }
    if (vertexCount === 0) {
      this.removeWall(id);
      for (const { geometry, owned } of prepared) if (owned) geometry.dispose();
      return;
    }

    let slot = this.slots.get(id);
    if (!slot || slot.reserved < vertexCount) {
      if (slot) this.releaseSlot(id, slot);
      const reserved = reserveVertexCount(vertexCount);
      slot = this.allocate(reserved);
      this.slots.set(id, slot);
    }

    const positionAttribute = this.geometry.getAttribute("position") as THREE.BufferAttribute;
    const normalAttribute = this.geometry.getAttribute("normal") as THREE.BufferAttribute;
    const positionArray = positionAttribute.array as Float32Array;
    const normalArray = normalAttribute.array as Float32Array;
    const uvAttribute = this.withUv ? (this.geometry.getAttribute("uv") as THREE.BufferAttribute) : null;
    const uvArray = uvAttribute ? (uvAttribute.array as Float32Array) : null;
    const start = slot.start;
    const end = start + slot.reserved;
    positionArray.fill(0, start * 3, end * 3);
    normalArray.fill(0, start * 3, end * 3);
    uvArray?.fill(0, start * 2, end * 2);

    let cursor = start;
    for (const { geometry } of prepared) {
      const positions = geometry.getAttribute("position");
      const normals = geometry.getAttribute("normal");
      positionArray.set(positions.array as ArrayLike<number>, cursor * 3);
      if (normals) normalArray.set(normals.array as ArrayLike<number>, cursor * 3);
      const uv = geometry.getAttribute("uv");
      if (uvArray && uv) uvArray.set(uv.array as ArrayLike<number>, cursor * 2);
      cursor += positions.count;
    }

    positionAttribute.addUpdateRange(start * 3, slot.reserved * 3);
    normalAttribute.addUpdateRange(start * 3, slot.reserved * 3);
    positionAttribute.needsUpdate = true;
    normalAttribute.needsUpdate = true;
    if (uvAttribute) {
      uvAttribute.addUpdateRange(start * 2, slot.reserved * 2);
      uvAttribute.needsUpdate = true;
    }
    this.geometry.setDrawRange(0, this.highWater);
    for (const { geometry, owned } of prepared) if (owned) geometry.dispose();
  }

  removeWall(id: string): void {
    const slot = this.slots.get(id);
    if (slot) this.releaseSlot(id, slot);
  }

  /**
   * Drop every wall and its GPU buffers. The buffer stays usable: React may
   * run the owner's cleanup and then its effects again on the same instance
   * (StrictMode, Fast Refresh), and walls re-added then must not land after
   * stale vertices that nothing owns — those would keep drawing forever.
   */
  reset(): void {
    this.geometry.dispose();
    this.positions = new Float32Array(0);
    this.normals = new Float32Array(0);
    this.uvs = new Float32Array(0);
    this.attachStorage(this.positions, this.normals, this.uvs);
    this.slots.clear();
    this.free = [];
    this.highWater = 0;
    this.geometry.setDrawRange(0, 0);
  }

  private attachStorage(positions: Float32Array, normals: Float32Array, uvs: Float32Array): void {
    this.geometry.setAttribute(
      "position",
      new THREE.BufferAttribute(positions, 3).setUsage(THREE.DynamicDrawUsage),
    );
    this.geometry.setAttribute(
      "normal",
      new THREE.BufferAttribute(normals, 3).setUsage(THREE.DynamicDrawUsage),
    );
    if (this.withUv) {
      this.geometry.setAttribute("uv", new THREE.BufferAttribute(uvs, 2).setUsage(THREE.DynamicDrawUsage));
    }
  }

  private allocate(count: number): WallBufferSlot {
    const freeIndex = this.free.findIndex((block) => block.count >= count);
    if (freeIndex >= 0) {
      const block = this.free[freeIndex]!;
      const slot = { start: block.start, reserved: count };
      block.start += count;
      block.count -= count;
      if (block.count === 0) this.free.splice(freeIndex, 1);
      return slot;
    }
    const slot = { start: this.highWater, reserved: count };
    this.highWater += count;
    this.ensureCapacity(this.highWater);
    return slot;
  }

  private releaseSlot(id: string, slot: WallBufferSlot): void {
    const positionAttribute = this.geometry.getAttribute("position") as THREE.BufferAttribute;
    const normalAttribute = this.geometry.getAttribute("normal") as THREE.BufferAttribute;
    const positionArray = positionAttribute.array as Float32Array;
    const normalArray = normalAttribute.array as Float32Array;
    positionArray.fill(0, slot.start * 3, (slot.start + slot.reserved) * 3);
    normalArray.fill(0, slot.start * 3, (slot.start + slot.reserved) * 3);
    positionAttribute.addUpdateRange(slot.start * 3, slot.reserved * 3);
    normalAttribute.addUpdateRange(slot.start * 3, slot.reserved * 3);
    positionAttribute.needsUpdate = true;
    normalAttribute.needsUpdate = true;
    if (this.withUv) {
      const uvAttribute = this.geometry.getAttribute("uv") as THREE.BufferAttribute;
      (uvAttribute.array as Float32Array).fill(0, slot.start * 2, (slot.start + slot.reserved) * 2);
      uvAttribute.addUpdateRange(slot.start * 2, slot.reserved * 2);
      uvAttribute.needsUpdate = true;
    }
    this.slots.delete(id);
    this.free.push({ start: slot.start, count: slot.reserved });
    this.free.sort((a, b) => a.start - b.start);
    for (let index = 0; index + 1 < this.free.length;) {
      const current = this.free[index]!;
      const next = this.free[index + 1]!;
      if (current.start + current.count === next.start) {
        current.count += next.count;
        this.free.splice(index + 1, 1);
      } else {
        index += 1;
      }
    }
    while (this.free.length > 0) {
      const last = this.free[this.free.length - 1]!;
      if (last.start + last.count !== this.highWater) break;
      this.highWater = last.start;
      this.free.pop();
    }
    this.geometry.setDrawRange(0, this.highWater);
  }

  private ensureCapacity(requiredVertices: number): void {
    if (requiredVertices <= this.positions.length / 3) return;
    const capacity = Math.max(4096, nextPowerOfTwo(requiredVertices));
    const positions = new Float32Array(capacity * 3);
    const normals = new Float32Array(capacity * 3);
    positions.set(this.positions);
    normals.set(this.normals);
    const uvs = new Float32Array(capacity * 2);
    uvs.set(this.uvs);
    // Release the renderer's old GPU buffers before replacing their backing
    // attributes. Growth is rare and otherwise leaves stale WebGL buffers.
    this.geometry.dispose();
    this.positions = positions;
    this.normals = normals;
    this.uvs = uvs;
    this.attachStorage(positions, normals, uvs);
  }
}

export class WallShellGpuBuffers {
  readonly external = new DynamicWallBuffer();
  readonly internal = new DynamicWallBuffer();
  /**
   * The faces that look outdoors, one buffer per cladding: walls in the same
   * brick share a buffer and a material, however many walls there are.
   */
  readonly clad = new Map<string, { key: ExploreMaterialKey; buffer: DynamicWallBuffer }>();
  private roles = new Map<string, { role: "external" | "internal"; clad: string | null }>();

  /** The buffer for faces in this cladding; made the first time anything asks. */
  cladBuffer(key: ExploreMaterialKey): DynamicWallBuffer {
    const id = materialKeyString(key);
    let target = this.clad.get(id);
    if (!target) {
      target = { key, buffer: new DynamicWallBuffer(true) };
      this.clad.set(id, target);
    }
    return target.buffer;
  }

  setWall(id: string, entry: WallStaticEntry, face: ExteriorFace | null = null): void {
    const role = entry.role;
    const previous = this.roles.get(id);
    const cladKey = role === "external" && face ? materialKeyString(face.key) : null;
    // Same layout as before: rewrite the wall's own slots in place.
    if (previous && (previous.role !== role || previous.clad !== cladKey)) this.removeWall(id);
    if (role === "external" && face && cladKey) {
      const flat = entry.geoms.map((g) => (g.index ? g.toNonIndexed() : g));
      const facing: THREE.BufferGeometry[] = [];
      const rest: THREE.BufferGeometry[] = [];
      for (const geometry of flat) {
        const split = splitFacing(geometry, face.normal);
        if (split.facing) facing.push(split.facing);
        if (split.rest) rest.push(split.rest);
      }
      this.cladBuffer(face.key).setWall(id, facing);
      this.external.setWall(id, rest);
      // Split halves are copies; the converted originals are only copies when they were indexed.
      for (const g of [...facing, ...rest]) if (!entry.geoms.includes(g)) g.dispose();
      for (const [i, g] of flat.entries()) if (g !== entry.geoms[i]) g.dispose();
      this.roles.set(id, { role, clad: cladKey });
      return;
    }
    this.roles.set(id, { role, clad: null });
    this.buffer(role).setWall(id, entry.geoms);
  }

  removeWall(id: string): void {
    const placed = this.roles.get(id);
    if (!placed) return;
    this.buffer(placed.role).removeWall(id);
    if (placed.clad) this.clad.get(placed.clad)?.buffer.removeWall(id);
    this.roles.delete(id);
  }

  reset(): void {
    this.external.reset();
    this.internal.reset();
    for (const { buffer } of this.clad.values()) buffer.reset();
    this.clad.clear();
    this.roles.clear();
  }

  private buffer(role: "external" | "internal"): DynamicWallBuffer {
    return role === "external" ? this.external : this.internal;
  }
}

export function MergedWallShells({
  walls,
  openingsByWall,
  joins,
  levelElevationMm,
  opacity,
  exterior,
}: {
  walls: readonly WallElement[];
  openingsByWall: ReadonlyMap<string, OpeningCut[]>;
  joins: ReadonlyMap<string, { atA?: WallJoin; atB?: WallJoin }>;
  levelElevationMm: number;
  opacity: number;
  /** The faces that look outdoors and what they are clad in; omitted: plain walls. */
  exterior?: ReadonlyMap<string, ExteriorFace>;
}) {
  const paint = scenePaintFor(useDocumentTheme());
  const [cache] = useState(() => new WallStaticCache());
  const [buffers] = useState(() => new WallShellGpuBuffers());
  const applied = useRef(new Map<string, { entry: WallStaticEntry; clad: string }>());
  // A faded level stays flat: its cladding would need its own transparent pass.
  const solid = opacity >= 0.99;
  const keys = useMemo(
    () => (exterior && solid ? [...new Map([...exterior.values()].map((face) => [materialKeyString(face.key), face.key])).values()] : []),
    [exterior, solid],
  );
  const cladding = useCladding(keys);
  const clad = cladding ? exterior : undefined;
  // One buffer per cladding in the house, known before any wall is placed in it.
  for (const key of keys) buffers.cladBuffer(key);

  useEffect(() => () => {
    cache.dispose();
    buffers.reset();
    // If effects run again on this instance, every wall must re-upload.
    applied.current = new Map();
  }, [cache, buffers]);

  useLayoutEffect(() => {
    const current = new Map<string, { entry: WallStaticEntry; clad: string }>();
    for (const wall of walls) {
      const entry = cache.acquire({
        wall,
        openings: openingsByWall.get(wall.id) ?? EMPTY_CUTS,
        joinA: joins.get(wall.id)?.atA,
        joinB: joins.get(wall.id)?.atB,
        levelElevationMm,
      });
      const face = clad?.get(wall.id) ?? null;
      const cladKey = face ? materialKeyString(face.key) : "";
      current.set(wall.id, { entry, clad: cladKey });
      const was = applied.current.get(wall.id);
      if (was?.entry !== entry || was.clad !== cladKey) buffers.setWall(wall.id, entry, face);
    }
    for (const id of applied.current.keys()) {
      if (!current.has(id)) buffers.removeWall(id);
    }
    cache.prune(new Set(current.keys()));
    applied.current = current;
  }, [cache, buffers, walls, openingsByWall, joins, levelElevationMm, clad]);

  const externalMat = sharedStandardMaterial({
    color: paint.wallExternal,
    roughness: 0.82,
    metalness: 0.04,
    opacity,
    twoSided: true,
  });
  const internalMat = sharedStandardMaterial({
    color: paint.wallInternal,
    roughness: 0.82,
    metalness: 0.04,
    opacity,
    twoSided: true,
  });

  return (
    <group>
      <mesh geometry={buffers.external.geometry} material={externalMat} castShadow receiveShadow raycast={() => null} frustumCulled={false} />
      <mesh geometry={buffers.internal.geometry} material={internalMat} castShadow receiveShadow raycast={() => null} frustumCulled={false} />
      {cladding
        ? keys.map((key) => (
            <mesh key={materialKeyString(key)} geometry={buffers.cladBuffer(key).geometry} material={cladding(key)} castShadow receiveShadow raycast={() => null} frustumCulled={false} />
          ))
        : null}
    </group>
  );
}

// --- Instanced opening shells ---

const tint = new THREE.Color();

function useBatchedInstances(
  meshRef: React.RefObject<THREE.InstancedMesh | null>,
  items: readonly UnitBoxInstance[],
  inactiveIds: ReadonlySet<string>,
  highlightTint?: string,
  highlightIds?: ReadonlySet<string>,
): void {
  useLayoutEffect(() => {
    const mesh = meshRef.current;
    if (!mesh) return;
    for (let i = 0; i < items.length; i += 1) {
      const item = items[i]!;
      if (inactiveIds.has(item.id)) {
        dummy.position.set(0, -1000, 0);
        dummy.quaternion.identity();
        dummy.scale.set(0.0001, 0.0001, 0.0001);
      } else {
        dummy.position.fromArray(item.position);
        dummy.quaternion.fromArray(item.quaternion);
        dummy.scale.fromArray(item.scale);
      }
      dummy.updateMatrix();
      mesh.setMatrixAt(i, dummy.matrix);
      const tinted = highlightTint && highlightIds?.has(item.id);
      mesh.setColorAt(i, tint.set(tinted ? highlightTint : item.color));
    }
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    mesh.computeBoundingSphere();
  }, [meshRef, items, inactiveIds, highlightTint, highlightIds]);
}

function OpaqueBatch({
  items,
  inactiveIds,
  opacity,
  highlightTint,
  highlightIds,
}: {
  items: readonly UnitBoxInstance[];
  inactiveIds: ReadonlySet<string>;
  opacity: number;
  highlightTint?: string;
  highlightIds?: ReadonlySet<string>;
}) {
  const ref = useRef<THREE.InstancedMesh>(null);
  useBatchedInstances(ref, items, inactiveIds, highlightTint, highlightIds);
  const material = sharedStandardMaterial({
    color: "#ffffff",
    roughness: 0.5,
    metalness: 0.06,
    opacity,
    twoSided: true,
  });
  if (items.length === 0) return null;
  return (
    <instancedMesh
      key={items.length}
      ref={ref}
      args={[sharedBoxGeometry(), material, items.length]}
      castShadow
      receiveShadow
      raycast={() => null}
      frustumCulled={false}
    />
  );
}

function GlassBatch({
  items,
  inactiveIds,
  opacity,
}: {
  items: readonly UnitBoxInstance[];
  inactiveIds: ReadonlySet<string>;
  opacity: number;
}) {
  const ref = useRef<THREE.InstancedMesh>(null);
  useBatchedInstances(ref, items, inactiveIds);
  const material = sharedGlassMaterial(opacity);
  if (items.length === 0) return null;
  return (
    <instancedMesh
      key={items.length}
      ref={ref}
      args={[sharedBoxGeometry(), material, items.length]}
      raycast={() => null}
      frustumCulled={false}
    />
  );
}

export function InstancedOpenings({
  windows,
  doors,
  levelElevationMm,
  inactiveIds,
  opacity,
  highlightTint,
  highlightIds,
}: {
  windows: readonly { win: WindowElement; wall: WallElement }[];
  doors: readonly { door: DoorElement; wall: WallElement }[];
  levelElevationMm: number;
  inactiveIds: ReadonlySet<string>;
  opacity: number;
  highlightTint?: string;
  highlightIds?: ReadonlySet<string>;
}) {
  const built = useMemo(() => {
    // Level + wall filter inputs go through the stable partition upstream, so
    // this only recomputes when openings actually change — never on hover.
    const winOpaque: UnitBoxInstance[] = [];
    const glass: UnitBoxInstance[] = [];
    for (const { win, wall } of windows) {
      const parts = windowInstances(wall, win, levelElevationMm, openingDetail());
      winOpaque.push(...parts.opaque);
      glass.push(...parts.glass);
    }
    const doorOpaque: UnitBoxInstance[] = [];
    for (const { door, wall } of doors) {
      const parts = doorInstances(wall, door, levelElevationMm, openingDetail());
      doorOpaque.push(...parts.opaque);
      glass.push(...parts.glass);
    }
    return { winOpaque, glass, doorOpaque };
  }, [windows, doors, levelElevationMm]);
  return (
    <group>
      <OpaqueBatch items={built.winOpaque} inactiveIds={inactiveIds} opacity={opacity} highlightTint={highlightTint} highlightIds={highlightIds} />
      <GlassBatch items={built.glass} inactiveIds={inactiveIds} opacity={opacity} />
      <OpaqueBatch items={built.doorOpaque} inactiveIds={inactiveIds} opacity={opacity} highlightTint={highlightTint} highlightIds={highlightIds} />
    </group>
  );
}

// --- Pick proxies ---

export function ArchitecturePickProxies({
  items,
  onSelect,
  onHover,
}: {
  items: readonly PickProxyItem[];
  onSelect: (id: string) => void;
  onHover: (id: string | null) => void;
}) {
  const ref = useRef<THREE.InstancedMesh>(null);
  const actions = useSelectableActions();
  useLayoutEffect(() => {
    const mesh = ref.current;
    if (!mesh) return;
    for (let i = 0; i < items.length; i += 1) {
      const item = items[i]!;
      dummy.position.fromArray(item.position);
      dummy.quaternion.fromArray(item.quaternion);
      dummy.scale.fromArray(item.scale);
      dummy.updateMatrix();
      mesh.setMatrixAt(i, dummy.matrix);
    }
    mesh.instanceMatrix.needsUpdate = true;
    mesh.computeBoundingSphere();
  }, [items]);
  if (items.length === 0) return null;
  const idAt = (event: { instanceId?: number }) =>
    event.instanceId == null ? undefined : items[event.instanceId]?.id;
  return (
    <instancedMesh
      key={items.length}
      ref={ref}
      args={[sharedBoxGeometry(), sharedPickMaterial(), items.length]}
      frustumCulled={false}
      onClick={(event: ThreeEvent<MouseEvent>) => {
        event.stopPropagation();
        const id = idAt(event);
        if (!id || event.button !== 0) return;
        onSelect(id);
      }}
      onPointerDown={(event: ThreeEvent<PointerEvent>) => {
        event.stopPropagation();
        const id = idAt(event);
        if (!id || event.button !== 2) return;
        actions.beginElementMenu(id, event.clientX, event.clientY);
      }}
      onPointerOver={(event: ThreeEvent<PointerEvent>) => {
        event.stopPropagation();
        const id = idAt(event);
        if (id) scheduleHoverCommit(onHover, id);
      }}
      onPointerOut={() => scheduleHoverCommit(onHover, null)}
    />
  );
}

// --- Overlay (detailed meshes for highlighted elements only) ---

export interface ArchitectureOverlayLists {
  walls: { wall: WallElement; openings: OpeningCut[]; joinA?: WallJoin; joinB?: WallJoin }[];
  windows: { win: WindowElement; wall: WallElement }[];
  doors: { door: DoorElement; wall: WallElement }[];
}

export function ArchitectureOverlay({
  lists,
  levelElevationMm,
  opacity,
  selection,
  onSelect,
  onHover,
}: {
  lists: ArchitectureOverlayLists;
  levelElevationMm: number;
  opacity: number;
  selection: ReadonlySet<string>;
  onSelect: (id: string) => void;
  onHover: (id: string | null) => void;
}) {
  return (
    <group>
      {lists.walls.map(({ wall, openings, joinA, joinB }) => (
        <WallSolids
          key={wall.id}
          wall={wall}
          openings={openings}
          joinA={joinA}
          joinB={joinB}
          levelElevationMm={levelElevationMm}
          opacity={opacity}
          selected={selection.has(wall.id)}
          onSelect={onSelect}
          onHover={onHover}
          overlay
          inert
        />
      ))}
      {lists.windows.map(({ win, wall }) => (
        <WindowPane
          key={win.id}
          wall={wall}
          win={win}
          levelElevationMm={levelElevationMm}
          opacity={opacity}
          selected={selection.has(win.id)}
          onSelect={onSelect}
          onHover={onHover}
          overlay
          inert
        />
      ))}
      {lists.doors.map(({ door, wall }) => (
        <DoorSet
          key={door.id}
          wall={wall}
          door={door}
          levelElevationMm={levelElevationMm}
          opacity={opacity}
          selected={selection.has(door.id)}
          onSelect={onSelect}
          onHover={onHover}
          overlay
          inert
        />
      ))}
    </group>
  );
}
