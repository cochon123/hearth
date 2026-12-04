import * as THREE from "three";
import type { PropWall as WallElement, PropOpening as WindowElement } from "./contracts";
import { pointAlongSegment, projectPointOnSegment, segmentLength } from "./geometry";
import type { ExploreBuildContext, ExploreMaterialKey, ExplorePiece } from "./contracts";
import { Pieces, addBox, addCylinder, planAt, vadd, vcross, vdot, vnorm, vscale, vsub, type PieceSpec, type V3 } from "./mesh";
import { compose, part, unitHash } from "./place";
import { foldedTowel } from "./shapes";
import { pictureForFrame } from "./art/choose";
import { dressingVisitor } from "./dressing/visit";
import { dressingSpot } from "./dressing-selection";
import {
  CURTAIN_TONES, FRAMES, MARGIN_MM, MAT, PLATE_COLOURS, ROD, TOWEL_TONES, CURTAINED,
  facingSpans, sideNormal, wallDressing, wallFrameOf, wallHangings, type Run, type WallSide,
} from "../dressing/rules";


/**
 * The dressing of a house: pictures on bare wall, curtains at the windows. It
 * is what makes an empty room read as a room someone lives in. Nothing here is
 * a thing the person placed — it is worked out from the rooms, the openings and
 * the furniture, the same way every time, and stays out of the way of all three.
 * Each piece can be picked independently of the wall or opening behind it.
 */

type WallPlacement = { wall: WallElement; side: WallSide; levelId: string; floorY: number; faceOffsetMm: number };
type WallDecoration = WallPlacement & { pickId: string };

interface Hung {
  /** Plan position of the picture's centre line on the wall face, mm along the wall. */
  at: number;
  widthMm: number;
  heightMm: number;
  centreMm: number;
}

/**
 * One framed picture. The painting is a work of a similar shape, cropped so
 * the mat stays even. The same frame id always picks the same work.
 */
function hangPicture(
  pieces: Pieces,
  base: WallDecoration,
  hung: Hung,
  id: string,
  seed: number,
  art: ReturnType<typeof pictureForFrame>,
): void {
  const { wall, side, levelId, floorY, faceOffsetMm, pickId } = base;
  const n = sideNormal(wall, side);
  const along = { x: (wall.b.x - wall.a.x) / segmentLength(wall.a, wall.b), y: (wall.b.y - wall.a.y) / segmentLength(wall.a, wall.b) };
  const ax: V3 = [along.x, 0, along.y];
  const ay: V3 = [0, 1, 0];
  const az: V3 = [n.x, 0, n.y];
  const frame = FRAMES[Math.floor(unitHash(id, seed + 1) * FRAMES.length)]!;
  const centre = pointAlongSegment(wall.a, wall.b, hung.at);
  const surf = (material: ExploreMaterialKey) =>
    pieces.surf({ elementId: pickId, levelId, layer: "furniture", material, castShadow: false, receiveShadow: true });
  const box = (material: ExploreMaterialKey, offsetMm: number, wMm: number, hMm: number, depthMm: number, dxMm = 0, dyMm = 0) => {
    // Each box sits on the wall face and stands `depthMm` proud; its centre is half that out.
    const out = faceOffsetMm + offsetMm + depthMm / 2;
    const p = planAt(
      { x: centre.x + n.x * out + along.x * dxMm, y: centre.y + n.y * out + along.y * dxMm },
      floorY + (hung.centreMm + dyMm) * 0.001,
    );
    addBox(surf(material), p, [wMm * 0.001, hMm * 0.001, depthMm * 0.001], ax, ay, vscale(az, 1));
  };
  const w = hung.widthMm, h = hung.heightMm;
  box(frame, 0, w, h, 24);
  box(MAT, 0, w - 44, h - 44, 25);
  // The opening inside the mat is the same width on every side. The painting
  // fills it. A little of a work may be cropped so the mat stays even, never stretched.
  const openingW = Math.max(40, w - 120);
  const openingH = Math.max(40, h - 120);
  const cell = cropToFrame(art, openingW / openingH);
  const out = faceOffsetMm + 27;
  const p = planAt(
    { x: centre.x + n.x * out, y: centre.y + n.y * out },
    floorY + hung.centreMm * 0.001,
  );
  hangArt(
    pieces,
    { elementId: pickId, levelId, layer: "furniture", material: { look: "artwork" }, castShadow: false, receiveShadow: true },
    p, ax, ay, az, openingW * 0.001, openingH * 0.001, cell.u0, cell.v0, cell.u1, cell.v1,
  );
}

/** The part of a painting that fills the frame. The crop is centred. */
function cropToFrame(art: { aspect: number; u0: number; v0: number; u1: number; v1: number }, frameAspect: number): { u0: number; v0: number; u1: number; v1: number } {
  let { u0, v0, u1, v1 } = art;
  if (art.aspect > frameAspect) {
    const keep = frameAspect / art.aspect;
    const cut = (u1 - u0) * (1 - keep) / 2;
    u0 += cut;
    u1 -= cut;
  } else if (art.aspect < frameAspect) {
    const keep = art.aspect / frameAspect;
    const cut = (v1 - v0) * (1 - keep) / 2;
    v0 += cut;
    v1 -= cut;
  }
  return { u0, v0, u1, v1 };
}

/** A single face, looking into the room, with the painting's place in the shared atlas. */
function hangArt(
  pieces: Pieces,
  spec: PieceSpec,
  center: V3,
  ax: V3,
  ay: V3,
  az: V3,
  widthM: number,
  heightM: number,
  u0: number,
  v0: number,
  u1: number,
  v1: number,
): void {
  const hx = widthM / 2;
  const hy = heightM / 2;
  const corner = (sx: number, sy: number): V3 => vadd(center, vadd(vscale(ax, sx * hx), vscale(ay, sy * hy)));
  const bl = corner(-1, -1);
  const br = corner(1, -1);
  const tr = corner(1, 1);
  const tl = corner(-1, 1);
  // ax × ay points to the left of the wall. The room may be on the other side.
  const wound = vcross(vsub(br, bl), vsub(tl, bl));
  const flip = vdot(wound, az) < 0;
  const outward = vnorm(flip ? vscale(wound, -1) : wound);
  const corners = flip ? [bl, tl, tr, bl, tr, br] : [bl, br, tr, bl, tr, tl];
  // The flipped winding looks at these same corners from the other side, so the
  // viewer's left and right swap. The painting swaps with them. Without that,
  // a print's lettering reads backwards on that face.
  const uvs = flip
    ? [u1, v0, u1, v1, u0, v1, u1, v0, u0, v1, u0, v0]
    : [u0, v0, u1, v0, u1, v1, u0, v0, u1, v1, u0, v1];
  const positions = new Float32Array(18);
  const normals = new Float32Array(18);
  corners.forEach((point, i) => {
    positions[i * 3] = point[0];
    positions[i * 3 + 1] = point[1];
    positions[i * 3 + 2] = point[2];
    normals[i * 3] = outward[0];
    normals[i * 3 + 1] = outward[1];
    normals[i * 3 + 2] = outward[2];
  });
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute("normal", new THREE.BufferAttribute(normals, 3));
  geometry.setAttribute("uv", new THREE.BufferAttribute(new Float32Array(uvs), 2));
  pieces.addGeometry(spec, geometry);
}

/** Pictures and curtains for one storey. */
export function buildDecor(ctx: ExploreBuildContext, visit = dressingVisitor(ctx.facts)): ExplorePiece[] {
  const { facts, level } = ctx;
  const floorY = level.elevationMm * 0.001;
  const pieces = new Pieces();
  const furniture = facts.furniture.filter(f => f.levelId === level.id);
  const walls = facts.walls.filter(w => w.levelId === level.id);
  const rooms = facts.rooms.filter(r => r.levelId === level.id);
  for (const wall of walls) {
    const length = segmentLength(wall.a, wall.b);
    if (length < 1000) continue;
    const openings = wall.openings;
    for (const side of ["left", "right"] as const) {
      const spans = facingSpans(wall, side, rooms);
      if (spans.length === 0) continue;
      const n = sideNormal(wall, side);
      const faceOffsetMm = wall.thicknessMm / 2;
      const blocked: Run[] = openings.map((o) => ({ start: o.offsetMm - MARGIN_MM, end: o.offsetMm + o.widthMm + MARGIN_MM }));
      // Walls that run into this one stop a picture hanging across the join.
      for (const other of walls) {
        if (other.id === wall.id) continue;
        for (const point of [other.a, other.b]) {
          const hit = projectPointOnSegment(point, wall.a, wall.b);
          if (hit.distanceMm > 2 || hit.offsetMm < 0 || hit.offsetMm > length) continue;
          const reach = other.thicknessMm / 2 + MARGIN_MM;
          blocked.push({ start: hit.offsetMm - reach, end: hit.offsetMm + reach });
        }
      }
      // Tall furniture against the wall; low pieces leave the wall above them free.
      for (const piece of furniture) {
        if (piece.elevationMm + piece.heightMm < 1300) continue;
        const hit = projectPointOnSegment(piece.position, wall.a, wall.b);
        const toward = (piece.position.x - hit.point.x) * n.x + (piece.position.y - hit.point.y) * n.y;
        const reach = Math.max(piece.widthMm, piece.depthMm) / 2;
        if (toward < -50 || toward > reach + 150 + wall.thicknessMm / 2) continue;
        blocked.push({ start: hit.offsetMm - reach - 150, end: hit.offsetMm + reach + 150 });
      }
      const frame = wallFrameOf(wall.a, wall.b);
      for (const faced of spans) {
        const room = faced.room;
        const dressing = wallDressing(room.roomType);
        if (!dressing) continue;
        const base = { wall, side, levelId: level.id, floorY, faceOffsetMm };
        if (CURTAINED.has(room.roomType)) {
          for (const opening of openings) {
            // A window belongs to the room whose stretch of wall it sits in.
            if (opening.kind !== "window" || opening.offsetMm < faced.start - 1 || opening.offsetMm + opening.widthMm > faced.end + 1) continue;
            hangCurtains(pieces, base, opening, room.id, blocked, (draw) => {
              visit(room, ["curtain", "curtain"], [opening.dressingAnchor ?? opening.id], draw);
            });
          }
        }
        if (wall.heightMm < 2200) continue;
        // What hangs here is named by the room and the place on the plan, so it keeps its name when the wall's record, its neighbours or the
        // number of things beside it change.
        const hung = new Map<string, string[]>();
        for (const h of wallHangings(dressing, faced, blocked, frame, room.id)) {
          const spot = dressingSpot(pointAlongSegment(wall.a, wall.b, h.at));
          if (dressing === "shelf") {
            if (h.live && ctx.quality !== "smooth") visit(room, ["dishes", "shelf-dishes"], spot, (pickId) => hangShelf(pieces, { ...base, pickId }, h.at, h.widthMm, h.id));
          } else if (dressing === "rail") {
            if (h.live) visit(room, ["towels", "towel-rail"], spot, (pickId) => hangRail(pieces, { ...base, pickId }, h.at, h.widthMm, h.id));
          } else {
            const group = hung.get(h.group) ?? [];
            hung.set(h.group, group);
            const art = pictureForFrame(h.id, Math.max(40, h.widthMm - 120) / Math.max(40, h.heightMm - 120), group);
            // A frame that something stands in front of still reserves its art, and so does a hidden one, so that its neighbours keep theirs.
            group.push(art.id);
            if (h.live) visit(room, ["picture", "picture"], spot, (pickId) => hangPicture(pieces, { ...base, pickId }, h, h.id, h.salt, art));
          }
        }
      }
    }
  }
  return pieces.toPieces();
}

/**
 * Curtains framing a window: a rod just above its head on two brackets, and a
 * pleated panel hanging beside each side, tight against the casing. Windows
 * that start high get an apron-length curtain; low ones and doors, floor-length.
 */
function hangCurtains(
  pieces: Pieces,
  base: WallPlacement,
  win: WindowElement,
  key: string,
  blocked: readonly Run[],
  visit: (draw: (pickId: string) => void) => void,
): void {
  const { wall, side, levelId, floorY, faceOffsetMm } = base;
  const length = segmentLength(wall.a, wall.b);
  const n = sideNormal(wall, side);
  const dir = { x: (wall.b.x - wall.a.x) / length, y: (wall.b.y - wall.a.y) / length };
  // The casing stands 80 mm out from the opening and a little proud of the wall.
  const casing = 95, panel = 360, proud = 70;
  const headTop = win.sillHeightMm + win.heightMm + 90;
  const rodMm = Math.min(wall.heightMm - 90, headTop + 70);
  const bottomMm = win.sillHeightMm >= 700 ? win.sillHeightMm + 90 : 25;
  const tone = CURTAIN_TONES[Math.floor(unitHash(key + win.id, 5) * CURTAIN_TONES.length)]!;
  const fabric: ExploreMaterialKey = { look: "fabric-linen", color: tone };
  // Space on the wall beside the window is the only thing that decides whether a side gets a panel.
  const others = blocked.filter((span) => !(span.start <= win.offsetMm - MARGIN_MM + 1 && span.end >= win.offsetMm + win.widthMm + MARGIN_MM - 1));
  const free = (from: number, to: number) => from >= 60 && to <= length - 60 && !others.some((span) => from < span.end && to > span.start);
  const left = { from: win.offsetMm - casing - panel, to: win.offsetMm - casing }, right = { from: win.offsetMm + win.widthMm + casing, to: win.offsetMm + win.widthMm + casing + panel };
  const sides = [left, right].filter((s) => free(s.from, s.to));
  if (sides.length === 0) return;
  visit((pickId) => {
    const along: V3 = [dir.x, 0, dir.y];
    const az: V3 = [n.x, 0, n.y];
    const surf = (material: ExploreMaterialKey) =>
      pieces.surf({ elementId: pickId, levelId, layer: "furniture", material, castShadow: false, receiveShadow: true });
    const at = (offsetMm: number, outMm: number, heightMm: number): V3 => {
      const p = pointAlongSegment(wall.a, wall.b, offsetMm);
      return planAt({ x: p.x + n.x * (faceOffsetMm + outMm), y: p.y + n.y * (faceOffsetMm + outMm) }, floorY + heightMm * 0.001);
    };
    const height = rodMm - 40 - bottomMm;
    for (const s of sides) {
      // Pleats: four strips, every other one standing further out, so the cloth reads as folds.
      const strips = 4, w = panel / strips;
      for (let i = 0; i < strips; i += 1) {
        const out = proud + (i % 2 === 0 ? 0 : 34) + (unitHash(key + win.id, 20 + i) - 0.5) * 8;
        addBox(surf(fabric), at(s.from + w * (i + 0.5), out + 17, bottomMm + height / 2), [w * 0.001 * 1.04, height * 0.001, 0.034], along, [0, 1, 0], az);
      }
    }
    const from = Math.min(...sides.map((s) => s.from)) - 50, to = Math.max(...sides.map((s) => s.to)) + 50;
    // A rod across the whole width, on a bracket at each end, and a ball at each tip.
    const a = at(from, proud + 40, rodMm), b = at(to, proud + 40, rodMm);
    addCylinder(surf(ROD), a, b, 0.012, 0.012, 8, true);
    for (const end of [from + 40, to - 40]) addBox(surf(ROD), at(end, proud / 2 + 10, rodMm), [0.02, 0.02, (proud + 40) * 0.001], along, [0, 1, 0], az);
    for (const end of [from - 12, to + 12]) addBox(surf(ROD), at(end, proud + 40, rodMm), [0.03, 0.03, 0.03], along, [0, 1, 0], az);
  });
}

/** A pair of open shelves with plates stacked, bowls and mugs: the dishes of a kitchen that is used. */
function hangShelf(pieces: Pieces, base: WallDecoration, at: number, width: number, id: string): void {
  const { wall, side, levelId, floorY, faceOffsetMm, pickId } = base;
  const n = sideNormal(wall, side);
  const length = segmentLength(wall.a, wall.b);
  const along: V3 = [(wall.b.x - wall.a.x) / length, 0, (wall.b.y - wall.a.y) / length];
  const az: V3 = [n.x, 0, n.y];
  const surf = (material: ExploreMaterialKey) => pieces.surf({ elementId: pickId, levelId, layer: "furniture", material, castShadow: false, receiveShadow: true });
  const centre = pointAlongSegment(wall.a, wall.b, at);
  const p = (dx: number, out: number, y: number): V3 => planAt({ x: centre.x + n.x * (faceOffsetMm + out) + along[0] * dx, y: centre.y + n.y * (faceOffsetMm + out) + along[2] * dx }, floorY + y * 0.001);
  const depth = 200;
  for (const [row, y] of [1380, 1700].entries()) {
    addBox(surf({ look: "timber-oak" }), p(0, depth / 2, y), [width * 0.001, 0.028, depth * 0.001], along, [0, 1, 0], az);
    for (const dx of [-width / 2 + 90, width / 2 - 90]) addBox(surf(ROD), p(dx, 40, y - 45), [0.016, 0.07, 0.07], along, [0, 1, 0], az);
    const plates = PLATE_COLOURS;
    // Plates stand in a stack on the left; bowls and mugs along the rest of the board.
    const stack = 3 + Math.floor(unitHash(id, 5 + row) * 3);
    for (let i = 0; i < stack; i += 1) addCylinder(surf({ look: "ceramic-sanitary", color: plates[(row + i) % 3] }), p(-width / 2 + 200, depth / 2, y + 14 + i * 0.022 * 1000), p(-width / 2 + 200, depth / 2, y + 14 + i * 22 + 18), 0.11, 0.11, 14, true);
    for (let i = 0; i < 3; i += 1) {
      const x = -width / 2 + 420 + i * 150, mug = unitHash(id, 12 + row * 4 + i);
      addCylinder(surf({ look: "ceramic-sanitary", color: plates[Math.floor(mug * 3)] }), p(x, depth / 2, y + 14), p(x, depth / 2, y + 14 + (mug > 0.5 ? 95 : 55)), mug > 0.5 ? 0.04 : 0.065, mug > 0.5 ? 0.04 : 0.05, 12, true);
    }
  }
}

/** A towel rail on two brackets with two towels hanging from it. */
function hangRail(pieces: Pieces, base: WallDecoration, at: number, width: number, id: string): void {
  const { wall, side, levelId, floorY, faceOffsetMm, pickId } = base;
  const n = sideNormal(wall, side);
  const length = segmentLength(wall.a, wall.b);
  const along: V3 = [(wall.b.x - wall.a.x) / length, 0, (wall.b.y - wall.a.y) / length];
  const az: V3 = [n.x, 0, n.y];
  const surf = (material: ExploreMaterialKey) => pieces.surf({ elementId: pickId, levelId, layer: "furniture", material, castShadow: false, receiveShadow: true });
  const centre = pointAlongSegment(wall.a, wall.b, at);
  const p = (dx: number, out: number, y: number): V3 => planAt({ x: centre.x + n.x * (faceOffsetMm + out) + along[0] * dx, y: centre.y + n.y * (faceOffsetMm + out) + along[2] * dx }, floorY + y * 0.001);
  const rail = { look: "chrome" } as const;
  addCylinder(surf(rail), p(-width / 2, 90, 1200), p(width / 2, 90, 1200), 0.012, 0.012, 8, true);
  for (const dx of [-width / 2 + 30, width / 2 - 30]) addBox(surf(rail), p(dx, 45, 1200), [0.02, 0.02, 0.09], along, [0, 1, 0], az);
  const tones = TOWEL_TONES;
  const count = width > 560 ? 2 : 1, each = width / count;
  for (let i = 0; i < count; i += 1) {
    const tone = tones[(Math.floor(unitHash(id, 30) * tones.length) + i) % tones.length]!;
    const anchor = p(-width / 2 + each * (i + 0.5), 90, 1200);
    const matrix = new THREE.Matrix4().makeRotationY(Math.atan2(n.x, n.y)).setPosition(...anchor);
    const cloth = part(foldedTowel(each * .001 - .058, i === 0 ? .49 : .55), [0, 0, 0], { look: "bedding", color: tone }, undefined, { cast: false });
    for (const piece of compose([cloth], [], matrix, wall.id, levelId, "furniture").pieces) pieces.addGeometry(piece, piece.geometry);
  }
}
