/**
 * The heating and air layer of a plan, from the building's fittings and lines: the equipment with its fan and its tag, the registers hatched by the air they carry (supply on the diagonal, return
 * across), the thermostats, and the ducts as two lines with an arrow along them. The roles are those of every trade (`trades.ts`): `active` in the trade's colours with the equipment tags, `ghost`
 * faint, `off` not drawn.
 */
import type { Prim } from "./plan";
import type { FittingSolid, LineSolid, Pt, ResolvedBuilding } from "./types";
import type { TradeRole } from "./trades";

const MM = 10;
const ACCENT = "#6ec9b8";
const SOFT = "#e3f4f0";
const SUPPLY = "#5eb8c8";
const RETURN = "#7aa090";
const GHOST = 0.4;
const ABBR: Record<string, string> = { "air-handler": "AH", furnace: "FURN", "heat-pump-outdoor": "HP", "mini-split-indoor": "MS-I", "mini-split-outdoor": "MS-O", erv: "ERV", "exhaust-fan": "EF", "range-hood": "HOOD" };
const REGISTERS = new Set(["supply-floor", "supply-ceiling", "supply-wall", "return-wall", "return-ceiling"]);
/** An equipment footprint the document gives none for. */
const DEFAULT_FOOTPRINT = { w: 800 * MM, d: 600 * MM };

/** The footprint actually drawn when equipment has no catalogue dimensions. */
export const equipmentFootprint = (f: Pick<FittingSolid, "width" | "depth">) => ({ w: f.width || DEFAULT_FOOTPRINT.w, d: f.depth || DEFAULT_FOOTPRINT.d });

const turn = (c: Pt, rotation: number, x: number, y: number): Pt => {
  const r = (rotation * Math.PI) / 180, cs = Math.cos(r), sn = Math.sin(r);
  return { x: Math.round(c.x + x * cs - y * sn), y: Math.round(c.y + x * sn + y * cs) };
};
const rect = (c: Pt, rotation: number, w: number, d: number): Pt[] => [turn(c, rotation, -w / 2, -d / 2), turn(c, rotation, w / 2, -d / 2), turn(c, rotation, w / 2, d / 2), turn(c, rotation, -w / 2, d / 2)];
const ring = (c: Pt, r: number, n = 20): Pt[] => Array.from({ length: n }, (_, i) => ({ x: Math.round(c.x + Math.cos((i / n) * 2 * Math.PI) * r), y: Math.round(c.y + Math.sin((i / n) * 2 * Math.PI) * r) }));

/** The segments of lines at `angle` (degrees) a `step` apart that lie inside the rectangle `w` by `d` about the origin: a hatch. */
function hatch(w: number, d: number, angle: number, step: number): [Pt, Pt][] {
  const out: [Pt, Pt][] = [];
  const a = (angle * Math.PI) / 180, ux = Math.cos(a), uy = Math.sin(a), nx = -uy, ny = ux;
  const reach = Math.hypot(w, d);
  for (let k = -reach; k <= reach; k += step) {
    // the line through k along the normal, clipped to the box by its parameter along the line
    let t0 = -Infinity, t1 = Infinity;
    for (const [lo, hi, o, dir] of [[-w / 2, w / 2, k * nx, ux], [-d / 2, d / 2, k * ny, uy]] as const) {
      if (Math.abs(dir) < 1e-9) {
        if (o < lo || o > hi) { t0 = Infinity; break; }
      } else {
        const p = (lo - o) / dir, q = (hi - o) / dir;
        t0 = Math.max(t0, Math.min(p, q));
        t1 = Math.min(t1, Math.max(p, q));
      }
    }
    if (t0 < t1) out.push([{ x: k * nx + ux * t0, y: k * ny + uy * t0 }, { x: k * nx + ux * t1, y: k * ny + uy * t1 }]);
  }
  return out;
}

/** The heating and air of a storey. */
export function heatingPrims(b: ResolvedBuilding, storey: string, role: TradeRole, ratio: number): Prim[] {
  if (role === "off") return [];
  const active = role === "active";
  const opacity = active ? undefined : GHOST;
  const base = (r: string, source: string) => ({ layer: "convention" as const, role: r, source, ...(opacity !== undefined ? { opacity } : {}) });
  const out: Prim[] = [];

  for (const l of b.lines.filter((x) => x.system === "hvac" && x.storey === storey)) out.push(...duct(l, base("duct", `lines/${l.line}`), ratio));

  for (const f of b.fittings.filter((x) => x.system === "hvac" && x.storey === storey)) {
    const src = `fittings/${f.fitting}`;
    if (REGISTERS.has(f.kind)) {
      const supply = f.kind.startsWith("supply");
      const ink = supply ? SUPPLY : RETURN;
      const w = f.width || 300 * MM, d = f.depth || 100 * MM;
      for (const [p, q] of hatch(w, d, supply ? 45 : 0, supply ? 90 * MM : 70 * MM)) out.push({ ...base("register-hatch", src), t: "line", pts: [turn(f.at, f.rotation, p.x, p.y), turn(f.at, f.rotation, q.x, q.y)], weight: 0.15, stroke: ink });
      out.push({ ...base("register", src), t: "line", pts: rect(f.at, f.rotation, w, d), closed: true, weight: 0.25, stroke: ink });
    } else if (f.kind === "thermostat") {
      out.push({ ...base("thermostat", src), t: "area", ring: ring(f.at, 110 * MM), holes: [], fill: "#ffffff", weight: 0.25, stroke: ACCENT });
      out.push({ ...base("thermostat-text", src), t: "text", at: f.at, text: "T", size: 2.5, anchor: "middle", bold: true, weight: 0, stroke: ACCENT });
    } else {
      out.push(...equipment(f, active, base("equipment", src)));
    }
  }
  return out;
}

/** A piece of equipment: its footprint, a fan, and while the trade is worked on its tag under it. */
function equipment(f: FittingSolid, active: boolean, b: { layer: "convention"; role: string; source: string; opacity?: number }): Prim[] {
  const { w, d } = equipmentFootprint(f);
  const out: Prim[] = [{ ...b, t: "area", ring: rect(f.at, f.rotation, w, d), holes: [], fill: SOFT, weight: 0.25, stroke: ACCENT }];
  // the fan: a hub and four blades, in the footprint's own frame
  const r = Math.min(w, d) * 0.28;
  out.push({ ...b, role: "equipment-fan", t: "circle", c: f.at, r: Math.round(r * 0.22), fill: ACCENT, weight: 0, stroke: ACCENT });
  for (const deg of [0, 90, 180, 270]) {
    const blade = Array.from({ length: 10 }, (_, i) => { const a = (i / 10) * 2 * Math.PI; return turn(f.at, f.rotation + deg, Math.cos(a) * r * 0.28, -r * 0.55 + Math.sin(a) * r * 0.55); });
    out.push({ ...b, role: "equipment-fan", t: "area", ring: blade, holes: [], fill: ACCENT, weight: 0, stroke: ACCENT });
  }
  const tag = ABBR[f.kind];
  if (active && tag) {
    // under the footprint, level with the page (not turned with the equipment)
    out.push({ ...b, role: "equipment-tag", t: "text", at: { x: f.at.x, y: Math.round(f.at.y + Math.max(w, d) / 2 + 3 * 10 * 10) }, text: tag, size: 2.5, anchor: "middle", bold: true, weight: 0, stroke: "#5f5f5f" });
  }
  return out;
}

/** A duct: two lines either side of its run, and an arrow in the way the air goes along each stretch (the way the path runs). */
function duct(l: LineSolid, b: { layer: "convention"; role: string; source: string; opacity?: number }, ratio: number): Prim[] {
  const ink = l.kind === "return" ? RETURN : SUPPLY;
  const half = Math.max(70 * MM, (l.width / MM) * 0.85 * MM) / 2;
  const out: Prim[] = [];
  for (let i = 1; i < l.path.length; i++) {
    const a = l.path[i - 1]!, c = l.path[i]!;
    const len = Math.hypot(c.x - a.x, c.y - a.y);
    if (len < 1) continue;
    const ux = (c.x - a.x) / len, uy = (c.y - a.y) / len, nx = -uy * half, ny = ux * half;
    for (const k of [1, -1]) out.push({ ...b, t: "line", pts: [{ x: Math.round(a.x + nx * k), y: Math.round(a.y + ny * k) }, { x: Math.round(c.x + nx * k), y: Math.round(c.y + ny * k) }], weight: 0.22, stroke: ink });
    const m = { x: (a.x + c.x) / 2, y: (a.y + c.y) / 2 }, s = 110 * MM;
    const tri = [{ x: m.x + ux * s, y: m.y + uy * s }, { x: m.x - ux * s * 0.4 - uy * s * 0.55, y: m.y - uy * s * 0.4 + ux * s * 0.55 }, { x: m.x - ux * s * 0.4 + uy * s * 0.55, y: m.y - uy * s * 0.4 - ux * s * 0.55 }].map((p) => ({ x: Math.round(p.x), y: Math.round(p.y) }));
    out.push({ ...b, role: "duct-flow", t: "area", ring: tri, holes: [], fill: ink, weight: 0, stroke: ink });
  }
  void ratio;
  return out;
}
