import type { HouseModel } from "@hearth/engine/src/core/model/types";
import { STAIR_MIN_GOING_MM, STAIR_MIN_LANDING_MM, STAIR_MIN_WIDTH_MM, SWITCHBACK_MIN_ARRIVAL_MM, SWITCHBACK_MIN_FOOT_MM } from "@hearth/engine/src/core/geometry/stairs";
import { connectionOf } from "./stair-connection";
import { stairPlanForRoom } from "@hearth/engine/src/core/model/queries";
import type { RoomElement } from "@hearth/engine/src/core/model/elements";
import type { Issue } from "@hearth/engine/src/core/validation/types";
import { minDrainSlopePercent } from "@hearth/engine/src/systems/plumbing/catalog";
import { isPlumbingRun } from "@hearth/engine/src/systems/plumbing/elements";
import type { ObligationKind } from "./kinds";

/**
 * Every finding today's checks can raise, and the obligation it really tests.
 *
 * - `kinds`: the first is the one the finding belongs to; later ones are obligations the
 *   same finding may also explain, and only fail if the ledger finds them failing itself.
 * - `match`: how a finding finds its obligation.
 *     `primary`  the obligation's first element is one of the finding's elements (the usual way);
 *     `level`    same storey (for findings about a whole storey);
 *     `house`    any obligation of that kind (for findings about the whole house).
 * - `advice`: design advice, not a debt. Listed in the ledger, never counted as proof.
 * - `outside`: a review record, not an obligation (D5: ready means technically ready, not stamped).
 * - A code that is absent from this table, or mapped to `kinds: []`, is reported as unowned.
 */
export type MatchRule = "primary" | "level" | "house";

export interface CheckEntry {
  kinds: readonly ObligationKind[];
  match?: MatchRule;
  /** What the finding was about, in a few words: for the table in the report. */
  tests: string;
  /** Picks, from the house, the kinds this particular finding is about, when `kinds` holds more than one bound. */
  route?: (issue: Issue, model: HouseModel, back: (id: string) => string) => readonly ObligationKind[];
}

/**
 * One finding covers a storey whose ceiling is under 2.3 m. Only below 2.1 m (an error) does it break the Alberta table; between the two it
 * breaks Hearth's own higher target for living space, which is not the Alberta clause.
 */
const routeCeiling = (issue: Issue): readonly ObligationKind[] => (issue.severity === "error" ? ["room.ceiling-height", "room.ceiling-target"] : ["room.ceiling-target"]);

/**
 * "A stair cannot fit its climb" is about whichever of the stair's numbers breaks the Code: a flight under 860 mm, a going under 255 mm, a landing
 * too short. It belongs to the debts that really fail, in that order; if none does (the planner said it does not fit for another reason), the landing's.
 */
const routeStairFit = (issue: Issue, model: HouseModel, back: (id: string) => string): readonly ObligationKind[] => {
  // (the finding says the building's ids; the shape is read by its own: `back` moves the one to the other)
  const room = model.elements[back(issue.elementIds[0] ?? "")];
  const plan = room && room.kind === "room" ? stairPlanForRoom(model, room as RoomElement) : null;
  if (!plan) return ["stair.landing", "stair.rise", "stair.run", "stair.width"];
  const kinds: ObligationKind[] = [];
  // The Code asks one stair between two floors to be 860 mm wide, not every stair: a narrow stair is a width failure only when no stair beside it passes.
  if (plan.flightWidthMm < STAIR_MIN_WIDTH_MM && (connectionOf(model, room!.id)?.widestMm ?? 0) < STAIR_MIN_WIDTH_MM) kinds.push("stair.width");
  if (plan.goingMm < STAIR_MIN_GOING_MM - 1e-6) kinds.push("stair.run");
  const top = plan.kind === "straight" ? plan.runLenMm - plan.arrivalMm : plan.arrivalMm;
  if (plan.footMm < (plan.kind === "straight" ? STAIR_MIN_LANDING_MM : SWITCHBACK_MIN_FOOT_MM) - 1 || top < (plan.kind === "straight" ? STAIR_MIN_LANDING_MM : SWITCHBACK_MIN_ARRIVAL_MM) - 1) kinds.push("stair.landing");
  return kinds.length > 0 ? kinds : ["stair.landing"];
};

/** A finding that says a drain falls too little or too much belongs to the bound it actually breaks. */
const routeSlopeRange = (issue: Issue, model: HouseModel, back: (id: string) => string): readonly ObligationKind[] => {
  const run = model.elements[back(issue.elementIds[0] ?? "")];
  if (!run || !isPlumbingRun(run) || run.slopePercent == null) return ["plumbing.drain-fall", "plumbing.drain-fall-limit"];
  return run.slopePercent < minDrainSlopePercent(run.diameterMm) ? ["plumbing.drain-fall"] : ["plumbing.drain-fall-limit"];
};

const entry = (tests: string, kinds: readonly ObligationKind[], match: MatchRule = "primary"): CheckEntry => ({ kinds, match, tests });

export const CHECK_MAP: Readonly<Record<string, CheckEntry>> = {
  // ---- Architecture: walls, openings, rooms -------------------------------------------------
  "arch.wall.short": entry("wall shorter than 50 mm", ["wall.fit"]),
  "arch.wall.openings": entry("wall more than 75% openings", ["wall.fit"]),
  "arch.host.missing": entry("opening on a wall that does not exist", ["opening.fit"]),
  "arch.opening.wider": entry("opening wider than its wall", ["opening.fit"]),
  "arch.opening.outside": entry("opening past the end of its wall", ["opening.fit"]),
  "arch.door.overlap": entry("two doors overlap", ["opening.fit"]),
  "arch.window.overlap": entry("two windows overlap", ["opening.fit"]),
  "arch.opening.overlap": entry("a door and a window overlap", ["opening.fit"]),
  "arch.window.corner": entry("window within 300 mm of a corner", ["opening.fit"]),
  "arch.room.overlap": entry("two rooms overlap in plan", ["room.overlap"]),
  "arch.norms.room.small": entry("room smaller than the dataset norm", ["room.size"]),
  "arch.norms.room.narrow": entry("room narrower than the dataset norm", ["room.size"]),
  "arch.norms.room.elongated": entry("room too long for its width", ["room.size"]),
  "arch.norms.kitchen.missing": entry("no kitchen in the house", ["house.program"], "house"),
  "arch.norms.bath.missing": entry("no bathroom in the house", ["house.program"], "house"),

  // ---- Architecture: life safety and ways in ------------------------------------------------
  "arch.life.entry.missing": entry("no entry door wide enough", ["house.entry"], "house"),
  "arch.life.door.height": entry("door lower than 1900 mm", ["door.size"]),
  "arch.life.door.narrow": entry("bedroom door narrower than 760 mm", ["door.size"]),
  "arch.life.egress": entry("bedroom with no rescue opening", ["room.egress"]),
  "arch.life.daylight": entry("window glass under 8% of the floor", ["room.daylight"]),
  "arch.life.ceiling.low": { ...entry("ceiling lower than the design target asks (or than the Alberta table's 2.1 m)", ["room.ceiling-height", "room.ceiling-target"], "level"), route: routeCeiling },
  "arch.circulation.unreachable": entry("room with no way in", ["room.way-in"]),
  "arch.circulation.bedroom.door": entry("bedroom without a door", ["room.way-in"]),
  "arch.circulation.shut.open": entry("bedroom, bathroom or powder room open to the room beside it", ["room.way-in"]),
  "arch.circulation.stair.door": entry("stair with no door onto a floor it serves", ["stair.connection"]),
  "arch.circulation.level.stair": entry("storey with no stair", ["stair.connection"], "level"),
  "arch.circulation.second.stair": entry("tall storey with one stair", ["stair.connection"], "level"),
  "arch.stair.fit": { ...entry("stair steps or landings do not fit the room", ["stair.landing", "stair.rise", "stair.run", "stair.width"]), route: routeStairFit },
  "arch.lift.missing": entry("tall house with no lift", ["lift.shaft"], "house"),
  "arch.lift.unstacked": entry("lift does not sit over the one below", ["lift.shaft"], "level"),
  "arch.envelope.uncovered": entry("floor with no roof or floor above it", ["roof.coverage"]),

  // ---- Architecture: things that must not overlap -------------------------------------------
  "arch.spatial.solid-clash": entry("two solid objects overlap", ["clearance.solid"]),
  "arch.spatial.post-clash": entry("an object overlaps a post", ["clearance.solid"]),
  "arch.spatial.wall-penetration": entry("an object extends into a wall", ["clearance.solid"]),
  "arch.spatial.wall-penetration-fixed": entry("a fixed object crosses a wall", ["clearance.solid"]),
  "arch.spatial.panel-clearance": entry("working space in front of the panel is blocked", ["clearance.solid"]),
  "arch.spatial.door-swing": entry("furniture in a door's swing", ["clearance.door"]),
  "arch.spatial.door-swing-fixed": entry("a fixed object in a door's swing", ["clearance.door"]),
  "arch.spatial.door-swing-door-swing": entry("two doors swing into each other", ["clearance.door"]),
  "arch.spatial.door-passage": entry("something stands in a doorway", ["clearance.door"]),
  "arch.spatial.door-landing": entry("no clear floor in front of a door", ["clearance.door"]),
  "arch.spatial.stair-headroom": entry("a beam in a stair's headroom", ["stair.headroom"]),
  "arch.spatial.mep-structure": entry("a pipe or duct passes through a beam or post", ["clearance.service-structure"]),
  "arch.spatial.mep-clearance": entry("a pipe and a duct closer than 25 mm", ["clearance.service-structure"]),

  // ---- Architecture: shell and site ---------------------------------------------------------
  "arch.envelope.wall.u": entry("wall lets through more heat than the climate target", ["envelope.wall-insulation"], "house"),
  "arch.envelope.roof.u": entry("roof lets through more heat than the climate target", ["envelope.roof-insulation"], "house"),
  "arch.envelope.floor.u": entry("floor lets through more heat than the climate target", ["envelope.floor-insulation"], "house"),
  "arch.envelope.window.u": entry("windows let through more heat than the climate target", ["envelope.window-u"], "house"),
  "arch.envelope.vapour": entry("no vapour barrier in the build-up", ["envelope.vapour-barrier"], "house"),
  "arch.envelope.wall.thin": entry("drawn wall thinner than its build-up", ["envelope.wall-build-up"]),
  "arch.site.outside": entry("house outside the lot", ["site.setbacks"], "house"),
  "arch.site.setback": entry("house inside a setback", ["site.setbacks"], "house"),
  "arch.site.soil.fill": entry("ground described as fill", ["site.soil"], "house"),

  // ---- Structure ----------------------------------------------------------------------------
  "struct.wall.zero": entry("bearing wall with no length", ["wall.fit"]),
  "struct.loadpath.wall": entry("bearing wall with no support below", ["structure.load-path"]),
  "struct.loadpath.post": entry("post with no support below", ["structure.load-path"]),
  "struct.floor.span": entry("floor joists span too far", ["structure.floor-span"]),
  "struct.roof.support": {
    ...entry("roof spans too far, or an edge floats", ["structure.roof-span", "structure.roof-edge-support"]),
    route: (issue) => issue.id.startsWith("struct.roof.support.edge.") ? ["structure.roof-edge-support"] : ["structure.roof-span"],
  },
  "struct.stair.opening": entry("stairwell edge with nothing under it", ["structure.stair-opening-support"]),
  "struct.lateral.bracing": entry("outside wall line too open to brace", ["structure.lateral-bracing"]),
  "struct.beam.support": entry("beam end with no support", ["structure.beam-support"]),
  "struct.beam.span": entry("beam between supports longer than allowed", ["structure.beam-span"]),
  "struct.beam.size": entry("beam smaller than its span asks", ["structure.beam-size"]),
  "struct.post.size": entry("post smaller than its load and height ask", ["structure.post-size"]),
  "struct.post.height": entry("post height differs from its storey", ["structure.post-height"]),
  "struct.wall.opening": entry("wide opening in a bearing wall with no header specified", ["structure.lintel"]),
  "struct.wall.lintel": entry("header too shallow, too short a bearing, or above the wall", ["structure.lintel-size", "structure.lintel-bearing"]),

  // ---- Plumbing: drains and vents -----------------------------------------------------------
  "plumbing.fixture.nodrain": entry("fixture with no drain reaching a stack", ["plumbing.drain-path"]),
  "plumbing.fixture.drain.duplicate": entry("fixture with two drains", ["plumbing.drain-own-count"]),
  "plumbing.fixture.unvented": entry("trap with no vent in reach", ["plumbing.vent"]),
  "plumbing.vent.orphan": entry("vent pipe that goes nowhere", ["plumbing.vent-path"]),
  "plumbing.run.slope.missing": entry("drain with no slope given", ["plumbing.drain-fall", "plumbing.drain-fall-limit"]),
  "plumbing.run.slope.range": { ...entry("drain falling too little or too much", ["plumbing.drain-fall", "plumbing.drain-fall-limit"]), route: routeSlopeRange },
  "plumbing.drain.backwards": entry("drain drawn against its flow", ["plumbing.drain-direction"]),
  "plumbing.drain.orphan": entry("drain that serves nothing", ["plumbing.drain-outlet"]),
  "plumbing.drain.deadend": entry("drain that empties into nothing", ["plumbing.drain-outlet"]),
  "plumbing.drain.fall": entry("drain cannot fall inside the floor", ["plumbing.drain-fall"]),
  "plumbing.run.dia.toilet": entry("drain with a toilet narrower than 75 mm", ["plumbing.drain-size"]),
  "plumbing.run.dia.dfu": entry("drain smaller than its fixture units ask", ["plumbing.drain-size"]),
  "plumbing.run.dia.min": entry("drain narrower than 38 mm", ["plumbing.drain-size"]),
  "plumbing.run.short": entry("drain shorter than 20 mm", ["plumbing.drain-size"]),
  "plumbing.fixture.dishwasher.sink": entry("dishwasher with no sink to drain into", ["plumbing.dishwasher"]),
  "plumbing.fixture.dishwasher.direct": entry("dishwasher with its own drain", ["plumbing.dishwasher"]),

  // ---- Plumbing: stacks ---------------------------------------------------------------------
  "plumbing.stack.continue": entry("stack that stops before a floor it serves", ["plumbing.stack-continuity"]),
  "plumbing.stack.base": entry("stack that never reaches the building drain", ["plumbing.stack-base"]),
  "plumbing.stack.sewer": entry("stack with no run to the sewer", ["plumbing.stack-base"]),
  "plumbing.stack.roof": entry("stack that stops under a floor", ["plumbing.stack-roof"]),
  "plumbing.stack.size": entry("stack smaller than its fixture units ask", ["plumbing.stack-size"]),
  "plumbing.stack.place.outside": entry("stack outside the house", ["plumbing.stack-placement"]),
  "plumbing.stack.place.opening": entry("stack in a stairwell, a door or a window", ["plumbing.stack-placement"]),
  "plumbing.stack.place.exposed": entry("stack standing out in a room", ["plumbing.stack-placement"]),

  // ---- Plumbing: water ----------------------------------------------------------------------
  "plumbing.service.missing": entry("no water service", ["plumbing.water-service"], "house"),
  "plumbing.service.wall": entry("water service not on an outside wall", ["plumbing.water-service"]),
  "plumbing.sewer.missing": entry("no sewer connection", ["plumbing.sewer"], "house"),
  "plumbing.sewer.level": entry("sewer connection above the lowest floor", ["plumbing.sewer"]),
  "plumbing.sewer.wall": entry("sewer connection not on an outside wall", ["plumbing.sewer"]),
  "plumbing.plant.noheater": entry("hot-water fixtures and no water heater", ["plumbing.water-heater"], "house"),
  "plumbing.heater.feed": entry("water heater with no cold feed", ["plumbing.water-heater"]),
  "plumbing.heater.place": entry("water heater in a stair", ["plumbing.heater-installation"]),
  "plumbing.heater.sealed": entry("gas heater in a sleeping or wet room", ["plumbing.heater-installation"]),
  "plumbing.heater.flue": entry("gas heater with no way to vent", ["plumbing.heater-installation"]),
  "plumbing.heater.air": entry("heater with too little air", ["plumbing.heater-installation"]),
  "plumbing.heater.relief": entry("heater relief valve with nowhere to drain", ["plumbing.heater-installation"]),
  "plumbing.fixture.nohot": entry("fixture needing hot water with no hot line", ["plumbing.supply-hot"]),
  "plumbing.fixture.nocold": entry("fixture needing cold water with no cold line", ["plumbing.supply-cold"]),
  "plumbing.fixture.hotwait": entry("hot water too far from the heater", ["plumbing.hot-water-wait"]),
  "plumbing.supply.floating": entry("water line fed from nothing", ["plumbing.supply-source"]),
  "plumbing.supply.size": entry("water line smaller than its fixture units ask", ["plumbing.supply-size"]),

  // ---- Plumbing: rooms and fixtures ---------------------------------------------------------
  "plumbing.room.fixture.missing": entry("kitchen or bathroom missing a fixture", ["plumbing.room-fixtures"]),
  "plumbing.dwelling.bathroom.missing": entry("bedrooms and no complete bathroom", ["plumbing.room-fixtures"], "house"),
  "plumbing.fixture.roomtype": entry("fixture in the wrong kind of room", ["plumbing.fixture-placement"]),
  "plumbing.fixture.nowall": entry("fixture that needs a wall and has none", ["plumbing.fixture-placement"]),
  "plumbing.fixture.hosebib": entry("hose tap not on an outside wall", ["plumbing.fixture-placement"]),
  "plumbing.fixture.outside": entry("fixture outside the house", ["plumbing.fixture-placement"]),
  "plumbing.fixture.overlap": entry("two fixtures overlap", ["plumbing.fixture-placement"]),
  "plumbing.fixture.fit": entry("fixture without room to use it", ["plumbing.fixture-placement"]),
  "plumbing.fixture.crowded": entry("fixtures crowded together", ["plumbing.fixture-placement"]),
  "plumbing.placement.window": entry("bathroom fixture overlaps a window", ["plumbing.fixture-placement"]),
  "plumbing.run.route.outside": entry("pipe leaves the house", ["clearance.service-run"]),
  "plumbing.run.route.opening": entry("pipe passes through a door or window", ["clearance.service-run"]),
  "plumbing.run.freeze": entry("pipe in a place that can freeze", ["clearance.service-run"]),

  // ---- Electrical ---------------------------------------------------------------------------
  "electrical.panel.absent": entry("no electrical panel", ["electrical.panel"], "house"),
  "electrical.panel.spaces": entry("more circuits than panel spaces", ["electrical.panel"]),
  "electrical.circuit.overload": entry("circuit load above 80% of its breaker", ["electrical.circuit-load"]),
  "electrical.circuit.gauge": entry("wire too thin for its breaker", ["electrical.circuit-wire"]),
  "electrical.wire.gauge": entry("cable too thin for its breaker", ["electrical.circuit-wire"]),
  "electrical.circuit.panel": entry("circuit with no panel", ["electrical.circuit-connected", "electrical.circuit-protection"]),
  "electrical.wire.disconnected": entry("cable with no route back to the panel", ["electrical.circuit-connected"]),
  "electrical.wire.circuit": entry("cable on no valid circuit", ["electrical.circuit-connected"]),
  "electrical.wire.endpoint": entry("cable to a fitting that is gone", ["electrical.circuit-connected"]),
  "electrical.device.unwired": entry("fitting with no cable back to the panel", ["electrical.circuit-connected"]),
  "electrical.device.uncircuited": entry("fitting on no valid circuit", ["electrical.circuit-connected"]),
  "electrical.fitting.unknown": entry("electrical fitting of a type the catalogue does not know", ["house.element-kept"]),
  "electrical.gfci.missing": entry("receptacle needing GFCI without it", ["electrical.gfci"]),
  "electrical.gfci.wet": entry("receptacle near water without GFCI", ["electrical.gfci"]),
  "electrical.receptacle.spacing": entry("wall more than 1.8 m from a receptacle", ["electrical.receptacle-coverage"]),
  "electrical.room.nolight": entry("room with no lighting outlet", ["electrical.lighting"]),
  "electrical.smoke.bedroom": entry("bedroom with no smoke alarm", ["electrical.smoke-alarm"]),
  "electrical.co.level": entry("storey with no carbon monoxide alarm", ["electrical.co-alarm"], "level"),
  "electrical.kitchen.sa": entry("kitchen with fewer than two appliance circuits", ["electrical.kitchen-circuits"]),
  "electrical.switch.unconnected": entry("switch with no light", ["electrical.switch"]),
  "electrical.switch.target": entry("switch pointing at a light that is gone", ["electrical.switch"]),
  "electrical.switch.circuit": entry("switch and light on different circuits", ["electrical.switch"]),
  "electrical.device.room": entry("fitting assigned to a room that is gone", ["electrical.fitting-room"]),
  "electrical.device.room-position": entry("fitting outside its room", ["electrical.fitting-room"]),
  "electrical.device.room-face": entry("fitting facing away from its room", ["electrical.fitting-room"]),
  "electrical.placement.wall": entry("fitting with no solid wall behind it", ["placement.fitting"]),
  "electrical.placement.ceiling": entry("fitting with no ceiling above it", ["placement.fitting"]),
  "electrical.wire.route.outside": entry("cable leaves the house", ["clearance.service-run"]),
  "electrical.wire.route.opening": entry("cable passes through a door or window", ["clearance.service-run"]),

  // ---- Heating and air ----------------------------------------------------------------------
  "hvac.room.no-supply": entry("conditioned room with no supply register", ["hvac.room-supply"]),
  "hvac.register.room.dangling": entry("register assigned to a room that is gone", ["hvac.register-room"]),
  "hvac.register.room.mismatch": entry("register sitting in another room", ["hvac.register-room"]),
  "hvac.level.no-return": entry("storey with no return register", ["hvac.level-return"], "level"),
  "hvac.duct.undersized": entry("duct smaller than the air it carries", ["hvac.duct-size"]),
  "hvac.duct.flex-long": entry("flexible branch too long", ["hvac.duct-length"]),
  "hvac.duct.unfed": entry("duct meets an air handler on another floor", ["hvac.duct-path"]),
  "hvac.equipment.undersized": entry("plant smaller than the house cooling load", ["hvac.plant-capacity"], "house"),
  "hvac.equipment.oversized": entry("plant more than 125% of the house load", ["hvac.plant-capacity"], "house"),
  "hvac.zone.no-stat": entry("zone with no thermostat", ["hvac.zone-control"]),
  "hvac.bath.no-fan": entry("bathroom with no exhaust fan", ["hvac.exhaust"]),
  "hvac.minisplit.no-outdoor": entry("mini-split head with no outdoor unit", ["hvac.mini-split"], "house"),
  "hvac.duct.route.outside": entry("duct leaves the house", ["clearance.service-run"]),
  "hvac.duct.route.opening": entry("duct passes through a door or window", ["clearance.service-run"]),
  "hvac.duct.freeze": entry("duct in a place that can freeze", ["clearance.service-run"]),
  "hvac.duct.envelope": entry("duct in the outside wall build-up", ["clearance.service-run"]),
  "hvac.duct.unheated": entry("duct through unheated space", ["clearance.service-run"]),
  "hvac.duct.bulkhead": entry("duct that needs a dropped ceiling", ["clearance.service-run"]),
  "hvac.placement.wall": entry("register or thermostat with no solid wall behind it", ["placement.fitting"]),
  "hvac.placement.ceiling": entry("register with no ceiling above it", ["placement.fitting"]),
  "hvac.placement.register-spacing": entry("air outlets crowded together", ["placement.fitting"]),
  "hvac.placement.register-blocked": entry("furniture over an air outlet", ["placement.fitting"]),

  // ---- Furnishings and finishes -------------------------------------------------------------
  "furnishings.unknown": entry("furnishing not in the catalogue", ["furnishing.fit"]),
  "furnishings.outside-room": entry("furnishing outside every room", ["furnishing.fit"]),
  "furnishings.appliance.outside-kitchen": entry("kitchen appliance outside the kitchen", ["furnishing.fit"]),
  "furnishings.appliance.far": entry("appliance far from its hook-up", ["furnishing.fit"]),
  "finishes.floor.not-waterproof": entry("wet-room floor that is not waterproof", ["finish.suitability"]),
  "finishes.floor.slippery": entry("slippery wet-room floor", ["finish.suitability"]),
  "finishes.wall.wet-zone": entry("wall finish unsuited to a wet zone", ["finish.suitability"]),
  "finishes.wall.exterior": entry("wall finish unsuited to the outside", ["finish.suitability"]),
  "finishes.placement": entry("finish with nothing to sit on", ["finish.suitability"]),
};

/**
 * Findings that are design advice, not debts, whatever their text. Most are raised as
 * `info`; those are listed as advice whether or not they are named here.
 */
export const ADVICE_CODES: Readonly<Record<string, string>> = {
  "electrical.room.noswitch": "no switch within 1.5 m of an entry door",
  "hvac.room.low-cfm": "supply air under the room's design flow",
  "hvac.duct.long": "long duct run",
  "hvac.stat.exterior": "thermostat on an outside wall",
  "hvac.stat.near-supply": "thermostat beside a supply register",
  "hvac.kitchen.no-hood": "kitchen with no range hood",
};

/**
 * The reasons `constructionReadiness` gives that are not findings, and where each one went.
 * A review record is kept out of the ledger on purpose: D5 says ready means technically ready,
 * not stamped.
 */
export const READINESS_REASONS: Readonly<Record<string, { to: ObligationKind | "outside" | "meta"; tests: string }>> = {
  sketch: { to: "house.program", tests: "no walls yet, so nothing to build" },
  location: { to: "site.location", tests: "where the house will stand is not set" },
  lot: { to: "site.lot", tests: "no lot" },
  soil: { to: "site.soil", tests: "the ground has not been described" },
  services: { to: "site.services", tests: "water supply and waste disposal not set" },
  drainage: { to: "roof.drainage", tests: "a roof that rain cannot leave" },
  engineering: { to: "outside", tests: "an engineer's check is not recorded (a review record)" },
  approval: { to: "outside", tests: "the building office's approval is not recorded (a review record)" },
  review: { to: "meta", tests: "a summary of warnings: each is its own finding" },
  problems: { to: "meta", tests: "a summary of blocking findings: each is its own finding" },
};
