/**
 * The heating and cooling analyses as a product of the resolved building and its document: what each room loses and gains (the room loads, worked from its outline, the outside edges and windows
 * it has and the envelope round it), how much air each duct has to carry and can, and which thermostats serve each zone. The engine owns the algorithms (`@hearth/engine/hvac`); this gives them the
 * building's facts. Loads are held in milliwatts and areas in square centimetres: the building holds whole numbers.
 */
import type { Doc } from "@hearth/model";
import { HVAC_REGISTER_TYPES, ductCapacityIn, ductDemandIn, houseLoadIn, siteNorthDeg, type FlowDuct, type FlowRegister, type LoadRoomFact, type LoadWindowFact } from "@hearth/engine/hvac";
import { resolveEnvelope } from "../envelope";
import { wholeWallPlan } from "../services/plan";
import type { Product, Pt, ResolvedBuilding } from "../types";

export interface RoomLoadFact extends Product {
  room: string;
  storey: string;
  conditioned: boolean;
  /** Square centimetres. */
  area: number;
  /** The edges of the room that face outside, millimetres. */
  exteriorWall: number;
  /** The windows in them, square centimetres. */
  window: number;
  /** Milliwatts. */
  heating: number;
  cooling: number;
}
export interface DuctFlowFact extends Product {
  line: string;
  storey: string;
  /** The air it has to carry, cubic feet a minute; and what its section can. */
  demand: number;
  capacity: number;
  /** Tenths of a millimetre. */
  length: number;
}
export interface ZoneFact extends Product {
  zone: string;
  name: string;
  /** The storey of its first room, if it has one. */
  storey: string | null;
  spaces: string[];
  thermostats: string[];
}
export interface HvacProduct extends Product {
  method: "engine-hvac-v1";
  climate: string;
  /** The house's heating and cooling, milliwatts. */
  heating: number;
  cooling: number;
  rooms: RoomLoadFact[];
  ducts: DuctFlowFact[];
  zones: ZoneFact[];
}
export const emptyHvac = (): HvacProduct => ({ id: "hvac/building", key: "hvac/building", source: [], method: "engine-hvac-v1", climate: "mixed", heating: 0, cooling: 0, rooms: [], ducts: [], zones: [] });
const mm = (p: Pt): { x: number; y: number } => ({ x: p.x / 10, y: p.y / 10 });
const byId = (a: { id: string }, c: { id: string }): number => (a.id < c.id ? -1 : a.id > c.id ? 1 : 0);
const milli = (w: number): number => Math.round(w * 1000);
const refId = (e: { fitting: string } | { line: string } | null): string | undefined => (e ? ("fitting" in e ? `fitting:${e.fitting}` : `line:${e.line}`) : undefined);

export function resolveHvac(b: ResolvedBuilding, doc: Doc): HvacProduct {
  const out = emptyHvac();
  const plan = wholeWallPlan(b, doc);
  const env = resolveEnvelope(b);
  out.climate = env.climate;
  out.source = [...new Set([...b.fittings.filter((f) => f.system === "hvac"), ...b.lines.filter((l) => l.system === "hvac")].flatMap((p) => p.source))].sort();
  const fact = (id: string, source: string[]): Product => ({ id: `hvac/${id}`, key: out.key, source });

  // Room loads.
  const levels = [...plan.levels].sort((x, y) => x.order - y.order);
  const rooms: LoadRoomFact[] = plan.rooms.map((r) => ({ id: r.id, name: r.name, roomType: r.roomType, levelId: r.levelId, polygon: r.polygon, tags: r.tags }));
  const windows: LoadWindowFact[] = plan.openings.filter((o) => o.kind === "window").flatMap((o) => {
    const wall = plan.wall(o.wallId);
    if (!wall) return [];
    const len = Math.hypot(wall.b.x - wall.a.x, wall.b.y - wall.a.y) || 1;
    const t = (o.offsetMm + o.widthMm / 2) / len;
    return [{ levelId: o.levelId, wallA: wall.a, wallB: wall.b, centre: { x: wall.a.x + (wall.b.x - wall.a.x) * t, y: wall.a.y + (wall.b.y - wall.a.y) * t }, widthMm: o.widthMm, heightMm: o.heightMm }];
  });
  const load = houseLoadIn({ climate: env.climate, u: env.u, northDeg: siteNorthDeg(b.house.site as Parameters<typeof siteNorthDeg>[0]), levels: levels.map((l) => ({ id: l.id, heightMm: l.heightMm })), rooms, windows });
  const roomOf = new Map(rooms.map((r) => [r.id, r]));
  for (const l of load.rooms) {
    const room = roomOf.get(l.roomId)!;
    out.rooms.push({ ...fact(`room/${l.roomId}`, [`spaces/${l.roomId}`]), room: l.roomId, storey: room.levelId, conditioned: l.conditioned, area: Math.round(l.areaM2 * 10000), exteriorWall: Math.round(l.exteriorWallM * 1000), window: Math.round(l.windowM2 * 10000), heating: milli(l.heatingW), cooling: milli(l.coolingW) });
  }
  out.heating = milli(load.heatingW);
  out.cooling = milli(load.coolingW);

  // The air each duct carries.
  const registerKinds = new Set<string>(HVAC_REGISTER_TYPES);
  const registers: FlowRegister[] = b.fittings.filter((f) => f.system === "hvac" && registerKinds.has(f.kind)).map((f) => ({ id: `fitting:${f.fitting}`, levelId: f.storey, position: mm(f.at), cfm: f.numbers["cfm"] ?? 100 }));
  const ductLines = b.lines.filter((l) => l.system === "hvac");
  const ducts: FlowDuct[] = ductLines.map((l) => ({ id: `line:${l.line}`, levelId: l.storey, direction: l.kind === "return" ? "return" as const : "supply" as const, from: refId(l.from), to: refId(l.to), origin: l.path[0] ? mm(l.path[0]) : undefined }));
  const demand = ductDemandIn(ducts, registers);
  for (const l of ductLines) {
    let length = 0;
    for (let i = 1; i < l.path.length; i += 1) length += Math.hypot(l.path[i]!.x - l.path[i - 1]!.x, l.path[i]!.y - l.path[i - 1]!.y);
    const round = l.height === 0;
    out.ducts.push({ ...fact(`duct/${l.line}`, [`lines/${l.line}`]), line: l.line, storey: l.storey, demand: Math.round(demand.get(`line:${l.line}`) ?? 0), capacity: Math.round(ductCapacityIn({ shape: round ? "round" : "rectangular", widthMm: l.width / 10, heightMm: l.height / 10 })), length: Math.round(length) });
  }

  // Zones and the thermostats that read them.
  for (const z of Object.values(doc.zones)) {
    const first = z.spaces.map((s) => doc.spaces[s]).find(Boolean);
    out.zones.push({ ...fact(`zone/${z.id}`, [`zones/${z.id}`]), zone: z.id, name: z.name, storey: first?.storey ?? null, spaces: [...z.spaces], thermostats: b.fittings.filter((f) => f.system === "hvac" && f.kind === "thermostat" && f.zone === z.id).map((f) => f.fitting).sort() });
  }
  for (const list of [out.rooms, out.ducts, out.zones] as { id: string }[][]) list.sort(byId);
  return out;
}
