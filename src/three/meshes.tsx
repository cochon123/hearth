"use client";

import { createContext, useContext, useEffect, useMemo, memo } from "react";
import * as THREE from "three";
import { Html } from "@react-three/drei";
import { isBeam, isDoor, isPost, isRoof, isRoom, isWall, isWindow } from "@/core/model/guards";
import { polygonCentroid } from "@/core/geometry/polygons";
import { midpoint } from "@/core/geometry/points";
import { distanceToSegment, pointAlongSegment, segmentLength } from "@/core/geometry/segments";
import { findWallJoins, wallRunPolygon, type WallJoin } from "@/core/geometry/walls";
import type { BeamElement, DoorElement, HouseElement, PostElement, RoofElement, RoomElement, WallElement, WindowElement } from "@/core/model/elements";
import type { HouseModel, Level } from "@/core/model/types";
import { sortedLevels } from "@/core/model/types";
import { stairPlanBetween } from "@/core/model/queries";
import type { StairPlan } from "@/core/geometry/stairs";
import { useDocumentTheme } from "@/editor/use-document-theme";
import { sceneAgentEmissive, scenePaintFor } from "./scene-paint";
import type { SceneAgentKind } from "./scene-paint";
import {
  planToWorld,
  quatAlong,
  wallBoxesMinusOpenings,
  type OpeningCut,
} from "./geometry";
import { Box, StdMat, sharedBoxGeometry, sharedGlassMaterial, sharedStandardMaterial } from "./kit";
import { doorInstances, openingDetail, windowInstances, type UnitBoxInstance } from "./opening-parts";
import { StairArrival, StairFlight, stairwellOpeningMm } from "./stairs";
import {
  ArchitectureOverlay,
  EMPTY_CUTS,
  InstancedOpenings,
  MergedWallShells,
  ArchitecturePickProxies,
  architecturePickItems,
  type ArchitectureOverlayLists,
} from "./batched-architecture";
import { Selectable, useSceneHovered, useSceneHoveredAmong } from "./selectable";
import { planPolygonForShape } from "./winding";
import { buildRoofGeometry, withSoffitGroup } from "./roof-geometry";
import { withPlanarUv } from "@hearth/look";
import { exteriorFacesOf, roofCoveringsOf } from "./look/exterior";
import { useCladding } from "./look/use-cladding";
import type { ExploreMaterialKey } from "@/explore/contracts";

const planeGeometries = new Map<string, THREE.PlaneGeometry>();

export function sharedPlaneGeometry(width: number, height: number): THREE.PlaneGeometry {
  const key = `${width}:${height}`;
  let geom = planeGeometries.get(key);
  if (!geom) {
    geom = new THREE.PlaneGeometry(width, height);
    planeGeometries.set(key, geom);
  }
  return geom;
}

const AgentHighlightCtx = createContext<ReadonlyMap<string, SceneAgentKind> | undefined>(undefined);

function useSceneEmissive(id: string, selected: boolean) {
  const highlights = useContext(AgentHighlightCtx);
  const hovered = useSceneHovered(id);
  const paint = scenePaintFor(useDocumentTheme());
  const glow = sceneAgentEmissive(paint, highlights?.get(id), selected, hovered);
  return { paint, ...glow };
}

export { quatAlong };

/** Shared with the batched static-shell cache (input equality without rebuilds). */
export function sameJoin(a?: WallJoin, b?: WallJoin): boolean {
  if (a === b) return true;
  if (!a || !b) return false;
  return (
    a.kind === b.kind &&
    a.thicknessMm === b.thicknessMm &&
    a.a.x === b.a.x &&
    a.a.y === b.a.y &&
    a.b.x === b.b.x &&
    a.b.y === b.b.y
  );
}

/** Shared with the batched renderer so merged static shells match WallSolids exactly. */
export function extrudePlanFootprint(
  polygon: { x: number; y: number }[],
  bottomMm: number,
  heightMm: number,
): THREE.ExtrudeGeometry | null {
  if (polygon.length < 3 || heightMm < 0.5) return null;
  const pts = planPolygonForShape(polygon);
  const shape = new THREE.Shape();
  shape.moveTo(pts[0]!.x * 0.001, pts[0]!.y * 0.001);
  for (let i = 1; i < pts.length; i += 1) {
    shape.lineTo(pts[i]!.x * 0.001, pts[i]!.y * 0.001);
  }
  shape.closePath();
  const g = new THREE.ExtrudeGeometry(shape, { depth: heightMm * 0.001, bevelEnabled: false });
  g.rotateX(-Math.PI / 2);
  g.translate(0, bottomMm * 0.001, 0);
  g.computeVertexNormals();
  return g;
}

/** Shared with the batched static-shell cache (input equality without rebuilds). */
export function sameCuts(a: OpeningCut[], b: OpeningCut[]): boolean {
  if (a === b) return true;
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) {
    const left = a[i]!;
    const right = b[i]!;
    if (
      left.kind !== right.kind ||
      left.offsetMm !== right.offsetMm ||
      left.widthMm !== right.widthMm ||
      left.heightMm !== right.heightMm ||
      left.sillHeightMm !== right.sillHeightMm
    ) {
      return false;
    }
  }
  return true;
}

const WallSolids = memo(function WallSolids({
  wall,
  openings,
  joinA,
  joinB,
  levelElevationMm,
  opacity,
  selected,
  onSelect,
  onHover,
  overlay = false,
  inert = false,
}: {
  wall: WallElement;
  openings: OpeningCut[];
  joinA?: WallJoin;
  joinB?: WallJoin;
  levelElevationMm: number;
  opacity: number;
  selected: boolean;
  onSelect: (id: string) => void;
  onHover: (id: string | null) => void;
  overlay?: boolean;
  inert?: boolean;
}) {
  const boxes = useMemo(
    () => wallBoxesMinusOpenings(segmentLength(wall.a, wall.b), wall.heightMm, openings),
    [wall.a, wall.b, wall.heightMm, openings],
  );
  const extrudes = useMemo(() => {
    const items: { key: number; geom: THREE.ExtrudeGeometry }[] = [];
    for (let i = 0; i < boxes.length; i += 1) {
      const box = boxes[i]!;
      const h = box.topMm - box.bottomMm;
      const fullHeight = box.bottomMm <= 0.5 && Math.abs(box.topMm - wall.heightMm) < 0.5;
      if (!fullHeight || box.endMm - box.startMm < 8 || h < 0.5) continue;
      const poly = wallRunPolygon(
        wall.a,
        wall.b,
        wall.thicknessMm,
        box.startMm,
        box.endMm,
        joinA,
        joinB,
      );
      const geom = extrudePlanFootprint(poly, levelElevationMm + box.bottomMm, h);
      if (geom) items.push({ key: i, geom });
    }
    return items;
  }, [boxes, wall.a, wall.b, wall.thicknessMm, wall.heightMm, joinA, joinB, levelElevationMm]);
  useEffect(() => {
    return () => {
      for (const item of extrudes) item.geom.dispose();
    };
  }, [extrudes]);
  const { paint, emissive, intensity } = useSceneEmissive(wall.id, selected);
  const color = wall.wallRole === "external" ? paint.wallExternal : paint.wallInternal;
  const extrudedKeys = new Set(extrudes.map((item) => item.key));
  const offsetProps = overlay
    ? { polygonOffset: true as const, polygonOffsetFactor: -4, polygonOffsetUnits: -4 }
    : { polygonOffset: false as const, polygonOffsetFactor: 0, polygonOffsetUnits: 0 };
  return (
    <Selectable id={wall.id} selected={selected} onSelect={onSelect} onHover={onHover} inert={inert}>
      {extrudes.map((item) => (
        <mesh
          key={`e-${item.key}`}
          geometry={item.geom}
          castShadow
          receiveShadow
          userData={{ id: wall.id, name: wall.name ?? "Wall" }}
        >
          <meshStandardMaterial
            color={color}
            roughness={0.82}
            metalness={0.04}
            emissive={emissive}
            emissiveIntensity={intensity}
            transparent={opacity < 0.99}
            opacity={opacity}
            depthWrite={opacity > 0.5}
            side={THREE.DoubleSide}
            {...offsetProps}
          />
        </mesh>
      ))}
      {boxes.map((box, i) => {
        if (extrudedKeys.has(i)) return null;
        const a = pointAlongSegment(wall.a, wall.b, box.startMm);
        const b = pointAlongSegment(wall.a, wall.b, box.endMm);
        const len = segmentLength(a, b);
        if (len < 8) return null;
        const h = box.topMm - box.bottomMm;
        const mid = midpoint(a, b);
        const pos = planToWorld(mid.x, mid.y, levelElevationMm + box.bottomMm + h / 2);
        const q = quatAlong(a, b);
        return (
          <mesh
            key={i}
            position={pos}
            quaternion={q}
            castShadow
            receiveShadow
            userData={{ id: wall.id, name: wall.name ?? "Wall" }}
          >
            <boxGeometry args={[len * 0.001, h * 0.001, wall.thicknessMm * 0.001]} />
            <meshStandardMaterial
              color={color}
              roughness={0.82}
              metalness={0.04}
              emissive={emissive}
              emissiveIntensity={intensity}
              transparent={opacity < 0.99}
              opacity={opacity}
              depthWrite={opacity > 0.5}
              side={THREE.DoubleSide}
              {...offsetProps}
            />
          </mesh>
        );
      })}
    </Selectable>
  );
}, (prev, next) => (
  prev.wall === next.wall &&
  prev.levelElevationMm === next.levelElevationMm &&
  prev.opacity === next.opacity &&
  prev.selected === next.selected &&
  prev.onSelect === next.onSelect &&
  prev.onHover === next.onHover &&
  prev.overlay === next.overlay &&
  prev.inert === next.inert &&
  sameCuts(prev.openings, next.openings) &&
  sameJoin(prev.joinA, next.joinA) &&
  sameJoin(prev.joinB, next.joinB)
));

export { WallSolids };

/**
 * An opening drawn in detail for selection and hover: the very same parts the
 * batched shells draw (see opening-parts), with the highlight on them.
 */
function OpeningParts({
  id,
  name,
  parts,
  opacity,
  selected,
  onSelect,
  onHover,
  overlay,
  inert,
}: {
  id: string;
  name: string;
  parts: { opaque: readonly UnitBoxInstance[]; glass: readonly UnitBoxInstance[] };
  opacity: number;
  selected: boolean;
  onSelect: (id: string) => void;
  onHover: (id: string | null) => void;
  overlay: boolean;
  inert: boolean;
}) {
  const { emissive, intensity } = useSceneEmissive(id, selected);
  const glass = sharedGlassMaterial(opacity);
  return (
    <Selectable id={id} selected={selected} onSelect={onSelect} onHover={onHover} inert={inert}>
      <group userData={{ id, name }}>
        {parts.opaque.map((part, i) => (
          <mesh key={i} geometry={sharedBoxGeometry()} position={part.position} quaternion={part.quaternion} scale={part.scale} castShadow>
            <StdMat color={part.color} roughness={0.5} metalness={0.06} opacity={opacity} emissive={emissive} intensity={intensity} overlay={overlay} twoSided />
          </mesh>
        ))}
        {parts.glass.map((part, i) => (
          <mesh key={`g${i}`} geometry={sharedBoxGeometry()} position={part.position} quaternion={part.quaternion} scale={part.scale} material={glass} />
        ))}
      </group>
    </Selectable>
  );
}

const WindowPane = memo(function WindowPane({
  wall,
  win,
  levelElevationMm,
  opacity,
  selected,
  onSelect,
  onHover,
  overlay = false,
  inert = false,
}: {
  wall: WallElement;
  win: WindowElement;
  levelElevationMm: number;
  opacity: number;
  selected: boolean;
  onSelect: (id: string) => void;
  onHover: (id: string | null) => void;
  overlay?: boolean;
  inert?: boolean;
}) {
  const parts = useMemo(() => windowInstances(wall, win, levelElevationMm, openingDetail()), [wall, win, levelElevationMm]);
  return <OpeningParts id={win.id} name={win.name ?? "Window"} parts={parts} opacity={opacity} selected={selected} onSelect={onSelect} onHover={onHover} overlay={overlay} inert={inert} />;
});

const DoorSet = memo(function DoorSet({
  wall,
  door,
  levelElevationMm,
  opacity,
  selected,
  onSelect,
  onHover,
  overlay = false,
  inert = false,
}: {
  wall: WallElement;
  door: DoorElement;
  levelElevationMm: number;
  opacity: number;
  selected: boolean;
  onSelect: (id: string) => void;
  onHover: (id: string | null) => void;
  overlay?: boolean;
  inert?: boolean;
}) {
  const parts = useMemo(() => doorInstances(wall, door, levelElevationMm, openingDetail()), [wall, door, levelElevationMm]);
  return <OpeningParts id={door.id} name={door.name ?? "Door"} parts={parts} opacity={opacity} selected={selected} onSelect={onSelect} onHover={onHover} overlay={overlay} inert={inert} />;
});

export { DoorSet, WindowPane };

const FloorSlab = memo(function FloorSlab({
  polygon,
  elevationMm,
  opacity,
  id,
  name,
  selected,
  onSelect,
  onHover,
  holes,
}: {
  polygon: { x: number; y: number }[];
  elevationMm: number;
  opacity: number;
  id: string;
  name: string;
  selected: boolean;
  onSelect: (id: string) => void;
  onHover: (id: string | null) => void;
  /** Plan-millimetre rects cut out of the slab (stairwells). */
  holes?: { x0: number; x1: number; y0: number; y1: number }[];
}) {
  const geom = useMemo(() => {
    if (polygon.length < 3) return null;
    const pts = planPolygonForShape(polygon);
    const shape = new THREE.Shape();
    shape.moveTo(pts[0]!.x * 0.001, pts[0]!.y * 0.001);
    for (let i = 1; i < pts.length; i += 1) {
      shape.lineTo(pts[i]!.x * 0.001, pts[i]!.y * 0.001);
    }
    shape.closePath();
    for (const h of holes ?? []) {
      if (h.x1 - h.x0 < 100 || h.y1 - h.y0 < 100) continue;
      const hole = new THREE.Path();
      hole.moveTo(h.x0 * 0.001, -h.y0 * 0.001);
      hole.lineTo(h.x1 * 0.001, -h.y0 * 0.001);
      hole.lineTo(h.x1 * 0.001, -h.y1 * 0.001);
      hole.lineTo(h.x0 * 0.001, -h.y1 * 0.001);
      hole.closePath();
      shape.holes.push(hole);
    }
    const g = new THREE.ExtrudeGeometry(shape, { depth: 0.08, bevelEnabled: false });
    g.rotateX(-Math.PI / 2);
    g.translate(0, elevationMm * 0.001, 0);
    g.computeVertexNormals();
    return g;
  }, [polygon, elevationMm, holes]);
  useEffect(() => {
    return () => {
      geom?.dispose();
    };
  }, [geom]);
  const { emissive, intensity } = useSceneEmissive(id, selected);
  if (!geom) return null;
  return (
    <Selectable id={id} selected={selected} onSelect={onSelect} onHover={onHover}>
      <mesh geometry={geom} receiveShadow userData={{ id, name }}>
        <meshStandardMaterial
          color="#7a624e"
          roughness={0.78}
          metalness={0.02}
          emissive={emissive}
          emissiveIntensity={intensity}
          transparent={opacity < 0.99}
          opacity={opacity}
          depthWrite={opacity > 0.5}
          side={THREE.DoubleSide}
        />
      </mesh>
    </Selectable>
  );
});

const RoofMesh = memo(function RoofMesh({
  roof,
  covering,
  elevationMm,
  opacity,
  selected,
  onSelect,
  onHover,
}: {
  roof: RoofElement;
  /** What the roof is covered with; omitted: a plain coloured roof. */
  covering?: ExploreMaterialKey;
  elevationMm: number;
  opacity: number;
  selected: boolean;
  onSelect: (id: string) => void;
  onHover: (id: string | null) => void;
}) {
  const geom = useMemo(() => withPlanarUv(withSoffitGroup(buildRoofGeometry(roof, elevationMm))), [roof, elevationMm]);
  useEffect(() => {
    return () => {
      geom.dispose();
    };
  }, [geom]);
  // Gutters + downspouts on rectangular pitched roofs: eave boxes just under
  // the roof edge and one downspout per corner running to grade. Each spout
  // rises into its gutter so the joint reads connected, never gapped.
  const drainage = useMemo(() => {
    if (roof.polygon.length !== 4 || roof.roofType === "flat") return null;
    const xs = roof.polygon.map((p) => p.x);
    const ys = roof.polygon.map((p) => p.y);
    const minX = Math.min(...xs);
    const maxX = Math.max(...xs);
    const minY = Math.min(...ys);
    const maxY = Math.max(...ys);
    const axisAligned = xs.every((x) => Math.abs(x - minX) < 50 || Math.abs(x - maxX) < 50) &&
      ys.every((y) => Math.abs(y - minY) < 50 || Math.abs(y - maxY) < 50);
    if (!axisAligned || maxX - minX < 2000 || maxY - minY < 2000) return null;
    const eaveY = elevationMm * 0.001 - 0.08;
    const x0 = minX * 0.001;
    const x1 = maxX * 0.001;
    const z0 = minY * 0.001;
    const z1 = maxY * 0.001;
    const gutters: { size: [number, number, number]; position: [number, number, number] }[] = [
      // Long runs span corner to corner; side runs butt into their inner
      // faces so no notch is left open at the corners.
      { size: [(x1 - x0) + 0.32, 0.14, 0.12], position: [(x0 + x1) / 2, eaveY, z0 - 0.1] },
      { size: [(x1 - x0) + 0.32, 0.14, 0.12], position: [(x0 + x1) / 2, eaveY, z1 + 0.1] },
      { size: [0.12, 0.14, (z1 - z0) + 0.08], position: [x0 - 0.1, eaveY, (z0 + z1) / 2] },
      { size: [0.12, 0.14, (z1 - z0) + 0.08], position: [x1 + 0.1, eaveY, (z0 + z1) / 2] },
    ];
    // Fascia boards close the roof's edge where the gutter hangs from it.
    const fasciaY = elevationMm * 0.001 - 0.04;
    const fascia: { size: [number, number, number]; position: [number, number, number] }[] = [
      { size: [(x1 - x0) + 0.1, 0.2, 0.035], position: [(x0 + x1) / 2, fasciaY, z0 - 0.02] },
      { size: [(x1 - x0) + 0.1, 0.2, 0.035], position: [(x0 + x1) / 2, fasciaY, z1 + 0.02] },
      { size: [0.035, 0.2, (z1 - z0) + 0.1], position: [x0 - 0.02, fasciaY, (z0 + z1) / 2] },
      { size: [0.035, 0.2, (z1 - z0) + 0.1], position: [x1 + 0.02, fasciaY, (z0 + z1) / 2] },
    ];
    const h = Math.max(1, eaveY + 0.07);
    const spouts: { size: [number, number, number]; position: [number, number, number] }[] = [
      { size: [0.09, h, 0.09], position: [x0 - 0.1, h / 2, z0 - 0.1] },
      { size: [0.09, h, 0.09], position: [x1 + 0.1, h / 2, z0 - 0.1] },
      { size: [0.09, h, 0.09], position: [x0 - 0.1, h / 2, z1 + 0.1] },
      { size: [0.09, h, 0.09], position: [x1 + 0.1, h / 2, z1 + 0.1] },
    ];
    return { gutters, spouts, fascia };
  }, [roof, elevationMm]);
  const parapet = roof.roofType === "flat";
  const paint = scenePaintFor(useDocumentTheme());
  const { emissive, intensity } = useSceneEmissive(roof.id, selected);
  // Selected or faded roofs show their flat highlight colour; the covering is for looking.
  const covered = covering != null && opacity >= 0.99 && intensity === 0;
  const coverKeys = useMemo(() => (covering && opacity >= 0.99 ? [covering] : []), [covering, opacity]);
  const cladding = useCladding(coverKeys);
  const coverMaterial = covered && cladding && covering ? cladding(covering) : null;
  // The underside and the edge of the slab are painted soffit and fascia, not roofing.
  const soffit = sharedStandardMaterial({ color: "#e8e3d9", roughness: 0.75, metalness: 0.02, twoSided: true });
  return (
    <Selectable id={roof.id} selected={selected} onSelect={onSelect} onHover={onHover}>
      <mesh geometry={geom} material={coverMaterial ? [coverMaterial, soffit] : undefined} castShadow receiveShadow userData={{ id: roof.id, name: roof.name ?? "Roof" }}>
        {coverMaterial ? null : (
          <meshStandardMaterial
            color={parapet ? paint.roofFlat : paint.roofPitched}
            roughness={0.7}
            metalness={0.08}
            emissive={emissive}
            emissiveIntensity={intensity}
            side={THREE.DoubleSide}
            transparent={opacity < 0.99}
            opacity={opacity}
          />
        )}
      </mesh>
      {drainage ? (
        <group userData={{ id: `${roof.id}#drainage`, name: "Gutters" }}>
          {drainage.gutters.map((g, i) => (
            <Box key={`g${i}`} size={g.size} position={g.position} color="#e6e1d8" roughness={0.5} metalness={0.25} opacity={opacity} />
          ))}
          {drainage.fascia.map((g, i) => (
            <Box key={`f${i}`} size={g.size} position={g.position} color="#ece8df" roughness={0.6} opacity={opacity} />
          ))}
          {drainage.spouts.map((g, i) => (
            <Box key={`d${i}`} size={g.size} position={g.position} color="#e6e1d8" roughness={0.5} metalness={0.25} opacity={opacity} />
          ))}
        </group>
      ) : null}
    </Selectable>
  );
});

const BeamMesh = memo(function BeamMesh({
  a,
  b,
  widthMm,
  depthMm,
  elevationMm,
  id,
  name,
  opacity,
  selected,
  onSelect,
  onHover,
}: {
  a: { x: number; y: number };
  b: { x: number; y: number };
  widthMm: number;
  depthMm: number;
  elevationMm: number;
  id: string;
  name: string;
  opacity: number;
  selected: boolean;
  onSelect: (id: string) => void;
  onHover: (id: string | null) => void;
}) {
  const len = segmentLength(a, b);
  const mid = midpoint(a, b);
  const pos = planToWorld(mid.x, mid.y, elevationMm - depthMm / 2);
  const q = quatAlong(a, b);
  const { emissive, intensity } = useSceneEmissive(id, selected);
  return (
    <Selectable id={id} selected={selected} onSelect={onSelect} onHover={onHover}>
      <mesh position={pos} quaternion={q} castShadow userData={{ id, name }}>
        <boxGeometry args={[len * 0.001, depthMm * 0.001, widthMm * 0.001]} />
        <meshStandardMaterial
          color="#8aa4b5"
          roughness={0.45}
          metalness={0.12}
          emissive={emissive}
          emissiveIntensity={intensity}
          transparent={opacity < 0.99}
          opacity={opacity}
        />
      </mesh>
    </Selectable>
  );
});

const PostMesh = memo(function PostMesh({
  post,
  heightMm,
  elevationMm,
  opacity,
  selected,
  onSelect,
  onHover,
}: {
  post: PostElement;
  heightMm: number;
  elevationMm: number;
  opacity: number;
  selected: boolean;
  onSelect: (id: string) => void;
  onHover: (id: string | null) => void;
}) {
  const pos = planToWorld(post.position.x, post.position.y, elevationMm + heightMm / 2);
  const { emissive, intensity } = useSceneEmissive(post.id, selected);
  return (
    <Selectable
      id={post.id}
      selected={selected}
      onSelect={onSelect}
      onHover={onHover}
    >
      <mesh position={pos} castShadow userData={{ id: post.id, name: post.name ?? "Post" }}>
        <boxGeometry args={[post.sizeMm * 0.001, heightMm * 0.001, post.sizeMm * 0.001]} />
        <meshStandardMaterial
          color="#cbb79a"
          roughness={0.6}
          emissive={emissive}
          emissiveIntensity={intensity}
          transparent={opacity < 0.99}
          opacity={opacity}
        />
      </mesh>
    </Selectable>
  );
});

/** Level-height posts centered under a beam bear against its underside. */
function postSeatHeight(post: PostElement, beams: readonly BeamElement[], top: number): number {
  if (post.heightMm !== top) return post.heightMm;
  return beams.reduce((head, beam) =>
    beam.depthMm < top && distanceToSegment(post.position, beam.a, beam.b) <= beam.widthMm / 2
      ? Math.min(head, top - beam.depthMm)
      : head, top);
}

interface StairRoomPlans {
  leaving: StairPlan | null;
  arriving: StairPlan | null;
  /** Stairwell cut through this floor's slab. */
  holes?: { x0: number; x1: number; y0: number; y1: number }[];
}

interface KindPartition {
  walls: WallElement[];
  rooms: RoomElement[];
  roofs: RoofElement[];
  doors: DoorElement[];
  windows: WindowElement[];
  beams: BeamElement[];
  posts: PostElement[];
}

/**
 * Kind partition. Callers memoize the source array on the model's element map
 * (referentially stable across select/hover), so the partition — and every
 * downstream memo built on it — survives pointer-state renders.
 */
function partitionKinds(elements: readonly HouseElement[]): KindPartition {
  const parts: KindPartition = {
    walls: [],
    rooms: [],
    roofs: [],
    doors: [],
    windows: [],
    beams: [],
    posts: [],
  };
  for (const el of elements) {
    if (isWall(el)) parts.walls.push(el);
    else if (isRoom(el)) parts.rooms.push(el);
    else if (isRoof(el)) parts.roofs.push(el);
    else if (isDoor(el)) parts.doors.push(el);
    else if (isWindow(el)) parts.windows.push(el);
    else if (isBeam(el)) parts.beams.push(el);
    else if (isPost(el)) parts.posts.push(el);
  }
  return parts;
}

export function LevelMeshes({
  model,
  level,
  opacity,
  selection,
  onSelect,
  onHover,
  showArchitecture,
  showStructure,
  showRoofs = true,
  hiddenElementIds,
  agentHighlights,
  levelElements,
}: {
  model: HouseModel;
  level: Level;
  opacity: number;
  selection: ReadonlySet<string>;
  onSelect: (id: string) => void;
  onHover: (id: string | null) => void;
  showArchitecture: boolean;
  showStructure: boolean;
  showRoofs?: boolean;
  hiddenElementIds?: ReadonlySet<string>;
  agentHighlights?: ReadonlyMap<string, SceneAgentKind>;
  /**
   * Pre-filtered level elements (stable across select/hover). When omitted,
   * LevelMeshes filters the model itself. The stable array keeps every
   * downstream memo — merged shells, instance lists, opening maps — from
   * rebuilding on pointer state.
   */
  levelElements?: readonly HouseElement[];
}) {
  const hidden = hiddenElementIds;
  // viewModel (and the level arrays derived from it upstream) keep their
  // identity across select/hover renders, so this memo — and the partition
  // below it — only recompute when the house itself changes.
  const source = useMemo(
    () => levelElements ?? Object.values(model.elements).filter(
      (el) => el.levelId === level.id && !hidden?.has(el.id),
    ),
    [levelElements, model.elements, level.id, hidden],
  );
  const partition = useMemo(() => partitionKinds(source), [source]);
  // The view model keeps hidden hosts one hop away so wall-hosted positions
  // resolve; painting and picking must still skip them. The hidden set is
  // stable across select/hover, so these views are too (and are the input
  // arrays themselves when nothing is hidden).
  const visible = useMemo(() => {
    if (!hidden || hidden.size === 0) return partition;
    const keep = <T extends { id: string }>(list: readonly T[]): T[] =>
      list.some((el) => hidden.has(el.id)) ? list.filter((el) => !hidden.has(el.id)) : (list as T[]);
    return {
      walls: keep(partition.walls),
      rooms: keep(partition.rooms),
      roofs: keep(partition.roofs),
      doors: keep(partition.doors),
      windows: keep(partition.windows),
      beams: keep(partition.beams),
      posts: keep(partition.posts),
    };
  }, [partition, hidden]);
  const { walls, rooms, roofs, doors, windows, beams, posts } = visible;
  const elev = level.elevationMm;
  const openingsByWall = useMemo(() => {
    const map = new Map<string, OpeningCut[]>();
    const openings: (DoorElement | WindowElement)[] = [...doors, ...windows];
    for (const opening of openings) {
      const cut: OpeningCut = {
        kind: isDoor(opening) ? "door" : "window",
        offsetMm: opening.offsetMm,
        widthMm: opening.widthMm,
        heightMm: opening.heightMm,
        sillHeightMm: isWindow(opening) ? opening.sillHeightMm : 0,
      };
      const list = map.get(opening.wallId);
      if (list) list.push(cut);
      else map.set(opening.wallId, [cut]);
    }
    return map;
  }, [doors, windows]);
  const wallJoins = useMemo(() => findWallJoins(walls), [walls]);
  const exterior = useMemo(() => exteriorFacesOf(model), [model]);
  const coverings = useMemo(() => roofCoveringsOf(model), [model]);
  const windowPairs = useMemo(() => {
    const out: { win: WindowElement; wall: WallElement }[] = [];
    for (const win of windows) {
      const wall = model.elements[win.wallId];
      if (wall && isWall(wall)) out.push({ win, wall });
    }
    return out;
  }, [windows, model]);
  const doorPairs = useMemo(() => {
    const out: { door: DoorElement; wall: WallElement }[] = [];
    for (const door of doors) {
      const wall = model.elements[door.wallId];
      if (wall && isWall(wall)) out.push({ door, wall });
    }
    return out;
  }, [doors, model]);
  // Batched elements have no mesh of their own to glow, so hovering one
  // mounts its detailed overlay. Only hover over this level's walls and
  // openings re-renders this level; everything else glows in place.
  const batchedIds = useMemo(() => {
    const ids = new Set<string>();
    for (const { win } of windowPairs) ids.add(win.id);
    for (const { door } of doorPairs) ids.add(door.id);
    for (const wall of walls) ids.add(wall.id);
    return ids;
  }, [windowPairs, doorPairs, walls]);
  const hoveredBatched = useSceneHoveredAmong(batchedIds);
  // Elements that need the detailed overlay (selected, hovered, or carrying
  // an agent highlight). Everything else rides the merged static shells, so
  // select/hover never rebuilds scene geometry — it only rewrites instance
  // matrices and mounts a handful of overlay meshes.
  const overlayIds = useMemo(() => {
    const ids = new Set<string>();
    for (const { win } of windowPairs) {
      if (selection.has(win.id) || agentHighlights?.has(win.id)) ids.add(win.id);
    }
    for (const { door } of doorPairs) {
      if (selection.has(door.id) || agentHighlights?.has(door.id)) ids.add(door.id);
    }
    for (const wall of walls) {
      if (selection.has(wall.id) || agentHighlights?.has(wall.id)) ids.add(wall.id);
    }
    if (hoveredBatched) ids.add(hoveredBatched);
    return ids;
  }, [windowPairs, doorPairs, walls, selection, hoveredBatched, agentHighlights]);
  const pickItems = useMemo(
    () => architecturePickItems({ walls, windows: windowPairs, doors: doorPairs, levelElevationMm: elev }),
    [walls, windowPairs, doorPairs, elev],
  );
  const overlayLists = useMemo<ArchitectureOverlayLists>(() => {
    const wallList: ArchitectureOverlayLists["walls"] = [];
    for (const wall of walls) {
      if (!overlayIds.has(wall.id)) continue;
      wallList.push({
        wall,
        openings: openingsByWall.get(wall.id) ?? EMPTY_CUTS,
        joinA: wallJoins.get(wall.id)?.atA,
        joinB: wallJoins.get(wall.id)?.atB,
      });
    }
    return {
      walls: wallList,
      windows: windowPairs.filter(({ win }) => overlayIds.has(win.id)),
      doors: doorPairs.filter(({ door }) => overlayIds.has(door.id)),
    };
  }, [walls, windowPairs, doorPairs, overlayIds, openingsByWall, wallJoins]);

  let footprint: { x: number; y: number }[] | null = null;
  if (rooms.length === 0 && walls.length > 0) {
    let minX = Infinity,
      minY = Infinity,
      maxX = -Infinity,
      maxY = -Infinity;
    for (const w of walls) {
      minX = Math.min(minX, w.a.x, w.b.x);
      minY = Math.min(minY, w.a.y, w.b.y);
      maxX = Math.max(maxX, w.a.x, w.b.x);
      maxY = Math.max(maxY, w.a.y, w.b.y);
    }
    footprint = [
      { x: minX, y: minY },
      { x: maxX, y: minY },
      { x: maxX, y: maxY },
      { x: minX, y: maxY },
    ];
  }

  // Stair flights depend on the house only. Planning them walks every door
  // on the level, so they stay out of the selection-driven node memo below.
  const stairs = useMemo(() => {
    const plans = new Map<string, StairRoomPlans>();
    if (!showArchitecture) return plans;
    const levels = sortedLevels(model);
    const orders = levels.map((l) => l.order);
    const minOrder = Math.min(...orders);
    const maxOrder = Math.max(...orders);
    for (const room of rooms) {
      if (room.roomType !== "stair") continue;
      // A stair room is a working flight, not an empty slab: the lower
      // level carries the climb, every level above opens a stairwell with
      // an arrival landing and a guard.
      const isTop = level.order >= maxOrder;
      const isBottom = level.order <= minOrder;
      // One plan per flight: the one leaving this floor, and the one
      // arriving from below (its opening and guard live on this floor).
      const levelIndex = levels.findIndex((l) => l.id === level.id);
      const leaving = isTop
        ? null
        : stairPlanBetween(model, room.polygon, level, levels[levelIndex + 1]);
      const arriving =
        isBottom || levelIndex < 1
          ? null
          : stairPlanBetween(model, room.polygon, levels[levelIndex - 1]!, level);
      const opening = arriving ? stairwellOpeningMm(arriving) : null;
      plans.set(room.id, { leaving, arriving, holes: !isBottom && opening ? [opening] : undefined });
    }
    return plans;
  }, [showArchitecture, rooms, model, level]);

  const roomNodes = useMemo(() => {
    if (!showArchitecture) return null;
    // Rooms are few per level; React reconciles by key and FloorSlab is
    // memo'd, so unchanged rooms bail out without a node cache.
    return rooms.map((room) => {
      const selected = selection.has(room.id);
      const stair = stairs.get(room.id);
      if (stair) {
        const { leaving, arriving, holes } = stair;
        return (
          <group key={room.id}>
            <FloorSlab
              polygon={room.polygon}
              elevationMm={elev}
              opacity={opacity}
              id={room.id}
              name={room.name ?? "Stair"}
              selected={selected}
              onSelect={onSelect}
              onHover={onHover}
              holes={holes}
            />
            {leaving ? (
              <StairFlight
                id={room.id}
                name={room.name ?? "Stair"}
                plan={leaving}
                baseElevationMm={elev}
                opacity={opacity}
                selected={selected}
                onSelect={onSelect}
                onHover={onHover}
              />
            ) : null}
            {arriving ? (
              <StairArrival
                id={`${room.id}#arrival`}
                plan={arriving}
                next={leaving}
                elevationMm={elev}
                opacity={opacity}
              />
            ) : null}
          </group>
        );
      }
      return (
        <FloorSlab
          key={room.id}
          polygon={room.polygon}
          elevationMm={elev}
          opacity={opacity}
          id={room.id}
          name={room.name ?? "Room"}
          selected={selected}
          onSelect={onSelect}
          onHover={onHover}
        />
      );
    });
  }, [showArchitecture, rooms, stairs, elev, opacity, selection, onSelect, onHover]);

  return (
    <AgentHighlightCtx.Provider value={agentHighlights}>
    <group>
      {roomNodes}
      {showArchitecture && rooms.length === 0 && footprint ? (
        <FloorSlab
          polygon={footprint}
          elevationMm={elev}
          opacity={opacity}
          id={`slab-${level.id}`}
          name={`${level.name} floor`}
          selected={false}
          onSelect={() => undefined}
          onHover={() => undefined}
        />
      ) : null}
      {showArchitecture ? (
        <>
          <MergedWallShells
            walls={walls}
            openingsByWall={openingsByWall}
            joins={wallJoins}
            levelElevationMm={elev}
            opacity={opacity}
            exterior={exterior}
          />
          <InstancedOpenings
            windows={windowPairs}
            doors={doorPairs}
            levelElevationMm={elev}
            inactiveIds={overlayIds}
            opacity={opacity}
          />
          <ArchitecturePickProxies items={pickItems} onSelect={onSelect} onHover={onHover} />
          <ArchitectureOverlay
            lists={overlayLists}
            levelElevationMm={elev}
            opacity={opacity}
            selection={selection}
            onSelect={onSelect}
            onHover={onHover}
          />
        </>
      ) : null}
      {showArchitecture && showRoofs
        ? roofs.map((roof) => (
            <RoofMesh
              key={roof.id}
              roof={roof}
              covering={coverings.get(roof.id)}
              elevationMm={elev + level.heightMm}
              opacity={opacity}
              selected={selection.has(roof.id)}
              onSelect={onSelect}
              onHover={onHover}
            />
          ))
        : null}
      {showStructure
        ? beams.map((beam) => (
            <BeamMesh
              key={beam.id}
              a={beam.a}
              b={beam.b}
              widthMm={beam.widthMm}
              depthMm={beam.depthMm}
              elevationMm={elev + level.heightMm}
              id={beam.id}
              name={beam.name ?? "Beam"}
              opacity={opacity}
              selected={selection.has(beam.id)}
              onSelect={onSelect}
              onHover={onHover}
            />
          ))
        : null}
      {showStructure
        ? posts.map((post) => (
            <PostMesh
              key={post.id}
              post={post}
              heightMm={postSeatHeight(post, beams, level.heightMm)}
              elevationMm={elev}
              opacity={opacity}
              selected={selection.has(post.id)}
              onSelect={onSelect}
              onHover={onHover}
            />
          ))
        : null}
    </group>
    </AgentHighlightCtx.Provider>
  );
}

export function HoverLabel({
  model,
  hoveredId,
}: {
  model: HouseModel;
  hoveredId: string | null;
}) {
  const el = hoveredId ? model.elements[hoveredId] : undefined;
  const pos = useMemo((): [number, number, number] | null => {
    if (!el) return null;
    const level = model.levels.find((l) => l.id === el.levelId);
    const elev = (level?.elevationMm ?? 0) + 1400;
    if (isWall(el) || isBeam(el)) {
      const m = midpoint(el.a, el.b);
      return planToWorld(m.x, m.y, elev);
    }
    if (isPost(el)) return planToWorld(el.position.x, el.position.y, elev);
    if (isRoom(el) || isRoof(el)) {
      const c = polygonCentroid(el.polygon);
      return planToWorld(c.x, c.y, elev);
    }
    if (isDoor(el) || isWindow(el)) {
      const wall = model.elements[el.wallId];
      if (wall && isWall(wall)) {
        const p = pointAlongSegment(wall.a, wall.b, el.offsetMm + el.widthMm / 2);
        return planToWorld(p.x, p.y, (level?.elevationMm ?? 0) + el.heightMm);
      }
    }
    const rec = el as unknown as { position?: { x: number; y: number } };
    if (rec.position && typeof rec.position.x === "number" && typeof rec.position.y === "number") {
      return planToWorld(rec.position.x, rec.position.y, elev);
    }
    return null;
  }, [el, model.elements, model.levels]);
  if (!el || !pos) return null;
  return (
    <Html position={pos} center distanceFactor={14} style={{ pointerEvents: "none" }}>
      <div className="rounded-md border border-accent/30 bg-popover/90 px-2 py-1 text-[11px] tracking-wide text-popover-foreground shadow-lg backdrop-blur-sm whitespace-nowrap">
        {el.name ?? el.kind}
      </div>
    </Html>
  );
}

export function houseCentroid(model: HouseModel): [number, number, number] {
  const levels = sortedLevels(model);
  let minX = Infinity,
    minY = Infinity,
    maxX = -Infinity,
    maxY = -Infinity;
  let any = false;
  for (const el of Object.values(model.elements)) {
    if (isWall(el) || isBeam(el)) {
      any = true;
      minX = Math.min(minX, el.a.x, el.b.x);
      maxX = Math.max(maxX, el.a.x, el.b.x);
      minY = Math.min(minY, el.a.y, el.b.y);
      maxY = Math.max(maxY, el.a.y, el.b.y);
    }
  }
  const x = any ? ((minX + maxX) / 2) * 0.001 : 6;
  const z = any ? ((minY + maxY) / 2) * 0.001 : 4;
  const y = (levels.reduce((s, l) => s + l.heightMm, 0) * 0.001) / 2;
  return [x, y, z];
}
