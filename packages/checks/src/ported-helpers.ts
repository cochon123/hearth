/** Helpers for the tests that ask the new checks what the old ones were asked, on houses drawn the old way. */
import type { HouseModel } from "@hearth/engine/src/core/model/types";

/**
 * What the old tests drew was a plan of floating rooms and fixtures; a building has walls. Each ask is of a fresh object (the app replaces the house at every edit, and a check is kept for the house
 * object it was made for), with the walls the old drawing did not have: a ring of thin walls round each room of a storey that has none, and, where a storey has pipes or fixtures but no room, one room
 * round them all.
 */
export function withWalls(model: HouseModel): HouseModel {
  const elements: HouseModel["elements"] = { ...model.elements };
  const all = Object.values(elements);
  for (const level of model.levels) {
    const here = all.filter((e) => e.levelId === level.id);
    if (here.some((e) => e.kind === "wall")) continue;
    const rooms = here.filter((e) => e.kind === "room") as Extract<HouseModel["elements"][string], { kind: "room" }>[];
    const ring = (id: string, pts: { x: number; y: number }[]) =>
      pts.forEach((a, i) => {
        const wid = `${id}_w${i}`;
        elements[wid] = { id: wid, kind: "wall", systemId: "architecture", levelId: level.id, a, b: pts[(i + 1) % pts.length]!, thicknessMm: 100, heightMm: 2700, isLoadBearing: false, wallRole: "internal" } as HouseModel["elements"][string];
      });
    for (const room of rooms) {
      const xs = room.polygon.map((p) => p.x), ys = room.polygon.map((p) => p.y);
      const [x0, x1, y0, y1] = [Math.min(...xs) - 50, Math.max(...xs) + 50, Math.min(...ys) - 50, Math.max(...ys) + 50];
      ring(room.id, [{ x: x0, y: y0 }, { x: x1, y: y0 }, { x: x1, y: y1 }, { x: x0, y: y1 }]);
    }
    const things = here.filter((e) => "position" in e);
    if (rooms.length === 0 && things.length > 0) {
      const pts = things.flatMap((e) => ("position" in e ? [(e as { position: { x: number; y: number } }).position] : []));
      if (pts.length > 0) {
        const xs = pts.map((p) => p.x), ys = pts.map((p) => p.y);
        const [x0, x1, y0, y1] = [Math.min(...xs) - 1500, Math.max(...xs) + 1500, Math.min(...ys) - 1500, Math.max(...ys) + 1500];
        const id = `shell_${level.id}`;
        ring(id, [{ x: x0, y: y0 }, { x: x1, y: y0 }, { x: x1, y: y1 }, { x: x0, y: y1 }]);
        elements[id] = { id, kind: "room", systemId: "architecture", levelId: level.id, name: "Room", roomType: "other", polygon: [{ x: x0 + 50, y: y0 + 50 }, { x: x1 - 50, y: y0 + 50 }, { x: x1 - 50, y: y1 - 50 }, { x: x0 + 50, y: y1 - 50 }] } as HouseModel["elements"][string];
      }
    }
  }
  return { ...model, elements };
}
