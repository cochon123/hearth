import type { Point2 } from "@/core/geometry/points";
import { polygonCentroid } from "@/core/geometry/polygons";
import type { HouseElement } from "@/core/model/elements";
import { isBeam, isDoor, isPost, isRoom, isWall, isWindow } from "@/core/model/guards";
import { wallLengthOf } from "@/core/model/queries";
import type { HouseModel } from "@/core/model/types";

/**
 * The pieces of the plan a person can pick with the keyboard alone: the rooms, the doors and windows, the walls, the beams and posts of the floor on show, in the order a person reads a plan
 * (rows from the top, then from the left; rooms, then openings, then walls, then the structure). `]` goes to the next, `[` to the one before; the same pieces the pointer can pick.
 */
export interface PlanPiece {
  id: string;
  /** In words, for the screen reader: "Living room", "Door", "Window", "Wall, 4.2 m". */
  label: string;
}

const ORDER = { room: 0, door: 1, window: 1, wall: 2, beam: 3, post: 3 } as const;

function centre(el: HouseElement, model: HouseModel): Point2 {
  if (isRoom(el)) return polygonCentroid(el.polygon);
  if (isWall(el)) return { x: (el.a.x + el.b.x) / 2, y: (el.a.y + el.b.y) / 2 };
  if (isBeam(el)) return { x: (el.a.x + el.b.x) / 2, y: (el.a.y + el.b.y) / 2 };
  if (isPost(el)) return el.position;
  if (isDoor(el) || isWindow(el)) {
    const wall = model.elements[el.wallId];
    if (wall && isWall(wall)) {
      const t = (el.offsetMm + el.widthMm / 2) / (wallLengthOf(wall) || 1);
      return { x: wall.a.x + (wall.b.x - wall.a.x) * t, y: wall.a.y + (wall.b.y - wall.a.y) * t };
    }
  }
  return { x: 0, y: 0 };
}

export function pieceLabel(el: HouseElement): string {
  if (isRoom(el)) return el.name?.trim() || "Room";
  if (isDoor(el)) return "Door";
  if (isWindow(el)) return "Window";
  if (isWall(el)) return `Wall, ${Math.round(wallLengthOf(el) / 100) / 10} m`;
  if (isBeam(el)) return "Beam";
  if (isPost(el)) return "Post";
  return el.name?.trim() || el.kind;
}

export function planPieces(model: HouseModel, levelId: string, hiddenIds: ReadonlySet<string>, hiddenSystemIds: readonly string[]): PlanPiece[] {
  const rows: { piece: PlanPiece; order: number; y: number; x: number }[] = [];
  for (const el of Object.values(model.elements)) {
    if (el.levelId !== levelId || hiddenIds.has(el.id) || hiddenSystemIds.includes(el.systemId)) continue;
    const kind = isRoom(el) ? "room" : isDoor(el) ? "door" : isWindow(el) ? "window" : isWall(el) ? "wall" : isBeam(el) ? "beam" : isPost(el) ? "post" : null;
    if (!kind) continue;
    const c = centre(el, model);
    // rows 600 mm deep from the top, then from the left
    rows.push({ piece: { id: el.id, label: pieceLabel(el) }, order: ORDER[kind], y: Math.floor(c.y / 600), x: c.x });
  }
  rows.sort((a, b) => a.order - b.order || a.y - b.y || a.x - b.x || (a.piece.id < b.piece.id ? -1 : 1));
  return rows.map((r) => r.piece);
}

/** The id the key goes to: `]` the next piece, `[` the one before (the first and the last wrap round); null for any other key or a plan with nothing on it. */
export function pieceForKey(pieces: readonly PlanPiece[], current: string | undefined, key: string): string | null {
  if ((key !== "]" && key !== "[") || pieces.length === 0) return null;
  const at = pieces.findIndex((p) => p.id === current);
  const step = key === "]" ? 1 : -1;
  const next = at < 0 ? (step === 1 ? 0 : pieces.length - 1) : (at + step + pieces.length) % pieces.length;
  return pieces[next]!.id;
}
