import { HOT_WATER_MAX_LENGTH_MM, specFor } from "@hearth/engine/src/systems/plumbing/catalog";
import type { StackFact } from "@hearth/engine/src/systems/plumbing/analysis";
import { BASIS } from "../basis";
import { owes } from "../duties";
import type { LedgerContext } from "../context";
import type { ElementFacts } from "../facts";
import { drainFallOf, stackSizeOf, dwellingBathroomOf, dishwasherOf, drainOwnCountOf, drainPathOf, drainRunOf, hotWaitOf, plumbingOf, supplyRunOf, supplySideOf, ventOf, ventRunOf } from "../measures";
import { byCheck, failed, needsInput, ok, proven, type Subject } from "../make";
import { NPC_STATIC_PRESSURE } from "../records";
import type { Owed } from "../owed";

/** A stack the algorithms see once on each storey it crosses (`<stack>@<storey>`) is one stack of the building: one debt for each, named by the stack. */
const stackName = (id: string): string => id.split("@")[0]!;

/**
 * What the building's pipes owe. The fixtures, pipes and stacks are the building's (`plumbingFacts`: the catalogue's demand for each fixture, the pipes as the compiler resolved them), the networks are the
 * engine's algorithms run on them, and every id is the building's. A fixture of a kind the catalogue does not have is not in the building: the importer's debt for leaving it out stands in its place. A house the
 * importer cannot read has no building and owes none of this.
 */
export function plumbingObligations(ctx: LedgerContext, out: Owed): void {
  const built = ctx.building;
  if (!built) return;
  const { facts } = built;
  const { context } = facts.plumbing;
  const { fixtures, runs, stacks } = context;
  if (fixtures.length === 0 && runs.length === 0 && stacks.length === 0) return;
  const net = plumbingOf(facts.plumbing);

  for (const f of fixtures) {
    const s: Subject = { key: f.id, elementIds: [f.id], levelId: f.levelId };
    const ff: ElementFacts = { kind: "plumbing.fixture", type: f.fixtureType, levelId: f.levelId };
    if (owes("plumbing.drain-path", ff)) {
      out.add(drainPathOf(net, f) ?? byCheck("plumbing.drain-path", s, BASIS.ruleOfThumb));
      out.add(drainOwnCountOf(net, f) ?? byCheck("plumbing.drain-own-count", s, BASIS.ruleOfThumb));
      out.add(ventOf(net, f) ?? byCheck("plumbing.vent", s, BASIS.ruleOfThumb));
    }
    if (owes("plumbing.supply-cold", ff)) out.add(supplySideOf(net, f, "cold") ?? byCheck("plumbing.supply-cold", s, BASIS.ruleOfThumb));
    if (owes("plumbing.supply-hot", ff)) {
      out.add(supplySideOf(net, f, "hot") ?? byCheck("plumbing.supply-hot", s, BASIS.ruleOfThumb));
      out.add(hotWaitOf(net, f) ?? byCheck("plumbing.hot-water-wait", s, BASIS.ruleOfThumb, { required: HOT_WATER_MAX_LENGTH_MM, unit: "mm", test: "at-most" }));
    }
    if (owes("plumbing.fixture-placement", ff)) out.add(byCheck("plumbing.fixture-placement", s, BASIS.ruleOfThumb));
    if (owes("plumbing.dishwasher", ff)) out.add(dishwasherOf(net, f) ?? byCheck("plumbing.dishwasher", s, BASIS.ruleOfThumb));
    if (owes("plumbing.water-heater", ff)) {
      out.add(byCheck("plumbing.water-heater", s, BASIS.ruleOfThumb));
      out.add(byCheck("plumbing.heater-installation", s, BASIS.ruleOfThumb));
    }
  }

  const house: Subject = { key: "house", elementIds: [] };
  const has = (type: string) => fixtures.some((f) => f.fixtureType === type);
  const yes = (kind: "plumbing.water-service" | "plumbing.sewer", present: boolean) => {
    const m = { measured: present ? 1 : 0, required: 1, unit: "count" as const, test: "at-least" as const, basis: BASIS.ruleOfThumb };
    out.add(
      present
        ? proven(kind, house, m, ok("present"))
        : failed(kind, house, m, { code: "none-drawn", params: {} }, { code: "add-connection", params: {} }),
    );
  };
  if (fixtures.some((f) => specFor(f.fixtureType).hot)) {
    // Anything that wants hot water owes a heater, whether or not one is drawn.
    const heaters = fixtures.filter((f) => f.fixtureType === "water-heater").length;
    const m = { measured: heaters, required: 1, unit: "count" as const, test: "at-least" as const, basis: BASIS.ruleOfThumb };
    out.add(heaters > 0 ? proven("plumbing.water-heater", house, m, ok("present")) : failed("plumbing.water-heater", house, m, { code: "none-drawn", params: {} }, { code: "add-water-heater", params: {} }));
  }
  if (fixtures.length > 0) {
    yes("plumbing.water-service", has("water-service"));
    yes("plumbing.sewer", has("sewer-connection"));
    // NPC 2.6.3.3.(1): no fixture sees more than 550 kPa. The pressure of the street main (or the well's tank) is not in the house, so it is a question.
    out.add(
      needsInput(
        "plumbing.supply-pressure",
        house,
        { basis: BASIS.npcStaticPressure, required: NPC_STATIC_PRESSURE.value.maxStaticKpa },
        [{ what: "site.water-pressure", elementIds: [] }],
        { code: "pressure-unknown", params: { maxKpa: NPC_STATIC_PRESSURE.value.maxStaticKpa } },
      ),
    );
  }

  const bathroom = dwellingBathroomOf([...facts.rooms.values()]);
  if (bathroom) out.add(bathroom);

  for (const run of runs) {
    const s: Subject = { key: run.id, elementIds: [run.id], levelId: run.levelId };
    if (run.runType === "drain") {
      const f = drainFallOf(net, run);
      out.add(f.fall);
      out.add(f.limit);
      const d = drainRunOf(net, run);
      out.add(d.direction ?? byCheck("plumbing.drain-direction", s, BASIS.ruleOfThumb));
      out.add(d.size ?? byCheck("plumbing.drain-size", s, BASIS.ruleOfThumb, { measured: run.diameterMm, unit: "mm", test: "at-least" }));
      out.add(d.outlet ?? byCheck("plumbing.drain-outlet", s, BASIS.ruleOfThumb));
    } else if (run.runType === "vent") {
      out.add(ventRunOf(net, run) ?? byCheck("plumbing.vent-path", s, BASIS.ruleOfThumb));
    } else {
      const w = supplyRunOf(net, run);
      out.add(w.source ?? byCheck("plumbing.supply-source", s, BASIS.ruleOfThumb));
      out.add(w.size ?? byCheck("plumbing.supply-size", s, BASIS.ruleOfThumb, { measured: run.diameterMm, unit: "mm", test: "at-least" }));
    }
  }

  // One debt for each stack, however many storeys it crosses: the algorithms see it once on each storey, and the lowest speaks for it.
  const seen = new Set<string>();
  const lowest = new Map(context.levels.map((l) => [l.id, l.order]));
  for (const stack of [...stacks].sort((a, b) => (lowest.get(a.levelId) ?? 0) - (lowest.get(b.levelId) ?? 0))) {
    const name = stackName(stack.id);
    if (seen.has(name)) continue;
    seen.add(name);
    const s: Subject = { key: name, elementIds: [name], levelId: stack.levelId };
    out.add(byCheck("plumbing.stack-continuity", s, BASIS.ruleOfThumb));
    out.add(byCheck("plumbing.stack-base", s, BASIS.ruleOfThumb));
    out.add(byCheck("plumbing.stack-roof", s, BASIS.ruleOfThumb));
    const sized: StackFact = stack;
    out.add(stackSizeOf(net, sized, name) ?? byCheck("plumbing.stack-size", s, BASIS.ruleOfThumb, { measured: stack.diameterMm, unit: "mm", test: "at-least" }));
    out.add(byCheck("plumbing.stack-placement", s, BASIS.ruleOfThumb));
  }
}
