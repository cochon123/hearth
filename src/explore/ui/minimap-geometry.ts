import { polygonBounds, polygonCentroid } from "@/core/geometry/polygons";
import type { Point2 } from "@/core/geometry/points";
import type { VisitBuilding } from "@hearth/scene";
import type { ExplorePose } from "../contracts";
import { visitRoomName } from "./labels";

/**
 * The minimap's plan, drawn once per house and storey. Everything is in plan
 * millimetres so the SVG viewBox is the plan itself and a click converts back
 * with one division.
 */

const PAD_MM = 900;
/** Thinnest wall that still reads at minimap size. */
const MIN_WALL_MM = 110;

export interface MinimapWall {
  a: Point2;
  b: Point2;
  widthMm: number;
}

export interface MinimapRoom {
  id: string;
  name: string;
  /** SVG `points` attribute. */
  points: string;
  polygon: Point2[];
  centre: Point2;
}

export interface MinimapOpening {
  a: Point2;
  b: Point2;
  widthMm: number;
  kind: "door" | "window";
}

export interface MinimapPlan {
  levelId: string;
  /** `[x, y, width, height]` in plan mm; null when the storey has nothing drawn. */
  viewBox: [number, number, number, number] | null;
  walls: MinimapWall[];
  rooms: MinimapRoom[];
  openings: MinimapOpening[];
}

export function buildMinimapPlan(visit: VisitBuilding, levelId: string): MinimapPlan {
  const walls: MinimapWall[] = [];
  const rooms: MinimapRoom[] = [];
  const openings: MinimapOpening[] = [];
  const cloud: Point2[] = [];

  for (const wall of visit.walls) {
    if (wall.levelId !== levelId) continue;
    walls.push({ a: wall.a, b: wall.b, widthMm: Math.max(MIN_WALL_MM, wall.thicknessMm) });
    cloud.push(wall.a, wall.b);
    for (const opening of wall.openings) {
      openings.push({ kind: opening.kind, widthMm: Math.max(MIN_WALL_MM, wall.thicknessMm), a: opening.a, b: opening.b });
    }
  }
  for (const room of visit.rooms) {
    if (room.levelId !== levelId || room.polygon.length < 3) continue;
    rooms.push({
      id: room.id,
      name: visitRoomName(room),
      points: room.polygon.map((p) => `${p.x},${p.y}`).join(" "),
      polygon: room.polygon,
      centre: polygonCentroid(room.polygon),
    });
    cloud.push(...room.polygon);
  }

  const bounds = polygonBounds(cloud);
  const viewBox: MinimapPlan["viewBox"] = bounds
    ? [
        bounds.min.x - PAD_MM,
        bounds.min.y - PAD_MM,
        bounds.max.x - bounds.min.x + PAD_MM * 2,
        bounds.max.y - bounds.min.y + PAD_MM * 2,
      ]
    : null;
  return { levelId, viewBox, walls, rooms, openings };
}

/** Eye position on the plan, mm, from the 3D world's metres. */
export function poseToPlan(pose: Pick<ExplorePose, "position">): Point2 {
  return { x: pose.position[0] * 1000, y: pose.position[2] * 1000 };
}

/** SVG rotation in degrees for a view cone drawn pointing up the plan: turning left is counter-clockwise. */
export function yawToSvgDegrees(yaw: number): number {
  return (-yaw * 180) / Math.PI;
}

/**
 * Map a pointer position inside the SVG's box to plan mm, honouring the
 * letterboxing `preserveAspectRatio="xMidYMid meet"` adds.
 */
export function clientToPlan(
  rect: { left: number; top: number; width: number; height: number },
  viewBox: readonly [number, number, number, number],
  clientX: number,
  clientY: number,
): Point2 {
  const [vx, vy, vw, vh] = viewBox;
  const scale = Math.min(rect.width / vw, rect.height / vh);
  const offsetX = (rect.width - vw * scale) / 2;
  const offsetY = (rect.height - vh * scale) / 2;
  return {
    x: vx + (clientX - rect.left - offsetX) / scale,
    y: vy + (clientY - rect.top - offsetY) / scale,
  };
}
