import { pointInPolygon } from "@hearth/engine/src/core/geometry/polygons";
import { polylineLength } from "@hearth/engine/src/core/geometry/points";
import type { HouseModel } from "@hearth/engine/src/core/model/types";
import { isHvacDuct } from "@hearth/engine/src/systems/hvac/elements";
import { FLEX_BRANCH_LIMIT_MM } from "@hearth/engine/src/systems/hvac/catalog";
import { MAX_DRAIN_SLOPE_PERCENT, minSupplyDiameter, specFor } from "@hearth/engine/src/systems/plumbing/catalog";
import { analyzeDrain, analyzeSupply, isTrapFixture, projectOnPolyline, needsSide, ventStatusIn, type DrainNetwork, type FixtureFact, type PlumbingContext, type RunFact, type StackFact, type SupplyNetwork, type VentStatus } from "@hearth/engine/src/systems/plumbing/analysis";
import type { PlumbingFacts, RoomFacts } from "./building-facts";
import { BASIS } from "./basis";
import { NPC_BRANCH_LOAD, NPC_BUILDING_DRAIN, NPC_FIXTURE_LOADS, NPC_HOT_WATER_LENGTH, NPC_MIN_SLOPE, NPC_STACK_LOAD, NPC_TRAP_ARM } from "./records";
import { compare, failed, needsInput, ok, proven, round, type Subject } from "./make";
import type { Basis, Obligation } from "./types";

/**
 * Measurements the engine already makes, put on the ledger instead of "its check found nothing". Each function reads the same
 * data the engine's own check reads and returns a measured value against the required one. None of them carries a number the
 * engine does not already have; where a requirement has no source, its basis says so and the result stays provisional.
 */

type Make = Obligation | null;


const subject = (el: { id: string; levelId: string }, extra: Partial<Subject> = {}): Subject => ({ key: el.id, elementIds: [el.id], levelId: el.levelId, ...extra });

// ---- Plumbing ----

/**
 * The building's pipes as the measures read them: the facts (`PlumbingFacts`, from the compiler's building), the drain and supply networks the engine's algorithms find on them, and how a trap is
 * vented. The demand of a fixture is the catalogue's (the building has no typed number to set aside), the sewer is the house's own word, and every id is the building's.
 */
export interface Plumbing {
  ctx: PlumbingContext;
  drain: DrainNetwork;
  supply: SupplyNetwork;
  publicSewer: boolean;
  vent: (fixtureId: string, trapArmLimit: (diameterMm: number) => number) => VentStatus;
  fixture: (id: string) => FixtureFact | undefined;
}

export function plumbingOf(facts: PlumbingFacts): Plumbing {
  const ctx = facts.context;
  const byId = new Map(ctx.fixtures.map((f) => [f.id, f]));
  return {
    ctx,
    drain: analyzeDrain(ctx),
    supply: analyzeSupply(ctx),
    publicSewer: facts.publicSewer,
    vent: (id, limit) => ventStatusIn(ctx, id, limit),
    fixture: (id) => byId.get(id),
  };
}

/**
 * Does the waste from this trap reach a stack or the sewer, and does it leave by one drain of its own? Two questions, two debts.
 * Neither is a capacity: no sizing table is cited for either.
 */
export function drainPathOf(p: Plumbing, f: FixtureFact): Make {
  if (!isTrapFixture(f)) return null;
  const info = p.drain.fixtures.get(f.id);
  if (!info) return null;
  const s = subject(f);
  const m = { measured: info.reaches ? 1 : 0, required: 1, unit: "yes-no" as const, test: "equals" as const, basis: BASIS.ruleOfThumb };
  return info.reaches
    ? proven("plumbing.drain-path", s, m, ok("drain-reaches-stack"))
    : failed("plumbing.drain-path", s, m, { code: "no-drain-to-stack", params: {} }, { code: "connect-drain", params: {} });
}

/** At most one drain of its own. A trap that joins a shared run has none of its own, which is fine. */
export function drainOwnCountOf(p: Plumbing, f: FixtureFact): Make {
  if (!isTrapFixture(f)) return null;
  const info = p.drain.fixtures.get(f.id);
  if (!info) return null;
  const s = subject(f);
  const m = { measured: info.runIds.length, required: 1, unit: "count" as const, test: "at-most" as const, basis: BASIS.ruleOfThumb };
  return info.runIds.length <= 1
    ? proven("plumbing.drain-own-count", s, m, ok("one-drain-at-most"))
    : failed("plumbing.drain-own-count", s, m, { code: "two-drains", params: {} }, { code: "remove-extra-drain", params: {} });
}

/**
 * Fall of the drain from this trap to where the arm ends, in mm, from the slope each run is drawn with. Each run counts only from where
 * this trap's waste enters it: a trap that joins a long shared run part-way along has only the rest of that run in its arm.
 * `fallMm` is null when it cannot be established: a run with no slope, or entry points that do not add up to the arm the engine measured.
 */
function armFallMm(p: Plumbing, f: FixtureFact, path: readonly string[], armMm: number): { fallMm: number | null; flattestPercent: number | null } {
  const runs = p.drain.runs;
  let fall = 0;
  let developed = 0;
  let flattest = Infinity;
  let along = 0;
  for (let i = 0; i < path.length; i += 1) {
    const r = runs.get(path[i]!);
    if (!r) return { fallMm: null, flattestPercent: null };
    if (i === 0) {
      // A trap with a pipe of its own enters it at its start; one that drops into a run passing under it enters part-way along.
      along = r.source.kind === "fixture" && r.source.id === f.id ? 0 : (projectOnPolyline(f.position, r.points)?.alongMm ?? 0);
    }
    const used = Math.max(0, r.lengthMm - along);
    if (r.run.slopePercent == null) return { fallMm: null, flattestPercent: null };
    fall += (r.run.slopePercent / 100) * used;
    developed += used;
    flattest = Math.min(flattest, r.run.slopePercent);
    along = r.outlet.kind === "run" ? r.outlet.alongMm : 0;
  }
  // The portions must add up to the arm the engine measured, or this is not the arm.
  if (Math.abs(developed - armMm) > 1) return { fallMm: null, flattestPercent: null };
  return { fallMm: fall, flattestPercent: flattest === Infinity ? null : flattest };
}

/** The longest trap arm for a trap, Table 2.5.6.3.: the row of the largest trap not larger than this one. */
function trapArmRow(trapDiameterMm: number) {
  const rows = NPC_TRAP_ARM.value.rows;
  let row = rows[0]!;
  for (const r of rows) if (trapDiameterMm + 0.5 >= r.mm) row = r;
  return row;
}
const npcTrapArmLimit = (trapDiameterMm: number): number => trapArmRow(trapDiameterMm).maxArmMm;

export function ventOf(p: Plumbing, f: FixtureFact): Make {
  if (!isTrapFixture(f)) return null;
  const v = p.vent(f.id, npcTrapArmLimit);
  const info = p.drain.fixtures.get(f.id);
  const s = subject(f);
  if (v.via === "vent") {
    // The engine says a vent pipe serves this trap. It does not say how far from the trap the vent joins, so no distance is claimed:
    // connectivity is all that is known, and the result stays provisional.
    return proven("plumbing.vent", s, { measured: null, required: null, unit: null, test: null, basis: BASIS.ruleOfThumb, trusts: ["vent.distance-unmeasured"] }, ok("own-vent-pipe"));
  }
  const m = { measured: round(v.trapArmMm, 0), required: v.limitMm, unit: "mm" as const, test: "at-most" as const, basis: BASIS.npcTrapArm };
  if (!v.vented) return failed("plumbing.vent", s, m, { code: "trap-unvented", params: {} }, { code: "add-vent-or-shorten-trap-arm", params: { withinMm: v.limitMm } });
  // Table 2.5.6.3. gives a length for an arm at its least slope, and 2.5.6.3.(1)(b) keeps the arm's total fall within its own diameter.
  const { fallMm, flattestPercent } = armFallMm(p, f, info?.path ?? [], v.trapArmMm);
  if (fallMm !== null && fallMm > v.trapDiameterMm + 0.5) {
    return failed("plumbing.vent", s, { measured: round(fallMm, 0), required: v.trapDiameterMm, unit: "mm", test: "at-most", basis: BASIS.npcTrapArm }, { code: "arm-falls-more-than-its-diameter", params: {} }, { code: "flatten-arm-or-add-vent", params: { toMm: v.trapDiameterMm } });
  }
  const leastPercent = 100 / trapArmRow(v.trapDiameterMm).minSlopeRatio;
  const trusts = [
    ...(fallMm === null ? ["vent.arm-fall-unmeasured"] : []),
    ...(flattestPercent !== null && flattestPercent < leastPercent - 0.05 ? ["vent.arm-flatter-than-table-slope"] : []),
  ];
  return proven("plumbing.vent", s, { ...m, trusts }, ok("trap-arm-short-enough"));
}

/** Stack size, Table 2.4.10.6.-A: the load from the fixtures that drain into it, and the most from any one storey. */
export function stackSizeOf(p: Plumbing, stack: StackFact, name: string = stack.id): Make {
  const group = p.drain.groupOf.get(stack.id);
  const load = group ? p.drain.stackLoad.get(group.id) : undefined;
  if (!group || !load) return null;
  const s = subject({ id: name, levelId: stack.levelId });
  const loads = fixtureLoad(p, load.fixtureIds);
  const perStorey = new Map<string, number>();
  for (const id of new Set(load.fixtureIds)) {
    const el = p.fixture(id);
    if (!el) continue;
    perStorey.set(el.levelId, (perStorey.get(el.levelId) ?? 0) + (NPC_FIXTURE_LOADS.value[el.fixtureType]?.units ?? 0));
  }
  const worstStorey = Math.max(0, ...perStorey.values());
  const closets = [...new Set(load.fixtureIds)].filter((id) => p.fixture(id)?.fixtureType === "toilet").length;
  const diameter = group.diameterMm;
  const row = NPC_STACK_LOAD.value.find((r) => loads.units <= r.maxUnits && worstStorey <= r.maxUnitsFromAnyOneStorey);
  const basis = BASIS.npcStackLoad;
  if (!row) {
    const last = NPC_STACK_LOAD.value[NPC_STACK_LOAD.value.length - 1]!;
    return needsInput("plumbing.stack-size", s, { basis, measured: loads.units, required: last.maxUnits, unit: "fixture-units", test: "at-most" }, [{ what: "plumbing.drain-table-row", elementIds: [stack.id] }], { code: "load-past-largest-listed-stack", params: { units: loads.units } });
  }
  const need = Math.max(row.mm, closets > 6 ? 100 : 0);
  return compare(
    "plumbing.stack-size",
    s,
    { measured: diameter, slack: 0.05, required: need, unit: "mm", test: "at-least", basis, trusts: loads.assumed ? ["plumbing.fixture-load-assumed"] : [] },
    { detail: { code: "stack-too-narrow", params: { units: loads.units, worstStorey } }, satisfy: { code: "widen-stack", params: { toMm: need } } },
    ok("stack-wide-enough", { units: loads.units }),
  );
}

export function supplySideOf(p: Plumbing, f: FixtureFact, side: "hot" | "cold"): Make {
  const kind = side === "hot" ? "plumbing.supply-hot" : "plumbing.supply-cold";
  if (!needsSide(f, side)) return null;
  const net = p.supply;
  const feed = (side === "hot" ? net.hot : net.cold).get(f.id);
  const m = { measured: feed ? 1 : 0, required: 1, unit: "count" as const, test: "at-least" as const, basis: BASIS.ruleOfThumb };
  const s = subject(f);
  return feed ? proven(kind, s, m, ok("line-reaches")) : failed(kind, s, m, { code: "no-line", params: { side } }, { code: "run-supply", params: { side } });
}

export function hotWaitOf(p: Plumbing, f: FixtureFact): Make {
  if (!needsSide(f, "hot")) return null;
  const feed = p.supply.hot.get(f.id);
  const s = subject(f);
  const max = NPC_HOT_WATER_LENGTH.value.maxDevelopedMm;
  const basis = BASIS.npcHotWaterLength;
  // No hot line at all is the supply debt's to report; the length can only be measured on a line that is there.
  if (!feed || !feed.sourced) return needsInput("plumbing.hot-water-wait", s, { basis, required: max, unit: "mm", test: "at-most" }, [{ what: "plumbing.hot-line", elementIds: [f.id] }], { code: "no-sourced-line", params: {} });
  const m = { measured: round(feed.lengthMm, 0), required: max, unit: "mm" as const, test: "at-most" as const, basis };
  if (feed.lengthMm <= max + 0.5) return proven("plumbing.hot-water-wait", s, m, ok("hot-line-within-30-m"));
  // Past 30 m the Code asks for recirculation or heat tracing. Hearth does not draw either, so this is a question, not a failure.
  return needsInput("plumbing.hot-water-wait", s, m, [{ what: "plumbing.recirculation-or-heat-tracing", elementIds: [f.id] }], { code: "hot-line-past-30-m", params: { lengthMm: round(feed.lengthMm, 0) } });
}

export function dishwasherOf(p: Plumbing, f: FixtureFact): Make {
  if (!specFor(f.fixtureType).drainsInto) return null;
  const m = { measured: p.drain.dishwasherSink.has(f.id) ? 1 : 0, required: 1, unit: "count" as const, test: "at-least" as const, basis: BASIS.ruleOfThumb };
  return m.measured ? proven("plumbing.dishwasher", subject(f), m, ok("sink-in-reach")) : failed("plumbing.dishwasher", subject(f), m, { code: "no-sink", params: {} }, { code: "set-beside-sink", params: {} });
}

/** The hydraulic load of the fixtures that drain through a pipe, by the National Plumbing Code's table, and whether any row was assumed. */
function fixtureLoad(p: Plumbing, fixtureIds: readonly string[]): { units: number; assumed: boolean } {
  let units = 0;
  let assumed = false;
  for (const id of new Set(fixtureIds)) {
    const el = p.fixture(id);
    if (!el) continue;
    const row = NPC_FIXTURE_LOADS.value[el.fixtureType];
    if (!row) {
      assumed = true;
      continue;
    }
    units += row.units;
    if (row.assumed) assumed = true;
  }
  return { units, assumed };
}

export type Sizing = { kind: "size"; mm: number } | { kind: "none"; largest: number; missing: string; code: string };

/**
 * Smallest branch for a load: Table 2.4.10.6.-B, a water closet's pipe at least NPS 3, and NPS 4 downstream of the third closet.
 * 2.4.9.2.(2): "Branch and building drains downstream of the third water-closet fixture drain connection shall be not less than NPS 4": a pipe
 * that carries three closets is downstream of the third connection.
 */
export function branchSize(toilets: number, units: number): Sizing {
  const row = NPC_BRANCH_LOAD.value.find((r) => units <= r.maxUnits);
  if (!row) return { kind: "none", largest: NPC_BRANCH_LOAD.value[NPC_BRANCH_LOAD.value.length - 1]!.maxUnits, missing: "plumbing.drain-table-row", code: "load-past-largest-listed-branch" };
  const closet = toilets >= 3 ? 100 : toilets > 0 ? 75 : 0;
  return { kind: "size", mm: Math.max(row.mm, closet) };
}

/** The slope column a building drain falls on: the steepest column that is not steeper than the drain. Null when it is flatter than every column. */
function slopeColumn(percent: number | undefined): number | null {
  if (percent == null) return null;
  const columns = NPC_BUILDING_DRAIN.value.slopes.map((n, i) => ({ i, percent: 100 / n })).filter((c) => c.percent <= percent + 1e-9);
  return columns.length === 0 ? null : columns[columns.length - 1]!.i;
}

/** Smallest building drain for a load at the slope it is drawn with: Table 2.4.10.6.-C, and NPS 4 where it connects to the public sewer. */
export function buildingDrainSize(run: RunFact, toilets: number, units: number, publicSewer = false): Sizing {
  const col = slopeColumn(run.slopePercent);
  if (col === null) return { kind: "none", largest: 0, missing: run.slopePercent == null ? "run.slope" : "plumbing.drain-slope-column", code: "no-slope-column" };
  const row = NPC_BUILDING_DRAIN.value.rows.find((r) => (r.maxUnits[col] ?? -1) >= units && r.maxUnits[col] !== null);
  if (!row) {
    const largest = Math.max(...NPC_BUILDING_DRAIN.value.rows.map((r) => r.maxUnits[col] ?? 0));
    return { kind: "none", largest, missing: "plumbing.drain-table-row", code: "load-past-largest-listed-building-drain" };
  }
  const closet = toilets >= 3 ? 100 : toilets > 0 ? 75 : 0;
  // NPS 4 is the least size of the part connected to the public sewer downstream of the main cleanout (2.4.9.4.): only when the house says it connects there.
  return { kind: "size", mm: Math.max(row.mm, closet, publicSewer ? NPC_BUILDING_DRAIN.value.minBuildingDrainMm : 0) };
}

/** The least fall for a drain (National Plumbing Code 2.4.8.1.), and the engine's own most. */
export function drainFallOf(p: Plumbing, run: RunFact): { fall: Obligation; limit: Obligation } {
  const s = subject(run);
  const info = p.drain.runs.get(run.id);
  const slope = run.slopePercent;
  const small = run.diameterMm <= NPC_MIN_SLOPE.value.upToMm + 0.5;
  // Pipes of NPS 3 or less: 1 in 50, stated. Larger pipes have no least fall in that Article; a building drain's is its table's slope column,
  // and a larger branch's is the engine's plain 1 percent, which is no clause.
  let required: number;
  let basis: Basis = BASIS.npcMinSlope;
  const trusts: string[] = [];
  if (small) required = NPC_MIN_SLOPE.value.percent;
  else if (info?.building) {
    const loads = fixtureLoad(p, info.fixtureIds);
    const rows = NPC_BUILDING_DRAIN.value.rows.filter((r) => r.mm === run.diameterMm);
    const col = rows[0]?.maxUnits.findIndex((u) => u !== null && u >= loads.units) ?? -1;
    required = col >= 0 ? 100 / NPC_BUILDING_DRAIN.value.slopes[col]! : 1;
    basis = col >= 0 ? BASIS.npcBuildingDrain : BASIS.ruleOfThumb;
    if (loads.assumed) trusts.push("plumbing.fixture-load-assumed");
  } else {
    required = 1;
    basis = BASIS.ruleOfThumb;
  }
  const missing = [{ what: "run.slope", elementIds: [run.id] }];
  const fall =
    slope == null
      ? needsInput("plumbing.drain-fall", s, { basis, required, unit: "percent", test: "at-least" }, missing)
      : compare(
          "plumbing.drain-fall",
          s,
          { measured: round(slope, 2), exact: slope, required, unit: "percent", test: "at-least", basis, trusts },
          { detail: { code: "falls-too-little", params: {} }, satisfy: { code: "set-fall", params: { minPercent: required } } },
          ok("fall-enough"),
        );
  // The most is the engine's own plain limit, a debt of its own on a rule of thumb.
  const limit =
    slope == null
      ? needsInput("plumbing.drain-fall-limit", s, { basis: BASIS.ruleOfThumb, required: MAX_DRAIN_SLOPE_PERCENT, unit: "percent", test: "at-most" }, missing)
      : compare(
          "plumbing.drain-fall-limit",
          s,
          { measured: round(slope, 2), exact: slope, required: MAX_DRAIN_SLOPE_PERCENT, unit: "percent", test: "at-most", basis: BASIS.ruleOfThumb },
          { detail: { code: "falls-too-much", params: {} }, satisfy: { code: "set-fall", params: { maxPercent: MAX_DRAIN_SLOPE_PERCENT } } },
          ok("fall-not-too-steep"),
        );
  return { fall, limit };
}

export function drainRunOf(p: Plumbing, run: RunFact): { direction: Make; size: Make; outlet: Make } {
  const info = p.drain.runs.get(run.id);
  if (!info) return { direction: null, size: null, outlet: null };
  const s = subject(run);
  const direction = info.reversed
    ? failed("plumbing.drain-direction", s, { measured: 0, required: 1, unit: "yes-no", test: "equals", basis: BASIS.ruleOfThumb }, { code: "drawn-against-flow", params: {} }, { code: "reverse-drain", params: {} })
    : proven("plumbing.drain-direction", s, { measured: 1, required: 1, unit: "yes-no", test: "equals", basis: BASIS.ruleOfThumb }, ok("runs-with-flow"));

  // Size against the National Plumbing Code: the load is the sum of the fixture units of Table 2.4.9.3. over the fixtures that drain through
  // this pipe (not the catalogue's US drainage units), and the size is the smallest row of the table that can carry it. A load past the
  // largest row listed is not "the last row's size": the table has nothing to say about it.
  const loads = fixtureLoad(p, info.fixtureIds);
  const publicSewer = p.publicSewer;
  const sizing = info.building ? buildingDrainSize(run, info.toilets, loads.units, publicSewer) : branchSize(info.toilets, loads.units);
  const basis = info.building ? BASIS.npcBuildingDrain : BASIS.npcBranchLoad;
  const assumed = loads.assumed ? ["plumbing.fixture-load-assumed"] : [];
  let size: Obligation;
  if (sizing.kind === "none") {
    size = needsInput("plumbing.drain-size", s, { basis, measured: loads.units, required: sizing.largest, unit: "fixture-units", test: "at-most" }, [{ what: sizing.missing, elementIds: [run.id] }], { code: sizing.code, params: { units: loads.units } });
  } else {
    const need = sizing.mm;
    size = compare(
      "plumbing.drain-size",
      s,
      { measured: run.diameterMm, slack: 0.05, required: need, unit: "mm", test: "at-least", basis, trusts: assumed },
      { detail: { code: info.toilets > 0 && run.diameterMm < 75 ? "toilet-needs-75" : "drain-too-narrow", params: { units: loads.units } }, satisfy: { code: "widen-drain", params: { toMm: need } } },
      ok("drain-wide-enough", { units: loads.units }),
    );
  }
  const short = info.lengthMm < 20;
  const sizeChecked = short ? failed("plumbing.drain-size", s, { measured: round(info.lengthMm, 0), required: 20, unit: "mm", test: "at-least", basis: BASIS.ruleOfThumb }, { code: "drain-too-short", params: {} }, { code: "lengthen-drain", params: { toMm: 20 } }) : size;

  // A dishwasher's own drain is reported at the dishwasher; the engine then asks nothing of the pipe itself.
  const ownDishwasher = [run.fromId, run.toId].some((id) => {
    const el = id ? p.fixture(id) : undefined;
    return Boolean(el && specFor(el.fixtureType).drainsInto);
  });
  const feeds = [...p.drain.runs.values()].some((other) => other.outlet.kind === "run" && other.outlet.id === run.id);
  const goes = info.source.kind !== "none" || feeds;
  const om = { measured: info.reaches ? 1 : 0, required: 1, unit: "count" as const, test: "at-least" as const, basis: BASIS.ruleOfThumb };
  const outlet = ownDishwasher || (goes && info.reaches)
    ? proven("plumbing.drain-outlet", s, om, ok("reaches-stack-or-sewer"))
    : failed("plumbing.drain-outlet", s, om, { code: goes ? "drain-dead-end" : "drain-serves-nothing", params: {} }, { code: "connect-drain-ends", params: {} });
  return { direction, size: sizeChecked, outlet };
}

export function ventRunOf(p: Plumbing, run: RunFact): Make {
  const v = p.drain.vents.get(run.id);
  if (!v) return null;
  const good = v.source.kind !== "none" && !!v.reachesStackId;
  const m = { measured: good ? 1 : 0, required: 1, unit: "count" as const, test: "at-least" as const, basis: BASIS.ruleOfThumb };
  return good ? proven("plumbing.vent-path", subject(run), m, ok("vent-reaches-stack")) : failed("plumbing.vent-path", subject(run), m, { code: v.source.kind === "none" ? "vent-serves-nothing" : "vent-misses-stack", params: {} }, { code: "run-vent-to-stack", params: {} });
}

export function supplyRunOf(p: Plumbing, run: RunFact): { source: Make; size: Make } {
  const info = p.supply.runs.get(run.id);
  if (!info) return { source: null, size: null };
  const s = subject(run);
  const sm = { measured: info.sourced ? 1 : 0, required: 1, unit: "count" as const, test: "at-least" as const, basis: BASIS.ruleOfThumb };
  const source = info.sourced ? proven("plumbing.supply-source", s, sm, ok("traces-to-source")) : failed("plumbing.supply-source", s, sm, { code: "line-fed-by-nothing", params: {} }, { code: "connect-line-to-source", params: {} });
  const need = minSupplyDiameter(info.sfu);
  const size = info.sfu > 0
    ? compare(
        "plumbing.supply-size",
        s,
        { measured: run.diameterMm, slack: 0.05, required: need, unit: "mm", test: "at-least", basis: BASIS.ruleOfThumb },
        { detail: { code: "line-too-narrow", params: { sfu: info.sfu } }, satisfy: { code: "widen-line", params: { toMm: need } } },
        ok("line-wide-enough", { sfu: info.sfu }),
      )
    : proven("plumbing.supply-size", s, { measured: run.diameterMm, required: 0, unit: "mm", test: "at-least", basis: BASIS.ruleOfThumb }, ok("carries-nothing"));
  return { source, size };
}

/**
 * A dwelling people sleep in needs one bathroom with a toilet, a basin, and a shower or bath. The test the engine makes, on the rooms of the building: a room people sleep in is one called a bedroom or with
 * a bed in it, and a bathroom is complete when the fixtures standing in it (the building's, by where each stands) are those three.
 */
export function dwellingBathroomOf(rooms: readonly RoomFacts[]): Make {
  const sleeping = rooms.filter((r) => r.roomType === "bedroom" || r.sleeping);
  if (sleeping.length === 0) return null;
  const complete = rooms.filter((r) => r.roomType === "bathroom" && r.fixtures.includes("toilet") && r.fixtures.includes("lavatory") && (r.fixtures.includes("shower") || r.fixtures.includes("bathtub"))).length;
  const s: Subject = { key: "house:bathroom", elementIds: [] };
  const m = { measured: complete, required: 1, unit: "count" as const, test: "at-least" as const, basis: BASIS.ruleOfThumb };
  return complete > 0 ? proven("plumbing.room-fixtures", s, m, ok("a-complete-bathroom")) : failed("plumbing.room-fixtures", s, m, { code: "no-complete-bathroom", params: { sleepingRooms: sleeping.length } }, { code: "add-bathroom", params: {} });
}

// ---- Ducts ------------------------------------------------------------------------------------------------------------

export function flexLengthOf(duct: Parameters<typeof isHvacDuct>[0] & { points: { x: number; y: number }[]; levelId: string; id: string; material: string; ductType: string }): Obligation | null {
  if (duct.material !== "flex" || duct.ductType !== "supply-branch") return null;
  const len = polylineLength(duct.points);
  return compare(
    "hvac.duct-length",
    subject(duct),
    { measured: round(len, 0), required: FLEX_BRANCH_LIMIT_MM, unit: "mm", test: "at-most", basis: BASIS.ruleOfThumb },
    { detail: { code: "flex-branch-too-long", params: {} }, satisfy: { code: "use-rigid-duct-or-shorten", params: { withinMm: FLEX_BRANCH_LIMIT_MM } } },
    ok("flex-branch-short-enough"),
  );
}

export function ductFedOf(model: HouseModel, duct: { id: string; levelId: string; ductType: string; fromId?: string; toId?: string }): Obligation | null {
  const plantId = duct.ductType === "supply-trunk" ? duct.fromId : duct.ductType === "return" ? duct.toId : undefined;
  const plant = plantId ? model.elements[plantId] : undefined;
  if (!plant || plant.kind !== "hvac.equipment") return null;
  const same = plant.levelId === duct.levelId;
  const m = { measured: same ? 1 : 0, required: 1, unit: "yes-no" as const, test: "equals" as const, basis: BASIS.ruleOfThumb };
  return same ? proven("hvac.duct-path", subject(duct), m, ok("duct-meets-unit-on-its-floor")) : failed("hvac.duct-path", subject(duct), m, { code: "duct-meets-unit-on-another-floor", params: {} }, { code: "move-duct-or-unit-to-one-floor", params: {} });
}

// ---- Alberta building code: ceilings, stairs ------------------------------------------------------------------------------------


/** The least distance between two segments (zero when they cross). */
function segmentGap(a: { x: number; y: number }, b: { x: number; y: number }, c: { x: number; y: number }, d: { x: number; y: number }): number {
  const orient = (p: { x: number; y: number }, q: { x: number; y: number }, r: { x: number; y: number }) => (q.x - p.x) * (r.y - p.y) - (q.y - p.y) * (r.x - p.x);
  const o1 = orient(a, b, c);
  const o2 = orient(a, b, d);
  const o3 = orient(c, d, a);
  const o4 = orient(c, d, b);
  if (((o1 > 0 && o2 < 0) || (o1 < 0 && o2 > 0)) && ((o3 > 0 && o4 < 0) || (o3 < 0 && o4 > 0))) return 0;
  const pointToSegment = (p: { x: number; y: number }, q: { x: number; y: number }, r: { x: number; y: number }): number => {
    const dx = r.x - q.x;
    const dy = r.y - q.y;
    const len2 = dx * dx + dy * dy;
    const t = len2 === 0 ? 0 : Math.max(0, Math.min(1, ((p.x - q.x) * dx + (p.y - q.y) * dy) / len2));
    return Math.hypot(q.x + dx * t - p.x, q.y + dy * t - p.y);
  };
  return Math.min(pointToSegment(a, c, d), pointToSegment(b, c, d), pointToSegment(c, a, b), pointToSegment(d, a, b));
}

/** Does a beam (a segment with a width) touch a room's floor? Inside it, or within half its width of any edge of the outline: the beam's whole footprint, not three points of it. */
export function beamTouchesRoom(a: { x: number; y: number }, b: { x: number; y: number }, widthMm: number, polygon: readonly { x: number; y: number }[]): boolean {
  if (pointInPolygon(a, polygon as never) || pointInPolygon(b, polygon as never) || pointInPolygon({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }, polygon as never)) return true;
  const half = widthMm / 2;
  for (let i = 0; i < polygon.length; i += 1) if (segmentGap(a, b, polygon[i]!, polygon[(i + 1) % polygon.length]!) < half) return true;
  return false;
}


