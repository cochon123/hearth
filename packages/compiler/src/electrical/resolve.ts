/**
 * The electrical analyses as a product of the resolved building and its document: where each fitting hangs (the wall, the side, the room it serves), what each circuit carries and which of its cables
 * run back to its panel, which fittings are wired, and where a room's walls lack a receptacle. The engine owns the algorithms; the placement is the model's own (`whereIs`).
 */
import type { Doc } from "@hearth/model";
import { DEVICE_SPECS, HABITABLE_ROOM_TYPES, MIN_WALL_SPACE_MM, RECEPTACLE_TYPES, connectedWireIds, receptacleSpacingGapsIn, roomEdgesIn, wireTouchesIn, type SpacingDevice } from "@hearth/engine/services";
import { wholeWallPlan } from "../services/plan";
import type { LineSolid, Product, Pt, ResolvedBuilding } from "../types";
/** NEC 210.52 does not count a receptacle mounted above this height toward the wall-space rule. */
const RECEPTACLE_MAX_MOUNT_MM = 1700;

/**
 * NEC 210.52(A)(2) measures continuous wall space, however many wall elements make it up. The engine's spacing test takes the room edge wall by wall and ignores any piece shorter than 600 mm, so a side
 * built from short adjoining elements is never measured at all. True when some run of adjoining collinear walled pieces adds up to 600 mm or more while one of its pieces is shorter than that.
 */
function splitWallSpace(edges: readonly { a: Pt; b: Pt; length: number; wall: unknown }[]): boolean {
  const near = (p: Pt, q: Pt) => Math.hypot(p.x - q.x, p.y - q.y) <= 5;
  let total = 0, pieces = 0, short = false, flagged = false;
  let last: (typeof edges)[number] | null = null;
  const close = () => {
    if (pieces > 1 && short && total >= MIN_WALL_SPACE_MM) flagged = true;
    total = 0; pieces = 0; short = false;
  };
  for (const e of edges) {
    if (!e.wall) { close(); last = null; continue; }
    const collinear = last && near(last.b, e.a) && Math.abs((last.b.x - last.a.x) * (e.b.y - e.a.y) - (last.b.y - last.a.y) * (e.b.x - e.a.x)) <= 1e-3 * last.length * e.length;
    if (!collinear) close();
    total += e.length; pieces += 1;
    if (e.length < MIN_WALL_SPACE_MM) short = true;
    last = e;
  }
  close();
  return flagged;
}
export interface ElectricalFact {
  id: string;
  source: string[];
}
export interface CircuitFact extends ElectricalFact {
  circuit: string;
  panel: string;
  storey: string;
  amps: number;
  poles: 1 | 2;
  gauge: number;
  /** The thinnest conductor specified on the circuit or any of its cables. */
  highestGauge: number;
  /** What its breaker protects against: `none`, `gfci`, `afci` or `dual` (both). */
  protection: string;
  label: string;
  slot: number;
  /** What the fittings on it draw, volt-amperes. */
  load: number;
  fittings: string[];
  /** Its cables that run, touching end to end, back to the panel; and the rest. */
  connected: string[];
  disconnected: string[];
  /** Its fittings that a connected cable of their storey reaches; and the rest. */
  wired: string[];
  unwired: string[];
}
export interface SpacingFact extends ElectricalFact {
  room: string;
  storey: string;
  gaps: {
    start: number;
    end: number;
    at: Pt;
    wall: string | null;
    offset: number | null;
  }[];
}
/** What measuring a room's wall space found: the room's edges and how many have a wall behind them, whether a side is made of short adjoining pieces, the longest wall run out of a receptacle's reach (tenths) and how many such runs. */
export interface CoverageFact extends ElectricalFact {
  room: string;
  storey: string;
  edges: number;
  walled: number;
  splitWallSpace: boolean;
  longest: number;
  gaps: number;
}
export interface ElectricalProduct extends Product {
  method: "engine-electrical-v1";
  circuits: CircuitFact[];
  spacing: SpacingFact[];
  coverage: CoverageFact[];
}
export const emptyElectrical = (): ElectricalProduct => ({ id: "electrical/building", key: "electrical/building", source: [], method: "engine-electrical-v1", circuits: [], spacing: [], coverage: [] });
const tenth = (n: number): number => Math.round(n * 10);
const byId = <T extends {
  id: string;
}>(a: T, b: T): number => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
const mm = (p: Pt): {
  x: number;
  y: number;
} => ({ x: p.x / 10, y: p.y / 10 });
export function resolveElectrical(b: ResolvedBuilding, doc: Doc): ElectricalProduct {
  const out = emptyElectrical();
  const plan = wholeWallPlan(b, doc);
  const fit = (id: string, source: string[]): ElectricalFact => ({ id: `electrical/${id}`, source });
  out.source = [...new Set([...b.fittings, ...b.lines].flatMap((p) => p.source))].sort();
  const placementOf = new Map(b.placement.placements.map(p => [p.fitting, p]));
  const worldMm = (id: string) => mm(placementOf.get(id)!.at);
  // circuits
  const electrical = b.fittings.filter((f) => f.system === "electrical");
  const lines = b.lines.filter((l: LineSolid) => l.system === "electrical");
  for (const c of Object.values(doc.circuits).sort((x, y) => (x.id < y.id ? -1 : 1))) {
    const panel = b.fittings.find((f) => f.fitting === c.panel);
    const on = electrical.filter((f) => f.circuit === c.id && f.kind !== "panel");
    const wires = lines.filter((l) => l.circuit === c.id);
    const connected = connectedWireIds(plan, panel ? { id: panel.fitting, levelId: panel.storey, position: worldMm(panel.fitting) } : null, wires.map((l) => ({ id: l.line, levelId: l.storey, points: l.path.map(mm), fittingEnds: [l.from, l.to].flatMap(e => e && "fitting" in e ? [e.fitting] : []) })));
    const wireOf = new Map(wires.map((l) => [l.line, l]));
    const wired = on.filter((f) => [...connected].some((id) => { const l = wireOf.get(id)!; return l.storey === f.storey && wireTouchesIn({ points: l.path.map(mm) }, worldMm(f.fitting)); }));
    const highestGauge = wires.reduce((gauge, wire) => Math.max(gauge, wire.numbers["gauge"] ?? 14), c.gauge);
    // A stated appliance load can be higher than the catalogue allowance.
    const load = on.reduce((sum, f) => {
      const rated = DEVICE_SPECS[f.kind as keyof typeof DEVICE_SPECS]?.wattsOrVa ?? 0;
      return sum + Math.max(f.numbers["watts"] ?? 0, rated);
    }, 0);
    out.circuits.push({
      ...fit(`circuit/${c.id}`, [`circuits/${c.id}`]),
      circuit: c.id, panel: c.panel, storey: panel?.storey ?? b.storeys[0]?.id ?? "", amps: c.amps, poles: c.poles, gauge: c.gauge, highestGauge, protection: c.protection, label: c.label, slot: c.slot,
      load, fittings: on.map((f) => f.fitting).sort(),
      connected: [...connected].sort(), disconnected: wires.map((l) => l.line).filter((id) => !connected.has(id)).sort(),
      wired: wired.map((f) => f.fitting).sort(), unwired: on.filter((f) => !wired.includes(f)).map((f) => f.fitting).sort(),
    });
  }
  // receptacle spacing. A receptacle mounted above NEC 210.52's 1 700 mm does not count toward a wall's reach, so it is not counted here: the findings and the readiness ledger read the same gaps.
  const countable = (f: (typeof electrical)[number]) => f.elevation / 10 <= RECEPTACLE_MAX_MOUNT_MM;
  for (const room of plan.rooms) {
    // the wall space of a kitchen has its own counter rule, and a court open to the sky has no wall space to measure
    if (room.roomType === "kitchen" || room.tags?.includes("envelope:open-to-sky"))
      continue;
    const devices: SpacingDevice[] = electrical.filter((f) => f.storey === room.levelId && RECEPTACLE_TYPES.has(f.kind as never) && countable(f)).map((f) => {
      const p = placementOf.get(f.fitting)!;
      return {
        deviceType: f.kind, levelId: f.storey, // the room it serves (the old rooms reached the middle of the wall a receptacle stands on; the spaces end at its face)
        roomId: p.room, position: mm(f.at), worldPosition: worldMm(f.fitting)
      };
    });
    const edges = roomEdgesIn(plan, room);
    const gaps = receptacleSpacingGapsIn(plan, room, devices, edges);
    // what a room's walls are, for the readiness ledger: how many of its edges have a wall behind them, whether a side is built of short adjoining pieces that the measure skips, and the longest gap
    out.coverage.push({ ...fit(`coverage/${room.id}`, [`spaces/${room.id}`]), room: room.id, storey: room.levelId, edges: edges.length, walled: edges.filter((e) => e.wall).length, splitWallSpace: splitWallSpace(edges), longest: tenth(gaps.reduce((w, g) => Math.max(w, g.endMm - g.startMm), 0)), gaps: gaps.length });
    if (!HABITABLE_ROOM_TYPES.has(room.roomType as never) || gaps.length === 0)
      continue;
    out.spacing.push({ ...fit(`spacing/${room.id}`, [`spaces/${room.id}`]), room: room.id, storey: room.levelId, gaps: gaps.map((g) => ({ start: tenth(g.startMm), end: tenth(g.endMm), at: { x: tenth(g.position.x), y: tenth(g.position.y) }, wall: g.wallId ?? null, offset: g.offsetMm === undefined ? null : tenth(g.offsetMm) })) });
  }
  for (const list of [out.circuits, out.spacing, out.coverage] as {
    id: string;
  }[][])
    list.sort(byId);
  return out;
}
