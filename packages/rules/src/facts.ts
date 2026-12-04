import type { HouseElement } from "@hearth/engine/src/core/model/elements";
import { pointInPolygon } from "@hearth/engine/src/core/geometry/polygons";
import type { RoomElement } from "@hearth/engine/src/core/model/elements";
import { isFurnishing } from "@hearth/engine/src/systems/furnishings/elements";
import { isBeam, isPost, isRoof, isRoom, isWall } from "@hearth/engine/src/core/model/guards";
import type { HouseModel } from "@hearth/engine/src/core/model/types";
import { isElectricalDevice, isElectricalPanel, isElectricalCircuit, isElectricalWireRun } from "@hearth/engine/src/systems/electrical/elements";
import { isConditionedRoom } from "@hearth/engine/src/systems/hvac/helpers";
import { isHvacDuct, isHvacEquipment, isHvacRegister, isHvacThermostat, isHvacZone } from "@hearth/engine/src/systems/hvac/elements";
import { specFor } from "@hearth/engine/src/systems/plumbing/catalog";
import { isPlumbingFixture } from "@hearth/engine/src/systems/plumbing/elements";

/**
 * What the ledger remembers about each element, so that two ledgers can be compared without the houses behind them:
 * what kind of thing it is, what type it was given, and whether it carries load. Just enough to say why a debt ended.
 */
export interface ElementFacts {
  kind: string;
  /** The type that decides what the element owes: a room's type, a fixture's type, a wall's role, a door's type. */
  type: string | null;
  levelId: string;
  /** Rooms only: heated and cooled. */
  conditioned?: boolean;
  /** Rooms only: a bed or a crib stands inside it, whatever the room is called. A room people sleep in owes what a bedroom owes. */
  sleeping?: boolean;
  /** Walls only: carries load, by what the building says rests on it (never by a mark). Unknown for a house the importer cannot read. */
  carries?: boolean;
}

export interface HouseFacts {
  elements: Record<string, ElementFacts>;
  /** The compiled element that owns a regional debt. */
  ownerIds?: Readonly<Record<string, string>>;
  /** Storeys, lowest first. */
  levelIds: string[];
  /** Storeys that the circulation check can use as its starting floors. */
  entryLevelIds?: string[];
  roomsPerLevel: Record<string, number>;
  /** Rooms people sleep in, by storey. */
  sleepingPerLevel: Record<string, number>;
  counts: { walls: number; rooms: number; bedrooms: number; fixtures: number; hotFixtures: number; electrical: number; hvac: number; roofs: number; members: number };
}

const SLEEPING_FURNISHINGS: ReadonlySet<string> = new Set(["bed-twin", "bed-queen", "bed-king", "crib"]);

/** Is there a bed or a crib standing in this room? The label on the room is not evidence of use; the furniture is. */
export function hasSleepingUse(model: HouseModel, room: RoomElement): boolean {
  return sleepingFurnishings(model, room).length > 0;
}

/** The beds and cribs standing in the room. */
export function sleepingFurnishings(model: HouseModel, room: RoomElement): string[] {
  return Object.values(model.elements)
    .filter((e) => isFurnishing(e) && e.levelId === room.levelId && SLEEPING_FURNISHINGS.has(e.objectType) && pointInPolygon(e.position, room.polygon))
    .map((e) => e.id);
}

const TYPE_FIELDS = ["roomType", "fixtureType", "deviceType", "equipmentType", "registerType", "ductType", "runType", "wallRole", "doorType", "roofType"] as const;

export function factsOf(el: HouseElement, model?: HouseModel): ElementFacts {
  const record = el as unknown as Record<string, unknown>;
  const field = TYPE_FIELDS.find((f) => typeof record[f] === "string");
  const facts: ElementFacts = { kind: el.kind, type: field ? (record[field] as string) : null, levelId: el.levelId };
  if (isRoom(el)) {
    if (model) facts.sleeping = hasSleepingUse(model, el);
    // Somewhere people sleep is heated, whatever it is called.
    facts.conditioned = isConditionedRoom(el) || facts.sleeping === true;
  }
  return facts;
}

/**
 * What the ledger remembers of a house, said in the ids the ledger names things by. The ledger's ids are the building's (`BuildingOfHouse.forward` moves a drawing's id to it), so the facts must be too:
 * a debt is looked up by the id it carries. `carrying` is the walls the building says carry load: a wall carries by what rests on it. Two walls of the drawing that are one run of the building are one wall here (it carries weight if either does). Without `forward` the ids are the drawing's.
 */
export function houseFacts(model: HouseModel, forward: (id: string) => string = (id) => id, carrying?: ReadonlySet<string>): HouseFacts {
  const elements: Record<string, ElementFacts> = {};
  const roomsPerLevel: Record<string, number> = {};
  const sleepingPerLevel: Record<string, number> = {};
  const counts = { walls: 0, rooms: 0, bedrooms: 0, fixtures: 0, hotFixtures: 0, electrical: 0, hvac: 0, roofs: 0, members: 0 };
  for (const el of Object.values(model.elements)) {
    const mine = { ...factsOf(el, model), levelId: forward(el.levelId) };
    // where the house has a building, a wall carries load by what the building says rests on it, never by a mark
    if (carrying && isWall(el)) mine.carries = carrying.has(forward(el.id));
    const key = forward(el.id);
    const prior = elements[key];
    if (prior && isWall(el)) {
      const carries = prior.carries === undefined && mine.carries === undefined ? undefined : !!prior.carries || !!mine.carries;
      elements[key] = { ...prior, ...(carries !== undefined ? { carries } : {}) };
    } else if (!prior) elements[key] = mine;
    if (isWall(el)) counts.walls += 1;
    else if (isRoom(el)) {
      counts.rooms += 1;
      // A room people sleep in counts as a bedroom, whatever it is called: the dwelling's bathroom duty depends on it.
      if (el.roomType === "bedroom" || mine.sleeping) {
        counts.bedrooms += 1;
        sleepingPerLevel[forward(el.levelId)] = (sleepingPerLevel[forward(el.levelId)] ?? 0) + 1;
      }
      roomsPerLevel[forward(el.levelId)] = (roomsPerLevel[forward(el.levelId)] ?? 0) + 1;
    } else if (isPlumbingFixture(el)) {
      counts.fixtures += 1;
      if (specFor(el.fixtureType).hot) counts.hotFixtures += 1;
    } else if (isElectricalDevice(el) || isElectricalPanel(el) || isElectricalCircuit(el) || isElectricalWireRun(el)) counts.electrical += 1;
    else if (isRoof(el)) counts.roofs += 1;
    else if (isBeam(el) || isPost(el)) counts.members += 1;
    else if (isHvacEquipment(el) || isHvacRegister(el) || isHvacDuct(el) || isHvacThermostat(el) || isHvacZone(el)) counts.hvac += 1;
  }
  const levelIds = [...model.levels].sort((a, b) => a.elevationMm - b.elevationMm).map((l) => forward(l.id));
  return { elements, levelIds, roomsPerLevel, sleepingPerLevel, counts };
}
