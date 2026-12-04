import { isRoom } from "@hearth/engine/src/core/model/guards";
import { stairPlanForRoom } from "@hearth/engine/src/core/model/queries";
import type { HouseModel } from "@hearth/engine/src/core/model/types";

/** Stair rooms that serve the same two floors: the lower and the upper room of one stacked stair, or a second stair between them. */
export interface StairConnection {
  key: string;
  fromLevelId: string;
  toLevelId: string;
  rooms: { id: string; widthMm: number | null }[];
  /** The widest flight among them, 0 when none has a plan. */
  widestMm: number;
}

export function stairConnections(model: HouseModel): Map<string, StairConnection> {
  const levels = [...model.levels].sort((a, b) => a.elevationMm - b.elevationMm);
  const groups = new Map<string, StairConnection>();
  for (const room of Object.values(model.elements).filter(isRoom)) {
    if (room.roomType !== "stair") continue;
    const i = levels.findIndex((l) => l.id === room.levelId);
    if (i < 0) continue;
    const [lo, hi] = levels[i + 1] ? [levels[i]!, levels[i + 1]!] : i > 0 ? [levels[i - 1]!, levels[i]!] : [levels[i]!, levels[i]!];
    const key = `${lo.id}:${hi.id}`;
    const g = groups.get(key) ?? { key, fromLevelId: lo.id, toLevelId: hi.id, rooms: [], widestMm: 0 };
    const widthMm = stairPlanForRoom(model, room)?.flightWidthMm ?? null;
    g.rooms.push({ id: room.id, widthMm });
    g.widestMm = Math.max(g.widestMm, widthMm ?? 0);
    groups.set(key, g);
  }
  return groups;
}

export function connectionOf(model: HouseModel, roomId: string): StairConnection | undefined {
  return [...stairConnections(model).values()].find((g) => g.rooms.some((r) => r.id === roomId));
}
