import type { RoomElement } from "@hearth/engine/src/core/model/elements";
import { requiredCeilingMm } from "@hearth/engine/src/systems/architecture/plan-facts";
import { HABITABLE_ROOM_TYPES, RECEPTACLE_TYPES, SWITCH_TYPES } from "@hearth/engine/src/systems/electrical/catalog";
import { specFor } from "@hearth/engine/src/systems/plumbing/catalog";
import { FIXTURE_TYPES, type FixtureType } from "@hearth/engine/src/systems/plumbing/types";
import type { ElementFacts, HouseFacts } from "./facts";
import type { ObligationKind } from "./kinds";

/**
 * Who owes what. One table, read by the generators to decide which debts a thing carries and by the difference to say
 * why a debt ended when the thing was retyped. A retyped bedroom no longer owes a way out; that has to be shown from the
 * same rule that created the debt, never assumed.
 */

/** Rooms people live in, work in or move through: all need a way in. */
export const OCCUPIED_ROOMS: ReadonlySet<string> = new Set(["living", "dining", "kitchen", "bedroom", "bathroom", "powder", "laundry", "study", "office", "hall", "stair", "lobby", "garage"]);
export const DAYLIGHT_ROOMS: ReadonlySet<string> = new Set(["bedroom", "living", "dining", "kitchen"]);
/** Table 9.32.2.2, within a dwelling: 0.28 m² for these finished rooms, 0.09 m² for a bathroom or water-closet room. */
export const FRESH_AIR_FINISHED: ReadonlySet<string> = new Set(["bedroom", "living", "dining", "kitchen", "study", "office", "laundry"]);
/** A hall or lobby is part of a combination of rooms, not a room held to 0.28 m² on its own. */
export const FRESH_AIR_PASSAGE: ReadonlySet<string> = new Set(["hall", "lobby"]);
export const FRESH_AIR_BATH: ReadonlySet<string> = new Set(["bathroom", "powder"]);
export const FIXTURE_ROOMS: ReadonlySet<string> = new Set(["kitchen", "bathroom", "powder", "laundry"]);
export const WATER_SOURCES: ReadonlySet<string> = new Set(["water-service", "sewer-connection", "water-heater"]);

const fixtureSpec = (f: ElementFacts) => (FIXTURE_TYPES as readonly string[]).includes(f.type ?? "") ? specFor(f.type as FixtureType) : null;
const type = (f: ElementFacts) => f.type ?? "";

/** What a room is used as: a room with a bed in it is a bedroom whatever it is called, until the bed is gone. */
export const effectiveType = (f: ElementFacts): string => (f.sleeping ? "bedroom" : type(f));

/** For each kind whose debt belongs to an element because of what type it is: does an element of that type owe it? */
export const DUTIES: Partial<Record<ObligationKind, (f: ElementFacts) => boolean>> = {
  // rooms
  "room.egress": (f) => effectiveType(f) === "bedroom",
  "room.way-in": (f) => OCCUPIED_ROOMS.has(effectiveType(f)),
  "room.daylight": (f) => DAYLIGHT_ROOMS.has(effectiveType(f)),
  "room.fresh-air": (f) => FRESH_AIR_FINISHED.has(effectiveType(f)) || FRESH_AIR_BATH.has(type(f)) || FRESH_AIR_PASSAGE.has(type(f)),
  "room.ceiling-target": (f) => ["living", "dining", "kitchen"].includes(effectiveType(f)),
  "room.ceiling-height": (f) => requiredCeilingMm({ roomType: effectiveType(f) } as RoomElement) !== null,
  "electrical.lighting": (f) => HABITABLE_ROOM_TYPES.has(effectiveType(f)),
  "electrical.receptacle-coverage": (f) => HABITABLE_ROOM_TYPES.has(effectiveType(f)),
  "electrical.smoke-alarm": (f) => effectiveType(f) === "bedroom",
  "electrical.kitchen-circuits": (f) => type(f) === "kitchen",
  "plumbing.room-fixtures": (f) => FIXTURE_ROOMS.has(type(f)),
  "hvac.room-supply": (f) => f.conditioned === true,
  "hvac.exhaust": (f) => f.conditioned === true && (type(f) === "bathroom" || type(f) === "powder"),
  "stair.rise": (f) => type(f) === "stair",
  "stair.run": (f) => type(f) === "stair",
  "stair.width": (f) => type(f) === "stair",
  "stair.landing": (f) => type(f) === "stair",
  "stair.headroom": (f) => type(f) === "stair",
  "lift.shaft": (f) => type(f) === "elevator",
  // fixtures
  "plumbing.drain-path": (f) => (fixtureSpec(f)?.dfu ?? 0) > 0,
  "plumbing.vent": (f) => (fixtureSpec(f)?.dfu ?? 0) > 0,
  "plumbing.drain-own-count": (f) => (fixtureSpec(f)?.dfu ?? 0) > 0,
  "plumbing.supply-cold": (f) => !!fixtureSpec(f)?.cold && !["water-service", "sewer-connection"].includes(type(f)),
  "plumbing.supply-hot": (f) => !!fixtureSpec(f)?.hot,
  "plumbing.hot-water-wait": (f) => !!fixtureSpec(f)?.hot,
  "plumbing.fixture-placement": (f) => !WATER_SOURCES.has(type(f)),
  "plumbing.dishwasher": (f) => type(f) === "dishwasher",
  "plumbing.water-heater": (f) => type(f) === "water-heater",
  "plumbing.heater-installation": (f) => type(f) === "water-heater",
  // pipes, wires, openings, walls, equipment
  "plumbing.drain-fall": (f) => type(f) === "drain",
  "plumbing.drain-fall-limit": (f) => type(f) === "drain",
  "plumbing.drain-direction": (f) => type(f) === "drain",
  "plumbing.drain-size": (f) => type(f) === "drain",
  "plumbing.drain-outlet": (f) => type(f) === "drain",
  "plumbing.vent-path": (f) => type(f) === "vent",
  "plumbing.supply-source": (f) => type(f).startsWith("supply"),
  "plumbing.supply-size": (f) => type(f).startsWith("supply"),
  "electrical.gfci": (f) => (RECEPTACLE_TYPES as ReadonlySet<string>).has(type(f)),
  "electrical.switch": (f) => (SWITCH_TYPES as ReadonlySet<string>).has(type(f)),
  "door.size": (f) => type(f) !== "opening",
  "envelope.wall-build-up": (f) => type(f) === "external",
  "hvac.mini-split": (f) => type(f) === "mini-split-indoor",
  // 9.8.8.1.: a stair, a window or an outside door can owe protection against a fall. Whether this one does depends on the wall it is in, which the facts do not hold.
  "stair.guard": (f) => type(f) === "stair" || f.kind === "window" || (f.kind === "door" && type(f) !== "opening"),
};

/** Does an element of this type owe this kind? `undefined` when the table has no rule, so nothing can be said. */
export function owes(kind: ObligationKind, facts: ElementFacts): boolean | undefined {
  return DUTIES[kind]?.(facts);
}

/** Kinds that a wall owes only because it carries load. */
export const CARRYING_KINDS: ReadonlySet<ObligationKind> = new Set<ObligationKind>([
  "structure.footing",
  "structure.load-path",
  "structure.lintel",
  "structure.lintel-size",
  "structure.lintel-bearing",
]);

/**
 * Debts about the house or about a storey, not about an element, and the condition under which they are owed.
 * `key` is what follows the kind in the obligation id. `undefined`: no rule, so a disappearance cannot be explained.
 */
export function houseDutyHolds(kind: ObligationKind, key: string, facts: HouseFacts): boolean | undefined {
  const c = facts.counts;
  if (key.startsWith("level:")) {
    const level = key.slice("level:".length);
    if (!facts.levelIds.includes(level)) return false;
    switch (kind) {
      case "stair.connection":
        return facts.entryLevelIds ? !facts.entryLevelIds.includes(level) : undefined;
      case "room.ceiling-height":
        return (facts.roomsPerLevel[level] ?? 0) === 0;
      // (owed with or without wiring: a house that has none of it is not done with its alarms)
      case "electrical.co-alarm":
        return true;
      case "electrical.smoke-alarm":
        return (facts.sleepingPerLevel[level] ?? 0) > 0;
      case "hvac.level-return":
        return c.hvac > 0;
      default:
        return undefined;
    }
  }
  switch (kind) {
    case "electrical.panel":
      return true;
    case "plumbing.water-service":
    case "plumbing.sewer":
      return c.fixtures > 0;
    case "plumbing.water-heater":
      return c.hotFixtures > 0;
    case "plumbing.supply-pressure":
      return c.fixtures > 0;
    case "structure.member-strength":
    case "structure.member-deflection":
      return c.walls > 0 || c.members > 0;
    case "site.bylaw":
      return c.walls > 0;
    case "electrical.service-demand":
    case "electrical.voltage-drop":
      return c.electrical > 0;
    case "structure.truss-order":
      return c.roofs > 0;
    case "hvac.heating-capacity":
    case "hvac.duct-friction":
      return c.hvac > 0;
    case "plumbing.room-fixtures":
      return c.bedrooms > 0;
    case "house.entry":
    case "house.program":
      return c.rooms > 0 || c.walls > 0;
    case "hvac.plant-capacity":
      return c.rooms > 0 && c.hvac > 0;
    case "site.location":
    case "site.lot":
    case "site.soil":
    case "site.services":
    case "site.setbacks":
    case "envelope.wall-insulation":
    case "envelope.roof-insulation":
    case "envelope.floor-insulation":
    case "envelope.window-u":
    case "envelope.vapour-barrier":
      return c.walls > 0;
    default:
      return undefined;
  }
}
