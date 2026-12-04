import { addToGroup } from "@/systems/groups";
import { mmToM } from "@/core/geometry/units";
import type { HouseModel } from "@/core/model/types";
import type { QuantityLine } from "@/core/quantities";
import { pluralize } from "@/core/text";
import {
  FIXTURE_COST_USD,
  FITTING_COST_USD,
  RUN_TYPE_LABELS,
  STACK_COST_USD,
  pipeUnitCostUsd,
  specFor,
  type FixtureType,
  type PipeMaterial,
  type RunType,
} from "@/systems/plumbing/catalog";
import { isPlumbingFixture, isPlumbingRun, isPlumbingStack } from "@/systems/plumbing/elements";
import { elbowCount } from "@/systems/plumbing/geometry";
import { distance, polylineLength, type Point2 } from "@/core/geometry/points";

const SYS = "plumbing";

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

function pipeKey(runType: RunType, diameterMm: number, material: PipeMaterial): string {
  return `${runType}|${diameterMm}|${material}`;
}

function junctionTees(runs: { points: Point2[]; id: string }[]): { count: number; ids: string[] } {
  const nodes: { p: Point2; runIds: Set<string> }[] = [];
  const consider = (p: Point2, runId: string) => {
    const hit = nodes.find((n) => distance(n.p, p) <= 80);
    if (hit) {
      hit.runIds.add(runId);
      return;
    }
    nodes.push({ p, runIds: new Set([runId]) });
  };
  for (const run of runs) {
    for (const p of run.points) consider(p, run.id);
  }
  let count = 0;
  const ids = new Set<string>();
  for (const n of nodes) {
    if (n.runIds.size >= 3) {
      count += 1;
      for (const id of n.runIds) ids.add(id);
    } else if (n.runIds.size === 2) {
      // Two runs meeting is a coupling; three pipes at a vertex of one run + another is a tee.
      const incident = runs.filter((r) => n.runIds.has(r.id));
      let arms = 0;
      for (const r of incident) {
        for (let i = 0; i < r.points.length; i += 1) {
          if (distance(r.points[i]!, n.p) <= 80) {
            if (i > 0) arms += 1;
            if (i < r.points.length - 1) arms += 1;
          }
        }
      }
      if (arms >= 3) {
        count += 1;
        for (const id of n.runIds) ids.add(id);
      }
    }
  }
  return { count, ids: [...ids] };
}

export function plumbingQuantities(model: HouseModel): QuantityLine[] {
  const lines: QuantityLine[] = [];
  const fixtures = Object.values(model.elements).filter(isPlumbingFixture);
  const runs = Object.values(model.elements).filter(isPlumbingRun);
  const stacks = Object.values(model.elements).filter(isPlumbingStack);

  const pipeGroups = new Map<
    string,
    { runType: RunType; diameterMm: number; material: PipeMaterial; mm: number; ids: string[] }
  >();
  for (const run of runs) {
    const key = pipeKey(run.runType, run.diameterMm, run.material);
    const g = pipeGroups.get(key) ?? {
      runType: run.runType,
      diameterMm: run.diameterMm,
      material: run.material,
      mm: 0,
      ids: [],
    };
    g.mm += polylineLength(run.points);
    g.ids.push(run.id);
    pipeGroups.set(key, g);
  }

  for (const g of pipeGroups.values()) {
    const metres = mmToM(g.mm);
    const unit = pipeUnitCostUsd(g.material, g.diameterMm);
    const dia = Number.isInteger(g.diameterMm) ? String(g.diameterMm) : g.diameterMm.toFixed(1);
    lines.push({
      id: `plumb.qty.pipe.${g.runType}.${g.material}.${dia}`,
      systemId: SYS,
      kind: "plumbing.run",
      label: `${g.material} Ø${dia} mm ${RUN_TYPE_LABELS[g.runType].toLowerCase()}`,
      quantity: round2(metres),
      unit: "m",
      unitCostUsd: unit,
      elementIds: g.ids,
    });
  }

  const byType = new Map<FixtureType, string[]>();
  for (const f of fixtures) {
    addToGroup(byType, f.fixtureType, f.id);
  }
  for (const [type, ids] of byType) {
    const spec = specFor(type);
    const unit = FIXTURE_COST_USD[type];
    lines.push({
      id: `plumb.qty.fixture.${type}`,
      systemId: SYS,
      kind: "plumbing.fixture",
      label: pluralize(ids.length, spec.label),
      quantity: ids.length,
      unit: "ea",
      unitCostUsd: unit,
      elementIds: ids,
    });
  }

  if (stacks.length) {
    lines.push({
      id: "plumb.qty.stacks",
      systemId: SYS,
      kind: "plumbing.stack",
      label: "Soil and vent stacks",
      quantity: stacks.length,
      unit: "ea",
      unitCostUsd: STACK_COST_USD,
      elementIds: stacks.map((s) => s.id),
    });
  }

  let elbows = 0;
  const elbowIds: string[] = [];
  for (const run of runs) {
    const n = elbowCount(run.points);
    if (n > 0) {
      elbows += n;
      elbowIds.push(run.id);
    }
  }
  const tees = junctionTees(runs);
  if (elbows > 0) {
    lines.push({
      id: "plumb.qty.elbows",
      systemId: SYS,
      kind: "fitting",
      label: "Elbows (estimated from bends)",
      quantity: elbows,
      unit: "ea",
      unitCostUsd: FITTING_COST_USD.elbow,
      elementIds: elbowIds,
    });
  }
  if (tees.count > 0) {
    lines.push({
      id: "plumb.qty.tees",
      systemId: SYS,
      kind: "fitting",
      label: "Tees (estimated from junctions)",
      quantity: tees.count,
      unit: "ea",
      unitCostUsd: FITTING_COST_USD.tee,
      elementIds: tees.ids,
    });
  }

  return lines;
}
