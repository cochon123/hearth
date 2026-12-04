/**
 * The electrical layer of a plan, from the building's fittings and lines: the symbols of the devices and the panels, the cables between them, a smoke alarm and a CO alarm that stand together as
 * one. The roles are those of every trade (`trades.ts`): `active` in the trade's own colour with the tags of the receptacles, `ghost` faint, `off` not drawn.
 *
 * The symbols are the ones the layer has always drawn, at the size they have always had in the house (a receptacle a ring 220 mm across), in strokes of paper millimetres so that they read at
 * every ratio.
 */
import type { Prim } from "./plan";
import type { FittingSolid, LineSolid, Pt, ResolvedBuilding } from "./types";
import type { TradeRole } from "./trades";

const MM = 10;
const ACTIVE = "#e8c547";
const SAFETY = "#c45c5c";
const GHOST = 0.4;
const PEN = 0.3;
const FINE = 0.2;
const TEXT = 2.5;
const RECEPTACLES: Record<string, string | null> = { receptacle: null, "gfci-receptacle": "GFCI", "receptacle-20a": "20", "usb-receptacle": "USB", "range-outlet": "50", "dryer-outlet": "30" };
const SWITCHES: Record<string, string | null> = { switch: null, "three-way-switch": "3", dimmer: "D" };
const LIGHTING = new Set(["ceiling-light", "recessed-light", "pendant", "wall-sconce", "fan", "exterior-light"]);
const SAFETY_KINDS = new Set(["smoke-detector", "co-detector"]);
/** A smoke alarm and a CO alarm this near are drawn as one. */
const PAIR_REACH = 700 * MM;

const ring = (c: Pt, r: number, n = 20): Pt[] => Array.from({ length: n }, (_, i) => ({ x: Math.round(c.x + Math.cos((i / n) * 2 * Math.PI) * r), y: Math.round(c.y + Math.sin((i / n) * 2 * Math.PI) * r) }));
const box = (c: Pt, hw: number, hh: number): Pt[] => [{ x: c.x - hw, y: c.y - hh }, { x: c.x + hw, y: c.y - hh }, { x: c.x + hw, y: c.y + hh }, { x: c.x - hw, y: c.y + hh }];

/** The curve a cable is drawn with: each stretch bows a little (at most 90 mm, 8 % of its length), as a cable laid in a wall does. */
function curve(path: readonly Pt[]): Pt[] {
  const out: Pt[] = [path[0]!];
  for (let i = 1; i < path.length; i++) {
    const a = path[i - 1]!, b = path[i]!;
    const dx = b.x - a.x, dy = b.y - a.y;
    const len = Math.hypot(dx, dy) || 1;
    const bump = Math.min(90 * MM, len * 0.08);
    const c = { x: (a.x + b.x) / 2 + (-dy / len) * bump, y: (a.y + b.y) / 2 + (dx / len) * bump };
    for (let t = 1 / 6; t < 1; t += 1 / 6) {
      out.push({ x: Math.round((1 - t) * (1 - t) * a.x + 2 * (1 - t) * t * c.x + t * t * b.x), y: Math.round((1 - t) * (1 - t) * a.y + 2 * (1 - t) * t * c.y + t * t * b.y) });
    }
    out.push({ x: Math.round(b.x), y: Math.round(b.y) });
  }
  return out;
}

/** The electrical layer of a storey. */
export function electricalPrims(b: ResolvedBuilding, storey: string, role: TradeRole, ratio: number): Prim[] {
  if (role === "off") return [];
  const active = role === "active";
  const opacity = active ? undefined : GHOST;
  const base = (r: string, source: string) => ({ layer: "convention" as const, role: r, source, ...(opacity !== undefined ? { opacity } : {}) });
  const out: Prim[] = [];
  const fittings = b.fittings.filter((f) => f.system === "electrical" && f.storey === storey);
  const panels = new Set(fittings.filter((f) => f.kind === "panel").map((f) => f.fitting));

  for (const l of b.lines.filter((x) => x.system === "electrical" && x.storey === storey)) out.push(...wire(l, panels, base(`wire`, `lines/${l.line}`)));

  // a smoke alarm with a CO alarm near it is one symbol, in the middle of the two
  const smoke = fittings.filter((f) => f.kind === "smoke-detector"), co = fittings.filter((f) => f.kind === "co-detector");
  const paired = new Set<string>();
  const pairs: { at: Pt; ids: [string, string] }[] = [];
  for (const s of smoke) {
    let best: FittingSolid | null = null, bestD = PAIR_REACH;
    for (const c of co) {
      if (paired.has(c.fitting)) continue;
      const d = Math.hypot(c.at.x - s.at.x, c.at.y - s.at.y);
      if (d < bestD) { best = c; bestD = d; }
    }
    if (!best) continue;
    paired.add(best.fitting);
    paired.add(s.fitting);
    pairs.push({ at: { x: Math.round((s.at.x + best.at.x) / 2), y: Math.round((s.at.y + best.at.y) / 2) }, ids: [s.fitting, best.fitting] });
  }
  for (const f of fittings) {
    if (paired.has(f.fitting)) continue;
    out.push(...glyph(f, active, ratio, base(f.kind === "panel" ? "panel" : "device", `fittings/${f.fitting}`)));
  }
  for (const p of pairs) {
    const bs = base("device", `fittings/${p.ids[0]}`);
    out.push({ ...bs, t: "area", ring: ring(p.at, 160 * MM), holes: [], fill: "#ffffff", weight: FINE, stroke: SAFETY });
    out.push({ ...bs, t: "text", role: "device-text", at: { x: p.at.x, y: p.at.y - Math.round(0.9 * ratio * MM) }, text: "SD", size: 1.6, anchor: "middle", bold: true, weight: 0, stroke: SAFETY });
    out.push({ ...bs, t: "text", role: "device-text", at: { x: p.at.x, y: p.at.y + Math.round(0.9 * ratio * MM) }, text: "CO", size: 1.6, anchor: "middle", bold: true, weight: 0, stroke: SAFETY });
  }
  return out;
}

function wire(l: LineSolid, panels: ReadonlySet<string>, b: { layer: "convention"; role: string; source: string; opacity?: number }): Prim[] {
  if (l.path.length < 2) return [];
  const home = l.from && "fitting" in l.from && panels.has(l.from.fitting);
  const out: Prim[] = [];
  // the first stretch from a panel is the home run: dashed
  const first = home ? l.path.slice(0, 2) : [];
  const rest = home ? l.path.slice(1) : l.path;
  if (first.length >= 2) out.push({ ...b, t: "line", pts: curve(first), weight: PEN, stroke: ACTIVE, dash: [2.2, 1.6] });
  if (rest.length >= 2) out.push({ ...b, t: "line", pts: curve(rest), weight: PEN, stroke: ACTIVE });
  return out;
}

/** The symbol of one fitting at its place. `active`: the tags that print beside a receptacle. */
function glyph(f: FittingSolid, active: boolean, ratio: number, b: { layer: "convention"; role: string; source: string; opacity?: number }): Prim[] {
  const c = f.at;
  const ink = SAFETY_KINDS.has(f.kind) ? SAFETY : ACTIVE;
  const out: Prim[] = [];
  const area = (r: Pt[], fill = "#ffffff", weight = FINE) => out.push({ ...b, t: "area", ring: r, holes: [], fill, weight, stroke: ink });
  const line = (pts: Pt[], weight = FINE, closed = false) => out.push({ ...b, t: "line", pts, closed, weight, stroke: ink });
  const dot = (at: Pt, r: number) => out.push({ ...b, t: "circle", c: at, r, fill: ink, weight: 0, stroke: ink });
  const text = (at: Pt, s: string, size: number, bold = true) => out.push({ ...b, role: "device-text", t: "text", at, text: s, size, anchor: "middle", ...(bold ? { bold: true } : {}), weight: 0, stroke: ink });
  const p = (x: number, y: number): Pt => ({ x: c.x + x * MM, y: c.y + y * MM });
  const k = f.kind;
  if (k === "panel") {
    area(box(c, 140 * MM, 100 * MM));
    text(c, "P", TEXT);
  } else if (k in RECEPTACLES) {
    area(ring(c, 110 * MM));
    line([p(-40, -48), p(-40, 48)]);
    line([p(40, -48), p(40, 48)]);
    const tag = RECEPTACLES[k];
    if (active && tag) text(p(0, 198), tag, 1.8, false);
  } else if (k in SWITCHES) {
    area(ring(c, 90 * MM));
    text(c, "S", TEXT);
    const sub = SWITCHES[k];
    if (sub) text(p(52, 58), sub, 1.6, false);
  } else if (k === "ceiling-light") {
    out.push({ ...b, t: "line", pts: ring(c, 120 * MM), closed: true, weight: FINE, stroke: ink });
    line([p(-80, -80), p(80, 80)]);
    line([p(80, -80), p(-80, 80)]);
  } else if (k === "recessed-light") {
    out.push({ ...b, t: "line", pts: ring(c, 70 * MM), closed: true, weight: FINE, stroke: ink });
    dot(c, 16 * MM);
  } else if (k === "pendant") {
    line([p(0, -140), p(0, -90)]);
    out.push({ ...b, t: "line", pts: ring(p(0, 10), 90 * MM), closed: true, weight: FINE, stroke: ink });
  } else if (k === "wall-sconce" || k === "exterior-light") {
    // a quadratic from (-70, 40) over (0, -110) to (70, 40): the dome of a sconce
    const arc = Array.from({ length: 9 }, (_, i) => { const t = i / 8, u = 1 - t; return p(-70 * u * u + 70 * t * t, 40 * u * u + 2 * u * t * -110 + 40 * t * t); });
    line([...arc, arc[0]!], FINE, true);
    line([p(-50, 40), p(50, 40)]);
  } else if (k === "fan") {
    dot(c, 36 * MM);
    for (const deg of [0, 90, 180, 270]) {
      const r = (deg * Math.PI) / 180, cs = Math.cos(r), sn = Math.sin(r);
      line(Array.from({ length: 10 }, (_, i) => { const a = (i / 10) * 2 * Math.PI; const x = Math.cos(a) * 28, y = -90 + Math.sin(a) * 70; return p(x * cs - y * sn, x * sn + y * cs); }), 0.15, true);
    }
  } else if (k === "smoke-detector" || k === "co-detector") {
    area(ring(c, 120 * MM));
    text(c, k === "smoke-detector" ? "SD" : "CO", 1.8);
  } else if (k === "ev-charger") {
    area(box(c, 90 * MM, 110 * MM));
    text(c, "EV", 2);
  } else if (k === "disconnect") {
    area(box(c, 80 * MM, 100 * MM));
    text(c, "D", TEXT, false);
  } else if (k === "thermostat" || k === "doorbell") {
    area(box(c, 70 * MM, 70 * MM));
    text(c, k === "thermostat" ? "T" : "B", TEXT, false);
  } else {
    area(ring(c, 110 * MM));
    if (LIGHTING.has(k)) dot(c, 20 * MM);
    else line([p(-40, 0), p(40, 0)]);
  }
  void ratio;
  return out;
}
