"use client";

import { memo, useEffect, useMemo } from "react";
import * as THREE from "three";
import type { Render3DContext } from "@/systems/contract";
import { planToWorld } from "@/three/geometry";
import { Parts, StdMat, type KitPart } from "@/three/kit";
import { sweepTubeGeometry } from "@/three/sweep";
import { KitPartsBatch, KitPickProxies, useLevelElements, type KitElementInstance } from "@/three/batched-parts";
import { Selectable } from "@/three/selectable";
import { sortedLevels } from "@/core/model/types";
import type { HouseModel } from "@/core/model/types";
import { dedupePoints, pipeProfileMm } from "@/systems/plumbing/geometry";
import { specFor, type FixtureType, type RunType } from "@/systems/plumbing/catalog";
import {
  isPlumbingFixture,
  isPlumbingRun,
  isPlumbingStack,
  type PlumbingFixtureElement,
  type PlumbingRunElement,
  type PlumbingStackElement,
} from "@/systems/plumbing/elements";

/**
 * A fixture's rotation is the way it faces, away from its wall: its depth runs
 * along that heading, as in plan. The kit parts face +Z, so turn +Z onto it.
 */
function fixtureYaw(rotationDeg: number): number {
  return Math.PI / 2 - (rotationDeg * Math.PI) / 180;
}

function fixtureParts(type: FixtureType, w: number, d: number, h: number): KitPart[] {
  const WHITE = "#f0ebe4";
  const CHROME = "#b8c0c6";
  const PORCELAIN = "#f7f3ee";
  const STEEL = "#9aa3aa";
  switch (type) {
    case "toilet":
      return [
        { kind: "box", size: [w * 0.87, h * 0.54, d * 0.74], pos: [0, h * 0.64, -d * 0.13], color: PORCELAIN, roughness: 0.25 },
        { kind: "cyl", size: [w * 0.49, w * 0.36, h * 0.48], pos: [0, h * 0.72, d / 2 - w * 0.49], color: PORCELAIN, roughness: 0.25, segments: 16 },
      ];
    case "lavatory":
      return [
        { kind: "box", size: [w, 80, d], pos: [0, h - 40, 0], color: PORCELAIN, roughness: 0.3 },
        { kind: "cyl", size: [w * 0.22, w * 0.18, 50], pos: [0, h - 70, 0], color: "#d8e4ea", roughness: 0.2, segments: 14 },
        { kind: "cyl", size: [18, 18, 140], pos: [0, h + 40, -d * 0.3], color: CHROME, metalness: 0.55, roughness: 0.25, segments: 10 },
        // P-trap: tailpiece down from the basin into a wall arm.
        { kind: "cyl", size: [16, 16, 180], pos: [0, h - 190, 0], color: CHROME, metalness: 0.55, roughness: 0.25, segments: 10 },
        { kind: "cyl", size: [16, 16, 220], pos: [0, h - 280, -d * 0.22], rot: [Math.PI / 2, 0, 0], color: CHROME, metalness: 0.55, roughness: 0.25, segments: 10 },
      ];
    case "kitchen-sink":
    case "utility-sink":
      return [
        { kind: "box", size: [w, 80, d], pos: [0, h - 40, 0], color: STEEL, metalness: 0.35, roughness: 0.3 },
        { kind: "box", size: [w * 0.38, 40, d * 0.6], pos: [-w * 0.2, h - 70, 0], color: "#c5ced4", metalness: 0.3, roughness: 0.25 },
        { kind: "box", size: [w * 0.38, 40, d * 0.6], pos: [w * 0.2, h - 70, 0], color: "#c5ced4", metalness: 0.3, roughness: 0.25 },
        // Twin tailpieces joining one trap arm to the wall.
        { kind: "cyl", size: [16, 16, 160], pos: [-w * 0.2, h - 180, 0], color: CHROME, metalness: 0.5, roughness: 0.3, segments: 10 },
        { kind: "cyl", size: [16, 16, 160], pos: [w * 0.2, h - 180, 0], color: CHROME, metalness: 0.5, roughness: 0.3, segments: 10 },
        { kind: "cyl", size: [18, 18, 300], pos: [0, h - 260, -d * 0.2], rot: [Math.PI / 2, 0, 0], color: CHROME, metalness: 0.5, roughness: 0.3, segments: 10 },
      ];
    case "shower":
      return [
        { kind: "box", size: [w, 40, d], pos: [0, 20, 0], color: WHITE, roughness: 0.4, twoSided: true },
        // Glass sits on the tray, not floating above it.
        { kind: "box", size: [w, h * 0.85, 12], pos: [0, 40 + (h * 0.85) / 2, -d / 2], color: "#c5d8e0", roughness: 0.08, metalness: 0.15, twoSided: true },
        { kind: "box", size: [12, h * 0.85, d], pos: [-w / 2, 40 + (h * 0.85) / 2, 0], color: "#c5d8e0", roughness: 0.08, metalness: 0.15, twoSided: true },
        // Arm out of the back wall, head hanging off its tip.
        { kind: "cyl", size: [10, 10, 220], pos: [0, h * 0.86, -d / 2 + 130], rot: [Math.PI / 2, 0, 0], color: CHROME, metalness: 0.5, roughness: 0.25, segments: 8 },
        { kind: "cyl", size: [30, 30, 80], pos: [0, h * 0.86 - 50, -d / 2 + 220], color: CHROME, metalness: 0.5, roughness: 0.25, segments: 10 },
        { kind: "cyl", size: [45, 45, 12], pos: [0, 46, 0], color: STEEL, metalness: 0.45, roughness: 0.3, twoSided: true, segments: 14 },
      ];
    case "bathtub":
      return [
        { kind: "box", size: [w, h * 0.55, d], pos: [0, h * 0.3, 0], color: PORCELAIN, roughness: 0.28 },
        { kind: "box", size: [w * 0.75, 30, d * 0.6], pos: [0, h * 0.48, 0], color: "#d8e4ea", roughness: 0.2, twoSided: true },
      ];
    case "dishwasher":
    case "washing-machine":
      return [
        { kind: "box", size: [w, h, d], pos: [0, h / 2, 0], color: WHITE, roughness: 0.35, metalness: 0.12 },
        type === "washing-machine"
          ? { kind: "cyl", size: [w * 0.28, w * 0.28, 20], pos: [0, h * 0.48, d / 2 + 6], color: "#2a2a28", roughness: 0.25, twoSided: true, segments: 16 }
          : { kind: "box", size: [w * 0.7, 16, 8], pos: [0, h * 0.12, d / 2 + 4], color: CHROME, metalness: 0.4, roughness: 0.3 },
      ];
    case "water-heater":
      return [
        { kind: "cyl", size: [w / 2, w / 2, h], pos: [0, h / 2, 0], color: WHITE, roughness: 0.4, segments: 18 },
        { kind: "cyl", size: [w * 0.18, w * 0.18, 40], pos: [0, h + 10, 0], color: CHROME, metalness: 0.45, roughness: 0.3, segments: 10 },
      ];
    case "hose-bib":
      return [
        { kind: "cyl", size: [22, 22, d], pos: [0, h / 2, 0], rot: [Math.PI / 2, 0, 0], color: CHROME, metalness: 0.5, roughness: 0.25, segments: 10 },
        { kind: "cyl", size: [28, 28, 30], pos: [0, h / 2, d * 0.2], color: "#c45c48", roughness: 0.4, segments: 10 },
      ];
    case "floor-drain":
      return [{ kind: "cyl", size: [w / 2, w / 2, 16], pos: [0, 8, 0], color: STEEL, metalness: 0.4, roughness: 0.35, twoSided: true, segments: 12 }];
    case "water-service":
      // Meter and main shutoff on the pipe where it comes up through the floor.
      return [
        { kind: "cyl", size: [16, 16, h], pos: [0, h / 2, -d * 0.2], color: "#b87333", metalness: 0.5, roughness: 0.35, segments: 10 },
        { kind: "cyl", size: [70, 70, 90], pos: [0, h * 0.55, -d * 0.2], rot: [Math.PI / 2, 0, 0], color: STEEL, metalness: 0.4, roughness: 0.35, segments: 14 },
        { kind: "box", size: [90, 16, 16], pos: [0, h * 0.85, -d * 0.2 + 20], color: "#2d6fb0", roughness: 0.5 },
      ];
    case "sewer-connection":
      // Cleanout riser to grade with its plug.
      return [
        { kind: "cyl", size: [55, 55, h], pos: [0, h / 2, 0], color: "#e9e4dc", roughness: 0.6, segments: 14 },
        { kind: "cyl", size: [62, 62, 20], pos: [0, h + 10, 0], color: "#8a7a65", metalness: 0.3, roughness: 0.45, segments: 14 },
      ];
    default:
      return [{ kind: "box", size: [w, h, d], pos: [0, h / 2, 0], color: WHITE }];
  }
}

/** Height a pipe climbs to where it meets a fixture at its start: the trap, or the trap a vent drops to. */
function stubStart(model: HouseModel, run: PlumbingRunElement): number | undefined {
  const el = run.fromId ? model.elements[run.fromId] : undefined;
  if (!el || !isPlumbingFixture(el) || el.levelId !== run.levelId) return undefined;
  if (run.runType === "drain") return 80;
  if (run.runType === "vent") return 900;
  return undefined;
}

/** Water lines rise out of the floor to the fixture's stop valve. */
function stubEnd(model: HouseModel, run: PlumbingRunElement): number | undefined {
  const el = run.toId ? model.elements[run.toId] : undefined;
  if (!el || !isPlumbingFixture(el) || el.levelId !== run.levelId) return undefined;
  if (run.runType === "supply-hot" || run.runType === "supply-cold") return 450;
  return undefined;
}

/**
 * A run of pipe as a plumber would install it: swept tangent-arc elbows at
 * every corner, a riser stub up to the fixture trap at the start (down from
 * the ceiling for vents), and coupling rings where it meets fixtures. One
 * merged mesh per run.
 *
 * Drains run under the floor and fall along their whole length at the
 * run's slope; water runs in the floor framing and vents in the ceiling,
 * both level. Heights come from the same profile the BIM export uses.
 */
const PipeRun = memo(function PipeRun({
  points,
  radiusMm,
  elevationMm,
  levelElevationMm,
  stubStartMm,
  stubEndMm,
  slopePercent,
  runType,
  roughness,
  metalness,
  color,
  opacity,
  id,
  name,
  selected,
  onSelect,
  onHover,
}: {
  points: { x: number; y: number }[];
  radiusMm: number;
  /** Run elevation as stored, relative to its storey. */
  elevationMm: number;
  levelElevationMm: number;
  /** Height above the storey datum a riser stub reaches at the first / last point. */
  stubStartMm?: number;
  stubEndMm?: number;
  slopePercent?: number;
  runType: string;
  roughness: number;
  metalness: number;
  color: string;
  opacity: number;
  id: string;
  name: string;
  selected: boolean;
  onSelect: (id: string) => void;
  onHover: (id: string | null) => void;
}) {
  const geom = useMemo(() => {
    const clean = dedupePoints(points);
    if (clean.length < 2) return null;
    const r = Math.max(radiusMm, 5) * 0.001;
    const profile = pipeProfileMm({ runType: runType as RunType, points: clean, elevationMm, slopePercent });
    const nodes = clean.map((p, i) => new THREE.Vector3(p.x * 0.001, (levelElevationMm + profile[i]!) * 0.001, p.y * 0.001));
    // Where a pipe meets a fixture it turns up through the floor to the trap or
    // the stop valve; a vent drops down the wall to the trap it serves.
    const path = [...nodes];
    if (stubStartMm != null) path.unshift(new THREE.Vector3(nodes[0]!.x, (levelElevationMm + stubStartMm) * 0.001, nodes[0]!.z));
    if (stubEndMm != null) {
      const last = nodes[nodes.length - 1]!;
      path.push(new THREE.Vector3(last.x, (levelElevationMm + stubEndMm) * 0.001, last.z));
    }
    return sweepTubeGeometry(path, { radiusM: r });
  }, [points, radiusMm, elevationMm, levelElevationMm, slopePercent, runType, stubStartMm, stubEndMm]);
  useEffect(() => {
    return () => {
      geom?.dispose();
    };
  }, [geom]);
  if (!geom) return null;
  return (
    <Selectable id={id} selected={selected} onSelect={onSelect} onHover={onHover}>
      <mesh geometry={geom} castShadow userData={{ id, name }}>
        <StdMat color={selected ? "#e0aa68" : color} roughness={roughness} metalness={metalness} opacity={opacity} />
      </mesh>
    </Selectable>
  );
});

const FixtureMesh = memo(function FixtureMesh({
  fixture,
  levelElevationMm,
  opacity,
  selected,
  onSelect,
  onHover,
  inert = false,
}: {
  fixture: PlumbingFixtureElement;
  levelElevationMm: number;
  opacity: number;
  selected: boolean;
  onSelect: (id: string) => void;
  onHover: (id: string | null) => void;
  inert?: boolean;
}) {
  const spec = specFor(fixture.fixtureType);
  const pos = planToWorld(fixture.position.x, fixture.position.y, levelElevationMm + fixture.elevationMm);
  const yaw = fixtureYaw(fixture.rotation);
  const parts = useMemo(
    () => fixtureParts(fixture.fixtureType, spec.widthMm, spec.depthMm, spec.heightMm),
    [fixture.fixtureType, spec.widthMm, spec.depthMm, spec.heightMm],
  );
  return (
    <Selectable id={fixture.id} selected={selected} onSelect={onSelect} onHover={onHover} inert={inert}>
      <group position={pos} rotation={[0, yaw, 0]} userData={{ id: fixture.id, name: fixture.name ?? spec.label }}>
        <Parts parts={parts} opacity={opacity} />
      </group>
    </Selectable>
  );
}, (prev, next) => (
  prev.fixture === next.fixture &&
  prev.levelElevationMm === next.levelElevationMm &&
  prev.opacity === next.opacity &&
  prev.selected === next.selected &&
  prev.inert === next.inert
));

const RiserTube = memo(function RiserTube({
  from,
  to,
  radiusM,
  color,
  opacity,
}: {
  from: THREE.Vector3;
  to: THREE.Vector3;
  radiusM: number;
  color: string;
  opacity: number;
}) {
  const geom = useMemo(() => sweepTubeGeometry([from, to], { radiusM }), [from, to, radiusM]);
  useEffect(() => () => geom?.dispose(), [geom]);
  if (!geom) return null;
  return (
    <mesh geometry={geom}>
      <StdMat color={color} roughness={0.38} metalness={0.12} opacity={opacity} />
    </mesh>
  );
});

export function renderPlumbing3D(ctx: Render3DContext) {
  return <PlumbingLayer {...ctx} />;
}

function PlumbingLayer({
  model,
  levelId,
  levelElevationMm,
  selection,
  hiddenElementIds,
  agentHighlights,
  opacity = 1,
  onSelect = () => undefined,
  onHover = () => undefined,
}: Render3DContext) {
  const levelElements = useLevelElements(model, levelId, hiddenElementIds);
  const elements = useMemo(() => {
    const fixtures: PlumbingFixtureElement[] = [];
    const runs: PlumbingRunElement[] = [];
    const stacks: PlumbingStackElement[] = [];
    for (const el of levelElements) {
      if (isPlumbingFixture(el)) fixtures.push(el);
      else if (isPlumbingRun(el)) runs.push(el);
      else if (isPlumbingStack(el)) stacks.push(el);
    }
    return { fixtures, runs, stacks };
  }, [levelElements]);
  const { fixtures, runs, stacks } = elements;
  // Water lines that climb in a wall to a storey above: the vertical leg between the two.
  const risers = useMemo(() => {
    const out: { id: string; from: THREE.Vector3; to: THREE.Vector3; radiusM: number; hot: boolean }[] = [];
    const all = Object.values(model.elements).filter(isPlumbingRun);
    for (const run of runs) {
      if (run.toId || (run.runType !== "supply-hot" && run.runType !== "supply-cold")) continue;
      const end = run.points[run.points.length - 1]!;
      const up = all.find(
        (other) =>
          other.levelId !== run.levelId &&
          other.runType === run.runType &&
          Math.hypot(other.points[0]!.x - end.x, other.points[0]!.y - end.y) <= 60,
      );
      if (!up) continue;
      const upLevel = model.levels.find((l) => l.id === up.levelId);
      if (!upLevel) continue;
      const zFrom = levelElevationMm + pipeProfileMm(run).at(-1)!;
      const zTo = upLevel.elevationMm + pipeProfileMm(up)[0]!;
      out.push({
        id: `${run.id}-riser`,
        from: new THREE.Vector3(end.x * 0.001, zFrom * 0.001, end.y * 0.001),
        to: new THREE.Vector3(end.x * 0.001, zTo * 0.001, end.y * 0.001),
        radiusM: Math.max(run.diameterMm / 2, 5) * 0.001,
        hot: run.runType === "supply-hot",
      });
    }
    return out;
  }, [model, runs, levelElevationMm]);
  const levels = useMemo(() => sortedLevels(model), [model]);
  const lowestLevelId = levels[0]?.id;
  const topLevelId = levels.at(-1)?.id;
  const levelHeightMm = levels.find(level => level.id === levelId)?.heightMm;
  const highlighted = useMemo(() => {
    const ids = new Set<string>();
    for (const el of [...fixtures, ...stacks]) {
      if (selection.has(el.id) || agentHighlights?.has(el.id)) {
        ids.add(el.id);
      }
    }
    return ids;
  }, [fixtures, stacks, selection, agentHighlights]);
  const instances = useMemo<KitElementInstance[]>(() => {
    const out: KitElementInstance[] = [];
    for (const fixture of fixtures) {
      const spec = specFor(fixture.fixtureType);
      out.push({
        id: fixture.id,
        name: fixture.name ?? spec.label,
        origin: planToWorld(fixture.position.x, fixture.position.y, levelElevationMm + fixture.elevationMm),
        yaw: fixtureYaw(fixture.rotation),
        parts: fixtureParts(fixture.fixtureType, spec.widthMm, spec.depthMm, spec.heightMm),
      });
    }
    for (const stack of stacks) {
      const r = stack.diameterMm / 2;
      // Older views can still carry the full height on every storey.
      const height = Math.min(stack.heightMm, levelHeightMm ?? stack.heightMm);
      const below = levelId === lowestLevelId ? 450 : 0;
      const vent = levelId === topLevelId && height === levelHeightMm ? 900 : 0;
      const parts: KitPart[] = [
        {
          kind: "cyl",
          size: [r, r, height + below + vent],
          pos: [0, (height - below + vent) / 2, 0],
          color: "#b8a078",
          metalness: 0.2,
          roughness: 0.4,
          segments: 12,
        },
        // Cleanout tee at the base: side stub + cap.
        {
          kind: "cyl",
          size: [28, 28, 140],
          pos: [0, 180, r + 50],
          rot: [Math.PI / 2, 0, 0],
          color: "#a8906c",
          metalness: 0.25,
          roughness: 0.4,
          segments: 10,
        },
        {
          kind: "cyl",
          size: [36, 36, 24],
          pos: [0, 180, r + 120],
          rot: [Math.PI / 2, 0, 0],
          color: "#7a6a55",
          metalness: 0.3,
          roughness: 0.45,
          segments: 10,
        },
      ];
      if (vent) {
        parts.push({
          kind: "cyl",
          size: [r + 18, r + 18, 70],
          pos: [0, height + vent, 0],
          color: "#8a7a65",
          metalness: 0.3,
          roughness: 0.45,
          segments: 12,
        });
      }
      out.push({
        id: stack.id,
        name: stack.name ?? "Stack",
        origin: planToWorld(stack.position.x, stack.position.y, levelElevationMm),
        yaw: 0,
        parts,
      });
    }
    return out;
  }, [fixtures, stacks, levelElevationMm, levelHeightMm, levelId, lowestLevelId, topLevelId]);
  const overlayFixtures = useMemo(() => fixtures.filter((f) => highlighted.has(f.id)), [fixtures, highlighted]);
  // Highlighted stacks redraw the exact batched parts (slab drop, cleanout, roof vent) so nothing vanishes on hover.
  const overlayStacks = useMemo(() => instances.filter((i) => highlighted.has(i.id) && stacks.some((s) => s.id === i.id)), [instances, stacks, highlighted]);
  const HOT = "#c45c4a";
  const COLD = "#3d86c4";
  const DRAIN = "#d4a054";
  const VENT = "#9a9a98";
  return (
    <group>
      <KitPartsBatch elements={instances} opacity={opacity} inactiveIds={highlighted} />
      <KitPickProxies elements={instances} onSelect={onSelect} onHover={onHover} />
      {risers.map((riser) => (
        <RiserTube key={riser.id} from={riser.from} to={riser.to} radiusM={riser.radiusM} color={riser.hot ? HOT : COLD} opacity={opacity} />
      ))}
      {runs.map((run) => {
        const finish =
          run.material === "copper"
            ? { roughness: 0.28, metalness: 0.8 }
            : run.material === "cast-iron"
              ? { roughness: 0.6, metalness: 0.4 }
              : { roughness: 0.38, metalness: 0.12 };
        return (
          <PipeRun
            key={run.id}
            points={run.points}
            radiusMm={run.diameterMm / 2}
            elevationMm={run.elevationMm}
            levelElevationMm={levelElevationMm}
            stubStartMm={stubStart(model, run)}
            stubEndMm={stubEnd(model, run)}
            slopePercent={run.slopePercent}
            runType={run.runType}
            roughness={finish.roughness}
            metalness={finish.metalness}
            color={run.runType === "supply-hot" ? HOT : run.runType === "supply-cold" ? COLD : run.runType === "drain" ? DRAIN : VENT}
            opacity={opacity}
            id={run.id}
            name={run.name ?? run.runType}
            selected={selection.has(run.id)}
            onSelect={onSelect}
            onHover={onHover}
          />
        );
      })}
      {overlayStacks.map((stack) => {
        const selected = selection.has(stack.id);
        const parts = selected
          ? stack.parts.map((part) => (part.color === "#b8a078" ? { ...part, color: "#e0aa68" } : part))
          : stack.parts;
        return (
          <Selectable
            key={stack.id}
            id={stack.id}
            selected={selected}
            onSelect={onSelect}
            onHover={onHover}
            inert
          >
            <group position={stack.origin}>
              <Parts parts={parts} opacity={opacity} />
            </group>
          </Selectable>
        );
      })}
      {overlayFixtures.map((fixture) => (
        <FixtureMesh
          key={fixture.id}
          fixture={fixture}
          levelElevationMm={levelElevationMm}
          opacity={opacity}
          selected={selection.has(fixture.id)}
          onSelect={onSelect}
          onHover={onHover}
          inert
        />
      ))}
    </group>
  );
}
