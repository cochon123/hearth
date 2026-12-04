import { visitContains, type VisitBuilding } from "@hearth/scene";
import type { ExploreLight } from "../contracts";
import { LOOK } from "./look";

export interface RenderLight extends ExploreLight { source?: "window" }

/** A small window bounce gives daylight a local falloff instead of a flat ambient wash. */
export function buildWindowLights(visit: VisitBuilding): RenderLight[] {
  const rooms = visit.rooms;
  const lights: RenderLight[] = [];
  for (const wall of visit.walls) for (const window of wall.openings) {
    if (window.kind !== "window" || wall.wallRole !== "external") continue;
    const centre = { x: (window.a.x + window.b.x) / 2, y: (window.a.y + window.b.y) / 2 };
    const length = Math.hypot(wall.b.x - wall.a.x, wall.b.y - wall.a.y) || 1;
    const normal = { x: -(wall.b.y - wall.a.y) / length, y: (wall.b.x - wall.a.x) / length };
    const offset = wall.thicknessMm / 2 + LOOK.windows.inset * 1000;
    for (const sign of [1, -1]) {
      const p = { x: centre.x + normal.x * offset * sign, y: centre.y + normal.y * offset * sign };
      const room = rooms.find((room) => room.levelId === window.levelId && visitContains(p, room.polygon, room.holes));
      if (!room) continue;
      const level = visit.levels.find(level => level.id === window.levelId);
      lights.push({
        source: "window", elementId: window.id, levelId: window.levelId, roomId: room.id, kind: "point",
        position: [p.x / 1000, ((level?.elevationMm ?? 0) + window.sillHeightMm + window.heightMm / 2) / 1000, p.y / 1000],
        color: LOOK.windows.color, intensity: Math.min(1.8, Math.sqrt(window.widthMm * window.heightMm / 1e6)), distance: LOOK.windows.range,
      });
      break;
    }
  }
  return lights;
}
