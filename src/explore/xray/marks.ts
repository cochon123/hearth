/** The small, contextual set of surface marks. No renderer or React state. */
import type { ExploreHit } from "../contracts";
import type { XrayBuilt, XrayDimLine, XrayText, World } from "./specs";
import { LABEL_MAX_DISTANCE_M } from "./visibility";

export const MARK_CAP = 8;
export const GAZE_HOLD_S = 0.6;

/** In-room stamps have separate name/detail meshes; overview stamps use one. */
export function markTextCost(text: XrayText): number {
  return text.kind === "room" && !text.overview ? 2 : 1;
}

export interface MarkContext {
  roomId: string | null;
  levelId: string | null;
  lookingAt: ExploreHit | null;
  focusIds?: readonly string[];
  cameraOutside: boolean;
  camera: World;
}

export interface StickyGaze {
  roomId: string | null;
  wallId: string | null;
  until: number;
}

export const EMPTY_GAZE: StickyGaze = { roomId: null, wallId: null, until: 0 };

export function gazedWall(built: XrayBuilt, context: MarkContext): string | null {
  const hit = context.lookingAt?.elementId;
  if (!hit) return null;
  const text = built.texts.find(text =>
    text.roomId === context.roomId && text.wallId &&
    (text.wallId === hit || text.openingId === hit),
  );
  return text?.wallId ?? null;
}

/** Keep a wall through brief gaps, but never carry it into another room. */
export function sampleGaze(built: XrayBuilt, context: MarkContext, previous: StickyGaze, now: number): StickyGaze {
  const wallId = gazedWall(built, context);
  if (wallId) return { roomId: context.roomId, wallId, until: now + GAZE_HOLD_S };
  if (previous.roomId === context.roomId && now < previous.until) return previous;
  return { ...EMPTY_GAZE, roomId: context.roomId };
}

/** Text local +Y points away from the reader. Only two stable orientations. */
export function floorRotation(rotation: World, position: World, camera: World): World {
  const angle = rotation[2];
  const topX = -Math.sin(angle);
  const topZ = -Math.cos(angle);
  const fromTop = (camera[0] - position[0]) * topX + (camera[2] - position[2]) * topZ > 0;
  return [-Math.PI / 2, 0, angle + (fromTop ? Math.PI : 0)];
}

function parallel(a: XrayDimLine, b: XrayDimLine): boolean {
  const ax = a.b[0] - a.a[0];
  const az = a.b[2] - a.a[2];
  const bx = b.b[0] - b.a[0];
  const bz = b.b[2] - b.a[2];
  return Math.abs(ax * bz - az * bx) < 0.001;
}

function distanceTo(text: XrayText, camera: World): number {
  return Math.hypot(
    text.position[0] - camera[0],
    text.position[1] - camera[1],
    text.position[2] - camera[2],
  );
}

function facingFacade(text: XrayText, camera: World): boolean {
  if (!text.normal || Math.abs(camera[1] - text.position[1]) >= 2.5) return false;
  const dx = camera[0] - text.position[0];
  const dz = camera[2] - text.position[2];
  return dx * text.normal[0] + dz * text.normal[2] > 0;
}

function facadeLabelPosition(text: XrayText, line: XrayDimLine, camera: World): World {
  const dx = line.b[0] - line.a[0];
  const dz = line.b[2] - line.a[2];
  const length = Math.hypot(dx, dz);
  if (length < 0.001) return text.position;
  const along = ((camera[0] - line.a[0]) * dx + (camera[2] - line.a[2]) * dz) / (length * length);
  const margin = Math.min(0.45, 0.65 / length);
  const t = Math.max(margin, Math.min(1 - margin, along));
  return [line.a[0] + t * dx, text.position[1], line.a[2] + t * dz];
}

function overviewPosition(text: XrayText, camera: World): World {
  const positions = text.overviewPositions;
  if (!positions?.length) return text.position;
  const distance = (point: World) => Math.hypot(point[0] - camera[0], point[2] - camera[2]);
  return positions.reduce((nearest, candidate) => distance(candidate) < distance(nearest) ? candidate : nearest);
}

function orientMark(text: XrayText, context: MarkContext, line?: XrayDimLine): XrayText {
  const overview = !context.roomId && text.kind === "room"
    ? context.cameraOutside ? "ground" : "fly"
    : undefined;
  let position = line?.kind === "exterior" ? facadeLabelPosition(text, line, context.camera) : text.position;
  if (overview === "fly") position = overviewPosition(text, context.camera);
  const rotation = text.normal?.[1] === 1 && text.rotation
    ? floorRotation(text.rotation, position, context.camera)
    : text.rotation;
  return {
    ...text,
    overview,
    position,
    text: overview ? text.overviewText ?? text.text : text.text,
    rotation,
  };
}

export function selectMarks(built: XrayBuilt, context: MarkContext, gaze: StickyGaze = EMPTY_GAZE): XrayBuilt {
  const { roomId, levelId, camera } = context;
  const scoped = built.texts.filter(text => !levelId || text.levelId === levelId);
  const focus = new Set(context.focusIds);
  const byText = new Map(built.lines.map(line => [`${line.id}:label`, line]));
  const nearest = (a: XrayText, b: XrayText) => distanceTo(a, camera) - distanceTo(b, camera);
  const dimensionKind = (text: XrayText) => byText.get(text.id)?.kind;
  const pinned = (text: XrayText) => text.elementIds.some(id => focus.has(id));
  const chosen: XrayText[] = focus.size ? scoped.filter(pinned).sort(nearest) : [];

  if (roomId) {
    const current = scoped.filter(text => text.roomId === roomId);
    const wallId = gazedWall(built, context) ?? (gaze.roomId === roomId ? gaze.wallId : null);
    const hit = context.lookingAt?.elementId;
    const openingHit = current.some(text => text.openingId && text.openingId === hit);
    const walls = focus.size
      ? chosen.filter(text => dimensionKind(text) === "interior")
      : current.filter(text => dimensionKind(text) === "interior" && text.wallId === wallId);

    chosen.push(...current.filter(text => text.kind === "room"));
    chosen.push(...walls);
    chosen.push(...current.filter(text => {
      const line = byText.get(text.id);
      if (line?.kind !== "span") return false;
      return !walls.some(wall => parallel(byText.get(wall.id)!, line));
    }));
    if (!focus.size) {
      chosen.push(...current.filter(text =>
        text.kind === "opening" && text.wallId === wallId &&
        (!openingHit || text.openingId === hit),
      ));
    }
    chosen.push(...current.filter(text => text.kind === "member" && text.elementIds.includes(hit ?? "")));
  } else {
    if (context.cameraOutside) {
      const facades = scoped.filter(text => dimensionKind(text) === "exterior" && facingFacade(text, camera));
      chosen.push(...facades.sort(nearest).slice(0, 4));
    }
    chosen.push(...scoped.filter(text => text.kind === "room").sort(nearest).slice(0, 6));
    chosen.push(...scoped.filter(text => text.kind === "level"));
  }

  // Focus can name an entire room. Keep wall numbers instead of repeating them on tapes.
  const chosenIds = new Set(chosen.map(text => text.id));
  const wallLines = built.lines.filter(line => line.kind === "interior" && chosenIds.has(`${line.id}:label`));
  const ids = new Set<string>();
  const texts: XrayText[] = [];
  let cost = 0;
  for (const candidate of chosen) {
    const span = byText.get(candidate.id);
    if (span?.kind === "span" && wallLines.some(wall => wall.roomId === span.roomId && parallel(wall, span))) continue;
    const text = orientMark(candidate, context, byText.get(candidate.id));
    if (ids.has(text.id)) continue;
    if (!text.overview && distanceTo(text, camera) > LABEL_MAX_DISTANCE_M) continue;
    ids.add(text.id);
    const next = markTextCost(text);
    if (cost + next > MARK_CAP) continue;
    cost += next;
    texts.push(text);
  }
  const selectedIds = new Set(texts.map(text => text.id));
  return {
    texts,
    lines: built.lines.filter(line => selectedIds.has(`${line.id}:label`)),
    bands: built.bands,
  };
}
