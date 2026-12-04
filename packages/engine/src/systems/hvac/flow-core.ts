/**
 * How much air each duct has to carry and how much it can: the duct graph as an algorithm on plain facts. A duct feeds what its far end is joined to and every duct that starts from it, down to
 * the registers; a duct joined to nothing that feeds a register is taken to feed the nearest register of its storey. The old house (`flow.ts`) and the compiled building (`@hearth/compiler`'s `hvac`
 * product) both give it their facts.
 */
import type { Point2 } from "../../core/geometry/points";
import { ROUND_DUCT_TABLE } from "./catalog";

/** A duct, by an id that is its own in the id space `from` and `to` speak. */
export interface FlowDuct {
  id: string;
  levelId: string;
  /** A return carries air toward the plant: what feeds it is upstream, at its start and in the ducts that end at it. A supply carries air away: what it feeds is downstream. */
  direction?: "supply" | "return";
  from?: string;
  to?: string;
  /** Where the first leg starts. */
  origin?: Point2;
}
export interface FlowRegister {
  id: string;
  levelId: string;
  position: Point2;
  /** The air it is drawn to carry, cubic feet a minute. */
  cfm: number;
}

/** Every duct's demand in one pass over the graph. */
export function ductDemandIn(ducts: readonly FlowDuct[], registers: readonly FlowRegister[]): Map<string, number> {
  const registerById = new Map(registers.map((r) => [r.id, r]));
  const ductById = new Map(ducts.map((d) => [d.id, d]));
  const children = new Map<string, string[]>();
  for (const duct of ducts) {
    if (!duct.from) continue;
    (children.get(duct.from) ?? children.set(duct.from, []).get(duct.from)!).push(duct.id);
  }
  const feeders = new Map<string, string[]>();
  for (const duct of ducts) {
    if (duct.direction === "return" && duct.to) (feeders.get(duct.to) ?? feeders.set(duct.to, []).get(duct.to)!).push(duct.id);
  }
  const walk = (id: string, visited: Set<string>): number => {
    if (visited.has(id)) return 0;
    visited.add(id);
    const register = registerById.get(id);
    if (register) return register.cfm;
    const duct = ductById.get(id);
    if (!duct) return 0;
    let sum = 0;
    // a return is fed by where it starts and by the returns that end at it; a supply feeds where it ends and the ducts that start from it
    const next = new Set(duct.direction === "return" ? [...(duct.from ? [duct.from] : []), ...(feeders.get(id) ?? [])] : [...(children.get(id) ?? []), ...(duct.to ? [duct.to] : [])]);
    for (const child of next) sum += walk(child, visited);
    return sum;
  };
  const result = new Map<string, number>();
  for (const duct of ducts) {
    let value = walk(duct.id, new Set());
    if (value <= 0 && duct.origin) {
      let bestDistance = Infinity;
      for (const register of registers) {
        if (register.levelId !== duct.levelId) continue;
        const distance = Math.hypot(register.position.x - duct.origin.x, register.position.y - duct.origin.y);
        if (distance < bestDistance) {
          bestDistance = distance;
          value = register.cfm;
        }
      }
    }
    result.set(duct.id, value);
  }
  return result;
}

export function cfmForDiameterMm(diameterMm: number): number {
  let cap = ROUND_DUCT_TABLE[0]!.cfm;
  for (const row of ROUND_DUCT_TABLE) if (diameterMm >= row.diameterMm) cap = row.cfm;
  return cap;
}

export function equivalentDiameterMm(widthMm: number, heightMm: number): number {
  if (widthMm <= 0 || heightMm <= 0) return 0;
  return (1.3 * Math.pow(widthMm * heightMm, 0.625)) / Math.pow(widthMm + heightMm, 0.25);
}

/** What a duct of this section carries, cubic feet a minute: a round one by its diameter, a rectangular one by the round duct that carries as much. Zero without a section. */
export function ductCapacityIn(section: { shape: "round" | "rectangular"; widthMm: number; heightMm: number }): number {
  if (section.shape === "rectangular") return cfmForDiameterMm(equivalentDiameterMm(section.widthMm, section.heightMm));
  if (section.shape === "round" && section.widthMm > 0) return cfmForDiameterMm(section.widthMm);
  return 0;
}
