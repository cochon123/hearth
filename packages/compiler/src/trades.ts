/**
 * The trades on a plan: what runs through the house, as primitives of the plan painter, drawn from the building's own products (the pipes and the stacks, the ports of the fixtures). A trade
 * has a role in a drawing:
 *
 *   active   the trade being worked on: its own colours, the pipes at their size, the flow of a drain, the joints, the stacks tagged
 *   ghost    a trade that is shown and is not the one worked on: the same drawing, faint, so that the rooms and the walls read first
 *   off      not drawn (the layer is switched off, or the house is being shown to someone who has no use for its pipes)
 *
 * The roles are the painter's, not the app's: the app says which role a trade has in the view (its layer rules: what is hidden, what is being worked on) and the painter draws it. The
 * plumbing fixtures are not here: they are symbols of the plan (`symbols.ts`) in every role but `off`, which leaves them out.
 */
import type { Prim } from "./plan";
import type { Pt, ResolvedBuilding } from "./types";

export type TradeRole = "active" | "ghost" | "off";

export interface Trades {
  plumbing?: TradeRole;
  electrical?: TradeRole;
  heating?: TradeRole;
}

/** The colours of the pipe systems, as the plumbing layer has always drawn them. */
const SYSTEM_INK: Record<string, string> = { "supply-hot": "#c45c48", "supply-cold": "#5b8fb8", drain: "#c4923a", vent: "#8a8680" };
const OTHER_INK = "#8a8680";
const STACK_INK = "#b8a078";
const GHOST = 0.4;
/** Drawn first to last: the vents under the drains, the drains under the supplies. */
const ORDER = ["vent", "drain", "supply-cold", "supply-hot"];
const MM = 10;

const inkOf = (system: string): string => SYSTEM_INK[system] ?? OTHER_INK;

/** A pipe's pen, paper millimetres: its diameter at the drawing's scale, kept between a hair and a heavy line so that it reads at every ratio. */
const penOf = (diameterTenths: number, system: string, ratio: number): number => {
  const w = (diameterTenths / MM / ratio) * (system === "drain" ? 0.9 : 0.7);
  return Math.min(1.3, Math.max(0.3, w));
};

/** The plumbing of a storey. */
export function plumbingPrims(b: ResolvedBuilding, storey: string, role: TradeRole, ratio: number): Prim[] {
  if (role === "off") return [];
  const active = role === "active";
  const opacity = active ? undefined : GHOST;
  const base = (r: string, source: string) => ({ layer: "convention" as const, role: r, source, ...(opacity !== undefined ? { opacity } : {}) });
  const out: Prim[] = [];
  const pipes = b.pipes.filter((p) => p.storey === storey).sort((p, q) => ORDER.indexOf(p.system) - ORDER.indexOf(q.system) || (p.id < q.id ? -1 : 1));
  for (const p of pipes) {
    const ink = inkOf(p.system);
    out.push({ ...base(`pipe-${p.system}`, `runs/${p.pipe}`), t: "line", pts: p.path, weight: penOf(p.diameter, p.system, ratio), stroke: ink, ...(p.system === "vent" ? { dash: [2, 1.2] } : {}) });
    if (active && p.system === "drain") out.push(...flow(p.path, ink, ratio, base("flow-arrow", `runs/${p.pipe}`)));
    if (active) for (const q of p.path) out.push({ ...base("pipe-node", `runs/${p.pipe}`), t: "circle", c: q, r: Math.round(0.45 * ratio * MM), fill: ink, weight: 0, stroke: ink });
  }
  for (const s of b.stacks.filter((x) => x.storeys.includes(storey))) {
    const r = Math.max(90, (s.diameter / MM) * 0.9) * MM;
    const ring = (k: number): Pt[] => Array.from({ length: 24 }, (_, i) => ({ x: Math.round(s.at.x + Math.cos((i / 24) * 2 * Math.PI) * r * k), y: Math.round(s.at.y + Math.sin((i / 24) * 2 * Math.PI) * r * k) }));
    out.push({ ...base("stack", `stacks/${s.stack}`), t: "area", ring: ring(1), holes: [], fill: "#f4efe6", weight: 0.35, stroke: STACK_INK });
    out.push({ ...base("stack", `stacks/${s.stack}`), t: "line", pts: ring(0.55), closed: true, weight: 0.25, stroke: STACK_INK });
    if (active) out.push({ ...base("stack-tag", `stacks/${s.stack}`), t: "text", at: { x: s.at.x, y: Math.round(s.at.y + r + 3 * ratio * MM) }, text: "SV", size: 2.5, anchor: "middle", bold: true, weight: 0, stroke: "#5f5f5f" });
  }
  return out;
}

/** A small arrow along a drain every 900 mm, pointing the way it flows (the way the path runs), where a segment is long enough. */
function flow(path: readonly Pt[], ink: string, ratio: number, b: { layer: "convention"; role: string; source: string; opacity?: number }): Prim[] {
  const out: Prim[] = [];
  const step = 900 * MM;
  let carried = 0;
  const half = 28 * MM, len = 70 * MM;
  for (let i = 1; i < path.length; i++) {
    const a = path[i - 1]!, c = path[i]!;
    const seg = Math.hypot(c.x - a.x, c.y - a.y);
    if (seg < 40 * MM) continue;
    const ux = (c.x - a.x) / seg, uy = (c.y - a.y) / seg;
    for (let d = step - (carried % step); d < seg; d += step) {
      const x = a.x + ux * d, y = a.y + uy * d;
      const tri = [{ x: x - uy * half, y: y + ux * half }, { x: x + ux * len, y: y + uy * len }, { x: x + uy * half, y: y - ux * half }].map((p) => ({ x: Math.round(p.x), y: Math.round(p.y) }));
      out.push({ ...b, t: "area", ring: tri, holes: [], fill: ink, weight: 0, stroke: ink });
    }
    carried += seg;
  }
  void ratio;
  return out;
}
