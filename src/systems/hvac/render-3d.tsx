"use client";

import { memo, useEffect, useMemo } from "react";
import * as THREE from "three";
import type { Render3DContext } from "@/systems/contract";
import { planToWorld } from "@/three/geometry";
import { Box, Cyl, StdMat } from "@/three/kit";
import { sweepTubeGeometry } from "@/three/sweep";
import { KitPartsBatch, KitPickProxies, useLevelElements, type KitElementInstance } from "@/three/batched-parts";
import { Selectable } from "@/three/selectable";
import { equipmentFootprintMm, registerSizeMm } from "@/systems/hvac/catalog";
import {
  isHvacDuct,
  isHvacEquipment,
  isHvacRegister,
  isHvacThermostat,
  isSupplyRegister,
  type HvacDuctElement,
  type HvacEquipmentElement,
  type HvacRegisterElement,
  type HvacThermostatElement,
} from "@/systems/hvac/elements";
import { devicePosition } from "@/systems/hvac/helpers";

/**
 * A duct run as installed: trimmed straights joined by tangent-arc elbows
 * in one smooth tube, capped ends, coupling rings, double-sided so bores
 * shade instead of vanishing. One merged mesh per run.
 *
 * The old renderer swept a smoothed tube through the plan points, which
 * pinched every corner into a spike and left open single-sided ends.
 */
function DuctMesh({
  points,
  radiusMm,
  elevationMm,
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
  elevationMm: number;
  color: string;
  opacity: number;
  id: string;
  name: string;
  selected: boolean;
  onSelect: (id: string) => void;
  onHover: (id: string | null) => void;
}) {
  const geom = useMemo(() => {
    const clean: { x: number; y: number }[] = [];
    for (const p of points) {
      const last = clean[clean.length - 1];
      if (!last || Math.hypot(p.x - last.x, p.y - last.y) > 2) clean.push(p);
    }
    if (clean.length < 2) return null;
    const nodes = clean.map((p) => new THREE.Vector3(p.x * 0.001, elevationMm * 0.001, p.y * 0.001));
    return sweepTubeGeometry(nodes, { radiusM: Math.max(radiusMm, 40) * 0.001 });
  }, [points, radiusMm, elevationMm]);
  useEffect(() => {
    return () => {
      geom?.dispose();
    };
  }, [geom]);
  if (!geom) return null;
  return (
    <Selectable id={id} selected={selected} onSelect={onSelect} onHover={onHover}>
      <mesh geometry={geom} castShadow userData={{ id, name }}>
        <StdMat color={selected ? "#c8f4ea" : color} roughness={0.4} metalness={0.2} opacity={opacity} twoSided />
      </mesh>
    </Selectable>
  );
}

const SUPPLY = "#5eb8c8";
const RETURN = "#7aa090";
const ACCENT = "#6ec9b8";

const EquipmentMesh = memo(function EquipmentMesh({
  eq,
  plan,
  levelElevationMm,
  opacity,
  selected,
  onSelect,
  onHover,
  inert = false,
}: {
  eq: HvacEquipmentElement;
  plan: { x: number; y: number };
  levelElevationMm: number;
  opacity: number;
  selected: boolean;
  onSelect: (id: string) => void;
  onHover: (id: string | null) => void;
  inert?: boolean;
}) {
  const [fw, fd] = equipmentFootprintMm(eq.equipmentType);
  const kind = eq.equipmentType ?? "";
  const h = kind.includes("outdoor") ? 900 : kind === "exhaust-fan" ? 180 : 1400;
  const pos = planToWorld(plan.x, plan.y, levelElevationMm + eq.elevationMm + h / 2);
  const yaw = (-eq.rotation * Math.PI) / 180;
  return (
    <Selectable
      id={eq.id}
      selected={selected}
      onSelect={onSelect}
      onHover={onHover}
      inert={inert}
    >
      <group position={pos} rotation={[0, yaw, 0]} userData={{ id: eq.id, name: eq.name ?? eq.equipmentType }}>
        <Box
          size={[fw * 0.001, h * 0.001, fd * 0.001]}
          color={selected ? "#c8f4ea" : ACCENT}
          opacity={opacity}
          metalness={0.18}
          roughness={0.4}
        />
        <Cyl
          radiusTop={Math.min(fw, fd) * 0.00018}
          height={0.04}
          position={[0, h * 0.00035, fd * 0.00045]}
          color="#d8f4ee"
          opacity={opacity}
        />
      </group>
    </Selectable>
  );
});

const RegisterMesh = memo(function RegisterMesh({
  reg,
  levelElevationMm,
  opacity,
  selected,
  onSelect,
  onHover,
  inert = false,
}: {
  reg: HvacRegisterElement;
  levelElevationMm: number;
  opacity: number;
  selected: boolean;
  onSelect: (id: string) => void;
  onHover: (id: string | null) => void;
  inert?: boolean;
}) {
  const supply = isSupplyRegister(reg);
  const [w, d] = registerSizeMm(reg);
  const pos = planToWorld(reg.position.x, reg.position.y, levelElevationMm + reg.elevationMm + 20);
  return (
    <Selectable
      id={reg.id}
      selected={selected}
      onSelect={onSelect}
      onHover={onHover}
      inert={inert}
    >
      <group position={pos} userData={{ id: reg.id, name: reg.name ?? reg.registerType }}>
        <Box
          size={[w * 0.001, 0.03, d * 0.001]}
          color={supply ? SUPPLY : RETURN}
          opacity={opacity}
          twoSided
          roughness={0.45}
        />
      </group>
    </Selectable>
  );
});

const StatMesh = memo(function StatMesh({
  stat,
  plan,
  levelElevationMm,
  opacity,
  selected,
  onSelect,
  onHover,
  inert = false,
}: {
  stat: HvacThermostatElement;
  plan: { x: number; y: number };
  levelElevationMm: number;
  opacity: number;
  selected: boolean;
  onSelect: (id: string) => void;
  onHover: (id: string | null) => void;
  inert?: boolean;
}) {
  const pos = planToWorld(plan.x, plan.y, levelElevationMm + 1500);
  return (
    <Selectable
      id={stat.id}
      selected={selected}
      onSelect={onSelect}
      onHover={onHover}
      inert={inert}
    >
      <group position={pos}>
        <Box size={[0.08, 0.1, 0.03]} color={ACCENT} opacity={opacity} />
      </group>
    </Selectable>
  );
});

export function renderHvac3D(ctx: Render3DContext) {
  return <HvacLayer {...ctx} />;
}

function HvacLayer({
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
    const ducts: HvacDuctElement[] = [];
    const equipment: HvacEquipmentElement[] = [];
    const registers: HvacRegisterElement[] = [];
    const stats: HvacThermostatElement[] = [];
    for (const el of levelElements) {
      if (isHvacEquipment(el)) equipment.push(el);
      else if (isHvacRegister(el)) registers.push(el);
      else if (isHvacThermostat(el)) stats.push(el);
      else if (isHvacDuct(el)) ducts.push(el);
    }
    return { ducts, equipment, registers, stats };
  }, [levelElements]);
  const { ducts, equipment, registers, stats } = elements;

  const highlighted = useMemo(() => {
    const ids = new Set<string>();
    for (const el of [...equipment, ...registers, ...stats]) {
      if (selection.has(el.id) || agentHighlights?.has(el.id)) {
        ids.add(el.id);
      }
    }
    return ids;
  }, [equipment, registers, stats, selection, agentHighlights]);

  const instances = useMemo<KitElementInstance[]>(() => {
    const out: KitElementInstance[] = [];
    for (const eq of equipment) {
      const plan = devicePosition(eq, model);
      const [fw, fd] = equipmentFootprintMm(eq.equipmentType);
      const kind = eq.equipmentType ?? "";
      const h = kind.includes("outdoor") ? 900 : kind === "exhaust-fan" ? 180 : 1400;
      out.push({
        id: eq.id,
        name: eq.name ?? eq.equipmentType,
        origin: planToWorld(plan.x, plan.y, levelElevationMm + eq.elevationMm + h / 2),
        yaw: (-eq.rotation * Math.PI) / 180,
        parts: [
          { kind: "box", size: [fw, h, fd], pos: [0, 0, 0], color: ACCENT, metalness: 0.18, roughness: 0.4 },
          {
            kind: "cyl",
            size: [Math.min(fw, fd) * 0.18, Math.min(fw, fd) * 0.18, 40],
            pos: [0, h * 0.35, fd * 0.45],
            color: "#d8f4ee",
            segments: 12,
          },
        ],
      });
    }
    for (const reg of registers) {
      const supply = isSupplyRegister(reg);
      const [w, d] = registerSizeMm(reg);
      out.push({
        id: reg.id,
        name: reg.name ?? reg.registerType,
        origin: planToWorld(reg.position.x, reg.position.y, levelElevationMm + reg.elevationMm + 20),
        yaw: 0,
        parts: [
          { kind: "box", size: [w, 30, d], pos: [0, 0, 0], color: supply ? SUPPLY : RETURN, roughness: 0.45, twoSided: true },
        ],
      });
    }
    for (const stat of stats) {
      const plan = devicePosition(stat, model);
      out.push({
        id: stat.id,
        name: stat.name ?? "Thermostat",
        origin: planToWorld(plan.x, plan.y, levelElevationMm + 1500),
        yaw: 0,
        parts: [{ kind: "box", size: [80, 100, 30], pos: [0, 0, 0], color: ACCENT }],
      });
    }
    return out;
  }, [equipment, registers, stats, model, levelElevationMm]);

  const overlayEquipment = useMemo(() => equipment.filter((eq) => highlighted.has(eq.id)), [equipment, highlighted]);
  const overlayRegisters = useMemo(() => registers.filter((reg) => highlighted.has(reg.id)), [registers, highlighted]);
  const overlayStats = useMemo(() => stats.filter((stat) => highlighted.has(stat.id)), [stats, highlighted]);

  return (
    <group>
      <KitPartsBatch elements={instances} opacity={opacity} inactiveIds={highlighted} />
      <KitPickProxies elements={instances} onSelect={onSelect} onHover={onHover} />
      {ducts.map((duct) => (
        <DuctMesh
          key={duct.id}
          points={duct.points}
          radiusMm={(duct.diameterMm ?? duct.sizeMm?.[0] ?? 150) / 2}
          elevationMm={levelElevationMm + duct.elevationMm}
          color={duct.ductType === "return" ? RETURN : SUPPLY}
          opacity={opacity}
          id={duct.id}
          name={duct.name ?? duct.ductType}
          selected={selection.has(duct.id)}
          onSelect={onSelect}
          onHover={onHover}
        />
      ))}
      {overlayEquipment.map((eq) => (
        <EquipmentMesh
          key={eq.id}
          eq={eq}
          plan={devicePosition(eq, model)}
          levelElevationMm={levelElevationMm}
          opacity={opacity}
          selected={selection.has(eq.id)}
          onSelect={onSelect}
          onHover={onHover}
          inert
        />
      ))}
      {overlayRegisters.map((reg) => (
        <RegisterMesh
          key={reg.id}
          reg={reg}
          levelElevationMm={levelElevationMm}
          opacity={opacity}
          selected={selection.has(reg.id)}
          onSelect={onSelect}
          onHover={onHover}
          inert
        />
      ))}
      {overlayStats.map((stat) => (
        <StatMesh
          key={stat.id}
          stat={stat}
          plan={devicePosition(stat, model)}
          levelElevationMm={levelElevationMm}
          opacity={opacity}
          selected={selection.has(stat.id)}
          onSelect={onSelect}
          onHover={onHover}
          inert
        />
      ))}
    </group>
  );
}
