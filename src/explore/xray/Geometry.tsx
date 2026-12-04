"use client";

import { useEffect, useLayoutEffect, useMemo, useRef, type ReactNode } from "react";
import { useFrame } from "@react-three/fiber";
import { Line } from "@react-three/drei";
import { DoubleSide, ExtrudeGeometry, Group, InstancedMesh, Material, Mesh, Object3D, Shape } from "three";
import type { ZoneWorld } from "./annotations";
import { useReducedMotion } from "./motion";
import { structureMaterial, type XrayPaint } from "./paint";
import { dimensionSegments, type HighlightBox, type SceneDimension } from "./scene-specs";
import type { XrayBand } from "./specs";

/** Baselines and ticks share two screen-width batches: halo beneath architectural ink. */
export function Dimensions({ lines, color, halo, surface = false }: { lines: readonly SceneDimension[]; color: string; halo: string; surface?: boolean }) {
  const points = useMemo(() => dimensionSegments(lines), [lines]);
  if (!points.length) return null;
  return <group>
    <Line points={points} segments color={halo} lineWidth={surface ? 2 : 4} depthTest={surface} depthWrite={false} toneMapped={false} transparent opacity={0.82} renderOrder={100} raycast={() => undefined} />
    <Line points={points} segments color={color} lineWidth={surface ? 0.8 : 1.1} depthTest={surface} depthWrite={false} toneMapped={false} transparent renderOrder={101} raycast={() => undefined} />
  </group>;
}

function MemberBatch({ bands, color, throughGrade }: { bands: readonly XrayBand[]; color: string; throughGrade: boolean }) {
  const mesh = useRef<InstancedMesh>(null);
  const opacity = bands[0]?.opacity ?? 1;
  const material = useMemo(() => structureMaterial(color, opacity, throughGrade), [color, opacity, throughGrade]);
  useEffect(() => () => material.dispose(), [material]);
  useLayoutEffect(() => {
    if (!mesh.current) return;
    const transform = new Object3D();
    for (let i = 0; i < bands.length; i++) {
      const band = bands[i]!;
      transform.position.set(...band.position);
      transform.scale.set(...band.size);
      transform.rotation.set(...(band.rotation ?? [0, band.yaw, 0]));
      transform.updateMatrix();
      mesh.current.setMatrixAt(i, transform.matrix);
    }
    mesh.current.instanceMatrix.needsUpdate = true;
    mesh.current.computeBoundingSphere();
  }, [bands]);
  return <instancedMesh ref={mesh} args={[undefined, undefined, bands.length]} raycast={() => undefined} renderOrder={70}>
    <boxGeometry args={[1, 1, 1]} />
    <primitive object={material} attach="material" />
  </instancedMesh>;
}

/** Cut bearing bands and members are instanced by colour and opacity. */
export function Structure({ bands, paint }: { bands: readonly XrayBand[]; paint: XrayPaint }) {
  const batches = useMemo(() => {
    const groups = new Map<string, { bands: XrayBand[]; color: string; throughGrade: boolean }>();
    for (const band of bands) {
      const color = band.swatch === "post-timber" ? paint.postTimber : band.swatch === "post-steel" ? paint.postSteel : paint[band.swatch];
      const throughGrade = band.swatch === "footing";
      const key = `${color}:${band.opacity}:${throughGrade}`;
      let batch = groups.get(key);
      if (!batch) { batch = { bands: [], color, throughGrade }; groups.set(key, batch); }
      batch.bands.push(band);
    }
    return groups;
  }, [bands, paint]);
  return <group>{Array.from(batches, ([key, batch]) => <MemberBatch key={key} {...batch} />)}</group>;
}

function setMaterialOpacity(material: Material, opacity: number): void {
  material.opacity = opacity;
}

/** Fade geometry once on arrival; reduced motion shows the final shape immediately. */
export function FadeIn({ children }: { children: ReactNode }) {
  const group = useRef<Group>(null);
  const state = useRef({ elapsed: 0, done: false, materials: [] as { material: Material; opacity: number }[] });
  const reducedMotion = useReducedMotion();
  useLayoutEffect(() => {
    const materials: { material: Material; opacity: number }[] = [];
    group.current?.traverse((object) => {
      if (object instanceof Mesh) {
        for (const material of Array.isArray(object.material) ? object.material : [object.material]) {
          materials.push({ material, opacity: material.opacity });
          if (!reducedMotion) material.opacity = 0;
        }
      }
    });
    state.current = { elapsed: 0, done: reducedMotion, materials };
    return () => { for (const entry of materials) entry.material.opacity = entry.opacity; };
  }, [reducedMotion]);
  useFrame((_, delta) => {
    const current = state.current;
    if (current.done) return;
    current.elapsed += delta;
    const t = reducedMotion ? 1 : Math.min(1, current.elapsed / 0.25);
    const fade = 1 - (1 - t) ** 3;
    for (const entry of current.materials) setMaterialOpacity(entry.material, entry.opacity * fade);
    current.done = t === 1;
  });
  return <group ref={group}>{children}</group>;
}

/** Soft fill plus a thin outline makes a focused element readable through its walls. */
export function Highlight({ box }: { box: HighlightBox }) {
  const points = useMemo(() => {
    const [x, y, z] = box.size.map((value) => value / 2);
    const corners: [number, number, number][] = [
      [-x!, -y!, -z!], [x!, -y!, -z!], [x!, -y!, z!], [-x!, -y!, z!],
      [-x!, y!, -z!], [x!, y!, -z!], [x!, y!, z!], [-x!, y!, z!],
    ];
    const edges = [[0, 1], [1, 2], [2, 3], [3, 0], [4, 5], [5, 6], [6, 7], [7, 4], [0, 4], [1, 5], [2, 6], [3, 7]];
    return edges.flatMap(([a, b]) => [corners[a!]!, corners[b!]!]);
  }, [box.size]);
  return <FadeIn><group position={[...box.position]}>
    <mesh scale={[...box.size]} raycast={() => undefined} renderOrder={90}>
      <boxGeometry args={[1, 1, 1]} />
      <meshBasicMaterial color={box.color} opacity={0.045} transparent depthTest={false} depthWrite={false} side={DoubleSide} toneMapped={false} />
    </mesh>
    <Line points={points} segments color={box.color} lineWidth={5} transparent opacity={0.12} depthTest={false} depthWrite={false} toneMapped={false} renderOrder={91} raycast={() => undefined} />
    <Line points={points} segments color={box.color} lineWidth={1} transparent opacity={0.6} depthTest={false} depthWrite={false} toneMapped={false} renderOrder={92} raycast={() => undefined} />
  </group></FadeIn>;
}

/** Zones retain their true concave footprint and floor elevation. */
export function Zone({ zone, color }: { zone: ZoneWorld; color: string }) {
  const geometry = useMemo(() => {
    const shape = new Shape();
    zone.polygon.forEach((point, i) => {
      if (i === 0) shape.moveTo(point.x / 1000, -point.y / 1000);
      else shape.lineTo(point.x / 1000, -point.y / 1000);
    });
    shape.closePath();
    const result = new ExtrudeGeometry(shape, { depth: zone.heightMm / 1000, bevelEnabled: false, steps: 1 });
    result.rotateX(-Math.PI / 2);
    result.translate(0, zone.baseMm / 1000 + 0.005, 0);
    return result;
  }, [zone]);
  useEffect(() => () => geometry.dispose(), [geometry]);
  return <FadeIn><mesh geometry={geometry} raycast={() => undefined} renderOrder={85}>
    <meshBasicMaterial color={color} transparent opacity={0.09} depthTest={false} depthWrite={false} side={DoubleSide} toneMapped={false} />
  </mesh></FadeIn>;
}
