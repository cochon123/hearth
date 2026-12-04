/** X-ray conventions over compiled physical facts. Never reconstructs a house. */
import { outsideFaces, lengthText, type Units } from "@hearth/compiler";

import { visitContains, visitPoint, type VisitBuilding, type VisitWall, type VisitRoom, type VisitLevel } from "./visit";
import { distance, distanceToPolygonBoundary, pointInPolygon, polygonCentroid, poleOfInaccessibility, segmentDirection, segmentNormal, type Point2 } from "./xray-math";
export type XrayLayer = "dimensions" | "rooms" | "openings" | "levels" | "structure" | "plumbing" | "electrical" | "hvac";
const wallLengthOf = (w: VisitWall) => distance(w.a, w.b);
/** Millimetres off the finished face to avoid z-fighting. */
export const INTERIOR_OFFSET_MM = 4;
/** Eye height for wall and room strings. */
export const INTERIOR_HEIGHT_MM = 1200;
/** Outside the outer face. */
export const EXTERIOR_OFFSET_MM = 4;
/** Above the ground, on the ground storey only. */
export const EXTERIOR_HEIGHT_MM = 420;
export const ROOM_LABEL_HEIGHT_MM = 30;
const FACE_SLACK_MM = 1;
const MIN_RUN_MM = 250;
const MIN_SPAN_MM = 300;

export type World = readonly [number, number, number];

export interface MarkSurface {
  levelId?: string;
  roomId?: string;
  wallId?: string;
  openingId?: string;
  normal?: World;
  /** Surface plane: floor uses local Z for the snapped reading direction. */
  rotation?: World;
  overviewText?: string;
  overviewPositions?: readonly World[];
}

export interface XrayDimLine extends MarkSurface {
  id: string;
  elementIds: readonly string[];
  kind: "interior" | "exterior" | "span";
  a: World;
  b: World;
  /** Where the measured face actually is. Equal to `a`/`b` when there is no extension. */
  extA: World;
  extB: World;
  label: string;
  lengthMm: number;
}

export type XrayTextKind = "room" | "opening" | "level" | "dimension" | "member";

export interface XrayText extends MarkSurface {
  id: string;
  elementIds: readonly string[];
  kind: XrayTextKind;
  position: World;
  text: string;
  /** Selected outside a room: one compact name/area stamp, with no distance fade. */
  overview?: "ground" | "fly";
}

export type StructureSwatch = "bearing" | "steel" | "timber" | "lvl" | "post-timber" | "post-steel" | "footing";

export interface XrayBand {
  id: string;
  elementIds: readonly string[];
  swatch: StructureSwatch;
  /** World centre. */
  position: World;
  /** Metres: length along local X, height along Y, depth along Z. */
  size: World;
  /** Radians around world up. Aligns local +X with the member. */
  yaw: number;
  rotation?: World;
  opacity: number;
}

export interface XrayBuilt {
  lines: XrayDimLine[];
  texts: XrayText[];
  bands: XrayBand[];
}

export interface BuildXrayOptions {
  /** Storeys to draw. Empty draws nothing. */
  levelIds: readonly string[];
  layers: readonly XrayLayer[];
  /** When set, only marks that name one of these elements. */
  focusIds?: readonly string[];
  units?: Units;
}

interface Contact {
  wall: VisitWall;
  room: VisitRoom;
  faceA: Point2;
  faceB: Point2;
  dimA: Point2;
  dimB: Point2;
  lengthMm: number;
}

/** Finished-floor label: `FFL +0.000` in metres, or `FFL +9'-6"` in feet and inches. */
export function formatFinishedFloor(units: Units, elevationMm: number): string {
  return `FFL ${elevationMm < 0 ? "−" : "+"}${units === "imperial" ? lengthText(Math.abs(elevationMm) * 10, units) : (Math.abs(elevationMm) / 1000).toFixed(3)}`;
}

/**
 * Where a room name sits. The centroid is right for a simple room; an L
 * puts that point in the notch, so those use the most open interior point.
 */
export function roomVisualCentre(polygon: readonly Point2[], holes: readonly (readonly Point2[])[] = []): Point2 {
  if (holes.length) {
    const xs = polygon.map(p => p.x), ys = polygon.map(p => p.y);
    const minX = Math.min(...xs), maxX = Math.max(...xs), minY = Math.min(...ys), maxY = Math.max(...ys);
    let best = polygon[0] ?? {x:0,y:0}, clearance = -Infinity;
    const step = Math.max(160, Math.max(maxX-minX,maxY-minY) / 100);
    for (let x = minX + step / 2; x < maxX; x += step) for (let y = minY + step / 2; y < maxY; y += step) {
      const point = {x,y};
      if (!visitContains(point, polygon, holes)) continue;
      const d = Math.min(...[polygon,...holes].map(r => distanceToPolygonBoundary(point,r)));
      if (d > clearance) {best = point; clearance = d;}
    }
    return best;
  }
  if (polygon.length < 3) return polygonCentroid(polygon);
  const centre = polygonCentroid(polygon);
  if (pointInPolygon(centre, polygon) && distanceToPolygonBoundary(centre, polygon) >= 200) return centre;
  return poleOfInaccessibility(polygon, 160);
}

/** Fixed floor anchors let an overview stamp sit on the camera side of central furniture. */
function overviewPositions(room: VisitRoom, elevationMm: number): World[] {
  const xs = room.polygon.map(point => point.x);
  const ys = room.polygon.map(point => point.y);
  const minX = Math.min(...xs);
  const maxX = Math.max(...xs);
  const minY = Math.min(...ys);
  const maxY = Math.max(...ys);
  const positions: World[] = [];
  for (const x of [0.25, 0.5, 0.75]) {
    for (const y of [0.25, 0.5, 0.75]) {
      const point = { x: minX + (maxX - minX) * x, y: minY + (maxY - minY) * y };
      if (visitContains(point, room.polygon, room.holes) && distanceToPolygonBoundary(point, room.polygon) >= 200) {
        positions.push(at(point.x, point.y, elevationMm + ROOM_LABEL_HEIGHT_MM));
      }
    }
  }
  return positions;
}

/** Storey closest to the ground. Exterior strings are drawn on this one only. */
export function groundLevelId(model: VisitBuilding): string | null {
  let best: VisitLevel | null = null;
  for (const level of model.levels) {
    if (!best) {
      best = level;
      continue;
    }
    const next = Math.abs(level.elevationMm);
    const prev = Math.abs(best.elevationMm);
    if (next < prev || (next === prev && level.elevationMm >= 0 && best.elevationMm < 0)) best = level;
  }
  return best?.id ?? null;
}

/** Yaw that lays a unit box's local +X along a plan segment. */
export function planYaw(a: Point2, b: Point2): number {
  const len = Math.hypot(b.x - a.x, b.y - a.y) || 1;
  return Math.atan2(-(b.y - a.y) / len, (b.x - a.x) / len);
}

function layerOn(layers: readonly XrayLayer[], layer: XrayLayer): boolean {
  return layers.includes(layer);
}

function at(x: number, y: number, elevationMm: number): World {
  return [x / 1000, elevationMm / 1000, y / 1000];
}

function midUp(a: World, b: World, liftM: number): World {
  return [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2 + liftM, (a[2] + b[2]) / 2];
}

function signedOffset(point: Point2, origin: Point2, normal: Point2): number {
  return (point.x - origin.x) * normal.x + (point.y - origin.y) * normal.y;
}

function lerp(a: Point2, b: Point2, t: number): Point2 {
  return { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t };
}

function shift(point: Point2, normal: Point2, mm: number): Point2 {
  return { x: point.x + normal.x * mm, y: point.y + normal.y * mm };
}

/**
 * Finished-face run of one wall inside one room: the room edge that sits on
 * that face, clipped to the wall, then stepped into the room.
 */
function contactsFor(wall: VisitWall, rooms: readonly VisitRoom[]): Contact[] {
  const length = wallLengthOf(wall);
  if (length < MIN_RUN_MM) return [];
  const dir = segmentDirection(wall.a, wall.b);
  const normal = segmentNormal(wall.a, wall.b);
  const half = wall.thicknessMm / 2;
  const out: Contact[] = [];
  for (const room of rooms) {
    for (const polygon of [room.polygon, ...room.holes]) {
    if (polygon.length < 3) continue;
    for (let i = 0; i < polygon.length; i += 1) {
      const edgeA = polygon[i]!;
      const edgeB = polygon[(i + 1) % polygon.length]!;
      const edgeLen = distance(edgeA, edgeB);
      if (edgeLen < MIN_RUN_MM) continue;
      const edgeDir = segmentDirection(edgeA, edgeB);
      if (Math.abs(dir.x * edgeDir.y - dir.y * edgeDir.x) > 0.001) continue;
      const mid = lerp(edgeA, edgeB, 0.5);
      const signed = signedOffset(mid, wall.a, normal);
      if (Math.abs(Math.abs(signed) - half) > FACE_SLACK_MM) continue;
      const away = Math.sign(signed) || 1;
      const probe = shift(mid, normal, away * 40);
      if (!visitContains(probe, room.polygon, room.holes)) continue;
      const t0 = (edgeA.x - wall.a.x) * dir.x + (edgeA.y - wall.a.y) * dir.y;
      const t1 = (edgeB.x - wall.a.x) * dir.x + (edgeB.y - wall.a.y) * dir.y;
      const lo = Math.min(t0, t1);
      const hi = Math.max(t0, t1);
      const c0 = Math.max(0, lo);
      const c1 = Math.min(length, hi);
      if (c1 - c0 < MIN_RUN_MM) continue;
      const dt = t1 - t0;
      if (Math.abs(dt) < 1) continue;
      const faceA = lerp(edgeA, edgeB, (c0 - t0) / dt);
      const faceB = lerp(edgeA, edgeB, (c1 - t0) / dt);
      const slide = away * INTERIOR_OFFSET_MM;
      out.push({
        wall,
        room,
        faceA,
        faceB,
        dimA: shift(faceA, normal, slide),
        dimB: shift(faceB, normal, slide),
        lengthMm: c1 - c0,
      });
    }
  }
  }
  return out;
}

function rayDistance(origin: Point2, dir: Point2, polygon: readonly Point2[]): number | null {
  let best = Infinity;
  for (let i = 0; i < polygon.length; i += 1) {
    const a = polygon[i]!;
    const b = polygon[(i + 1) % polygon.length]!;
    const ex = b.x - a.x;
    const ey = b.y - a.y;
    const det = dir.x * ey - dir.y * ex;
    if (Math.abs(det) < 1e-8) continue;
    const t = ((a.x - origin.x) * ey - (a.y - origin.y) * ex) / det;
    const u = ((a.x - origin.x) * dir.y - (a.y - origin.y) * dir.x) / det;
    if (t > 0.5 && u >= -0.001 && u <= 1.001 && t < best) best = t;
  }
  return best === Infinity ? null : best;
}

function axisSpan(
  polygon: readonly Point2[],
  origin: Point2,
  axis: "x" | "y",
  holes: readonly (readonly Point2[])[] = [],
): { a: Point2; b: Point2; lengthMm: number } | null {
  const dir = axis === "x" ? { x: 1, y: 0 } : { x: 0, y: 1 };
  const nearest = (direction: Point2) => { const distances = [polygon, ...holes].map(r => rayDistance(origin, direction, r)).filter((d): d is number => d !== null); return distances.length ? Math.min(...distances) : null; };
  const pos = nearest(dir);
  const neg = nearest({ x: -dir.x, y: -dir.y });
  if (pos == null || neg == null) return null;
  const lengthMm = pos + neg;
  if (lengthMm < MIN_SPAN_MM) return null;
  return {
    a: { x: origin.x - dir.x * neg, y: origin.y - dir.y * neg },
    b: { x: origin.x + dir.x * pos, y: origin.y + dir.y * pos },
    lengthMm,
  };
}

function keep<T extends { elementIds: readonly string[] }>(items: readonly T[], focus: ReadonlySet<string> | null): T[] {
  if (!focus) return [...items];
  return items.filter((item) => item.elementIds.some((id) => focus.has(id)));
}

const TEXT_LAYER: Record<XrayTextKind, XrayLayer> = {
  dimension: "dimensions", room: "rooms", opening: "openings", level: "levels", member: "structure",
};

/** Layer and focus changes reuse the geometry built for this house and storey. */
export function filterXray(built: XrayBuilt, layers: readonly XrayLayer[], focusIds?: readonly string[]): XrayBuilt {
  const focus = focusIds?.length ? new Set(focusIds) : null;
  return {
    lines: layers.includes("dimensions") ? keep(built.lines, focus) : [],
    texts: keep(built.texts.filter((text) => layers.includes(TEXT_LAYER[text.kind])), focus),
    bands: layers.includes("structure") ? keep(built.bands, focus) : [],
  };
}

function pushDim(lines: XrayDimLine[], texts: XrayText[], line: XrayDimLine): void {
  lines.push(line);
  texts.push({
    ...line,
    id: `${line.id}:label`,
    kind: "dimension",
    position: line.kind === "span" ? [(line.a[0] + line.b[0]) / 2, line.a[1] + 0.001, (line.a[2] + line.b[2]) / 2 + (Math.abs(line.a[0] - line.b[0]) > 0.01 ? 0.09 : 0)] : midUp(line.a, line.b, line.kind === "exterior" ? 0.16 : 0.065),
    text: line.label,
  });
}

/**
 * Dimension strings, room names, opening sizes, storey levels and structure
 * for the storeys in `options.levelIds`. Built once per house change.
 */
export function readXray(model: VisitBuilding, options: BuildXrayOptions): XrayBuilt {
  const units = options.units ?? "metric";
  const measure = (mm: number) => xrayLength(mm, units);
  const wanted = new Set(options.levelIds);
  const layers = options.layers;
  const showDim = layerOn(layers, "dimensions");
  const showRooms = layerOn(layers, "rooms");
  const showOpenings = layerOn(layers, "openings");
  const showLevels = layerOn(layers, "levels");
  const showStructure = layerOn(layers, "structure");
  const groundId = groundLevelId(model);
  const lines: XrayDimLine[] = [];
  const texts: XrayText[] = [];
  const bands: XrayBand[] = [];

  for (const level of model.levels) {
    if (!wanted.has(level.id)) continue;
    const walls = model.walls.filter(w => w.levelId === level.id);
    const modelRooms = model.rooms.filter(r => r.levelId === level.id);
    const rooms = modelRooms;
    const contacts: Contact[] = [];
    for (const wall of walls) contacts.push(...contactsFor(wall, rooms));

    if (showDim) {
      for (const contact of contacts) {
        const dir = segmentDirection(contact.wall.a, contact.wall.b);
        const from = (contact.faceA.x - contact.wall.a.x) * dir.x + (contact.faceA.y - contact.wall.a.y) * dir.y;
        const cuts = contact.wall.openings.filter(o => o.offsetMm < from + contact.lengthMm && o.offsetMm + o.widthMm > from);
        const clearHeight = level.ceilingMm - level.elevationMm;
        const clear = (h: number) => cuts.every(o => { const sill = o.kind === "window" ? o.sillHeightMm : 0; return h + 90 < sill || h - 30 > sill + o.heightMm; });
        const band = [INTERIOR_HEIGHT_MM, 150, Math.max(0, ...cuts.map(o => (o.kind === "window" ? o.sillHeightMm : 0) + o.heightMm)) + 240].find(h => clear(h) && h + 90 < Math.min(contact.wall.heightMm, clearHeight)) ?? 150;
        const height = level.elevationMm + band;
        const n = segmentDirection(contact.faceA, contact.dimA);
        const id = `${contact.wall.id}:${contact.room.id}:${Math.round(contact.faceA.x)}:${Math.round(contact.faceA.y)}`;
        pushDim(lines, texts, {
          id,
          elementIds: [contact.wall.id, contact.room.id],
          kind: "interior",
          levelId: level.id, roomId: contact.room.id, wallId: contact.wall.id,
          normal: [n.x, 0, n.y], rotation: [0, Math.atan2(n.x, n.y), 0],
          a: at(contact.dimA.x, contact.dimA.y, height),
          b: at(contact.dimB.x, contact.dimB.y, height),
          extA: at(contact.faceA.x, contact.faceA.y, height),
          extB: at(contact.faceB.x, contact.faceB.y, height),
          label: measure(contact.lengthMm),
          lengthMm: contact.lengthMm,
        });
      }
      for (const room of rooms) {
        const centre = roomVisualCentre(room.polygon, room.holes);
        const heightSpan = level.elevationMm + ROOM_LABEL_HEIGHT_MM;
        for (const axis of ["x", "y"] as const) {
          // Two separated tracks leave a quiet square for the centre stamp.
          const boundsX = room.polygon.map(p => p.x), boundsY = room.polygon.map(p => p.y);
          const track = axis === "x" ? { x: centre.x, y: Math.min(...boundsY) + (centre.y - Math.min(...boundsY)) * 0.28 } : { x: Math.min(...boundsX) + (centre.x - Math.min(...boundsX)) * 0.28, y: centre.y };
          const span = axisSpan(room.polygon, visitContains(track, room.polygon, room.holes) ? track : centre, axis, room.holes);
          if (!span) continue;
          pushDim(lines, texts, {
            id: `${room.id}:span:${axis}`,
            elementIds: [room.id],
            kind: "span",
            levelId: level.id, roomId: room.id, normal: [0, 1, 0],
            rotation: [-Math.PI / 2, 0, axis === "x" ? 0 : Math.PI / 2],
            a: at(span.a.x, span.a.y, heightSpan),
            b: at(span.b.x, span.b.y, heightSpan),
            extA: at(span.a.x, span.a.y, heightSpan),
            extB: at(span.b.x, span.b.y, heightSpan),
            label: measure(span.lengthMm),
            lengthMm: span.lengthMm,
          });
        }
      }
      if (level.id === groundId) {
        const faces = outsideFaces(model.source.building, level.storey, model.source.building.rooms);
        for (const raw of faces) {
          const wall = walls.find(w => w.productId === raw.walls[0]?.id);
          if (!wall) continue;
          const face = { a: visitPoint(raw.a), b: visitPoint(raw.b), outward: raw.normal, lengthMm: distance(raw.a, raw.b) / 10 };
          const dimA = shift(face.a, face.outward, EXTERIOR_OFFSET_MM);
          const dimB = shift(face.b, face.outward, EXTERIOR_OFFSET_MM);
          pushDim(lines, texts, {
            id: `${wall.id}:exterior:${raw.a.x}:${raw.a.y}:${raw.b.x}:${raw.b.y}`,
            elementIds: [wall.id],
            kind: "exterior",
            levelId: level.id, wallId: wall.id, normal: [face.outward.x, 0, face.outward.y],
            rotation: [0, Math.atan2(face.outward.x, face.outward.y), 0],
            a: at(dimA.x, dimA.y, EXTERIOR_HEIGHT_MM),
            b: at(dimB.x, dimB.y, EXTERIOR_HEIGHT_MM),
            extA: at(face.a.x, face.a.y, EXTERIOR_HEIGHT_MM),
            extB: at(face.b.x, face.b.y, EXTERIOR_HEIGHT_MM),
            label: measure(face.lengthMm),
            lengthMm: face.lengthMm,
          });
        }
      }
    }

    if (showRooms) {
      for (const room of rooms) {
        const centre = roomVisualCentre(room.polygon, room.holes);
        const area = room.areaMm2;
        const height = room.ceilingMm - level.elevationMm - 3;
        const name = room.name?.trim() || room.roomType;
        texts.push({
          id: `${room.id}:room`,
          elementIds: [room.id],
          kind: "room",
          roomId: room.id, levelId: level.id, normal: [0, 1, 0],
          rotation: [-Math.PI / 2, 0, Math.max(...room.polygon.map(p => p.x)) - Math.min(...room.polygon.map(p => p.x)) >= Math.max(...room.polygon.map(p => p.y)) - Math.min(...room.polygon.map(p => p.y)) ? 0 : Math.PI / 2],
          overviewText: `${name}\n${xrayArea(area, units)}`,
          overviewPositions: overviewPositions(room, level.elevationMm),
          position: at(centre.x, centre.y, level.elevationMm + ROOM_LABEL_HEIGHT_MM),
          text: `${name}\n${xrayArea(area, units)} · ${measure(height)} ceiling`,
        });
      }
    }

    if (showOpenings) {
      for (const contact of contacts) {
        const { wall, room } = contact;
        const n = segmentDirection(contact.faceA, contact.dimA);
        const normal: World = [n.x, 0, n.y];
        for (const opening of wall.openings) {
          const along = opening.offsetMm + opening.widthMm / 2;
          const onWall = lerp(wall.a, wall.b, along / wallLengthOf(wall));
          const place = shift(onWall, n, wall.thicknessMm / 2 + INTERIOR_OFFSET_MM);
          // An opening on a long shared wall belongs only to contacts it intersects.
          const dir = segmentDirection(wall.a, wall.b);
          const lo = (contact.faceA.x - wall.a.x) * dir.x + (contact.faceA.y - wall.a.y) * dir.y;
          if (along < lo || along > lo + contact.lengthMm) continue;
          const sill = opening.kind === "window" ? opening.sillHeightMm : 0;
          const meta = { elementIds: [opening.id, wall.id, room.id], kind: "opening" as const, roomId: room.id, levelId: level.id, wallId: wall.id, openingId: opening.id, normal, rotation: [0, Math.atan2(n.x, n.y), 0] as World };
          const id = `${opening.id}:opening:${room.id}`;
          texts.push({ ...meta, id, position: at(place.x, place.y, level.elevationMm + sill + opening.heightMm + 150), text: `${measure(opening.widthMm)} × ${measure(opening.heightMm)}` });
          if (opening.kind === "window") texts.push({ ...meta, id: `${id}:sill`, position: at(place.x, place.y, level.elevationMm + Math.max(140, sill - 150)), text: `sill ${measure(sill)}` });
        }
      }
    }

    if (showLevels) {
      const bounds = model.bounds(level.id) ?? model.bounds();
      if (bounds) {
        texts.push({
          id: `${level.id}:ffl`,
          elementIds: [],
          kind: "level", levelId: level.id,
          position: at(bounds.minX - 400, bounds.minY - 400, level.elevationMm + 200),
          text: formatFinishedFloor(units, level.elevationMm),
        });
      }
    }

  }
  const ground = model.levels.find(l => l.elevationMm >= 0) ?? model.levels[0];
  const spanLabels = new Set<string>();
  if (showStructure) for (const member of model.source.building.physicalStructure.members) {
    const levelId = model.source.levelOfStorey.get(member.storey) ?? member.storey;
    const footing = member.kind === "strip-footing" || member.kind === "pad-footing" || member.kind === "pier";
    if (!wanted.has(levelId) && !(footing && ground && wanted.has(ground.id))) continue;
    const ids = [...new Set([member.id, ...member.source.flatMap(id => [id, model.idOf(id)])])];
    const a: World = [member.a.x / 10000, member.a.z / 10000, member.a.y / 10000];
    const b: World = [member.b.x / 10000, member.b.z / 10000, member.b.y / 10000];
    const dx = b[0] - a[0], dy = b[1] - a[1], dz = b[2] - a[2];
    const length = Math.hypot(dx, dy, dz), horizontal = Math.hypot(dx, dz);
    const vertical = horizontal < 1e-8;
    const host = vertical && (member.kind === "stud" || member.kind === "king-stud" || member.kind === "jack-stud") ? model.source.building.walls.find(w => w.source.some(id => member.source.includes(id))) : undefined;
    const yaw = host ? planYaw(host.axis[0], host.axis[1]) : Math.atan2(-dz, dx);
    const swatch: StructureSwatch = footing ? "footing" : member.kind === "post" ? (member.material === "steel" ? "post-steel" : "post-timber") : member.material === "steel" ? "steel" : member.material === "lvl" ? "lvl" : "timber";
    const position: World = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2];
    bands.push({ id: member.id, elementIds: ids, swatch, position,
      size: vertical ? [member.width / 10000, length, member.depth / 10000] : [length, member.depth / 10000, member.width / 10000],
      yaw, rotation: vertical ? [0, yaw, 0] : [0, yaw, Math.atan2(dy, horizontal)], opacity: 0.72 });
    const overrun = member.assumed.find(reason => reason.code.endsWith(".overrun"));
    const spanKey = overrun && `${levelId}|${member.kind}|${member.source.join("|")}|${overrun.reason}`;
    const firstOverrun = spanKey && !spanLabels.has(spanKey);
    if (spanKey) spanLabels.add(spanKey);
    if (firstOverrun || ["beam", "post", "pier", "header", "stair-header", "stair-trimmer", "hip-rafter", "valley-rafter"].includes(member.kind)) texts.push({ id: `${member.id}:size`, elementIds: ids, kind: "member", levelId,
      position: [position[0], Math.max(a[1], b[1]) + member.depth / 20000 + 0.12, position[2]],
      text: `${member.material === "lvl" ? "LVL" : member.material[0]!.toUpperCase() + member.material.slice(1)} ${member.kind.replaceAll("-", " ")}, ${measure(member.width / 10)} × ${measure(member.depth / 10)}${overrun ? " (span overrun)" : ""}` });
  }

  const focus = options.focusIds?.length ? new Set(options.focusIds) : null;
  return {
    lines: keep(lines, focus),
    texts: keep(texts, focus),
    bands: keep(bands, focus),
  };
}

export const xrayLength = (mm: number, units: Units = "metric") => units === "imperial" ? lengthText(mm * 10, units) : `${(mm / 1000).toFixed(2)} m`;
const xrayArea = (mm2: number, units: Units) => units === "imperial" ? `${(mm2 / 1e6 * 10.76391041671).toFixed(1)} ft²` : `${(mm2 / 1e6).toFixed(1)} m²`;
