"use client";

/**
 * Generic batched renderer for kit-of-parts elements (furnishings, plumbing
 * fixtures/stacks, HVAC boxes/registers/thermostats).
 *
 * Same three-layer split as the architecture batcher: one InstancedMesh per
 * paint bucket for the static elements (never rebuilt on select/hover),
 * invisible pick proxies that own all pointer events, and the existing
 * detailed components rendered only for highlighted elements (inert, so they
 * never double-handle picks).
 */

import { useLayoutEffect, useMemo, useRef } from "react";
import * as THREE from "three";
import type { ThreeEvent } from "@react-three/fiber";
import type { HouseElement } from "@/core/model/elements";
import type { HouseModel } from "@/core/model/types";
import {
  sharedBoxGeometry,
  sharedCylinderGeometry,
  sharedPickMaterial,
  sharedStandardMaterial,
  taperedCylinderGeometry,
  type KitPart,
} from "./kit";
import { m } from "./geometry";
import { useSelectableActions } from "./selectable";
import { scheduleHoverCommit } from "./hover-coalesce";

export interface KitElementInstance {
  id: string;
  name: string;
  /** World metres of the element origin. */
  origin: [number, number, number];
  /** Element yaw in radians around world Y. */
  yaw: number;
  /** Element-local parts (millimetres, Y up from the origin). */
  parts: readonly KitPart[];
}

interface KitProxyItem {
  id: string;
  position: [number, number, number];
  scale: [number, number, number];
}

/**
 * Level elements memoized on the model's element map. The immutable reducer
 * keeps that map referentially stable across select/hover renders, so every
 * downstream memo (instances, buckets, proxies) survives pointer state.
 */
export function useLevelElements(
  model: HouseModel,
  levelId: string,
  hiddenElementIds?: ReadonlySet<string>,
): HouseElement[] {
  const elements = model.elements;
  return useMemo(() => {
    const onLevel: HouseElement[] = [];
    for (const el of Object.values(elements)) {
      if (el.levelId !== levelId || hiddenElementIds?.has(el.id)) continue;
      onLevel.push(el);
    }
    return onLevel;
  }, [elements, levelId, hiddenElementIds]);
}

const dummy = new THREE.Object3D();
const partPos = new THREE.Vector3();
const partQuat = new THREE.Quaternion();
const yawQuat = new THREE.Quaternion();
const euler = new THREE.Euler();
const yawAxis = new THREE.Vector3(0, 1, 0);
const tint = new THREE.Color();

interface BakedPart {
  elementId: string;
  color: string;
  position: [number, number, number];
  quaternion: [number, number, number, number];
  /** Metres. For tapered cylinders X/Z are 1 (profile is baked in geometry). */
  scale: [number, number, number];
}

interface PartBucket {
  key: string;
  geometry: "box" | "unitCyl" | { tapered: { radiusTopM: number; radiusBottomM: number; segments: number } };
  roughness: number;
  metalness: number;
  twoSided: boolean;
  items: BakedPart[];
}

function bucketKey(
  geometry: PartBucket["geometry"],
  part: KitPart,
): string {
  const geomKey =
    geometry === "box"
      ? "box"
      : geometry === "unitCyl"
        ? "cyl"
        : `t|${geometry.tapered.radiusTopM.toFixed(4)}|${geometry.tapered.radiusBottomM.toFixed(4)}|${geometry.tapered.segments}`;
  return [
    geomKey,
    (part.roughness ?? 0.55).toFixed(2),
    (part.metalness ?? 0.04).toFixed(2),
    part.twoSided ? "D" : "F",
  ].join("|");
}

/** Flatten element-local mm parts into world-space baked instances, grouped by paint bucket. */
export function bakeKitParts(elements: readonly KitElementInstance[]): PartBucket[] {
  const buckets = new Map<string, PartBucket>();
  for (const el of elements) {
    yawQuat.setFromAxisAngle(yawAxis, el.yaw);
    for (const part of el.parts) {
      const tapered =
        part.kind === "cyl" && Math.abs(part.size[0] - part.size[1]) > 1e-9;
      const geometry: PartBucket["geometry"] = tapered
        ? {
            tapered: {
              radiusTopM: m(part.size[0]),
              radiusBottomM: m(part.size[1]),
              segments: part.segments ?? 16,
            },
          }
        : part.kind === "box"
          ? "box"
          : "unitCyl";
      const key = bucketKey(geometry, part);
      let bucket = buckets.get(key);
      if (!bucket) {
        bucket = {
          key,
          geometry,
          roughness: part.roughness ?? 0.55,
          metalness: part.metalness ?? 0.04,
          twoSided: part.twoSided ?? false,
          items: [],
        };
        buckets.set(key, bucket);
      }
      partPos.set(m(part.pos[0]), m(part.pos[1]), m(part.pos[2])).applyQuaternion(yawQuat);
      if (part.rot) {
        euler.set(part.rot[0], part.rot[1], part.rot[2]);
        partQuat.setFromEuler(euler).premultiply(yawQuat);
      } else {
        partQuat.copy(yawQuat);
      }
      const scale: [number, number, number] =
        part.kind === "box"
          ? [m(part.size[0]), m(part.size[1]), m(part.size[2])]
          : tapered
            ? [1, m(part.size[2]), 1]
            : [m(part.size[0]) * 2, m(part.size[2]), m(part.size[0]) * 2];
      bucket.items.push({
        elementId: el.id,
        color: part.color,
        position: [el.origin[0] + partPos.x, el.origin[1] + partPos.y, el.origin[2] + partPos.z],
        quaternion: [partQuat.x, partQuat.y, partQuat.z, partQuat.w],
        scale,
      });
    }
  }
  return [...buckets.values()];
}

/**
 * Axis-aligned pick box per element, derived from the same parts the batch
 * draws. Conservative by half a part dimension; hover lands where the paint is.
 */
export function kitProxyItems(elements: readonly KitElementInstance[]): KitProxyItem[] {
  const out: KitProxyItem[] = [];
  const corner = new THREE.Vector3();
  const q = new THREE.Quaternion();
  const e = new THREE.Euler();
  for (const el of elements) {
    yawQuat.setFromAxisAngle(yawAxis, el.yaw);
    let minX = Infinity;
    let minY = Infinity;
    let minZ = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    let maxZ = -Infinity;
    let any = false;
    for (const part of el.parts) {
      const hx =
        part.kind === "box" ? m(part.size[0]) / 2 : m(Math.max(part.size[0], part.size[1]));
      // Box size is [x, y, z]; cylinder size is [radiusTop, radiusBottom, height].
      const hy = part.kind === "box" ? m(part.size[1]) / 2 : m(part.size[2]) / 2;
      const hz =
        part.kind === "box" ? m(part.size[2]) / 2 : m(Math.max(part.size[0], part.size[1]));
      if (part.rot) {
        e.set(part.rot[0], part.rot[1], part.rot[2]);
        q.setFromEuler(e).premultiply(yawQuat);
      } else {
        q.copy(yawQuat);
      }
      partPos.set(m(part.pos[0]), m(part.pos[1]), m(part.pos[2])).applyQuaternion(yawQuat);
      for (const sx of [-1, 1]) {
        for (const sy of [-1, 1]) {
          for (const sz of [-1, 1]) {
            corner.set(hx * sx, hy * sy, hz * sz).applyQuaternion(q);
            const wx = el.origin[0] + partPos.x + corner.x;
            const wy = el.origin[1] + partPos.y + corner.y;
            const wz = el.origin[2] + partPos.z + corner.z;
            minX = Math.min(minX, wx);
            minY = Math.min(minY, wy);
            minZ = Math.min(minZ, wz);
            maxX = Math.max(maxX, wx);
            maxY = Math.max(maxY, wy);
            maxZ = Math.max(maxZ, wz);
            any = true;
          }
        }
      }
    }
    if (!any) continue;
    out.push({
      id: el.id,
      position: [(minX + maxX) / 2, (minY + maxY) / 2, (minZ + maxZ) / 2],
      scale: [
        Math.max(maxX - minX, 0.05),
        Math.max(maxY - minY, 0.05),
        Math.max(maxZ - minZ, 0.05),
      ],
    });
  }
  return out;
}

function BucketMesh({
  bucket,
  opacity,
  inactiveIds,
}: {
  bucket: PartBucket;
  opacity: number;
  inactiveIds: ReadonlySet<string>;
}) {
  const ref = useRef<THREE.InstancedMesh>(null);
  const geometry =
    bucket.geometry === "box"
      ? sharedBoxGeometry()
      : bucket.geometry === "unitCyl"
        ? sharedCylinderGeometry()
        : taperedCylinderGeometry(
            bucket.geometry.tapered.radiusTopM,
            bucket.geometry.tapered.radiusBottomM,
            bucket.geometry.tapered.segments,
          );
  const material = sharedStandardMaterial({
    color: "#ffffff",
    roughness: bucket.roughness,
    metalness: bucket.metalness,
    opacity,
    twoSided: bucket.twoSided,
  });
  const { items } = bucket;
  useLayoutEffect(() => {
    const mesh = ref.current;
    if (!mesh) return;
    for (let i = 0; i < items.length; i += 1) {
      const item = items[i]!;
      if (inactiveIds.has(item.elementId)) {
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
      mesh.setColorAt(i, tint.set(item.color));
    }
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    mesh.computeBoundingSphere();
  }, [items, inactiveIds]);
  if (items.length === 0) return null;
  return (
    <instancedMesh
      key={`${bucket.key}:${items.length}`}
      ref={ref}
      args={[geometry, material, items.length]}
      castShadow
      receiveShadow
      raycast={() => null}
      frustumCulled={false}
    />
  );
}

export function KitPartsBatch({
  elements,
  opacity,
  inactiveIds,
}: {
  elements: readonly KitElementInstance[];
  opacity: number;
  inactiveIds: ReadonlySet<string>;
}) {
  const buckets = useMemo(() => bakeKitParts(elements), [elements]);
  return (
    <group>
      {buckets.map((bucket) => (
        <BucketMesh key={bucket.key} bucket={bucket} opacity={opacity} inactiveIds={inactiveIds} />
      ))}
    </group>
  );
}

export function KitPickProxies({
  elements,
  onSelect,
  onHover,
}: {
  elements: readonly KitElementInstance[];
  onSelect: (id: string) => void;
  onHover: (id: string | null) => void;
}) {
  const ref = useRef<THREE.InstancedMesh>(null);
  const actions = useSelectableActions();
  const items = useMemo(() => kitProxyItems(elements), [elements]);
  useLayoutEffect(() => {
    const mesh = ref.current;
    if (!mesh) return;
    for (let i = 0; i < items.length; i += 1) {
      const item = items[i]!;
      dummy.position.fromArray(item.position);
      dummy.quaternion.identity();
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
