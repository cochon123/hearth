"use client";

import { memo, useLayoutEffect, useMemo, useRef } from "react";
import * as THREE from "three";
import type { ThreeEvent } from "@react-three/fiber";
import { wallMountPose } from "@/systems/wall-mount";
import { deviceRoom } from "@/systems/electrical/relationships";
import { DEFAULTS } from "@/core/model/defaults";
import { getLevel, type HouseModel } from "@/core/model/types";
import type { Render3DContext } from "@/systems/contract";
import { visibleOf } from "@/systems/element-visibility";
import { planToWorld } from "@/three/geometry";
import { Box, Cyl, sharedBoxGeometry, sharedCylinderGeometry, StdMat } from "@/three/kit";
import { scheduleHoverCommit } from "@/three/hover-coalesce";
import { Selectable, useSelectableActions } from "@/three/selectable";
import { CEILING_TYPES, PANEL_MOUNT_HEIGHT_MM, WALL_HOSTED_TYPES } from "@/systems/electrical/catalog";
import {
  isElectricalDevice,
  isElectricalPanel,
  isElectricalWireRun,
  type ElectricalDeviceElement,
  type ElectricalDeviceType,
  type ElectricalWireRunElement,
} from "@/systems/electrical/elements";
import { clipSegToLevel, deviceWorldPosition, panelWorldPosition, wireOverlapsLevel, wireRunSegments3D, type WireSeg3 } from "@/systems/electrical/geometry";

function deviceBody(type: ElectricalDeviceType) {
  if (CEILING_TYPES.has(type)) {
    if (type === "fan") {
      return (
        <>
          <Cyl radiusTop={0.04} height={0.06} color="#d8cfc4" position={[0, 0, 0]} />
          {[0, 90, 180, 270].map((deg) => (
            <Box
              key={deg}
              size={[0.05, 0.02, 0.28]}
              position={[0, -0.02, 0.16]}
              rotation={[0, (deg * Math.PI) / 180, 0]}
              color="#c4b09a"
            />
          ))}
        </>
      );
    }
    if (type === "pendant") {
      return (
        <>
          <Cyl radiusTop={0.006} height={0.35} color="#8a9096" position={[0, 0.12, 0]} metalness={0.4} />
          <Cyl radiusTop={0.09} height={0.12} color="#e8dfd2" position={[0, -0.08, 0]} />
        </>
      );
    }
    if (type === "recessed-light") {
      return <Cyl radiusTop={0.07} height={0.04} color="#f2eee8" position={[0, 0, 0]} />;
    }
    return <Cyl radiusTop={0.12} height={0.05} color="#f2eee8" position={[0, 0, 0]} />;
  }
  if (type === "ev-charger") {
    return <Box size={[0.22, 0.38, 0.12]} color="#3d6e68" />;
  }
  if (type === "range-outlet" || type === "dryer-outlet" || type === "disconnect") {
    return <Box size={[0.12, 0.16, 0.05]} color="#e8dfd2" />;
  }
  return <Box size={[0.08, 0.12, 0.04]} color="#f2eee8" />;
}

type DeviceBatchKind = "wall" | "wall-large" | "ev" | "ceiling" | "recessed";

function deviceBatchKind(type: ElectricalDeviceType): DeviceBatchKind | null {
  if (type === "fan" || type === "pendant") return null;
  if (type === "recessed-light") return "recessed";
  if (CEILING_TYPES.has(type)) return "ceiling";
  if (type === "ev-charger") return "ev";
  if (type === "range-outlet" || type === "dryer-outlet" || type === "disconnect") return "wall-large";
  return "wall";
}

const DEVICE_BATCH_SHAPE: Record<
  DeviceBatchKind,
  { shape: "box" | "cylinder"; size: [number, number, number]; color: string }
> = {
  wall: { shape: "box", size: [0.08, 0.12, 0.04], color: "#f2eee8" },
  "wall-large": { shape: "box", size: [0.12, 0.16, 0.05], color: "#e8dfd2" },
  ev: { shape: "box", size: [0.22, 0.38, 0.12], color: "#3d6e68" },
  ceiling: { shape: "cylinder", size: [0.12, 0.05, 0.12], color: "#f2eee8" },
  recessed: { shape: "cylinder", size: [0.07, 0.04, 0.07], color: "#f2eee8" },
};

function DeviceBatch({
  devices,
  kind,
  model,
  levelElevationMm,
  opacity,
  onSelect,
  onHover,
}: {
  devices: ElectricalDeviceElement[];
  kind: DeviceBatchKind;
  model: HouseModel;
  levelElevationMm: number;
  opacity: number;
  onSelect: (id: string) => void;
  onHover: (id: string | null) => void;
}) {
  const meshRef = useRef<THREE.InstancedMesh>(null);
  const actions = useSelectableActions();
  const shape = DEVICE_BATCH_SHAPE[kind];
  // Shared unit geometries: one box + one cylinder for every batch in the
  // house, instead of one allocation per batch per level.
  const geometry = shape.shape === "box" ? sharedBoxGeometry() : sharedCylinderGeometry();
  useLayoutEffect(() => {
    const mesh = meshRef.current;
    if (!mesh) return;
    for (let index = 0; index < devices.length; index += 1) {
      const device = devices[index]!;
      const plan = deviceWorldPosition(device, model);
      const wallHosted = WALL_HOSTED_TYPES.has(device.deviceType);
      const pose = wallHosted
        ? wallMountPose(model, device.levelId, { ...device, roomId: deviceRoom(model, device)?.id }, device.mountHeightMm,
          device.deviceType === "exterior-light", 95, ["wall-sconce", "exterior-light"].includes(device.deviceType) ? 180 : 90)
        : { position: plan, yaw: 0 };
      // These primitives are centred; put their backs, not their centres, on the wall face.
      const halfDepthMm = wallHosted ? shape.size[2] * 500 : 0;
      _instancePosition.fromArray(planToWorld(pose.position.x + Math.sin(pose.yaw) * halfDepthMm,
        pose.position.y + Math.cos(pose.yaw) * halfDepthMm, levelElevationMm + device.mountHeightMm));
      _instanceQuaternion.setFromAxisAngle(up, pose.yaw);
      _instanceScale.fromArray(shape.size);
      _instanceMatrix.compose(_instancePosition, _instanceQuaternion, _instanceScale);
      mesh.setMatrixAt(index, _instanceMatrix);
    }
    mesh.instanceMatrix.needsUpdate = true;
    mesh.computeBoundingSphere();
  }, [devices, levelElevationMm, model, shape.size]);

  const idAt = (event: { instanceId?: number }) =>
    event.instanceId == null ? undefined : devices[event.instanceId]?.id;
  return (
    <instancedMesh
      ref={meshRef}
      args={[geometry, undefined, devices.length]}
      castShadow
      receiveShadow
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
    >
      <StdMat color={shape.color} roughness={0.55} opacity={opacity} />
    </instancedMesh>
  );
}

const CABLE_RADIUS_M = 0.006;
let sharedCableGeom: THREE.CylinderGeometry | null = null;

function sharedCableGeometry(): THREE.CylinderGeometry {
  sharedCableGeom ??= new THREE.CylinderGeometry(CABLE_RADIUS_M, CABLE_RADIUS_M, 1, 6);
  return sharedCableGeom;
}
const up = new THREE.Vector3(0, 1, 0);
const _dir = new THREE.Vector3();
const _mid = new THREE.Vector3();
const _quat = new THREE.Quaternion();
const _instanceMatrix = new THREE.Matrix4();
const _instanceScale = new THREE.Vector3();
const _instancePosition = new THREE.Vector3();
const _instanceQuaternion = new THREE.Quaternion();

function cableInstance(seg: WireSeg3) {
  const ax = seg.ax * 0.001;
  const ay = seg.az * 0.001;
  const az = seg.ay * 0.001;
  const bx = seg.bx * 0.001;
  const by = seg.bz * 0.001;
  const bz = seg.by * 0.001;
  _dir.set(bx - ax, by - ay, bz - az);
  const len = _dir.length();
  if (len < 0.002) return null;
  _mid.set((ax + bx) / 2, (ay + by) / 2, (az + bz) / 2);
  _quat.setFromUnitVectors(up, _dir.multiplyScalar(1 / len));
  return {
    position: [_mid.x, _mid.y, _mid.z] as [number, number, number],
    quaternion: _quat.toArray() as [number, number, number, number],
    length: len + CABLE_RADIUS_M,
  };
}

const WireRun = memo(function WireRun({
  wire,
  model,
  levelHeightMm,
  levelElevationMm,
  color,
  opacity,
  selected,
  onSelect,
  onHover,
}: {
  wire: ElectricalWireRunElement;
  model: HouseModel;
  levelHeightMm: number;
  levelElevationMm: number;
  color: string;
  opacity: number;
  selected: boolean;
  onSelect: (id: string) => void;
  onHover: (id: string | null) => void;
}) {
  // One shared cable profile for every wire run: the old code allocated and
  // disposed a CylinderGeometry per wire per level.
  const geom = sharedCableGeometry();
  const pieces = useMemo(() => {
    const segs = wireRunSegments3D(wire, model);
    const out: NonNullable<ReturnType<typeof cableInstance>>[] = [];
    for (const seg of segs) {
      const clipped = clipSegToLevel(seg, levelElevationMm, levelHeightMm);
      if (!clipped) continue;
      const inst = cableInstance(clipped);
      if (inst) out.push(inst);
    }
    return out;
  }, [wire, model, levelHeightMm, levelElevationMm]);
  const instances = useRef<THREE.InstancedMesh>(null);
  useLayoutEffect(() => {
    const mesh = instances.current;
    if (!mesh) return;
    for (let index = 0; index < pieces.length; index += 1) {
      const piece = pieces[index]!;
      _instancePosition.fromArray(piece.position);
      _instanceQuaternion.fromArray(piece.quaternion);
      _instanceScale.set(1, piece.length, 1);
      _instanceMatrix.compose(_instancePosition, _instanceQuaternion, _instanceScale);
      mesh.setMatrixAt(index, _instanceMatrix);
    }
    mesh.instanceMatrix.needsUpdate = true;
    mesh.computeBoundingSphere();
  }, [pieces]);
  if (pieces.length === 0) return null;
  const name = wire.name ?? "Cable";
  const matColor = selected ? "#e0aa68" : color;
  return (
    <Selectable id={wire.id} selected={selected} onSelect={onSelect} onHover={onHover}>
      <group userData={{ id: wire.id, name }}>
        <instancedMesh ref={instances} args={[geom, undefined, pieces.length]}>
          <StdMat color={matColor} roughness={0.4} metalness={0.15} opacity={opacity} />
        </instancedMesh>
      </group>
    </Selectable>
  );
});

export function renderElectrical3D(ctx: Render3DContext) {
  const {
    model,
    levelId,
    levelElevationMm,
    selection,
    hiddenElementIds,
    opacity = 1,
    onSelect = () => undefined,
    onHover = () => undefined,
  } = ctx;
  const elements = visibleOf(
    Object.values(model.elements).filter((el) => el.levelId === levelId),
    hiddenElementIds,
  );
  const devices = elements.filter(isElectricalDevice);
  const panels = elements.filter(isElectricalPanel);
  const GOLD = "#e0c35a";
  const levelHeightMm = getLevel(model, levelId)?.heightMm ?? DEFAULTS.levelHeightMm;
  // Wires used to render on EVERY level (no levelId filter) and recompute
  // their circuit daisy per level. The cable plan is computed once per model
  // revision; each level only draws wires whose segments touch its slab.
  const wires = visibleOf(
    Object.values(model.elements).filter(isElectricalWireRun),
    hiddenElementIds,
  ).filter((wire) => wireOverlapsLevel(model, wire.id, levelElevationMm, levelHeightMm));
  const deviceBatches = new Map<DeviceBatchKind, ElectricalDeviceElement[]>();
  const detailedDevices: ElectricalDeviceElement[] = [];
  for (const device of devices) {
    const kind = deviceBatchKind(device.deviceType);
    if (!kind) {
      detailedDevices.push(device);
      continue;
    }
    const bucket = deviceBatches.get(kind);
    if (bucket) bucket.push(device);
    else deviceBatches.set(kind, [device]);
  }

  return (
    <group>
      {wires.map((wire) => (
        <WireRun
          key={wire.id}
          wire={wire}
          model={model}
          levelHeightMm={levelHeightMm}
          levelElevationMm={levelElevationMm}
          color={GOLD}
          opacity={opacity}
          selected={selection.has(wire.id)}
          onSelect={onSelect}
          onHover={onHover}
        />
      ))}
      {[...deviceBatches].map(([kind, batchedDevices]) => (
        <DeviceBatch
          key={kind}
          devices={batchedDevices}
          kind={kind}
          model={model}
          levelElevationMm={levelElevationMm}
          opacity={opacity}
          onSelect={onSelect}
          onHover={onHover}
        />
      ))}
      {detailedDevices.map((device) => {
        const plan = deviceWorldPosition(device, model);
        const pose = WALL_HOSTED_TYPES.has(device.deviceType)
          ? wallMountPose(model, device.levelId, { ...device, roomId: deviceRoom(model, device)?.id }, device.mountHeightMm)
          : { position: plan, yaw: 0 };
        const pos = planToWorld(pose.position.x, pose.position.y, levelElevationMm + device.mountHeightMm);
        const yaw = pose.yaw;
        return (
          <Selectable
            key={device.id}
            id={device.id}
            selected={selection.has(device.id)}
            onSelect={onSelect}
            onHover={onHover}
          >
            <group position={pos} rotation={[0, yaw, 0]} userData={{ id: device.id, name: device.label ?? device.deviceType }}>
              {deviceBody(device.deviceType)}
            </group>
          </Selectable>
        );
      })}
      {panels.map((panel) => {
        const plan = panelWorldPosition(panel, model);
        const pos = planToWorld(plan.x, plan.y, levelElevationMm + PANEL_MOUNT_HEIGHT_MM);
        return (
          <Selectable
            key={panel.id}
            id={panel.id}
            selected={selection.has(panel.id)}
            onSelect={onSelect}
            onHover={onHover}
          >
            <group position={pos}>
              <Box size={[0.1, 0.7, 0.4]} color="#3f3a34" opacity={opacity} />
              <Box size={[0.02, 0.55, 0.3]} position={[0.06, 0, 0]} color="#e0c35a" opacity={opacity} metalness={0.2} />
            </group>
          </Selectable>
        );
      })}
    </group>
  );
}
