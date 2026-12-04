/** The pipe networks as a product of the resolved building: where each drain, vent and supply pipe goes, what it carries, and which traps are vented. The engine owns the algorithms. */
import { analyzeDrain, analyzeSupply, stackStopsUnder, ventStatusIn, trapArmLimitMm, type PlumbingContext } from "@hearth/engine/plumbing";
import type { Product, ResolvedBuilding } from "../types";
import { plumbingFacts, stackOn } from "./facts";

export interface PlumbingFact { id: string; source: string[] }
/** What sits at the end of a pipe, found from where it ends and what it was drawn to. `none`: nothing. `run`: another pipe, `along` tenths in. */
export type PipeAnchor = { kind: "fixture" | "stack" | "sewer"; id: string } | { kind: "run"; id: string; along: number } | { kind: "none" };
export interface DrainFact extends PlumbingFact {
  pipe: string; storey: string; reversed: boolean; length: number; source_: PipeAnchor; outlet: PipeAnchor;
  reaches: { kind: "stack" | "sewer"; id: string } | null;
  /** Drainage fixture units (in thousandths of a unit: a building holds integers only) and toilets from every trap upstream; the traps. */
  dfuMilli: number; toilets: number; fixtures: string[]; building: boolean; fallToOutlet: number;
}
export interface VentFact extends PlumbingFact { pipe: string; storey: string; source_: PipeAnchor; outlet: PipeAnchor; reachesStack: string | null }
export interface TrapFact extends PlumbingFact {
  fixture: string; storey: string; pipes: string[]; path: string[]; developed: number; reaches: { kind: "stack" | "sewer"; id: string } | null; stack: string | null; dfuMilli: number;
  vent: { vented: boolean; via: "stack" | "vent" | null; trapArm: number; limit: number; diameter: number };
}
export interface StackFact extends PlumbingFact {
  stack: string; storeys: string[]; at: { x: number; y: number }; diameter: number;
  /** Fixture units, toilets and the largest branch arriving from every storey. */
  load: { dfuMilli: number; toilets: number; largestBranch: number; fixtures: string[] };
  carriesWaste: boolean; toSewer: boolean;
  /** The storey it stops under instead of leaving by the roof, or null. */
  stopsUnder: string | null;
}
export interface SupplyFact extends PlumbingFact {
  pipe: string; storey: string; reversed: boolean; length: number;
  from: { kind: "service" | "heater"; id: string } | { kind: "run"; id: string; along: number; riser: boolean } | { kind: "none" };
  sourced: boolean; lengthToStart: number; sfuMilli: number; fixtures: string[];
}
export interface FeedFact extends PlumbingFact { fixture: string; side: "hot" | "cold"; pipe: string; sourced: boolean; length: number }
export interface HeaterFeedFact extends PlumbingFact { heater: string; pipe: string; sourced: boolean }
export interface PlumbingProduct extends Product {
  /** The engine's pipe-network algorithms, as the editor's old shape ran them. */
  method: "engine-network-v1";
  drains: DrainFact[]; vents: VentFact[]; traps: TrapFact[]; stacks: StackFact[];
  /** Dishwasher to the kitchen sink it drains through. */
  dishwashers: { id: string; source: string[]; fixture: string; sink: string }[];
  supply: SupplyFact[]; feeds: FeedFact[]; heaters: HeaterFeedFact[];
}

export const emptyPlumbing = (): PlumbingProduct => ({ id: "plumbing/building", key: "plumbing/building", source: [], method: "engine-network-v1", drains: [], vents: [], traps: [], stacks: [], dishwashers: [], supply: [], feeds: [], heaters: [] });
const tenth = (n: number): number => Math.round(n * 10);
const milli = (n: number): number => Math.round(n * 1000);
const byId = <T extends { id: string }>(a: T, b: T): number => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
const anchor = (a: { kind: string; id?: string; alongMm?: number }): PipeAnchor =>
  a.kind === "run" ? { kind: "run", id: a.id!, along: tenth(a.alongMm ?? 0) } : a.kind === "none" ? { kind: "none" } : { kind: a.kind as "fixture" | "stack" | "sewer", id: a.id! };
const stackName = (id: string): string => id.split("@")[0]!;

export function resolvePlumbing(b: ResolvedBuilding, ctx: PlumbingContext = plumbingFacts(b)): PlumbingProduct {
  const out = emptyPlumbing();
  const drain = analyzeDrain(ctx), supply = analyzeSupply(ctx);
  const fact = (id: string, source: string[]): PlumbingFact => ({ id: `plumbing/${id}`, source });
  const sources = new Set<string>();
  for (const list of [b.fixtures, b.pipes, b.stacks]) for (const p of list) for (const s of p.source) sources.add(s);
  out.source = [...sources].sort();
  const sourceOfPipe = (id: string) => [`runs/${id}`];
  const sourceOfFixture = (id: string) => [`fixtures/${id}`];
  const reach = (r: { kind: "stack" | "sewer"; id: string } | null) => (r ? { kind: r.kind, id: r.kind === "stack" ? stackName(r.id) : r.id } : null);
  const own = (a: PipeAnchor): PipeAnchor => (a.kind === "stack" ? { kind: "stack", id: stackName(a.id) } : a);

  out.drains = [...drain.runs.values()].map((i) => ({ ...fact(`drain/${i.run.id}`, sourceOfPipe(i.run.id)), pipe: i.run.id, storey: i.run.levelId, reversed: i.reversed, length: tenth(i.lengthMm), source_: own(anchor(i.source)), outlet: own(anchor(i.outlet)), reaches: reach(i.reaches), dfuMilli: milli(i.dfu), toilets: i.toilets, fixtures: [...new Set(i.fixtureIds)].sort(), building: i.building, fallToOutlet: tenth(i.fallToOutletMm) }));
  out.vents = [...drain.vents.values()].map((v) => ({ ...fact(`vent/${v.run.id}`, sourceOfPipe(v.run.id)), pipe: v.run.id, storey: v.run.levelId, source_: own(anchor(v.source)), outlet: own(anchor(v.outlet)), reachesStack: v.reachesStackId ? stackName(v.reachesStackId) : null }));
  out.traps = [...drain.fixtures.values()].map((t) => {
    const vent = ventStatusIn(ctx, t.fixture.id, trapArmLimitMm);
    return { ...fact(`trap/${t.fixture.id}`, sourceOfFixture(t.fixture.id)), fixture: t.fixture.id, storey: t.fixture.levelId, pipes: t.runIds, path: t.path, developed: tenth(t.developedMm), reaches: reach(t.reaches), stack: t.stackGroupId ? stackName(t.stackGroupId) : null, dfuMilli: milli(t.dfu), vent: { vented: vent.vented, via: vent.via, trapArm: Number.isFinite(vent.trapArmMm) ? tenth(vent.trapArmMm) : -1, limit: tenth(vent.limitMm), diameter: tenth(vent.trapDiameterMm) } };
  });
  out.stacks = drain.groups.map((g) => {
    const load = drain.stackLoad.get(g.id) ?? { dfu: 0, toilets: 0, largestBranchMm: 0, fixtureIds: [] };
    const carriesWaste = [...drain.runs.values()].some((i) => (i.outlet.kind === "stack" && drain.groupOf.get(i.outlet.id)?.id === g.id) || (i.source.kind === "stack" && drain.groupOf.get(i.source.id)?.id === g.id));
    const stops = stackStopsUnder(ctx, g);
    return { ...fact(`stack/${stackName(g.id)}`, [`stacks/${stackName(g.id)}`]), stack: stackName(g.id), storeys: g.levelIds, at: { x: tenth(g.position.x), y: tenth(g.position.y) }, diameter: tenth(g.diameterMm), load: { dfuMilli: milli(load.dfu), toilets: load.toilets, largestBranch: tenth(load.largestBranchMm), fixtures: [...new Set(load.fixtureIds)].sort() }, carriesWaste, toSewer: drain.stackToSewer.get(g.id) ?? false, stopsUnder: stops?.id ?? null };
  });
  out.dishwashers = [...drain.dishwasherSink].map(([fixture, sink]) => ({ id: `plumbing/dishwasher/${fixture}`, source: sourceOfFixture(fixture), fixture, sink }));
  out.supply = [...supply.runs.values()].map((i) => ({ ...fact(`supply/${i.run.id}`, sourceOfPipe(i.run.id)), pipe: i.run.id, storey: i.run.levelId, reversed: i.reversed, length: tenth(i.lengthMm), from: i.source.kind === "run" ? { kind: "run" as const, id: i.source.id, along: tenth(i.source.alongMm), riser: i.source.riser } : i.source, sourced: i.sourced, lengthToStart: tenth(i.lengthToStartMm), sfuMilli: milli(i.sfu), fixtures: [...new Set(i.fixtureIds)].sort() }));
  for (const side of ["hot", "cold"] as const) {
    for (const [fixture, f] of supply[side]) out.feeds.push({ ...fact(`feed/${side}/${fixture}`, sourceOfFixture(fixture)), fixture, side, pipe: f.runId, sourced: f.sourced, length: tenth(f.lengthMm) });
  }
  out.heaters = [...supply.heaterFeed].map(([heater, f]) => ({ ...fact(`heater/${heater}`, sourceOfFixture(heater)), heater, pipe: f.runId, sourced: f.sourced }));
  for (const list of [out.drains, out.vents, out.traps, out.stacks, out.dishwashers, out.supply, out.feeds, out.heaters] as { id: string }[][]) list.sort(byId);
  return out;
}
export { stackOn };
