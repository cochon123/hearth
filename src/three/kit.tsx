"use client";

import { useEffect, useMemo, type ReactNode } from "react";
import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { glassMaterial } from "@hearth/look";
import { m } from "./geometry";

/**
 * Frontier rule #1: never allocate per mesh. The Roosevelt house builds ~3900
 * geometries and one material per mesh; every orbit frame then pays state
 * churn for thousands of draw states. Unit geometries are shared singletons
 * and materials are cached by paint bucket, so a mesh is a transform plus a
 * pointer into shared GPU state.
 */

let sharedBox: THREE.BoxGeometry | null = null;
let sharedCyl12: THREE.CylinderGeometry | null = null;

export function sharedBoxGeometry(): THREE.BoxGeometry {
  sharedBox ??= new THREE.BoxGeometry(1, 1, 1);
  return sharedBox;
}

export function sharedCylinderGeometry(): THREE.CylinderGeometry {
  sharedCyl12 ??= new THREE.CylinderGeometry(1, 1, 1, 12);
  return sharedCyl12;
}

interface SharedMaterialKey {
  color: string;
  roughness?: number;
  metalness?: number;
  opacity?: number;
  twoSided?: boolean;
  emissive?: string;
  intensity?: number;
  /**
   * Highlight pass over merged static shells. Offset materials sort above the
   * coplanar base without a depth fight; the base never rebuilds on
   * select/hover, which is what keeps picking under a millisecond.
   */
  overlay?: boolean;
}

const materialCache = new Map<string, THREE.MeshStandardMaterial>();

function materialCacheKey(key: Required<Omit<SharedMaterialKey, "twoSided" | "overlay">> & { twoSided: boolean; overlay: boolean }): string {
  return [
    key.color,
    key.roughness.toFixed(3),
    key.metalness.toFixed(3),
    key.opacity.toFixed(3),
    key.twoSided ? "D" : "F",
    key.emissive,
    key.intensity.toFixed(3),
    key.overlay ? "O" : "B",
  ].join("|");
}

let sharedPick: THREE.MeshBasicMaterial | null = null;

/**
 * Invisible pick-proxy material. Raycast still hits the geometry (three only
 * skips `visible={false}` objects, not zero-output materials), while the GPU
 * writes nothing: no color, no depth.
 */
export function sharedPickMaterial(): THREE.MeshBasicMaterial {
  sharedPick ??= new THREE.MeshBasicMaterial({
    transparent: true,
    opacity: 0,
    depthWrite: false,
    colorWrite: false,
  });
  return sharedPick;
}

export function sharedStandardMaterial(input: SharedMaterialKey): THREE.MeshStandardMaterial {
  const key = {
    color: input.color,
    roughness: input.roughness ?? 0.55,
    metalness: input.metalness ?? 0.04,
    opacity: input.opacity ?? 1,
    twoSided: input.twoSided ?? false,
    emissive: input.emissive ?? "#000000",
    intensity: input.intensity ?? 0,
    overlay: input.overlay ?? false,
  };
  const cacheKey = materialCacheKey(key);
  let mat = materialCache.get(cacheKey);
  if (!mat) {
    mat = new THREE.MeshStandardMaterial({
      color: key.color,
      roughness: key.roughness,
      metalness: key.metalness,
      transparent: key.opacity < 0.99,
      opacity: key.opacity,
      side: key.twoSided ? THREE.DoubleSide : THREE.FrontSide,
      emissive: key.emissive,
      emissiveIntensity: key.intensity,
      depthWrite: key.opacity > 0.45,
      polygonOffset: key.overlay,
      polygonOffsetFactor: key.overlay ? -4 : 0,
      polygonOffsetUnits: key.overlay ? -4 : 0,
    });
    materialCache.set(cacheKey, mat);
  }
  return mat;
}

/** Window glass for the outside view (see `glassMaterial` in the look package). */
export const sharedGlassMaterial = glassMaterial;

export function StdMat({
  color,
  roughness = 0.55,
  metalness = 0.04,
  opacity = 1,
  twoSided = false,
  emissive = "#000000",
  intensity = 0,
  overlay = false,
}: {
  color: string;
  roughness?: number;
  metalness?: number;
  opacity?: number;
  twoSided?: boolean;
  emissive?: string;
  intensity?: number;
  overlay?: boolean;
}) {
  const material = sharedStandardMaterial({ color, roughness, metalness, opacity, twoSided, emissive, intensity, overlay });
  // Shared across every mesh in the bucket: no per-mesh material compile,
  // no per-frame uniform churn beyond the bucket count.
  return <primitive object={material} attach="material" />;
}

/** Tapered cylinders cannot ride the unit geometry; cache by profile (capped). */
const taperedCylCache = new Map<string, THREE.CylinderGeometry>();
const TAPERED_CYL_CACHE_CAP = 96;

export function taperedCylinderGeometry(radiusTopM: number, radiusBottomM: number, segments: number): THREE.CylinderGeometry {
  const key = `${radiusTopM.toFixed(4)}|${radiusBottomM.toFixed(4)}|${segments}`;
  let geom = taperedCylCache.get(key);
  if (!geom) {
    if (taperedCylCache.size >= TAPERED_CYL_CACHE_CAP) {
      const oldest = taperedCylCache.keys().next().value;
      if (oldest !== undefined) {
        taperedCylCache.get(oldest)?.dispose();
        taperedCylCache.delete(oldest);
      }
    }
    geom = new THREE.CylinderGeometry(radiusTopM, radiusBottomM, 1, segments);
    taperedCylCache.set(key, geom);
  }
  return geom;
}

export function Box({
  size,
  position,
  rotation,
  color,
  roughness,
  metalness,
  opacity = 1,
  twoSided,
  emissive,
  intensity,
  overlay = false,
  receiveShadow = true,
}: {
  size: [number, number, number];
  position?: [number, number, number];
  rotation?: [number, number, number];
  color: string;
  roughness?: number;
  metalness?: number;
  opacity?: number;
  twoSided?: boolean;
  emissive?: string;
  intensity?: number;
  overlay?: boolean;
  receiveShadow?: boolean;
}) {
  // Unit box + mesh scale: one geometry for the whole house instead of one
  // allocation per part (the old <boxGeometry args> path).
  return (
    <mesh position={position} rotation={rotation} scale={size} geometry={sharedBoxGeometry()} castShadow receiveShadow={receiveShadow}>
      <StdMat
        color={color}
        roughness={roughness}
        metalness={metalness}
        opacity={opacity}
        twoSided={twoSided}
        emissive={emissive}
        intensity={intensity}
        overlay={overlay}
      />
    </mesh>
  );
}

export type BoxPart = {
  size: [number, number, number];
  position: [number, number, number];
  rotation?: [number, number, number];
  color: string;
};

/**
 * Many boxes drawn as one mesh per colour: a stair's forty treads, risers and
 * balusters cost the GPU two or three draws instead of forty. Pass a stable
 * `parts` array (memoized); `color` repaints every part, e.g. for selection.
 */
export function BoxBatch({
  parts,
  color,
  roughness,
  opacity = 1,
}: {
  parts: readonly BoxPart[];
  color?: string;
  roughness?: number;
  opacity?: number;
}) {
  const batches = useMemo(() => {
    const byColor = new Map<string, THREE.BufferGeometry[]>();
    const matrix = new THREE.Matrix4();
    const rotation = new THREE.Quaternion();
    const euler = new THREE.Euler();
    const position = new THREE.Vector3();
    const scale = new THREE.Vector3();
    for (const part of parts) {
      euler.set(...(part.rotation ?? [0, 0, 0]));
      rotation.setFromEuler(euler);
      matrix.compose(position.set(...part.position), rotation, scale.set(...part.size));
      const geometry = sharedBoxGeometry().clone().applyMatrix4(matrix);
      const list = byColor.get(part.color);
      if (list) list.push(geometry);
      else byColor.set(part.color, [geometry]);
    }
    return [...byColor].map(([partColor, list]) => {
      const merged = list.length === 1 ? list[0] : mergeGeometries(list, false);
      if (list.length > 1) for (const geometry of list) geometry.dispose();
      return { color: partColor, geometry: merged };
    });
  }, [parts]);
  useEffect(() => () => batches.forEach((b) => b.geometry.dispose()), [batches]);
  return (
    <>
      {batches.map((b) => (
        <mesh key={b.color} geometry={b.geometry} castShadow receiveShadow>
          <StdMat color={color ?? b.color} roughness={roughness} opacity={opacity} />
        </mesh>
      ))}
    </>
  );
}

export function Cyl({
  radiusTop,
  radiusBottom,
  height,
  position,
  rotation,
  color,
  roughness,
  metalness,
  opacity = 1,
  twoSided,
  emissive,
  intensity,
  overlay = false,
  segments = 16,
}: {
  radiusTop: number;
  radiusBottom?: number;
  height: number;
  position?: [number, number, number];
  rotation?: [number, number, number];
  color: string;
  roughness?: number;
  metalness?: number;
  opacity?: number;
  twoSided?: boolean;
  emissive?: string;
  intensity?: number;
  overlay?: boolean;
  segments?: number;
}) {
  const tapered = Math.abs(radiusTop - (radiusBottom ?? radiusTop)) > 1e-9;
  const geometry = tapered
    ? taperedCylinderGeometry(radiusTop, radiusBottom ?? radiusTop, segments)
    : sharedCylinderGeometry();
  // Straight cylinders ride the shared unit geometry via mesh scale; tapered
  // profiles use the capped cache. Unit height is 1 so Y scale is the height.
  const scale: [number, number, number] = tapered ? [1, height, 1] : [radiusTop * 2, height, radiusTop * 2];
  return (
    <mesh position={position} rotation={rotation} scale={scale} geometry={geometry} castShadow receiveShadow>
      <StdMat
        color={color}
        roughness={roughness}
        metalness={metalness}
        opacity={opacity}
        twoSided={twoSided}
        emissive={emissive}
        intensity={intensity}
        overlay={overlay}
      />
    </mesh>
  );
}

export type KitPart = {
  kind: "box" | "cyl";
  /** box: [x,y,z] mm; cyl: [radiusTop, radiusBottom, height] mm */
  size: [number, number, number];
  /** Centre in mm. Y is height above the floor. */
  pos: [number, number, number];
  rot?: [number, number, number];
  color: string;
  roughness?: number;
  metalness?: number;
  twoSided?: boolean;
  segments?: number;
};

export function Parts({
  parts,
  opacity = 1,
  emissive,
  intensity,
  overlay = false,
}: {
  parts: readonly KitPart[];
  opacity?: number;
  emissive?: string;
  intensity?: number;
  overlay?: boolean;
}): ReactNode {
  return (
    <>
      {parts.map((part, i) => {
        const position: [number, number, number] = [m(part.pos[0]), m(part.pos[1]), m(part.pos[2])];
        if (part.kind === "cyl") {
          return (
            <Cyl
              key={i}
              radiusTop={m(part.size[0])}
              radiusBottom={m(part.size[1])}
              height={m(part.size[2])}
              position={position}
              rotation={part.rot}
              color={part.color}
              roughness={part.roughness}
              metalness={part.metalness}
              opacity={opacity}
              twoSided={part.twoSided}
              emissive={emissive}
              intensity={intensity}
              overlay={overlay}
              segments={part.segments}
            />
          );
        }
        return (
          <Box
            key={i}
            size={[m(part.size[0]), m(part.size[1]), m(part.size[2])]}
            position={position}
            rotation={part.rot}
            color={part.color}
            roughness={part.roughness}
            metalness={part.metalness}
            opacity={opacity}
            twoSided={part.twoSided}
            emissive={emissive}
            intensity={intensity}
            overlay={overlay}
          />
        );
      })}
    </>
  );
}
