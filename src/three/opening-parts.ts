import * as THREE from "three";
import { midpoint } from "@/core/geometry/points";
import { pointAlongSegment } from "@/core/geometry/segments";
import type { DoorElement, WallElement, WindowElement } from "@/core/model/elements";
import { OPENING, pageIsDrawnBySoftware } from "@hearth/look";
import { planToWorld, quatAlong } from "./geometry";
import { DOOR_FRAME_MM, doorLeaves } from "./openings";

/**
 * What a window or a door is made of, as unit boxes in world space. One source
 * for every drawing of an opening: the batched shells and the detailed
 * highlight draw the same parts, so selecting one never changes how it looks.
 */

const FRAME_COLOR = OPENING.color.frame;
const SILL_COLOR = OPENING.color.sill;
const DOOR_FRAME_COLOR = OPENING.color.doorFrame;
const DOOR_LEAF_COLOR = OPENING.color.leaf;
const DOOR_INSET_COLOR = "#7a5a40";
/** Glass is almost all reflection: the pane itself is a deep blue-grey. */
const GLASS_COLOR = "#1c3a4a";

export interface UnitBoxInstance {
  /** Owning element id (for zero-scaling highlighted elements + picking). */
  id: string;
  color: string;
  position: [number, number, number];
  quaternion: [number, number, number, number];
  scale: [number, number, number];
}

const local = new THREE.Vector3();
const world = new THREE.Vector3();

export function pushBox(
  out: UnitBoxInstance[],
  id: string,
  color: string,
  groupPos: [number, number, number],
  groupQuat: THREE.Quaternion,
  lx: number,
  ly: number,
  sx: number,
  sy: number,
  sz: number,
): void {
  local.set(lx, ly, 0).applyQuaternion(groupQuat);
  world.set(groupPos[0] + local.x, groupPos[1] + local.y, groupPos[2] + local.z);
  out.push({
    id,
    color,
    position: [world.x, world.y, world.z],
    quaternion: [groupQuat.x, groupQuat.y, groupQuat.z, groupQuat.w],
    scale: [sx, sy, sz],
  });
}

/**
 * Opaque window boxes (frames, mullions, sill) as unit-box instances plus the
 * glass pane. Mirrors WindowPane's layout math exactly.
 */
/** How much an opening is made of: all of it, or only what a page drawn by the CPU can afford to show (the frame and the leaf). */
export type OpeningDetail = "full" | "low";

/** What this page can afford: a page drawn by the CPU shows the frame and the leaf and no more. */
export function openingDetail(): OpeningDetail {
  return pageIsDrawnBySoftware() ? "low" : "full";
}

export function windowInstances(
  wall: WallElement,
  win: WindowElement,
  levelElevationMm: number,
  detail: OpeningDetail = "full",
): { opaque: UnitBoxInstance[]; glass: UnitBoxInstance[] } {
  const opaque: UnitBoxInstance[] = [];
  const glass: UnitBoxInstance[] = [];
  const a = pointAlongSegment(wall.a, wall.b, win.offsetMm);
  const b = pointAlongSegment(wall.a, wall.b, win.offsetMm + win.widthMm);
  const mid = midpoint(a, b);
  const h = win.heightMm;
  const pos = planToWorld(mid.x, mid.y, levelElevationMm + win.sillHeightMm + h / 2);
  const q = quatAlong(a, b);
  const frame = OPENING.windowFrameMm;
  const w = win.widthMm;
  const wallT = wall.thicknessMm * 0.001;
  const depth = Math.max(wallT * 0.45, 0.04);
  glass.push({
    id: win.id,
    color: GLASS_COLOR,
    position: pos,
    quaternion: [q.x, q.y, q.z, q.w],
    scale: [w * 0.001, h * 0.001, 0.018],
  });
  const parts: Array<[number, number, number, number, string]> = [
    [0, (h / 2 - frame / 2) * 0.001, w * 0.001, frame * 0.001, FRAME_COLOR],
    [0, -(h / 2 - frame / 2) * 0.001, w * 0.001, frame * 0.001, FRAME_COLOR],
    [(w / 2 - frame / 2) * 0.001, 0, frame * 0.001, h * 0.001, FRAME_COLOR],
    [-(w / 2 - frame / 2) * 0.001, 0, frame * 0.001, h * 0.001, FRAME_COLOR],
  ];
  // Glazing bars: a vertical one for about every 700 mm of width, a transom across tall windows.
  const bars = detail === "low" ? 1 : Math.max(1, Math.round(w / OPENING.barEveryMm));
  for (let i = 1; i < bars; i += 1) parts.push([(-w / 2 + (w * i) / bars) * 0.001, 0, OPENING.barMm * 0.001, h * 0.001, FRAME_COLOR]);
  if (h > OPENING.transomAboveMm && detail === "full") parts.push([0, 0, w * 0.001, OPENING.barMm * 0.001, FRAME_COLOR]);
  for (const [x, y, bw, bh, color] of parts) {
    pushBox(opaque, win.id, color, pos, q, x, y, bw, bh, depth);
  }
  // Casing round the opening, standing a little proud of both faces of the wall.
  const casingDepth = wallT + (OPENING.casingProudMm * 2) * 0.001;
  if (detail === "full") {
    pushBox(opaque, win.id, FRAME_COLOR, pos, q, 0, (h / 2 + OPENING.casingHeadMm / 2) * 0.001, (w + OPENING.casingHeadExtraMm) * 0.001, OPENING.casingHeadMm * 0.001, casingDepth);
    for (const side of [-1, 1]) {
      pushBox(opaque, win.id, FRAME_COLOR, pos, q, side * (w / 2 + OPENING.casingSideMm / 2) * 0.001, 0, OPENING.casingSideMm * 0.001, h * 0.001, casingDepth);
    }
  }
  // A sill that carries past the opening and out beyond the wall.
  pushBox(opaque, win.id, SILL_COLOR, pos, q, 0, -(h / 2 + OPENING.sillBelowMm + OPENING.sillMm / 2) * 0.001, (w + OPENING.sillExtraMm) * 0.001, OPENING.sillMm * 0.001, wallT + OPENING.sillProudMm * 2 * 0.001);
  return { opaque, glass };
}

/** Stile and rail width of a glazed sliding leaf. */
export const SLIDER_STILE_MM = OPENING.sliderStileMm;

/**
 * Door frame + leaves as unit-box instances. Mirrors DoorSet's layout math
 * exactly (including the open-leaf yaw). Sliding leaves are glazed, so a
 * patio door reads as glass from outside rather than a wooden slab.
 */
export function doorInstances(
  wall: WallElement,
  door: DoorElement,
  levelElevationMm: number,
  detail: OpeningDetail = "full",
): { opaque: UnitBoxInstance[]; glass: UnitBoxInstance[] } {
  const opaque: UnitBoxInstance[] = [];
  const glass: UnitBoxInstance[] = [];
  const a = pointAlongSegment(wall.a, wall.b, door.offsetMm);
  const b = pointAlongSegment(wall.a, wall.b, door.offsetMm + door.widthMm);
  const mid = midpoint(a, b);
  const h = door.heightMm;
  const pos = planToWorld(mid.x, mid.y, levelElevationMm + h / 2);
  const q = quatAlong(a, b);
  const w = door.widthMm;
  const frame = DOOR_FRAME_MM;
  const wallT = Math.max(wall.thicknessMm * 0.001, 0.08);
  pushBox(
    opaque,
    door.id,
    DOOR_FRAME_COLOR,
    pos,
    q,
    0,
    (h / 2 - frame / 2) * 0.001,
    w * 0.001,
    frame * 0.001,
    Math.max(wallT * 0.55, 0.05),
  );
  // Jambs down both sides of the opening.
  for (const side of detail === "low" ? [] : [-1, 1]) {
    pushBox(opaque, door.id, DOOR_FRAME_COLOR, pos, q, side * (w / 2 - frame / 2) * 0.001, 0, frame * 0.001, h * 0.001, Math.max(wallT * 0.55, 0.05));
  }
  const hinge = new THREE.Vector3();
  const leafQuat = new THREE.Quaternion();
  const yawAxis = new THREE.Vector3(0, 1, 0);
  for (const leaf of doorLeaves(door)) {
    hinge.set(leaf.hingeX + leaf.slideX, (-h / 2 + leaf.leafHeightMm / 2) * 0.001, 0).applyQuaternion(q);
    leafQuat.setFromAxisAngle(yawAxis, leaf.yaw).premultiply(q);
    const hx = pos[0] + hinge.x;
    const hy = pos[1] + hinge.y;
    const hz = pos[2] + hinge.z;
    const hingePos: [number, number, number] = [hx, hy, hz];
    if (door.doorType === "sliding") {
      const lw = leaf.leafWidthMm;
      const lh = leaf.leafHeightMm;
      const t = leaf.leafThickMm * 0.001;
      const st = SLIDER_STILE_MM;
      pushBox(glass, door.id, GLASS_COLOR, hingePos, leafQuat, leaf.leafCenterX, 0, lw * 0.001, lh * 0.001, 0.018);
      const rails: Array<[number, number, number, number]> = [
        [0, (lh / 2 - st / 2) * 0.001, lw * 0.001, st * 0.001],
        [0, -(lh / 2 - st / 2) * 0.001, lw * 0.001, st * 0.001],
        [(lw / 2 - st / 2) * 0.001, 0, st * 0.001, lh * 0.001],
        [-(lw / 2 - st / 2) * 0.001, 0, st * 0.001, lh * 0.001],
      ];
      for (const [x, y, bw, bh] of rails) {
        pushBox(opaque, door.id, FRAME_COLOR, hingePos, leafQuat, leaf.leafCenterX + x, y, bw, bh, t);
      }
      continue;
    }
    pushBox(
      opaque,
      door.id,
      DOOR_LEAF_COLOR,
      hingePos,
      leafQuat,
      leaf.leafCenterX,
      0,
      leaf.leafWidthMm * 0.001,
      leaf.leafHeightMm * 0.001,
      leaf.leafThickMm * 0.001,
    );
    pushBox(
      opaque,
      door.id,
      DOOR_INSET_COLOR,
      hingePos,
      leafQuat,
      leaf.leafCenterX,
      leaf.leafHeightMm * 0.12 * 0.001,
      leaf.leafWidthMm * 0.001 * 0.7,
      leaf.leafHeightMm * 0.001 * 0.38,
      0.008,
    );
    pushBox(
      opaque,
      door.id,
      DOOR_INSET_COLOR,
      hingePos,
      leafQuat,
      leaf.leafCenterX,
      -leaf.leafHeightMm * 0.22 * 0.001,
      leaf.leafWidthMm * 0.001 * 0.7,
      leaf.leafHeightMm * 0.001 * 0.32,
      0.008,
    );
    // A lever handle on the free edge, at hand height.
    if (detail === "low") continue;
    const freeEdge = leaf.leafCenterX + (leaf.leafCenterX < 0 ? -1 : 1) * (leaf.leafWidthMm / 2 - OPENING.handleFromEdgeMm) * 0.001;
    pushBox(opaque, door.id, OPENING.color.handle, hingePos, leafQuat, freeEdge, -leaf.leafHeightMm * 0.001 * 0.5 + OPENING.handleHeightMm * 0.001, OPENING.handleMm * 0.001, OPENING.handleDepthMm * 0.001, leaf.leafThickMm * 0.001 + OPENING.handleProudMm * 2 * 0.001);
  }
  return { opaque, glass };
}

