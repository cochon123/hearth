import { isRoom } from "@/core/model/guards";
import { roomAreaMm2 } from "@/core/model/queries";
import type { HouseModel } from "@/core/model/types";

const MM2_PER_M2 = 1_000_000;

function sayRoom(name: string | undefined, areaMm2: number): string {
  const label = name?.trim() || "Unnamed room";
  const area = Math.round((areaMm2 / MM2_PER_M2) * 10) / 10;
  return `${label}, ${area} square metres`;
}

/**
 * What the plan shows, in words, for a screen reader: which floor, how many
 * rooms, and each room's name and size. The keyboard help is a separate line.
 */
export function describePlan(
  house: Pick<HouseModel, "levels" | "elements">,
  levelId: string | null,
): string {
  const level = house.levels.find((l) => l.id === levelId);
  const floor = level?.name ?? "this floor";
  const rooms = Object.values(house.elements)
    .filter(isRoom)
    .filter((room) => room.levelId === levelId);
  if (rooms.length === 0) return `Plan of ${floor}. No rooms drawn on it yet.`;
  const count = rooms.length === 1 ? "1 room" : `${rooms.length} rooms`;
  const list = rooms.map((room) => sayRoom(room.name, roomAreaMm2(room))).join("; ");
  return `Plan of ${floor}. ${count}: ${list}.`;
}
