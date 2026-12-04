import type { Category, NotChecked } from "./types";

/**
 * The closed list of obligation kinds. D5 says a house is ready when it is complete,
 * consistent, correct, buildable and documented; every kind of debt that follows from
 * that is named here. A kind marked `implemented: false` is a promise this package has
 * not kept yet: it shows up in every ledger as "not checked", by name, so a house can
 * never pass by a rule nobody wrote.
 *
 * A kind is `implemented` when the ledger raises an obligation for it. For some of them
 * (`OWNER_QUESTIONS` in `generators/professional.ts`) the obligation is a named question for a person
 * (an electrician, an engineer): it is open, and blocks readiness, until it is answered. Implemented is
 * never "passes": the house still has to prove or answer the obligation.
 */
type KindDefinition = {
  category: Category;
  implemented: boolean;
  /** Only for kinds not implemented. */
  why?: NotChecked["why"];
};

const IMPLEMENTED = (category: Category): KindDefinition => ({ category, implemented: true });
const MISSING = (category: Category, why: NotChecked["why"]): KindDefinition => ({ category, implemented: false, why });

export const KIND_DEFINITIONS = {
  // ---- Structure -----------------------------------------------------------------------------
  "structure.load-path": IMPLEMENTED("complete"),
  "structure.footing": IMPLEMENTED("complete"),
  "structure.floor-span": IMPLEMENTED("correct"),
  "structure.roof-span": IMPLEMENTED("correct"),
  "structure.roof-edge-support": IMPLEMENTED("complete"),
  "structure.stair-opening-support": IMPLEMENTED("complete"),
  "structure.lateral-bracing": IMPLEMENTED("correct"),
  "structure.beam-support": IMPLEMENTED("complete"),
  "structure.beam-span": IMPLEMENTED("correct"),
  "structure.beam-size": IMPLEMENTED("correct"),
  "structure.post-size": IMPLEMENTED("correct"),
  "structure.post-height": IMPLEMENTED("consistent"),
  "structure.lintel": IMPLEMENTED("complete"),
  "structure.lintel-size": IMPLEMENTED("correct"),
  "structure.lintel-bearing": IMPLEMENTED("correct"),
  "structure.member-strength": IMPLEMENTED("correct"),
  "structure.member-deflection": IMPLEMENTED("correct"),
  "structure.beam-bearing": IMPLEMENTED("correct"),
  "structure.joist-bearing": MISSING("correct", "no-model"),
  "structure.truss-order": IMPLEMENTED("complete"),

  // ---- Rooms, openings and stairs -----------------------------------------------------------
  "room.egress": IMPLEMENTED("complete"),
  "room.way-in": IMPLEMENTED("complete"),
  "room.daylight": IMPLEMENTED("complete"),
  "room.ceiling-height": IMPLEMENTED("correct"),
  "room.ceiling-target": IMPLEMENTED("correct"),
  "room.size": IMPLEMENTED("correct"),
  "room.overlap": IMPLEMENTED("consistent"),
  "room.fresh-air": IMPLEMENTED("complete"),
  "house.entry": IMPLEMENTED("complete"),
  "house.program": IMPLEMENTED("complete"),
  "house.element-kept": IMPLEMENTED("complete"),
  "door.size": IMPLEMENTED("correct"),
  "opening.fit": IMPLEMENTED("consistent"),
  "wall.fit": IMPLEMENTED("consistent"),
  "roof.coverage": IMPLEMENTED("complete"),
  "roof.drainage": IMPLEMENTED("complete"),
  "stair.rise": IMPLEMENTED("correct"),
  "stair.run": IMPLEMENTED("correct"),
  "stair.width": IMPLEMENTED("correct"),
  "stair.landing": IMPLEMENTED("correct"),
  "stair.headroom": IMPLEMENTED("correct"),
  "stair.connection": IMPLEMENTED("complete"),
  "stair.guard": IMPLEMENTED("complete"),
  "lift.shaft": IMPLEMENTED("complete"),

  // ---- Shell and site -----------------------------------------------------------------------
  "envelope.wall-insulation": IMPLEMENTED("correct"),
  "envelope.roof-insulation": IMPLEMENTED("correct"),
  "envelope.floor-insulation": IMPLEMENTED("correct"),
  "envelope.window-u": IMPLEMENTED("correct"),
  "envelope.vapour-barrier": IMPLEMENTED("complete"),
  "envelope.wall-build-up": IMPLEMENTED("consistent"),
  "envelope.continuity": MISSING("complete", "no-model"),
  "site.location": IMPLEMENTED("complete"),
  "site.lot": IMPLEMENTED("complete"),
  "site.soil": IMPLEMENTED("complete"),
  "site.services": IMPLEMENTED("complete"),
  "site.setbacks": IMPLEMENTED("correct"),
  "site.bylaw": IMPLEMENTED("correct"),

  // ---- Plumbing -----------------------------------------------------------------------------
  "plumbing.drain-path": IMPLEMENTED("complete"),
  "plumbing.drain-own-count": IMPLEMENTED("consistent"),
  "plumbing.drain-fall": IMPLEMENTED("correct"),
  "plumbing.drain-fall-limit": IMPLEMENTED("correct"),
  "plumbing.drain-direction": IMPLEMENTED("consistent"),
  "plumbing.drain-size": IMPLEMENTED("correct"),
  "plumbing.drain-outlet": IMPLEMENTED("complete"),
  "plumbing.vent": IMPLEMENTED("complete"),
  "plumbing.vent-path": IMPLEMENTED("complete"),
  "plumbing.supply-cold": IMPLEMENTED("complete"),
  "plumbing.supply-hot": IMPLEMENTED("complete"),
  "plumbing.supply-source": IMPLEMENTED("complete"),
  "plumbing.supply-size": IMPLEMENTED("correct"),
  "plumbing.hot-water-wait": IMPLEMENTED("correct"),
  "plumbing.stack-continuity": IMPLEMENTED("complete"),
  "plumbing.stack-base": IMPLEMENTED("complete"),
  "plumbing.stack-roof": IMPLEMENTED("complete"),
  "plumbing.stack-size": IMPLEMENTED("correct"),
  "plumbing.stack-placement": IMPLEMENTED("buildable"),
  "plumbing.water-service": IMPLEMENTED("complete"),
  "plumbing.sewer": IMPLEMENTED("complete"),
  "plumbing.water-heater": IMPLEMENTED("complete"),
  "plumbing.heater-installation": IMPLEMENTED("buildable"),
  "plumbing.room-fixtures": IMPLEMENTED("complete"),
  "plumbing.fixture-placement": IMPLEMENTED("buildable"),
  "plumbing.dishwasher": IMPLEMENTED("complete"),
  "plumbing.supply-pressure": IMPLEMENTED("correct"),

  // ---- Electrical ---------------------------------------------------------------------------
  "electrical.circuit-load": IMPLEMENTED("correct"),
  "electrical.circuit-wire": IMPLEMENTED("correct"),
  "electrical.circuit-protection": IMPLEMENTED("complete"),
  "electrical.circuit-connected": IMPLEMENTED("complete"),
  "electrical.gfci": IMPLEMENTED("complete"),
  "electrical.receptacle-coverage": IMPLEMENTED("complete"),
  "electrical.lighting": IMPLEMENTED("complete"),
  "electrical.smoke-alarm": IMPLEMENTED("complete"),
  "electrical.co-alarm": IMPLEMENTED("complete"),
  "electrical.kitchen-circuits": IMPLEMENTED("complete"),
  "electrical.panel": IMPLEMENTED("complete"),
  "electrical.switch": IMPLEMENTED("consistent"),
  "electrical.fitting-room": IMPLEMENTED("consistent"),
  "electrical.service-demand": IMPLEMENTED("correct"),
  "electrical.voltage-drop": IMPLEMENTED("correct"),

  // ---- Heating and air ----------------------------------------------------------------------
  "hvac.room-supply": IMPLEMENTED("complete"),
  "hvac.level-return": IMPLEMENTED("complete"),
  "hvac.duct-size": IMPLEMENTED("correct"),
  "hvac.duct-length": IMPLEMENTED("buildable"),
  "hvac.duct-path": IMPLEMENTED("complete"),
  "hvac.plant-capacity": IMPLEMENTED("correct"),
  "hvac.zone-control": IMPLEMENTED("complete"),
  "hvac.exhaust": IMPLEMENTED("complete"),
  "hvac.mini-split": IMPLEMENTED("complete"),
  "hvac.register-room": IMPLEMENTED("consistent"),
  "hvac.heating-capacity": IMPLEMENTED("correct"),
  "hvac.duct-friction": IMPLEMENTED("correct"),

  // ---- Nothing passes through anything else -------------------------------------------------
  "clearance.solid": IMPLEMENTED("consistent"),
  "clearance.door": IMPLEMENTED("consistent"),
  "clearance.service-run": IMPLEMENTED("buildable"),
  "clearance.service-structure": IMPLEMENTED("consistent"),
  "placement.fitting": IMPLEMENTED("buildable"),
  "furnishing.fit": IMPLEMENTED("consistent"),
  "finish.suitability": IMPLEMENTED("buildable"),

  // ---- Made of real things ------------------------------------------------------------------
  "buildable.stock-size": MISSING("buildable", "no-model"),
  "buildable.catalogue-item": MISSING("buildable", "no-model"),
  "buildable.install-path": MISSING("buildable", "no-calculation"),

  // ---- One building -------------------------------------------------------------------------
  "consistency.views-agree": MISSING("consistent", "not-written"),

  // ---- The construction set -----------------------------------------------------------------
  "documented.dimensions-close": MISSING("documented", "not-written"),
  "documented.sections": MISSING("documented", "not-written"),
  "documented.assembly-schedule": MISSING("documented", "not-written"),
  "documented.framing-plan": MISSING("documented", "not-written"),
  "documented.beam-lintel-schedule": MISSING("documented", "not-written"),
  "documented.foundation-plan": MISSING("documented", "not-written"),
  "documented.door-window-schedule": MISSING("documented", "not-written"),
  "documented.service-layouts": MISSING("documented", "not-written"),
  "documented.cut-and-material-list": MISSING("documented", "not-written"),
  "documented.no-placeholders": MISSING("documented", "not-written"),
} as const satisfies Record<string, KindDefinition>;

export type ObligationKind = keyof typeof KIND_DEFINITIONS;

export const ALL_KINDS = Object.keys(KIND_DEFINITIONS) as ObligationKind[];

export function categoryOf(kind: ObligationKind): Category {
  return KIND_DEFINITIONS[kind].category;
}

export function isImplemented(kind: ObligationKind): boolean {
  return KIND_DEFINITIONS[kind].implemented;
}

/** Every kind D5 requires that is not checked yet, in list order. */
export function notCheckedKinds(): NotChecked[] {
  const out: NotChecked[] = [];
  for (const kind of ALL_KINDS) {
    const definition: KindDefinition = KIND_DEFINITIONS[kind];
    if (definition.implemented) continue;
    out.push({ kind, category: definition.category, why: definition.why ?? "not-written" });
  }
  return out;
}
