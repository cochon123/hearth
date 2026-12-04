import type { StepChanges } from "@/agent/tools/result";
import { pointInPolygon } from "@/core/geometry/polygons";
import type { Point2 } from "@/core/geometry/points";
import { ROOM_TYPE_LABELS } from "@/core/model/defaults";
import type { HouseElement, RoomElement } from "@/core/model/elements";
import { isRoom } from "@/core/model/guards";
import { roomsOnLevel } from "@/core/model/queries";
import type { HouseModel } from "@/core/model/types";
import { elementLabel } from "@/core/model/element-labels";
import { DEVICE_SPECS } from "@/systems/electrical/catalog";
import { isElectricalDevice } from "@/systems/electrical/elements";
import { isFinish } from "@/systems/finishes/elements";
import { FURNISHING_CATALOG } from "@/systems/furnishings/catalog";
import { isFurnishing } from "@/systems/furnishings/elements";
import { EQUIPMENT_LABELS, REGISTER_LABELS } from "@/systems/hvac/catalog";
import { isHvacEquipment, isHvacRegister } from "@/systems/hvac/elements";
import { RUN_TYPE_LABELS, specFor } from "@/systems/plumbing/catalog";
import { isPlumbingFixture, isPlumbingRun } from "@/systems/plumbing/elements";

/**
 * Plain names for what a step changed, so the timeline can say "Added Toilet ·
 * Main bath" where the step's own title only says "Add fixture". Names are
 * taken when the step runs: a later step may rename or remove the thing.
 */

/** Lines kept per list; the rest are counted. */
const MOST_LINES = 8;

function roomLabel(room: RoomElement): string {
  return room.name?.trim() || ROOM_TYPE_LABELS[room.roomType] || "Room";
}

/** What a person would call this element. */
export function plainName(el: HouseElement): string {
  const own = (el as { label?: unknown }).label;
  if (typeof own === "string" && own.trim()) return own.trim();
  if (el.name?.trim()) return el.name.trim();
  if (isRoom(el)) return roomLabel(el);
  if (isPlumbingFixture(el)) return specFor(el.fixtureType)?.label ?? "Fixture";
  if (isPlumbingRun(el)) return `${RUN_TYPE_LABELS[el.runType] ?? "Water"} pipe`;
  if (isElectricalDevice(el)) return DEVICE_SPECS[el.deviceType]?.label ?? "Device";
  if (isHvacEquipment(el)) return EQUIPMENT_LABELS[el.equipmentType] ?? "Equipment";
  if (isHvacRegister(el)) return `${REGISTER_LABELS[el.registerType] ?? "Air"} register`;
  if (isFurnishing(el)) return FURNISHING_CATALOG[el.objectType]?.label ?? "Furniture";
  if (isFinish(el)) return "Finish";
  return elementLabel(el);
}

/** Each storey's rooms, listed once per naming pass: a big batch would otherwise scan the house per item. */
type RoomsByStorey = Map<string, RoomElement[]>;

/** The room the element stands in or belongs to; else its storey, when the house has more than one. */
function placeOf(model: HouseModel, el: HouseElement, rooms: RoomsByStorey): string | null {
  if (isRoom(el)) return null;
  if (isFinish(el)) {
    const host = model.elements[el.hostId];
    if (host && isRoom(host)) return roomLabel(host);
  }
  const at = (el as { position?: Point2 }).position;
  if (at && typeof at.x === "number" && typeof at.y === "number") {
    let onStorey = rooms.get(el.levelId);
    if (!onStorey) rooms.set(el.levelId, (onStorey = roomsOnLevel(model, el.levelId)));
    const room = onStorey.find((candidate) => pointInPolygon(at, candidate.polygon));
    if (room) return roomLabel(room);
  }
  if (model.levels.length < 2) return null;
  return model.levels.find((level) => level.id === el.levelId)?.name ?? null;
}

/** One line per name and room, counted when it repeats: "Duplex receptacle ×4 · Kitchen". */
function nameList(model: HouseModel, ids: readonly string[] | undefined): string[] | undefined {
  if (!ids?.length) return undefined;
  const groups = new Map<string, { name: string; place: string | null; count: number }>();
  const rooms: RoomsByStorey = new Map();
  for (const id of ids) {
    const el = model.elements[id];
    if (!el) continue;
    const name = plainName(el);
    const place = placeOf(model, el, rooms);
    const key = `${name}\u0000${place ?? ""}`;
    const group = groups.get(key);
    if (group) group.count += 1;
    else groups.set(key, { name, place, count: 1 });
  }
  const all = [...groups.values()];
  if (all.length === 0) return undefined;
  const lines = all
    .slice(0, MOST_LINES)
    .map(({ name, place, count }) => `${name}${count > 1 ? ` ×${count}` : ""}${place ? ` · ${place}` : ""}`);
  const rest = all.slice(MOST_LINES).reduce((sum, group) => sum + group.count, 0);
  if (rest > 0) lines.push(`${rest} more`);
  return lines;
}

/** Names what a step added and changed (read after it) and removed (read before it). */
export function nameStep(
  before: HouseModel,
  after: HouseModel,
  effect: { addedIds?: string[]; changedIds?: string[]; removedIds?: string[] },
): StepChanges | undefined {
  const added = nameList(after, effect.addedIds);
  const changed = nameList(after, effect.changedIds);
  const removed = nameList(before, effect.removedIds);
  if (!added && !changed && !removed) return undefined;
  return {
    ...(added ? { added } : {}),
    ...(changed ? { changed } : {}),
    ...(removed ? { removed } : {}),
  };
}

/**
 * A step titled only by what kind of thing it does ("Add fixture") says what
 * it did instead: "Added Toilet · Main bath", "and 2 more" when it did more.
 * Null when the title is the better sentence ("Connect all to nearest stack").
 */
export function stepSentence(title: string, changes: StepChanges | undefined): string | null {
  const verb = title.split(" ")[0];
  const list =
    verb === "Add" ? { done: "Added", lines: changes?.added }
    : verb === "Update" || verb === "Set" ? { done: "Changed", lines: changes?.changed }
    : verb === "Remove" ? { done: "Removed", lines: changes?.removed }
    : null;
  const first = list?.lines?.[0];
  if (!list || !first) return null;
  const more = list.lines!.length - 1;
  return `${list.done} ${first}${more > 0 ? ` and ${more} more` : ""}`;
}
