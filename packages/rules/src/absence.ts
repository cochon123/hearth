import type { Ledger } from "./types";
import { NO_FINDING } from "./make";
import type { ObligationKind } from "./kinds";

/**
 * What stands in the way of measuring each obligation that still rests only on "today's check found nothing".
 * - `engine-exposure`: the answer exists already, in the engine's network analysis or on the building's products, and the generator has not been moved onto it yet. Slice 2 closed the rooms, the fittings and the stairs (they read the building's rooms, placements and stairs); what is left is six plumbing kinds in the rare case their drain or supply network has no entry for a fixture.
 * - `canadian-rule`: the number to measure against is a building-code value for which no Canadian rule record has been written (the clause has not been read yet).
 * - `record-ready`: a verified Canadian rule record is written; the measurement waits for the engine to hand out what it already knows.
 * - `geometry`: needs the engine's solid-geometry clash test (positions, sizes and swing of real objects); it exists but is not separable from its findings yet.
 */
export type Blocker = "engine-exposure" | "canadian-rule" | "record-ready" | "geometry";

export const BLOCKERS: Partial<Record<ObligationKind, { blocker: Blocker; why: string }>> = {
  "clearance.service-run": { blocker: "geometry", why: "a pipe, duct or cable leaving the house or crossing an opening: the engine's route test is inside its findings" },
  "clearance.service-structure": { blocker: "geometry", why: "clear distance between a service run and a beam or post: the engine's clash test is inside its findings" },
  "clearance.solid": { blocker: "geometry", why: "overlap of two solid objects: the engine's clash test is inside its findings" },
  "clearance.door": { blocker: "geometry", why: "furniture or fixtures in a door's swing: the engine's swing test is inside its findings" },
  "plumbing.fixture-placement": { blocker: "geometry", why: "fixture in the right kind of room, on a wall, clear of others: those tests are today's findings, not a measurement of their own" },
  "room.daylight": { blocker: "canadian-rule", why: "the 8% glass-to-floor figure is the engine's own target; this edition has no such percentage for a room in a dwelling, so a row still here was not given that ratio" },
    "room.egress": { blocker: "record-ready", why: "record nbc-ae-2023/9.9.10.1 is measured from the windows and exterior doors that belong to the bedroom; a row still here has no opening the measurement could read" },
  "envelope.wall-build-up": { blocker: "canadian-rule", why: "wall thickness against the build-up the climate asks for: the build-ups come from a Canadian-climate record" },
  "envelope.vapour-barrier": { blocker: "canadian-rule", why: "where a vapour barrier is needed depends on the climate and assembly rules in NBC Part 9" },
  "hvac.exhaust": { blocker: "canadian-rule", why: "9.32.3.7.(4) is measured from the fan in the room; a row still here was not given that fan" },
  "hvac.zone-control": { blocker: "canadian-rule", why: "thermostat per zone: a Canadian energy-code rule" },
  "hvac.level-return": { blocker: "canadian-rule", why: "return air per floor: NBC Part 9 ventilation and heating rules" },
  "plumbing.room-fixtures": { blocker: "canadian-rule", why: "which fixtures a kitchen or bathroom must have: National Plumbing Code" },
  "plumbing.heater-installation": { blocker: "canadian-rule", why: "flue, combustion air, relief: CSA and plumbing-code rules" },
  "plumbing.water-heater": { blocker: "canadian-rule", why: "a heater with a cold feed: National Plumbing Code" },
  "plumbing.stack-base": { blocker: "canadian-rule", why: "stack to the building drain: National Plumbing Code" },
  "plumbing.stack-continuity": { blocker: "canadian-rule", why: "stack through every floor served: National Plumbing Code" },
  "plumbing.stack-placement": { blocker: "canadian-rule", why: "where a stack may stand: engine's own rule of thumb, to be replaced by a code rule" },
  "plumbing.stack-roof": { blocker: "canadian-rule", why: "stack through the roof: National Plumbing Code" },
  "plumbing.drain-own-count": { blocker: "engine-exposure", why: "(rare case) a trap the shape's drain network does not list; measured everywhere else. The building's `plumbing` product holds the network (traps, drains, vents, feeds): this goes when the plumbing generator moves onto it" },
  "plumbing.drain-path": { blocker: "engine-exposure", why: "(rare case) a fixture with no entry in the shape's drain network; measured everywhere else. The building's `plumbing` product holds the network: this goes when the plumbing generator moves onto it" },
  "plumbing.hot-water-wait": { blocker: "engine-exposure", why: "(rare case) a hot tap with no sourced line in the shape's supply network; measured everywhere else. The building's `plumbing` product holds the feeds: this goes when the plumbing generator moves onto it" },
  "plumbing.vent": { blocker: "engine-exposure", why: "(rare case) a trap the shape's drain network does not know; measured everywhere else. The building's `plumbing` product holds the trap and vent facts: this goes when the plumbing generator moves onto it" },
  "plumbing.supply-cold": { blocker: "engine-exposure", why: "(rare case) a fixture the shape's supply network does not list; measured everywhere else. The building's `plumbing` product holds the feeds: this goes when the plumbing generator moves onto it" },
  "plumbing.supply-hot": { blocker: "engine-exposure", why: "(rare case) a fixture the shape's supply network does not list; measured everywhere else. The building's `plumbing` product holds the feeds: this goes when the plumbing generator moves onto it" },
  "stair.headroom": { blocker: "record-ready", why: "record nbc-ae-2023/9.8.2.2 is measured along the nosing line to the floor above; a row still here was not given that clearance" },
  "house.entry": { blocker: "canadian-rule", why: "an entry door of a given width: NBC Part 9" },
  "house.program": { blocker: "canadian-rule", why: "the rooms a dwelling must have: NBC Part 9" },
  "electrical.receptacle-coverage": { blocker: "canadian-rule", why: "kitchen counters and open courtyards: the engine's spacing test skips them" },
};

export interface AbsenceRow {
  kind: ObligationKind;
  count: number;
  blocker: Blocker | "unclassified";
  why: string;
}

/** The obligations in this ledger that still rest only on "the engine's check found nothing", counted by kind, largest first. */
export function absenceOnly(ledger: Ledger): AbsenceRow[] {
  const count = new Map<ObligationKind, number>();
  for (const o of ledger.obligations) if (o.trusts.includes(NO_FINDING)) count.set(o.kind, (count.get(o.kind) ?? 0) + 1);
  return [...count]
    .map(([kind, n]) => ({ kind, count: n, blocker: BLOCKERS[kind]?.blocker ?? ("unclassified" as const), why: BLOCKERS[kind]?.why ?? "not yet looked at" }))
    .sort((a, b) => b.count - a.count || (a.kind < b.kind ? -1 : 1));
}
