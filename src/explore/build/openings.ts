import type { Point2 } from "@/core/geometry/points";
import { pointAlongSegment } from "@/core/geometry/segments";
import type { DoorElement, WallElement, WindowElement } from "@/core/model/elements";
import { doorSwingYaw, DOOR_FRAME_MM } from "@/three/openings";
import type { ExploreBuildContext, ExploreMaterialKey, ExploreShellContext } from "../contracts";
import { openingPlacements } from "./building-openings";
import { objectMaterial } from "../contracts";
import type { ResolvedFinish } from "@/systems/finishes/types";
import { addBox, addCylinder, type Pieces, type Surf, type V3 } from "./mesh";
import { classifyWall, houseCenter, levelDoors, levelRooms, levelWalls, levelWindows } from "./query";

const OPEN_RAD = (85 * Math.PI) / 180;
const LEAF_MM = 40;
const EXTERIOR_LEAF_MM = 52;
const LEAF_BOTTOM_M = .026; // 20 mm finished floor plus a 6 mm clearance.

/**
 * Door and window assemblies: linings, architraves, operable leaves built closed,
 * and glazed frames set back in the wall.
 */
export function buildOpenings(ctx: ExploreShellContext, pieces: Pieces): void {
  const walls = levelWalls(ctx.model, ctx.level.id);
  const rooms = levelRooms(ctx.model, ctx.level.id);
  const center = houseCenter(rooms, walls);
  const byId = new Map(walls.map((wall) => [wall.id, wall]));
  // each door and window is drawn where the building cut it: its place along the wall, its width and heights are the building's
  const placements = openingPlacements(ctx);
  for (const door of levelDoors(ctx.model, ctx.level.id)) {
    const wall = byId.get(door.wallId), placed = placements.get(door.id);
    if (wall && placed) buildDoor(ctx, pieces, { ...door, offsetMm: placed.offsetMm, widthMm: placed.widthMm, heightMm: placed.heightMm }, wall, center);
  }
  for (const window of levelWindows(ctx.model, ctx.level.id)) {
    const wall = byId.get(window.wallId), placed = placements.get(window.id);
    if (wall && placed) buildWindow(ctx, pieces, { ...window, offsetMm: placed.offsetMm, widthMm: placed.widthMm, heightMm: placed.heightMm, sillHeightMm: placed.sillHeightMm }, wall, center);
  }
}

interface Frame {
  origin: V3;
  x: V3;
  y: V3;
  z: V3;
}

function wallFrame(wall: WallElement, at: Point2, elevationMm: number): Frame {
  const len = Math.hypot(wall.b.x - wall.a.x, wall.b.y - wall.a.y) || 1;
  const x: V3 = [(wall.b.x - wall.a.x) / len, 0, (wall.b.y - wall.a.y) / len];
  const y: V3 = [0, 1, 0];
  // Matches quatAlong: local +Z is the right-hand face.
  const z: V3 = [-x[2], 0, x[0]];
  return {
    origin: [at.x * 0.001, elevationMm * 0.001, at.y * 0.001],
    x,
    y,
    z,
  };
}

function toWorld(frame: Frame, p: V3): V3 {
  return [
    frame.origin[0] + p[0] * frame.x[0] + p[1] * frame.y[0] + p[2] * frame.z[0],
    frame.origin[1] + p[0] * frame.x[1] + p[1] * frame.y[1] + p[2] * frame.z[1],
    frame.origin[2] + p[0] * frame.x[2] + p[1] * frame.y[2] + p[2] * frame.z[2],
  ];
}

function putBox(surf: Surf, frame: Frame, center: V3, size: V3): void {
  addBox(surf, toWorld(frame, center), size, frame.x, frame.y, frame.z);
}

function finishMat(finish: ResolvedFinish | undefined, fallback: ExploreMaterialKey): ExploreMaterialKey {
  if (!finish) return fallback;
  return objectMaterial({ look: finish.materialId, color: finish.color });
}

function buildDoor(
  ctx: ExploreBuildContext,
  pieces: Pieces,
  door: DoorElement,
  wall: WallElement,
  center: Point2,
): void {
  const at = pointAlongSegment(wall.a, wall.b, door.offsetMm + door.widthMm / 2);
  const frame = wallFrame(wall, at, ctx.level.elevationMm);
  const sides = classifyWall(wall, levelRooms(ctx.model, ctx.level.id), center);
  const halfT = wall.thicknessMm * 0.0005;
  const halfW = door.widthMm * 0.0005;
  const height = door.heightMm * 0.001;
  const frameFace = 0.055;
  const lining = Math.min(0.07, Math.max(0.03, DOOR_FRAME_MM * 0.001));
  const frameFinish = ctx.finishes.surface(door.id, "frame")[0];
  const leafFinish = ctx.finishes.surface(door.id, "leaf")[0];
  const frameSurf = pieces.surf({
    elementId: door.id,
    surface: "frame",
    levelId: ctx.level.id,
    layer: "opening",
    material: finishMat(frameFinish, { look: "frame-aluminium" }),
    castShadow: true,
    receiveShadow: true,
  });
  // Jambs and head overlap the reveal by 2 mm so the cut edge stays hidden.
  const jambW = lining;
  const jambD = wall.thicknessMm * 0.001 + 0.004;
  putBox(frameSurf, frame, [-halfW + jambW / 2 - 0.002, (height - lining) / 2, 0], [jambW, height - lining, jambD]);
  putBox(frameSurf, frame, [halfW - jambW / 2 + 0.002, (height - lining) / 2, 0], [jambW, height - lining, jambD]);
  putBox(frameSurf, frame, [0, height - lining / 2, 0], [door.widthMm * 0.001 + .004, lining, jambD]);
  addArchitrave(frameSurf, frame, halfW, height, halfT, frameFace, 1);
  addArchitrave(frameSurf, frame, halfW, height, halfT, frameFace, -1);

  if (wall.wallRole === "external") {
    const sill = pieces.surf({
      elementId: door.id,
      levelId: ctx.level.id,
      layer: "trim",
      material: { look: "concrete-raw", color: "#9e9a93" },
      castShadow: true,
      receiveShadow: true,
    });
    const ext = sides.exteriorZ;
    putBox(sill, frame, [0, 0.012, ext * (halfT * 0.15)], [door.widthMm * 0.001 + 0.04, 0.024, wall.thicknessMm * 0.001 + 0.06]);
  }

  if (door.doorType === "opening") return;

  const leafSpec = {
    elementId: door.id,
    surface: "leaf",
    levelId: ctx.level.id,
    layer: "opening",
    material: finishMat(leafFinish, { look: "paint-eggshell", color: "#efebe4" }),
    castShadow: true,
    receiveShadow: true,
  } as const;
  const glassSpec = {
    elementId: door.id,
    levelId: ctx.level.id,
    layer: "glass",
    material: { look: "glass-window" },
    castShadow: false,
    receiveShadow: true,
  } as const;
  const chromeSpec = {
    elementId: door.id,
    levelId: ctx.level.id,
    layer: "opening",
    material: { look: "chrome" },
    castShadow: true,
    receiveShadow: true,
  } as const;
  const exterior = wall.wallRole === "external";
  const thick = (exterior ? EXTERIOR_LEAF_MM : LEAF_MM) * 0.001;

  if (door.doorType === "sliding") {
    const clearW = door.widthMm * .001 - lining * 2;
    const panelW = clearW / 2 + .012;
    const panelH = Math.max(.4, height - lining - LEAF_BOTTOM_M - .004);
    const panel = (cx: number, z: number) => {
      if (exterior) {
        const rail = .07;
        for (const side of [-1, 1]) putBox(leafSurf, frame, [cx + side * (panelW - rail) / 2, panelH / 2 + .022, z], [rail, panelH, thick]);
        for (const y of [.022 + rail / 2, .022 + panelH - rail / 2]) putBox(leafSurf, frame, [cx, y, z], [panelW - rail * 2, rail, thick]);
        putBox(glass, frame, [cx, panelH / 2 + .022, z], [panelW - rail * 2, panelH - rail * 2, .008]);
      } else drawLeaf(leafSurf, glass, { ...frame, origin: toWorld(frame, [0, 0, z]) }, cx - panelW / 2, panelW / 2, 0, panelW, panelH, thick, false);
    };
    // Separate tracks let the moving panel slide completely behind the fixed one.
    const fixedX = -clearW / 2 + panelW / 2;
    const movingX = clearW / 2 - panelW / 2;
    const fixedMotion = { id: `${door.id}:fixed`, pivot: toWorld(frame, [fixedX - panelW / 2, 0, -thick / 2 - .006]), yaw: 0,
      slide: [0, 0, 0] as V3, tip: toWorld(frame, [fixedX + panelW / 2, 0, -thick / 2 - .006]) };
    let leafSurf = pieces.surf({ ...leafSpec, motion: fixedMotion });
    let glass = pieces.surf({ ...glassSpec, motion: fixedMotion });
    panel(fixedX, -thick / 2 - .006);
    const motion = { id: `${door.id}:slide`, pivot: toWorld(frame, [movingX - panelW / 2, 0, thick / 2 + .006]), yaw: 0,
      slide: frame.x.map(v => -v * (movingX - fixedX)) as V3, tip: toWorld(frame, [movingX + panelW / 2, 0, thick / 2 + .006]) };
    leafSurf = pieces.surf({ ...leafSpec, motion });
    glass = pieces.surf({ ...glassSpec, motion });
    const chrome = pieces.surf({ ...chromeSpec, motion });
    panel(movingX, thick / 2 + .006);
    for (const y of [.013, height - lining + .004]) putBox(frameSurf, frame, [0, y, 0], [clearW, .02, thick * 2 + .024]);
    const handleX = movingX + panelW / 2 - .04;
    for (const sign of [-1, 1]) {
      const z = thick / 2 + .006 + sign * (thick / 2 + .018);
      putBox(chrome, frame, [handleX, 1.02, z], [.012, .18, .012]);
      for (const y of [.94, 1.10]) putBox(chrome, frame, [handleX, y, z - sign * .009], [.012, .012, .022]);
    }
    return;
  }

  // Hinges live on the clear opening, inside the lining. A 3 mm gap
  // prevents an open leaf from intersecting its jamb or meeting its partner.
  const clearW = door.widthMm * 0.001 - lining * 2;
  const leafCount = door.doorType === "double" ? 2 : 1;
  const leafW = clearW / leafCount - 0.006;
  const leaves = Array.from({ length: leafCount }, (_, i) => {
    const right = i === 1;
    return { hingeX: (right ? 1 : -1) * (clearW / 2 - 0.003),
      leafCenterX: (right ? -1 : 1) * leafW / 2,
      yaw: doorSwingYaw(leafCount === 2 ? right ? "right" : "left" : door.swing, OPEN_RAD),
      leafWidthMm: leafW * 1000, leafHeightMm: (height - lining - LEAF_BOTTOM_M - .002) * 1000, slideX: 0 };
  });
  for (const leaf of leaves) {
    const yaw = 0;
    const leafW = leaf.leafWidthMm * 0.001;
    const leafH = Math.min(leaf.leafHeightMm * 0.001, height - lining * 0.5);
    const hingeX = leaf.hingeX + leaf.slideX;
    const motion = { id: `${door.id}:${hingeX}`, pivot: toWorld(frame, [hingeX, 0, 0]), yaw: leaf.yaw,
      slide: [0, 0, 0] as V3, tip: toWorld(frame, [hingeX + leaf.leafCenterX * 2, 0, 0]) };
    const leafSurf = pieces.surf({ ...leafSpec, motion });
    const glass = pieces.surf({ ...glassSpec, motion });
    const chrome = pieces.surf({ ...chromeSpec, motion });
    drawLeaf(leafSurf, glass, frame, hingeX, leaf.leafCenterX, yaw, leafW, leafH, thick, exterior);
    addHinges(chrome, frame, hingeX, leafH, yaw);
    addHandle(chrome, frame, hingeX, leaf.leafCenterX, yaw, leafW, leafH, thick);
  }
}

function drawLeaf(
  leaf: Surf,
  glass: Surf,
  frame: Frame,
  hingeX: number,
  centerX: number,
  yaw: number,
  width: number,
  height: number,
  thick: number,
  exterior: boolean,
): void {
  const put = (c: V3, size: V3, target: Surf) => {
    const rotated = yawPoint([hingeX + c[0], c[1] + LEAF_BOTTOM_M, c[2]], hingeX, yaw);
    const axes = turnedFrame(frame, yaw);
    addBox(target, toWorld(frame, rotated), size, axes.x, axes.y, axes.z);
  };
  const cx = centerX;
  if (exterior) {
    const rail = 0.09;
    const visionBottom = height * 0.5;
    const visionTop = height - rail;
    put([cx - width / 2 + rail / 2, height / 2, 0], [rail, height, thick], leaf);
    put([cx + width / 2 - rail / 2, height / 2, 0], [rail, height, thick], leaf);
    put([cx, rail / 2, 0], [width - rail * 2, rail, thick], leaf);
    put([cx, height - rail / 2, 0], [width - rail * 2, rail, thick], leaf);
    put([cx, visionBottom - rail / 2, 0], [width - rail * 2, rail, thick], leaf);
    put([cx, visionBottom / 2, 0], [width - rail * 2 + 0.002, visionBottom - rail * 2 + 0.002, thick * 0.65], leaf);
    put([cx, (visionBottom + visionTop) / 2, 0], [width - rail * 2, visionTop - visionBottom, 0.008], glass);
    return;
  }
  // Shaker: stiles and rails with a panel set back at least 3 mm each side.
  const stile = 0.09;
  const topRail = 0.09;
  const mid = 0.08;
  const bottom = 0.16;
  put([cx - width / 2 + stile / 2, height / 2, 0], [stile, height, thick], leaf);
  put([cx + width / 2 - stile / 2, height / 2, 0], [stile, height, thick], leaf);
  put([cx, bottom / 2, 0], [width - stile * 2, bottom, thick], leaf);
  put([cx, height - topRail / 2, 0], [width - stile * 2, topRail, thick], leaf);
  put([cx, height * 0.45, 0], [width - stile * 2, mid, thick], leaf);
  const panelThick = Math.max(0.012, thick - 0.008);
  const panelW = width - stile * 2 - 0.012;
  const splitLo = height * 0.45 - mid / 2;
  const splitHi = height * 0.45 + mid / 2;
  put([cx, (splitHi + height - topRail) / 2, 0], [panelW + 0.014, height - topRail - splitHi + 0.002, panelThick], leaf);
  put([cx, (bottom + splitLo) / 2, 0], [panelW + 0.014, splitLo - bottom + 0.002, panelThick], leaf);
}

function turnedFrame(frame: Frame, yaw: number): Frame {
  const c = Math.cos(yaw);
  const s = Math.sin(yaw);
  return { ...frame,
    x: [frame.x[0] * c - frame.z[0] * s, 0, frame.x[2] * c - frame.z[2] * s],
    z: [frame.x[0] * s + frame.z[0] * c, 0, frame.x[2] * s + frame.z[2] * c],
  };
}

function addHinges(chrome: Surf, frame: Frame, hingeX: number, leafH: number, yaw: number): void {
  for (const t of [0.18, 0.5, 0.84]) {
    const y = leafH * t + 0.012;
    const p = yawPoint([hingeX, y, 0], hingeX, yaw);
    const a = toWorld(frame, p);
    const b = toWorld(frame, [p[0], p[1] + 0.07, p[2]]);
    addCylinder(chrome, a, b, 0.007, 0.007, 6, true);
  }
}

function addHandle(chrome: Surf, frame: Frame, hingeX: number, centerX: number, yaw: number, width: number, leafH: number, thick: number): void {
  const latchLocal = centerX + (centerX > 0 ? width / 2 - 0.07 : -width / 2 + 0.07);
  const y = Math.min(1.05, leafH * 0.48) + 0.012;
  for (const z of [thick / 2 - .001, -thick / 2 + .001]) {
    const rose = yawPoint([hingeX + latchLocal, y, z], hingeX, yaw);
    const gripZ = z + Math.sign(z) * 0.024;
    const grip = yawPoint([hingeX + latchLocal, y, gripZ], hingeX, yaw);
    const tip = yawPoint([hingeX + latchLocal + (centerX > 0 ? -0.11 : 0.11), y, gripZ], hingeX, yaw);
    const roseWorld = toWorld(frame, rose);
    const out = toWorld(frame, yawPoint([hingeX + latchLocal, y, z + Math.sign(z) * 0.012], hingeX, yaw));
    addCylinder(chrome, roseWorld, out, 0.024, 0.024, 16, true);
    addCylinder(chrome, out, toWorld(frame, grip), 0.007, 0.007, 12, true);
    addBox(chrome, toWorld(frame, [(grip[0] + tip[0]) / 2, y, (grip[2] + tip[2]) / 2]), [0.11, 0.012, 0.012], turnedFrame(frame, yaw).x, frame.y, turnedFrame(frame, yaw).z);
  }
}

function yawPoint(p: V3, hingeX: number, yaw: number): V3 {
  const dx = p[0] - hingeX;
  const c = Math.cos(yaw);
  const s = Math.sin(yaw);
  return [hingeX + dx * c + p[2] * s, p[1], -dx * s + p[2] * c];
}

function addArchitrave(surf: Surf, frame: Frame, halfW: number, height: number, halfT: number, face: number, zSign: number): void {
  const z = zSign * (halfT + 0.006);
  const depth = 0.016;
  putBox(surf, frame, [-halfW - face / 2, height / 2, z], [face + 0.006, height, depth]);
  putBox(surf, frame, [halfW + face / 2, height / 2, z], [face + 0.006, height, depth]);
  putBox(surf, frame, [0, height + face / 2, z], [halfW * 2 + face * 2 + .006, face, depth]);
  const beadZ = z + zSign * 0.01;
  for (const side of [-1, 1]) putBox(surf, frame, [side * (halfW + 0.006), height / 2, beadZ], [0.012, height, 0.008]);
  putBox(surf, frame, [0, height + 0.006, beadZ], [halfW * 2 + 0.024, 0.012, 0.008]);
}

function buildWindow(
  ctx: ExploreBuildContext,
  pieces: Pieces,
  window: WindowElement,
  wall: WallElement,
  center: Point2,
): void {
  const at = pointAlongSegment(wall.a, wall.b, window.offsetMm + window.widthMm / 2);
  const frame3 = wallFrame(wall, at, ctx.level.elevationMm);
  const sides = classifyWall(wall, levelRooms(ctx.model, ctx.level.id), center);
  const ext = sides.exteriorZ;
  const halfT = wall.thicknessMm * 0.0005;
  const halfW = window.widthMm * 0.0005;
  const sill = window.sillHeightMm * 0.001;
  const height = window.heightMm * 0.001;
  const head = sill + height;
  const frameFinish = ctx.finishes.surface(window.id, "frame")[0];
  const frameSurf = pieces.surf({
    elementId: window.id,
    surface: "frame",
    levelId: ctx.level.id,
    layer: "opening",
    material: finishMat(frameFinish, { look: "frame-aluminium" }),
    castShadow: true,
    receiveShadow: true,
  });
  const glass = pieces.surf({
    elementId: window.id,
    levelId: ctx.level.id,
    layer: "glass",
    material: { look: "glass-window" },
    castShadow: false,
    receiveShadow: true,
  });
  // Outer face of the frame sits one third of the wall in from the outside.
  const outerZ = ext * (halfT - wall.thicknessMm * 0.001 / 3);
  const frameDepth = 0.07;
  const innerZ = outerZ - ext * frameDepth;
  const midZ = (outerZ + innerZ) / 2;
  const face = 0.06;
  const casements = window.widthMm > 2200 ? 3 : window.widthMm > 1400 ? 2 : 1;
  const openingW = window.widthMm * 0.001;
  putBox(frameSurf, frame3, [-halfW + face / 2, sill + height / 2, midZ], [face, height - face * 2, frameDepth]);
  putBox(frameSurf, frame3, [halfW - face / 2, sill + height / 2, midZ], [face, height - face * 2, frameDepth]);
  putBox(frameSurf, frame3, [0, head - face / 2, midZ], [openingW, face, frameDepth]);
  putBox(frameSurf, frame3, [0, sill + face / 2, midZ], [openingW, face, frameDepth]);
  const clearW = openingW - face * 2;
  const paneW = clearW / casements;
  for (let i = 0; i < casements; i += 1) {
    const cx = -clearW / 2 + paneW * (i + 0.5);
    if (i > 0) {
      putBox(frameSurf, frame3, [cx - paneW / 2, sill + height / 2, midZ], [0.04, height - face * 2, frameDepth * 0.7]);
    }
    const sash = 0.045;
    const gw = Math.max(0.05, paneW - sash * 2);
    const gh = Math.max(0.05, height - face * 2 - sash * 2);
    const gz = midZ - ext * 0.01;
    const sashH = height - face * 2;
    putBox(frameSurf, frame3, [cx - paneW / 2 + sash / 2, sill + height / 2, gz], [sash, sashH, 0.035]);
    putBox(frameSurf, frame3, [cx + paneW / 2 - sash / 2, sill + height / 2, gz], [sash, sashH, 0.035]);
    putBox(frameSurf, frame3, [cx, sill + face + sash / 2, gz], [paneW - sash * 2, sash, 0.035]);
    putBox(frameSurf, frame3, [cx, head - face - sash / 2, gz], [paneW - sash * 2, sash, 0.035]);
    // Thin solid glazing presents an outward face from both sides.
    putBox(glass, frame3, [cx, sill + height / 2, gz], [gw, gh, 0.006]);
    // A narrow glazing bead adds a second depth break inside the sash.
    const beadZ = gz - ext * .020;
    for (const side of [-1, 1]) putBox(frameSurf, frame3, [cx + side * (gw / 2 + .003), sill + height / 2, beadZ], [.008, gh + .016, .008]);
    for (const y of [sill + height / 2 - gh / 2 - .003, sill + height / 2 + gh / 2 + .003]) putBox(frameSurf, frame3, [cx, y, beadZ], [gw, .008, .008]);
  }
  if (window.sillHeightMm >= 300) {
    const board = pieces.surf({
      elementId: window.id,
      levelId: ctx.level.id,
      layer: "trim",
      material: { look: "timber-oak", color: "#c4a574" },
      castShadow: false,
      receiveShadow: true,
    });
    const roomEdge = -ext * (halfT + 0.045);
    const frameEdge = innerZ;
    const inZ = (roomEdge + frameEdge) / 2;
    putBox(board, frame3, [0, sill + 0.006, inZ], [openingW + 0.05, 0.022, Math.abs(roomEdge - frameEdge) + 0.008]);
  }
  const apron = pieces.surf({
    elementId: window.id,
    levelId: ctx.level.id,
    layer: "trim",
    material: finishMat(frameFinish, { look: "frame-aluminium" }),
    castShadow: false,
    receiveShadow: true,
  });
  // Sloped exterior sill: a wedge approximated by a thin box tipped is enough at this size.
  const sillZ = ext * (halfT + 0.03);
  const tilt = 0.12 * ext;
  const cs = Math.cos(tilt);
  const sn = Math.sin(tilt);
  addBox(apron, toWorld(frame3, [0, sill - 0.01, sillZ]), [openingW + 0.08, 0.03, Math.abs(sillZ - outerZ) * 2 + .012], frame3.x,
    [frame3.z[0] * sn, cs, frame3.z[2] * sn], [frame3.z[0] * cs, -sn, frame3.z[2] * cs]);
}
