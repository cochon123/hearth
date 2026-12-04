import { createReduce } from "@/core/commands/reducer";
import type { HouseElement } from "@/core/model/elements";
import type { HouseModel } from "@/core/model/types";
import { mergeCommandHandlers } from "@/core/registry";
import { ANALYSIS_SYSTEMS } from "./analysis-registry";

/**
 * A piece named the way a person would ("a door on that wall, 900 wide") finished the way the catalogue finishes it.
 *
 * The catalogue's own "add" actions already know what every field is when it is not given: a door swings left, a
 * toilet's demand comes from the kind of toilet, a beam is deep enough for its span. That knowledge lives in each
 * system's command handler and nowhere else, so this asks the handler: it hands the piece to the same handler the
 * catalogue uses and reads back what the handler made. Nothing about a default is written down a second time.
 */

/** The add action that makes each kind of piece. Only actions that make one piece and nothing else are listed. */
export const ADD_COMMAND_BY_KIND: Readonly<Record<string, string>> = {
  wall: "architecture.addWall",
  door: "architecture.addDoor",
  window: "architecture.addWindow",
  room: "architecture.addRoom",
  roof: "architecture.addRoof",
  beam: "structure.addBeam",
  post: "structure.addPost",
  "furnishings.object": "furnishings.addObject",
  "plumbing.fixture": "plumbing.addFixture",
  "plumbing.run": "plumbing.addRun",
  "electrical.panel": "electrical.addPanel",
  "electrical.device": "electrical.addDevice",
  "electrical.circuit": "electrical.addCircuit",
  "electrical.wire-run": "electrical.addWireRun",
  "hvac.equipment": "hvac.addEquipment",
  "hvac.register": "hvac.addRegister",
  "hvac.duct": "hvac.addDuct",
  "hvac.thermostat": "hvac.addThermostat",
  "hvac.zone": "hvac.addZone",
};

/**
 * Demand values the catalogue owns: they follow from what the piece is (the kind of fixture, the kind of device), so a
 * value typed in by hand is never the one the house keeps.
 */
export const CATALOGUE_OWNED_FIELDS: Readonly<Record<string, readonly string[]>> = {
  "plumbing.fixture": ["dfu", "sfu"],
  "electrical.device": ["wattsOrVa"],
  "hvac.equipment": ["cfm"],
};

/**
 * Fields the catalogue sets from what a piece is, but that a person may still choose: they follow the kind until they
 * are changed by hand. `by` is the field that says what the piece is.
 */
export const KIND_DRIVEN_FIELDS: Readonly<Record<string, { by: string; fields: readonly string[] }>> = {
  "plumbing.fixture": { by: "fixtureType", fields: ["heightMm", "elevationMm", "hot", "cold"] },
  "electrical.device": { by: "deviceType", fields: ["mountHeightMm"] },
};

export interface FilledField {
  field: string;
  value: unknown;
}

export interface ReplacedField {
  field: string;
  typed: unknown;
  value: unknown;
}

export type Completion =
  /** This kind of piece has no single add action, or the action would not make it from what was given: nothing is filled in. */
  | { status: "not-handled" }
  /** The action refused in plain words. */
  | { status: "failed"; message: string }
  | {
      status: "done";
      element: HouseElement;
      filled: FilledField[];
      replaced: ReplacedField[];
      /** Fields that were still the old kind's usual value when the piece changed kind, and now are the new kind's. */
      refreshed: ReplacedField[];
    };

const reduce = createReduce(mergeCommandHandlers(ANALYSIS_SYSTEMS));

function same(a: unknown, b: unknown): boolean {
  return a === b || JSON.stringify(a) === JSON.stringify(b);
}

/**
 * Finish `draft`, a piece of `model` (already in it), the way the catalogue would have made it.
 *
 * - A piece that is new fills every field it does not name from the catalogue. What it names is kept, except the
 *   demand values the catalogue owns.
 * - A piece that already was in the house (`previous`) fills nothing: a field taken away stays taken away. Only the
 *   catalogue's own demand values are put right, so changing what a fixture is changes what it demands.
 */
export function completeElement(model: HouseModel, draft: HouseElement, previous?: HouseElement): Completion {
  const type = ADD_COMMAND_BY_KIND[draft.kind];
  if (!type) return { status: "not-handled" };
  const { [draft.id]: _self, ...others } = model.elements;
  void _self;
  const driven = KIND_DRIVEN_FIELDS[draft.kind];
  // What the catalogue would make of a piece, given what it is. The handler is never shown a value the catalogue owns
  // (some handlers keep whatever they are given), nor, when asked for the usual values of a kind, one that follows the kind.
  const makeFrom = (piece: HouseElement, withoutDriven: boolean): HouseElement | undefined | "failed" | Error => {
    const payload: Record<string, unknown> = { ...(piece as unknown as Record<string, unknown>) };
    for (const field of CATALOGUE_OWNED_FIELDS[piece.kind] ?? []) delete payload[field];
    if (withoutDriven) for (const field of driven?.fields ?? []) delete payload[field];
    try {
      return reduce({ ...model, elements: others }, { type, payload } as never).elements[piece.id];
    } catch (error) {
      return error instanceof Error ? error : "failed";
    }
  };
  const first = makeFrom(draft, false);
  if (first instanceof Error || first === "failed") {
    // The catalogue's own sentences (a roof with no outline to fit) are for the person; anything else is a crash, not advice.
    if (first instanceof Error && first.constructor === Error) return { status: "failed", message: first.message };
    return { status: "not-handled" };
  }
  const made = first;
  if (!made) return { status: "not-handled" };

  const typed = draft as unknown as Record<string, unknown>;
  const result: Record<string, unknown> = { ...typed };
  const filled: FilledField[] = [];
  const replaced: ReplacedField[] = [];
  const refreshed: ReplacedField[] = [];
  const madeFields = made as unknown as Record<string, unknown>;
  if (!previous) {
    for (const [field, value] of Object.entries(madeFields)) {
      if (value === undefined || typed[field] !== undefined) continue;
      result[field] = value;
      filled.push({ field, value });
    }
  }
  for (const field of CATALOGUE_OWNED_FIELDS[draft.kind] ?? []) {
    const value = madeFields[field];
    if (value === undefined || same(typed[field], value)) continue;
    result[field] = value;
    if (typed[field] !== undefined) replaced.push({ field, typed: typed[field], value });
    else if (previous) filled.push({ field, value });
  }
  // A fixture or device that became another kind takes the new kind's usual values, wherever it still had the old kind's.
  const before = previous as unknown as Record<string, unknown> | undefined;
  if (driven && before && !same(before[driven.by], typed[driven.by])) {
    const usualBefore = makeFrom(previous!, true);
    const usualNow = makeFrom(draft, true);
    if (usualBefore && usualNow && typeof usualBefore === "object" && typeof usualNow === "object" && !(usualBefore instanceof Error) && !(usualNow instanceof Error)) {
      const was = usualBefore as unknown as Record<string, unknown>;
      const now = usualNow as unknown as Record<string, unknown>;
      for (const field of driven.fields) {
        if (now[field] === undefined || !same(typed[field], was[field]) || same(typed[field], now[field])) continue;
        result[field] = now[field];
        refreshed.push({ field, typed: typed[field], value: now[field] });
      }
    }
  }
  return { status: "done", element: result as unknown as HouseElement, filled, replaced, refreshed };
}
