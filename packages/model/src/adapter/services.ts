import type { ImportLossCode } from "./import-losses";
/**
 * Services, the rest of them (contract v1.6), between today's shape and the model: electrical devices, panels, circuits and wire runs; HVAC equipment, registers, thermostats, ducts and zones;
 * and the house's own record (site, envelope, climate, units, location). Two directions, kept side by side so that what one reads the other writes:
 *   `deriveServices` / `deriveSettings`: the model to today's elements (the adapter, `engine.ts`);
 *   `parseServices` / `parseSettings`: today's elements to what the importer puts in the model.
 *
 * What the model keeps of a fitting is its kind, its place, the way it faces, the height of its centre, its footprint, a few numbers named by the catalogue, and what it is wired to. What it
 * does NOT keep, because it is found from the walls and the faces each time: the wall a thing hangs on (the wall nearest its place, within the wall's thickness), the distance along that wall,
 * the side of the wall it is on (from the way it faces), and the room it serves (the space whose face is in front of it). A thing that hangs on a wall faces into its room.
 */
import type { Point2 } from "@hearth/engine/src/core/geometry/points";
import type { HouseElement } from "@hearth/engine/src/core/model/elements";
import type { HouseSettings } from "@hearth/engine/src/core/model/settings";
import type { ElectricalCircuitElement, ElectricalDeviceElement, ElectricalPanelElement, ElectricalWireRunElement } from "@hearth/engine/src/systems/electrical/elements";
import { CABLE_TYPES, isElectricalCircuit, isElectricalDevice, isElectricalPanel, isElectricalWireRun } from "@hearth/engine/src/systems/electrical/elements";
import type { HvacDuctElement, HvacEquipmentElement, HvacRegisterElement, HvacThermostatElement, HvacZoneElement } from "@hearth/engine/src/systems/hvac/elements";
import { isHvacDuct, isHvacEquipment, isHvacRegister, isHvacThermostat, isHvacZone } from "@hearth/engine/src/systems/hvac/elements";
import { FITTING_KINDS, knownFitting } from "../catalogue";
import { spaceOfFace } from "../derive";
import { facesOf, inFace, type StoreyFaces } from "../faces";
import { dist, type P } from "../geometry";
import { alongRun, wallRuns } from "../runs";
import type { Doc, Fitting, House } from "../schema/shapes";

const mm = (tenths: number): number => tenths / 10;
const pt = (p: P): Point2 => ({ x: mm(p.x), y: mm(p.y) });
const tenths = (v: number): number => Math.round(v * 10);
const ptT = (p: { x: number; y: number }): P => ({ x: tenths(p.x), y: tenths(p.y) });
const byId = <T extends { id: string }>(a: T, b: T): number => (a.id < b.id ? -1 : 1);

/** How far from a wall's face (beyond half its thickness) a thing is still hung on it: a hundred millimetres, in tenths. A device sits on the face of its wall, a little proud of it. */
export const HOST_REACH = 1000;

const HVAC_EQUIPMENT = FITTING_KINDS.hvac.filter((k) => !["supply-floor", "supply-ceiling", "supply-wall", "return-wall", "return-ceiling", "thermostat"].includes(k));
const HVAC_REGISTERS = ["supply-floor", "supply-ceiling", "supply-wall", "return-wall", "return-ceiling"];
/** `NM-B 14/2` to `nm-b-14-2`, and back. */
export const cableId = (t: string): string => t.toLowerCase().replace(/[^a-z0-9]+/g, "-");
const CABLE_OF = new Map<string, string>(CABLE_TYPES.map((t) => [cableId(t), t]));

// ---- What the walls and the faces say about a fitting ------------------------------------------------------------------------

export interface Where {
  wall?: { id: string; offset: number; side: -1 | 1 };
  room?: string;
}

/** The wall a fitting hangs on and the room it serves, from the document as it is. */
export function whereIs(doc: Doc, f: Pick<Fitting, "storey" | "at" | "rotation"> & { host?: string }, faces: StoreyFaces = facesOf(doc, f.storey)): Where {
  let best: { id: string; d: number; offset: number; side: -1 | 1; dir: P } | undefined;
  for (const w of Object.values(doc.walls).sort(byId)) {
    if (w.storey !== f.storey || w.role.kind === "soft" || w.role.kind === "outdoor-edge" || w.role.kind === "guard") continue;
    const a = doc.nodes[w.a]?.at;
    const b = doc.nodes[w.b]?.at;
    if (!a || !b) continue;
    const len = dist(a, b);
    if (len === 0) continue;
    const t = ((f.at.x - a.x) * (b.x - a.x) + (f.at.y - a.y) * (b.y - a.y)) / (len * len);
    // (the wall the author named is allowed to be hung at its very end, as far past it as it is thick: a device at a wall's corner stands a little beyond the wall's end)
    if ((t < 0 || t > 1) && w.id !== f.host) continue;
    const tc = Math.max(0, Math.min(1, t));
    const foot = { x: a.x + (b.x - a.x) * tc, y: a.y + (b.y - a.y) * tc };
    const d = dist(foot, f.at);
    const reach = (doc.wallTypes[w.type]?.thickness ?? 0) / 2 + HOST_REACH;
    if (d > reach) continue;
    // the wall the author named wins where it is in reach: two walls near a corner are not the same wall
    if (best && best.id === f.host) continue;
    if (best && d >= best.d && w.id !== f.host) continue;
    const face = (f.rotation * Math.PI) / 180;
    const left = { x: -(b.y - a.y) / len, y: (b.x - a.x) / len };
    // The side of the wall it is on is the side it stands on; a thing set in the wall itself (on its centreline) faces the way it is turned.
    const across = (f.at.x - foot.x) * left.x + (f.at.y - foot.y) * left.y;
    const side: -1 | 1 = Math.abs(across) > 10 ? (across > 0 ? 1 : -1) : Math.cos(face) * left.x + Math.sin(face) * left.y >= 0 ? 1 : -1;
    best = { id: w.id, d, offset: tc * len, side, dir: left };
  }
  const out: Where = {};
  let probe: P = f.at;
  if (best) {
    out.wall = { id: best.id, offset: best.offset, side: best.side };
    // The room it serves is the one in front of the wall: a little way out from the face, on the side it faces.
    const w = doc.walls[best.id]!;
    const out_ = (doc.wallTypes[w.type]?.thickness ?? 0) / 2 + 50;
    probe = { x: Math.round(f.at.x + best.dir.x * best.side * out_), y: Math.round(f.at.y + best.dir.y * best.side * out_) };
  }
  const roomAt = (p: P): string | undefined => {
    for (const face of faces.faces) {
      if (!inFace(face, p)) continue;
      const s = spaceOfFace(doc, face);
      return s && !s.upper ? s.space.id : undefined;
    }
    return undefined;
  };
  const room = roomAt(f.at) ?? roomAt(probe);
  if (room) out.room = room;
  return out;
}

// ---- The model to today's elements ------------------------------------------------------------------------------------------

const KNOWN_SYSTEMS_OF: Record<string, true> = { electrical: true, hvac: true };

const endId = (e: { fitting: string } | { line: string }): string => ("fitting" in e ? e.fitting : e.line);

export function deriveServices(doc: Doc): HouseElement[] {
  const out: HouseElement[] = [];
  const faces = new Map<string, StoreyFaces>();
  // What a fitting hangs on, to today's shape, is a whole wall: the run its piece belongs to, measured from the run's start, and the side turned if the piece is drawn the other way round.
  const runs = wallRuns(doc);
  const where = (f: Fitting): Where => {
    if (!faces.has(f.storey)) faces.set(f.storey, facesOf(doc, f.storey));
    const w = whereIs(doc, f, faces.get(f.storey)!);
    if (!w.wall) return w;
    const run = runs.of.get(w.wall.id as never);
    const piece = run?.pieces.find((p) => p.id === w.wall!.id);
    if (!run || !piece) return w;
    return { ...w, wall: { id: run.id, offset: alongRun(run, w.wall.id as never, w.wall.offset), side: piece.reversed ? ((-w.wall.side) as -1 | 1) : w.wall.side } };
  };
  const n = (f: Fitting, k: string): number | undefined => f.numbers[k];
  for (const f of Object.values(doc.fittings).sort(byId)) {
    const w = where(f);
    // The wall the thing hangs on is handed back always, and the place along it only where the old house gave one (`wall-offset`): today's shape puts a thing that has a place along a wall at that
    // place on the wall's centreline, so a thing the old house gave no place (a panel that named its wall and stood 150 mm off it) slid onto the wall, off the cable that ended at it. Without the
    // place along the wall, it stands at its position and is still known to be on the wall.
    const host = w.wall ? { wallId: w.wall.id, ...(f.numbers["wall-offset"] ? { offsetMm: mm(w.wall.offset) } : {}) } : {};
    const base = { id: f.id, levelId: f.storey, ...(f.label ? { name: f.label } : {}) };
    if (f.system === "electrical" && f.kind === "panel") {
      const panel: ElectricalPanelElement = { ...base, kind: "electrical.panel", systemId: "electrical", position: pt(f.at), ...host, mainAmps: (n(f, "main-amps") ?? 200) as ElectricalPanelElement["mainAmps"], spaces: n(f, "spaces") ?? 40, name: f.label ?? "Panel" };
      out.push(panel);
    } else if (f.system === "electrical") {
      const device: ElectricalDeviceElement = {
        ...base,
        kind: "electrical.device",
        systemId: "electrical",
        deviceType: f.kind as ElectricalDeviceElement["deviceType"],
        position: pt(f.at),
        ...host,
        ...(w.wall ? { hostId: w.wall.id } : {}),
        mountHeightMm: mm(f.elevation),
        ...(f.circuit ? { circuitId: f.circuit } : {}),
        wattsOrVa: n(f, "watts") ?? 0,
        // The room it serves and the side of the wall it faces are the author's to name, and most devices never name them: the engine then finds them from the device's place (`deviceRoom`,
        // `wallMountPose`). The model finds them too (`whereIs`) but hands them back only where the author named them (`room-named`, `side-named`): giving them to a device that had none made the
        // engine's `room-face` rule judge a pair nobody stated (3,034 devices in the company houses).
        ...(w.room && f.numbers["room-named"] ? { roomId: w.room } : {}),
        ...(w.wall && f.numbers["side-named"] ? { wallSide: w.wall.side } : {}),
        ...(f.controls ? { controlledByIds: [...f.controls] } : {}),
        ...(f.label ? { label: f.label } : {}),
      };
      out.push(device);
    } else if (f.system === "hvac" && f.kind === "thermostat") {
      const t: HvacThermostatElement = { ...base, kind: "hvac.thermostat", systemId: "hvac", position: pt(f.at), ...host, ...(f.zone ? { zoneId: f.zone } : {}), mountHeightMm: mm(f.elevation) };
      out.push(t);
    } else if (f.system === "hvac" && HVAC_REGISTERS.includes(f.kind)) {
      const r: HvacRegisterElement = { ...base, kind: "hvac.register", systemId: "hvac", registerType: f.kind as HvacRegisterElement["registerType"], position: pt(f.at), sizeMm: [mm(f.width), mm(f.depth)], cfmDesign: n(f, "cfm") ?? 100, ...(w.room ? { roomId: w.room } : {}), elevationMm: mm(f.elevation) };
      out.push(r);
    } else if (f.system === "hvac" && HVAC_EQUIPMENT.includes(f.kind)) {
      const e: HvacEquipmentElement = {
        ...base,
        kind: "hvac.equipment",
        systemId: "hvac",
        equipmentType: f.kind as HvacEquipmentElement["equipmentType"],
        position: pt(f.at),
        rotation: f.rotation,
        ...(n(f, "capacity-w") !== undefined ? { capacityKw: n(f, "capacity-w")! / 1000 } : {}),
        ...(n(f, "capacity-btuh") !== undefined ? { capacityBtuh: n(f, "capacity-btuh")! } : {}),
        ...(n(f, "cfm") !== undefined ? { cfm: n(f, "cfm")! } : {}),
        ...host,
        elevationMm: mm(f.elevation),
      };
      out.push(e);
    }
  }
  for (const c of Object.values(doc.circuits).sort(byId)) {
    const panel = doc.fittings[c.panel];
    const circuit: ElectricalCircuitElement = { id: c.id, hostId: c.panel, kind: "electrical.circuit", systemId: "electrical", levelId: panel?.storey ?? Object.keys(doc.storeys)[0] ?? "", panelId: c.panel, breakerAmps: c.amps as ElectricalCircuitElement["breakerAmps"], poles: c.poles, wireGauge: c.gauge as ElectricalCircuitElement["wireGauge"], protection: c.protection, label: c.label, slot: c.slot };
    out.push(circuit);
  }
  for (const l of Object.values(doc.lines).sort(byId)) {
    const pts = l.path.map(pt);
    if (l.system === "hvac") {
      const round = l.height === 0;
      const d: HvacDuctElement = {
        id: l.id,
        kind: "hvac.duct",
        systemId: "hvac",
        levelId: l.storey,
        points: pts,
        ductType: l.kind as HvacDuctElement["ductType"],
        shape: round ? "round" : "rectangular",
        ...(round ? { diameterMm: mm(l.width) } : { sizeMm: [mm(l.width), mm(l.height)] as [number, number] }),
        ...(l.numbers["diameter"] !== undefined && !round ? { diameterMm: mm(l.numbers["diameter"]) } : {}),
        ...(l.numbers["size-w"] !== undefined && round ? { sizeMm: [mm(l.numbers["size-w"]), mm(l.numbers["size-h"] ?? 0)] as [number, number] } : {}),
        material: l.material as HvacDuctElement["material"],
        elevationMm: mm(l.elevation),
        ...(l.from ? { fromId: endId(l.from) } : {}),
        ...(l.to ? { toId: endId(l.to) } : {}),
      };
      out.push(d);
    } else if (l.system === "electrical") {
      const r: ElectricalWireRunElement = {
        id: l.id,
        ...(l.circuit ? { hostId: l.circuit } : {}),
        kind: "electrical.wire-run",
        systemId: "electrical",
        levelId: l.storey,
        points: pts,
        ...(l.circuit ? { circuitId: l.circuit } : {}),
        gauge: (l.numbers["gauge"] ?? 14) as ElectricalWireRunElement["gauge"],
        cableType: (CABLE_OF.get(l.kind) ?? l.kind) as ElectricalWireRunElement["cableType"],
        ...(l.from ? { fromId: endId(l.from) } : {}),
        ...(l.to ? { toId: endId(l.to) } : {}),
      };
      out.push(r);
    }
  }
  for (const z of Object.values(doc.zones).sort(byId)) {
    const first = z.spaces.map((s) => doc.spaces[s]).find(Boolean);
    const zone: HvacZoneElement = { id: z.id, kind: "hvac.zone", systemId: "hvac", levelId: first?.storey ?? Object.keys(doc.storeys)[0] ?? "", name: z.name, roomIds: z.spaces.filter((s) => doc.spaces[s]), ...(z.equipment ? { equipmentId: z.equipment } : {}) };
    out.push(zone);
  }
  void KNOWN_SYSTEMS_OF;
  return out;
}

/**
 * The settings of the derived house. A house with a record says exactly what the record says: nothing is made up (a house that never named its place is not in Calgary: the derived
 * house names none, and the rules that need a place ask for it). A house with no record at all (the slice houses, made in the model for the pictures) keeps what the slice has always said.
 */
export function deriveSettings(doc: Doc, base: HouseSettings): HouseSettings {
  const h: House | undefined = doc.house["house"];
  if (!h) return base;
  void base;
  const out: Record<string, unknown> = {};
  if (h.entranceDressing) out["entranceDressing"] = h.entranceDressing;
  if (h.climate) out["climate"] = h.climate;
  if (h.currency) out["currency"] = h.currency;
  if (h.units) out["units"] = h.units;
  if (h.buildingCode) out["buildingCode"] = h.buildingCode;
  if (h.location) out["location"] = { country: h.location.country, ...(h.location.region ? { region: h.location.region } : {}) };
  if (h.engineering) out["engineering"] = { ...h.engineering };
  if (h.approval) out["approval"] = { ...h.approval };
  if (h.site) {
    const s = h.site;
    out["site"] = {
      ...(s.boundary ? { boundary: s.boundary.map(pt) } : {}),
      ...(s.streetEdge !== undefined ? { streetEdge: s.streetEdge } : {}),
      ...(s.northDeg !== undefined ? { northDeg: s.northDeg } : {}),
      ...(s.setbacks ? { setbacks: { ...(s.setbacks.front !== undefined ? { frontMm: mm(s.setbacks.front) } : {}), ...(s.setbacks.side !== undefined ? { sideMm: mm(s.setbacks.side) } : {}), ...(s.setbacks.rear !== undefined ? { rearMm: mm(s.setbacks.rear) } : {}) } } : {}),
      ...(s.soil ? { soil: s.soil } : {}),
      ...(s.foundation ? { foundation: s.foundation } : {}),
      ...(s.water ? { water: s.water } : {}),
      ...(s.waste ? { waste: s.waste } : {}),
      ...(s.locality ? { locality: s.locality } : {}),
    };
  }
  if (h.envelope) {
    const part = (a: NonNullable<House["envelope"]>["wall"]) => (a ? { ...(a.preset ? { preset: a.preset } : {}), layers: a.layers.map((l) => ({ material: l.material, thicknessMm: mm(l.thickness) })) } : undefined);
    const e = h.envelope;
    out["envelope"] = { ...(e.wall ? { wall: part(e.wall) } : {}), ...(e.roof ? { roof: part(e.roof) } : {}), ...(e.floor ? { floor: part(e.floor) } : {}), ...(e.glazing ? { glazing: e.glazing } : {}) };
  }
  return out as HouseSettings;
}

// ---- Today's elements to the model ------------------------------------------------------------------------------------------

export interface FittingSpec {
  old: string;
  fitting: { id: string; storey: string; system: "electrical" | "hvac"; kind: string; at: P; rotation: number; elevation: number; width: number; depth: number; numbers: Record<string, number>; label?: string };
  /** What it names, by the old ids, resolved once everything has its new id. */
  circuit?: string;
  controls?: string[];
  zone?: string;
  /** What the old element said about where it was, to be set against what the model finds. */
  said: { wallId?: string; roomId?: string };
}

export interface LineSpec {
  old: string;
  line: { id: string; storey: string; system: "electrical" | "hvac"; kind: string; path: P[]; elevation: number; width: number; height: number; material: string; numbers: Record<string, number> };
  from?: string;
  to?: string;
  circuit?: string;
}

export interface CircuitSpec {
  old: string;
  id: string;
  panel: string;
  amps: number;
  poles: 1 | 2;
  gauge: number;
  protection: "none" | "gfci" | "afci" | "dual";
  label: string;
  slot: number;
}

export interface ZoneSpec {
  old: string;
  id: string;
  name: string;
  rooms: string[];
  equipment?: string;
}

export interface ParsedServices {
  fittings: FittingSpec[];
  lines: LineSpec[];
  circuits: CircuitSpec[];
  zones: ZoneSpec[];
  /** Elements of these kinds that could not be read (a kind the model has no name for, a level the house lacks): by old id and code. */
  skipped: { old: string; code: ImportLossCode; detail: string }[];
  /** Things that came across with a change the importer lists. */
  notes: { old: string; code: ImportLossCode; detail: string }[];
}

export interface ParseHelpers {
  storeyOf: (level: string) => string | undefined;
  make: (raw: string, prefix: string) => string;
  /** The direction, in whole degrees, a wall's left normal points, for a wall of the old house; undefined when the wall is not there. */
  wallNormal: (wallId: string, side: -1 | 1) => number | undefined;
  /** The point of a wall of the old house at a distance along it, in the old house's millimetres; undefined when the wall is not there. */
  wallPoint: (wallId: string, offsetMm: number) => { x: number; y: number } | undefined;
}

const legal = (s: string): string => s.toLowerCase().replace(/[^a-z0-9._-]/g, "_");
const whole = (deg: number): number => ((Math.round(deg) % 360) + 360) % 360;

export function parseServices(els: readonly HouseElement[], h: ParseHelpers): ParsedServices {
  const out: ParsedServices = { fittings: [], lines: [], circuits: [], zones: [], skipped: [], notes: [] };
  const skip = (old: string, code: ImportLossCode, detail: string) => out.skipped.push({ old, code, detail });
  let current = "";
  const nums = (o: Record<string, number | undefined>): Record<string, number> => {
    const r: Record<string, number> = {};
    for (const [k, v] of Object.entries(o)) {
      if (typeof v !== "number" || !Number.isFinite(v)) continue;
      r[k] = Math.round(v);
      if (Math.abs(Math.round(v) - v) > 1e-9) out.notes.push({ old: current, code: "fitting.number-rounded", detail: `${k} was not a whole number (${v}) and is kept as ${Math.round(v)}` });
    }
    return r;
  };
  const facing = (wallId: string | undefined, side: -1 | 1 | undefined): number => {
    if (!wallId || !side) return 0;
    const deg = h.wallNormal(wallId, side);
    return deg === undefined ? 0 : whole(deg);
  };
  for (const e of els) {
    current = e.id;
    if (isElectricalPanel(e) || isElectricalDevice(e) || isHvacEquipment(e) || isHvacRegister(e) || isHvacThermostat(e)) {
      const storey = h.storeyOf(e.levelId);
      if (!storey) {
        skip(e.id, "element.no-storey", "stands on a level the house does not have");
        continue;
      }
      let system: "electrical" | "hvac" = "hvac";
      let kind = "";
      let rotation = 0;
      let elevation = 0;
      let width = 0;
      let depth = 0;
      let numbers: Record<string, number> = {};
      let wallId: string | undefined;
      let roomId: string | undefined;
      let side: -1 | 1 | undefined;
      let label: string | undefined;
      const spec: Partial<FittingSpec> = {};
      if (isElectricalPanel(e)) {
        system = "electrical";
        kind = "panel";
        wallId = e.wallId;
        numbers = nums({ "main-amps": e.mainAmps, spaces: e.spaces, "wall-offset": e.wallId && (e as { offsetMm?: number }).offsetMm !== undefined ? 1 : undefined });
        label = e.name;
      } else if (isElectricalDevice(e)) {
        system = "electrical";
        kind = e.deviceType;
        if (!knownFitting(system, legal(kind))) {
          out.notes.push({ old: e.id, code: "fitting.electrical-unknown", detail: "its electrical fitting type is unknown" });
        }
        elevation = tenths(e.mountHeightMm);
        wallId = e.wallId;
        roomId = e.roomId;
        side = e.wallSide;
        numbers = nums({ watts: e.wattsOrVa, "room-named": e.roomId ? 1 : undefined, "side-named": e.wallSide ? 1 : undefined, "wall-offset": e.wallId && (e as { offsetMm?: number }).offsetMm !== undefined ? 1 : undefined });
        label = e.label ?? e.name;
        if (e.circuitId) spec.circuit = e.circuitId;
        if (e.controlledByIds?.length) spec.controls = [...e.controlledByIds];
      } else if (isHvacThermostat(e)) {
        kind = "thermostat";
        elevation = tenths(e.mountHeightMm);
        wallId = e.wallId;
        numbers = nums({ "wall-offset": e.wallId && (e as { offsetMm?: number }).offsetMm !== undefined ? 1 : undefined });
        label = e.name;
        if (e.zoneId) spec.zone = e.zoneId;
      } else if (isHvacRegister(e)) {
        kind = e.registerType;
        elevation = tenths(e.elevationMm);
        width = tenths(e.sizeMm[0]);
        depth = tenths(e.sizeMm[1]);
        roomId = e.roomId;
        numbers = nums({ cfm: e.cfmDesign });
        label = e.name;
      } else {
        kind = e.equipmentType;
        rotation = whole(e.rotation);
        elevation = tenths(e.elevationMm);
        wallId = e.wallId;
        numbers = nums({ "capacity-w": e.capacityKw === undefined ? undefined : e.capacityKw * 1000, "capacity-btuh": e.capacityBtuh, cfm: e.cfm, "wall-offset": e.wallId && (e as { offsetMm?: number }).offsetMm !== undefined ? 1 : undefined });
        label = e.name;
      }
      if (wallId && side) rotation = facing(wallId, side);
      else if (wallId && !side && (isElectricalPanel(e) || isHvacEquipment(e))) rotation = isHvacEquipment(e) ? rotation : 0;
      // Where it is: a thing hung on a wall is where the old house's rules find it, at its place along that wall (`wallId` and `offsetMm`), which can be a long way from the `position` it also carries
      // (a panel 1 m off, in the houses of this machine). A thing on no wall, or on a wall that is no longer there, is at its position.
      const along = wallId ? (e as { offsetMm?: number }).offsetMm : undefined;
      const hung = wallId && along !== undefined ? h.wallPoint(wallId, along) : undefined;
      if (wallId && hung && !side && (isElectricalDevice(e) || isElectricalPanel(e) || isHvacThermostat(e))) {
        const left = h.wallNormal(wallId, 1);
        if (left !== undefined) {
          const angle = left * Math.PI / 180;
          const across = (e.position.x - hung.x) * Math.cos(angle) + (e.position.y - hung.y) * Math.sin(angle);
          if (Math.abs(across) > 1) rotation = whole(left + (across < 0 ? 180 : 0));
        }
      }
      out.fittings.push({
        old: e.id,
        fitting: { id: h.make(e.id, "x"), storey, system, kind: legal(kind), at: ptT(hung ?? e.position), rotation, elevation, width, depth, numbers, ...(label ? { label: label.slice(0, 80) } : {}) },
        ...spec,
        said: { ...(wallId ? { wallId } : {}), ...(roomId ? { roomId } : {}) },
      });
    } else if (isHvacDuct(e)) {
      const storey = h.storeyOf(e.levelId);
      if (!storey) {
        skip(e.id, "element.no-storey", "stands on a level the house does not have");
        continue;
      }
      if (e.points.length < 2) {
        skip(e.id, "line.path", "a duct with fewer than two points");
        continue;
      }
      const round = e.shape === "round";
      const width = tenths(round ? (e.diameterMm ?? 100) : (e.sizeMm?.[0] ?? 100));
      const height = round ? 0 : tenths(e.sizeMm?.[1] ?? 100);
      // A duct that has both a diameter and a section keeps the one it is drawn by and the other as a number.
      const extras: Record<string, number> = {};
      if (!round && e.diameterMm !== undefined) extras["diameter"] = tenths(e.diameterMm);
      if (round && e.sizeMm) {
        extras["size-w"] = tenths(e.sizeMm[0]);
        extras["size-h"] = tenths(e.sizeMm[1]);
      }
      out.lines.push({ old: e.id, line: { id: h.make(e.id, "l"), storey, system: "hvac", kind: legal(e.ductType), path: e.points.slice(0, 256).map(ptT), elevation: tenths(e.elevationMm), width, height, material: e.material, numbers: extras }, ...(e.fromId ? { from: e.fromId } : {}), ...(e.toId ? { to: e.toId } : {}) });
    } else if (isElectricalWireRun(e)) {
      const storey = h.storeyOf(e.levelId);
      if (!storey) {
        skip(e.id, "element.no-storey", "stands on a level the house does not have");
        continue;
      }
      if (e.points.length < 2) {
        skip(e.id, "line.path", "a wire with fewer than two points");
        continue;
      }
      out.lines.push({ old: e.id, line: { id: h.make(e.id, "l"), storey, system: "electrical", kind: cableId(e.cableType), path: e.points.slice(0, 256).map(ptT), elevation: 0, width: 30, height: 0, material: "copper", numbers: { gauge: e.gauge } }, ...(e.fromId ? { from: e.fromId } : {}), ...(e.toId ? { to: e.toId } : {}), ...(e.circuitId ? { circuit: e.circuitId } : {}) });
    } else if (isElectricalCircuit(e)) {
      out.circuits.push({ old: e.id, id: h.make(e.id, "c"), panel: e.panelId, amps: e.breakerAmps, poles: e.poles, gauge: e.wireGauge, protection: e.protection, label: (e.label ?? "").slice(0, 80), slot: e.slot });
    } else if (isHvacZone(e)) {
      out.zones.push({ old: e.id, id: h.make(e.id, "z"), name: (e.name ?? "").slice(0, 80), rooms: [...e.roomIds], ...(e.equipmentId ? { equipment: e.equipmentId } : {}) });
    }
  }
  return out;
}

/** The old house's settings, as what the model keeps of them; the rest (the engineer's check and the office's approval, each a fingerprint of the old house) is for the importer to list. */
export function parseSettings(s: HouseSettings | undefined): { house: Omit<House, "id"> | null; unkept: string[] } {
  if (!s) return { house: null, unkept: [] };
  const house: Record<string, unknown> = {};
  const unkept: string[] = [];
  if (s.entranceDressing) house["entranceDressing"] = s.entranceDressing;
  if (s.climate) house["climate"] = s.climate;
  if (s.currency) house["currency"] = s.currency.slice(0, 8);
  if (s.units) house["units"] = s.units;
  if (s.buildingCode) house["buildingCode"] = s.buildingCode;
  if (s.location) {
    house["location"] = { country: s.location.country.slice(0, 8), ...(s.location.region ? { region: s.location.region.slice(0, 80) } : {}) };
    if ((s.location as { city?: string }).city) unkept.push("location.city");
  }
  if (s.site) {
    const o = s.site;
    const site: Record<string, unknown> = {};
    if (o.boundary && o.boundary.length >= 3) {
      const pts = o.boundary.slice(0, 256).map(ptT);
      if (pts.every((p) => Math.abs(p.x) <= 2_000_000 && Math.abs(p.y) <= 2_000_000)) site["boundary"] = pts;
      else unkept.push("site.boundary");
    }
    if (typeof o.streetEdge === "number" && o.streetEdge >= 0 && o.streetEdge <= 255) site["streetEdge"] = Math.round(o.streetEdge);
    if (typeof o.northDeg === "number") site["northDeg"] = Math.min(360, Math.max(0, o.northDeg));
    if (o.setbacks) {
      const sb: Record<string, number> = {};
      if (o.setbacks.frontMm !== undefined) sb["front"] = tenths(o.setbacks.frontMm);
      if (o.setbacks.sideMm !== undefined) sb["side"] = tenths(o.setbacks.sideMm);
      if (o.setbacks.rearMm !== undefined) sb["rear"] = tenths(o.setbacks.rearMm);
      if (Object.keys(sb).length) site["setbacks"] = sb;
    }
    for (const k of ["soil", "foundation", "water", "waste"] as const) if (o[k]) site[k] = String(o[k]).toLowerCase().replace(/[^a-z0-9._-]/g, "_");
    if (o.locality) site["locality"] = o.locality.slice(0, 120);
    if (Object.keys(site).length) house["site"] = site;
  }
  if (s.envelope) {
    const part = (a: { preset?: string; layers: { material: string; thicknessMm: number }[] } | undefined) => (a ? { ...(a.preset ? { preset: a.preset } : {}), layers: a.layers.slice(0, 24).map((l) => ({ material: legal(l.material), thickness: tenths(l.thicknessMm) })) } : undefined);
    const e = s.envelope;
    const env: Record<string, unknown> = {};
    for (const k of ["wall", "roof", "floor"] as const) if (e[k]) env[k] = part(e[k] as never);
    if (e.glazing) env["glazing"] = e.glazing;
    if (Object.keys(env).length) house["envelope"] = env;
  }
  // (v1.10) the engineer's check and the office's approval are kept as they were recorded; a field that is not text, or past its length, is left out and listed
  const keep = (name: "engineering" | "approval", fields: readonly [string, number][]): void => {
    const from = s[name] as Record<string, unknown> | undefined;
    if (!from) return;
    const out: Record<string, string> = {};
    for (const [k, most] of fields) {
      const v = from[k];
      if (typeof v === "string" && v.length > 0) {
        if (v.length <= most) out[k] = v;
        else unkept.push(`${name}.${k}`);
      }
    }
    if (Object.keys(out).length > 0) house[name] = out;
  };
  keep("engineering", [["confirmedFor", 80], ["confirmedOn", 40], ["engineer", 120]]);
  keep("approval", [["approvedFor", 80], ["approvedOn", 40], ["reference", 120]]);
  return { house: Object.keys(house).length ? (house as Omit<House, "id">) : null, unkept };
}

export const isService = (e: { kind: string }): boolean =>
  isElectricalPanel(e as HouseElement) || isElectricalDevice(e as HouseElement) || isElectricalCircuit(e as HouseElement) || isElectricalWireRun(e as HouseElement) || isHvacEquipment(e) || isHvacRegister(e) || isHvacDuct(e) || isHvacThermostat(e) || isHvacZone(e);
