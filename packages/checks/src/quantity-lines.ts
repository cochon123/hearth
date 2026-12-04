/**
 * The material list of a house, read off the compiler's building: the quantities reader's takeoff (`@hearth/quantities`, physical lines from the solids and the trades' products), counted the way the
 * build sheet counts and priced at the engine's own catalogue rates. Every line is a `QuantityLine`, which is what the build sheet, the exports, the studio and the AI's tools already read.
 *
 * What a line is. Its id is the one the old list gave it wherever the thing it counts still has one (`arch.qty.walls.ext.area`, `arch.qty.floor.<level>`, `elec.qty.breaker.20-1`), because a person's price
 * for a line is kept under its id. The elements a line names are the shape's (a wall the model cut into pieces is the one wall the shape draws, a storey is the level it stands for), so a selection
 * and an export say what the person drew; an id the shape has no element for is left out.
 *
 * How it is measured is the takeoff's: a wall's area is the faces of its solid net of its openings (one face of the assembly, as the rate is "per m² of face": the outside face of an outside wall, half
 * of both faces of an inside one), a floor is its plate, a roof is its planes in space, a pipe or a cable is its path. docs/rebuild/quantities-on-building.md says how each figure moved.
 */
import type { ResolvedBuilding, WallSolid } from "@hearth/compiler";
import { measure, type Fact, type Takeoff } from "@hearth/quantities";
import type { QuantityLine } from "@hearth/engine/src/core/quantities";
import { pluralize } from "@hearth/engine/src/core/text";
import { ARCH_RATES_USD, DOOR_CLASS_LABEL, windowUnitCostUsd, type DoorClass } from "@hearth/engine/src/systems/architecture/rates";
import { BOX_COST_USD, BREAKER_COST_USD, CABLE_COST_USD_PER_M, DEVICE_SPECS, PANEL_COST_USD, WIRE_WASTE } from "@hearth/engine/src/systems/electrical/catalog";
import type { CableType, ElectricalDeviceType } from "@hearth/engine/src/systems/electrical/elements";
import { cableId } from "@hearth/model/adapter";
import { FURNISHING_CATALOG, specFor as furnishingSpec } from "@hearth/engine/src/systems/furnishings/catalog";
import type { FurnishingType } from "@hearth/engine/src/systems/furnishings/catalog";
import { DUCT_MATERIAL_LABELS, DUCT_TYPE_LABELS, EQUIPMENT_LABELS, REGISTER_LABELS, UNIT_COST_USD } from "@hearth/engine/src/systems/hvac/catalog";
import { FIXTURE_COST_USD, FITTING_COST_USD, RUN_TYPE_LABELS, STACK_COST_USD, pipeUnitCostUsd, specFor as fixtureSpec } from "@hearth/engine/src/systems/plumbing/catalog";
import { FIXTURE_TYPES, type FixtureType, type PipeMaterial, type RunType } from "@hearth/engine/src/systems/plumbing/types";
import { STRUCTURE_RATES_USD } from "@hearth/engine/src/systems/structure/rates";
import { FINISH_MATERIALS } from "@hearth/engine/finishes";

const round1 = (n: number): number => Math.round(n * 10) / 10;
const round2 = (n: number): number => Math.round(n * 100) / 100;

/** What turns the building's ids into the shape's, and says which elements the shape has. */
export interface LineIds {
  back: (id: string) => string;
  has: (id: string) => boolean;
  /** Every stack of the shape that one stack of the building stands for. */
  stacks: (id: string) => string[];
  /** The element of the shape that is the finish somebody chose for a surface of a thing (`fin.<host>.<surface>` where the shape is derived, the id the old house gave it otherwise), if the shape has one. */
  finish: (host: string, surface: string) => string | undefined;
}

/**
 * The document entities a takeoff line or a product comes from (`walls/g_ext_0`), as the shape's element ids. `of` says which collection of the document: a wall's source names the openings in it as well,
 * and a line about walls is about the walls.
 */
function shapeIds(ids: LineIds, sources: readonly string[], of?: string): string[] {
  const out = new Set<string>();
  for (const s of sources) {
    const at = s.indexOf("/");
    if (of && s.slice(0, at) !== of) continue;
    const id = s.slice(at + 1);
    for (const shape of of === "stacks" ? ids.stacks(id) : [ids.back(id)]) if (ids.has(shape)) out.add(shape);
  }
  return [...out];
}

const sum = (facts: readonly Fact[]): number => facts.reduce((n, f) => n + f.quantity, 0);

/** Every system's lines, in the order the build sheet lists the systems. */
export function quantityLinesOf(b: ResolvedBuilding, ids: LineIds, takeoff: Takeoff = measure(b)): QuantityLine[] {
  const by = (group: string): Fact[] => takeoff.facts.filter((f) => f.group === group);
  const byPrefix = (prefix: string): Fact[] => takeoff.facts.filter((f) => f.group.startsWith(prefix));
  return [
    ...architecture(b, ids, takeoff, byPrefix, by),
    ...furnishings(b, ids),
    ...structure(b, ids, takeoff),
    ...plumbing(b, ids, takeoff),
    ...electrical(b, ids),
    ...hvac(b, ids),
    ...finishes(b, ids, takeoff),
  ];
}

// ---- Architecture ---------------------------------------------------------------------------------------------------------

function architecture(b: ResolvedBuilding, ids: LineIds, takeoff: Takeoff, byPrefix: (p: string) => Fact[], by: (g: string) => Fact[]): QuantityLine[] {
  const lines: QuantityLine[] = [];
  const outside = new Set(b.outside);

  // Walls, one face of the assembly net of openings: an outside wall by the face that looks outside, an inside wall by half of both its faces.
  const faceArea = (w: WallSolid, facing: "room" | "outside") => sum(byPrefix("wall.area/").filter((f) => f.product === w.id && f.group.endsWith(`/${facing}`)));
  const wallLine = (id: string, label: string, set: WallSolid[], area: (w: WallSolid) => number, rate: number) => {
    if (set.length === 0) return;
    lines.push({
      id,
      systemId: "architecture",
      kind: "wall",
      label,
      quantity: round1(set.reduce((n, w) => n + area(w), 0)),
      unit: "m²",
      unitCostUsd: rate,
      elementIds: shapeIds(ids, set.flatMap((w) => w.source), "walls"),
    });
  };
  const exterior = b.walls.filter((w) => outside.has(w.wall));
  const interior = b.walls.filter((w) => !outside.has(w.wall));
  wallLine("arch.qty.walls.ext.area", "Exterior walls, net of openings", exterior, (w) => faceArea(w, "outside") || (faceArea(w, "room") + faceArea(w, "outside")) / 2, ARCH_RATES_USD.externalWallM2);
  wallLine("arch.qty.walls.int.area", "Interior walls, net of openings", interior, (w) => (faceArea(w, "room") + faceArea(w, "outside")) / 2, ARCH_RATES_USD.internalWallM2);
  // The gable ends above the top plate: wall the roof's line makes (one face of it, as the rest).
  const gables = by("wall.gable-area");
  if (sum(gables) > 0) {
    lines.push({
      id: "arch.qty.walls.gable.area",
      systemId: "architecture",
      kind: "wall",
      label: "Gable ends above the top plate",
      quantity: round1(sum(gables) / 2),
      unit: "m²",
      unitCostUsd: ARCH_RATES_USD.externalWallM2,
      elementIds: shapeIds(ids, gables.flatMap((f) => f.source), "walls"),
    });
  }

  // The foundation under the lowest storey's outside walls.
  const lowest = [...b.storeys].sort((p, q) => p.floor - q.floor)[0];
  if (lowest) {
    const footing = exterior.filter((w) => w.storey === lowest.id);
    if (footing.length > 0) {
      const length = sum(byPrefix("wall.length/").filter((f) => footing.some((w) => w.id === f.product)));
      lines.push({ id: "arch.qty.foundation", systemId: "architecture", kind: "foundation", label: "Foundation under exterior walls", quantity: round2(length), unit: "m", unitCostUsd: ARCH_RATES_USD.foundationM, elementIds: shapeIds(ids, footing.flatMap((w) => w.source), "walls") });
    }
  }

  // Floors: the rooms of each storey (a stair is priced as its flight), as the building's rooms: each the space its walls enclose, less half of every wall round it.
  const stairSpaces = new Set(b.labels.filter((l) => l.use === "stair").map((l) => l.space));
  // (a space open to the sky has no floor structure: it is paved, and the paving is its finish, priced in full below)
  const skySpaces = new Set(b.labels.filter((l) => l.intent === "open-to-sky").map((l) => l.space));
  for (const storey of [...b.storeys].sort((p, q) => p.floor - q.floor)) {
    const rooms = b.rooms.filter((r) => r.part === "own" && r.storey === storey.id && !stairSpaces.has(r.space) && !skySpaces.has(r.space));
    if (rooms.length === 0) continue;
    const ground = storey.id === lowest?.id;
    lines.push({
      id: `arch.qty.floor.${ids.back(storey.id)}`,
      systemId: "architecture",
      kind: "floor",
      label: `${storey.name}: ${ground ? "slab on grade" : "floor structure"} and finish`,
      quantity: round1(sum(takeoff.facts.filter((f) => f.group.startsWith("room.area/") && rooms.some((r) => r.id === f.product)))),
      unit: "m²",
      unitCostUsd: ground ? ARCH_RATES_USD.groundFloorM2 : ARCH_RATES_USD.upperFloorM2,
      elementIds: shapeIds(ids, rooms.flatMap((r) => r.source), "spaces"),
    });
  }

  // A stair flight with its guard and handrail: one for each stair the building made.
  if (b.stairs.length > 0) {
    lines.push({ id: "arch.qty.stairs", systemId: "architecture", kind: "stair", label: "Stair flight with guard and handrail", quantity: b.stairs.length, unit: "ea", unitCostUsd: ARCH_RATES_USD.stairFlight, elementIds: shapeIds(ids, b.stairs.flatMap((s) => s.source)) });
  }

  // Doors by what they are, windows by size: the openings cut in the walls.
  const openings = b.walls.flatMap((w) => w.openings.map((o) => ({ o, w })));
  const classOf = (o: (typeof openings)[number]): DoorClass => (o.o.style === "opening" ? "opening" : outside.has(o.w.wall) ? "exterior" : o.o.style === "double" ? "double" : o.o.style === "sliding" ? "sliding" : "single");
  const doorGroups = new Map<DoorClass, typeof openings>();
  for (const x of openings.filter((x) => x.o.kind === "door")) doorGroups.set(classOf(x), [...(doorGroups.get(classOf(x)) ?? []), x]);
  for (const cls of Object.keys(DOOR_CLASS_LABEL) as DoorClass[]) {
    const list = doorGroups.get(cls);
    if (!list?.length) continue;
    lines.push({ id: `arch.qty.doors.${cls}`, systemId: "architecture", kind: "door", label: DOOR_CLASS_LABEL[cls], quantity: list.length, unit: "ea", unitCostUsd: ARCH_RATES_USD.door[cls], elementIds: shapeIds(ids, list.map((x) => `openings/${x.o.id}`)) });
  }
  const size = (o: (typeof openings)[number]["o"]) => ({ width: Math.round(Math.hypot(o.b.x - o.a.x, o.b.y - o.a.y) / 10), height: Math.round((o.head - o.sill) / 10) });
  const windowGroups = new Map<string, typeof openings>();
  for (const x of openings.filter((x) => x.o.kind === "window")) {
    const { width, height } = size(x.o);
    windowGroups.set(`${width}x${height}`, [...(windowGroups.get(`${width}x${height}`) ?? []), x]);
  }
  const keys = [...windowGroups.keys()].sort((p, q) => {
    const [pw, ph] = p.split("x").map(Number);
    const [qw, qh] = q.split("x").map(Number);
    return qw! * qh! - pw! * ph! || (p < q ? -1 : 1);
  });
  for (const key of keys) {
    const list = windowGroups.get(key)!;
    const { width, height } = size(list[0]!.o);
    lines.push({ id: `arch.qty.windows.${key}`, systemId: "architecture", kind: "window", label: `Window ${width} × ${height} mm`, quantity: list.length, unit: "ea", unitCostUsd: windowUnitCostUsd({ widthMm: width, heightMm: height }), elementIds: shapeIds(ids, list.map((x) => `openings/${x.o.id}`)) });
  }

  // Roofs: the planes in space.
  for (const roof of b.roofs) {
    const flat = roof.form === "flat" || roof.pitch <= 0;
    const surface = sum(by(`roof.surface/${roof.form}`).filter((f) => f.product === roof.id));
    const degrees = Math.round((Math.atan(roof.pitch / 1000) * 180) / Math.PI * 10) / 10;
    lines.push({
      id: `arch.qty.roof.${ids.back(roof.roof)}`,
      systemId: "architecture",
      kind: "roof",
      label: `${b.names[`roofs.${roof.roof}`] ?? "Roof"}: ${flat ? "flat roof membrane" : `${roof.form} roof, ${degrees}°`}`,
      quantity: round1(surface),
      unit: "m²",
      unitCostUsd: flat ? ARCH_RATES_USD.flatRoofM2 : ARCH_RATES_USD.pitchedRoofM2,
      elementIds: shapeIds(ids, [`roofs/${roof.roof}`]),
    });
  }
  return lines;
}

// ---- Furniture ------------------------------------------------------------------------------------------------------------

function furnishings(b: ResolvedBuilding, ids: LineIds): QuantityLine[] {
  const byKind = new Map<string, typeof b.furniture>();
  for (const f of b.furniture) byKind.set(f.kind, [...(byKind.get(f.kind) ?? []), f]);
  const lines: QuantityLine[] = [];
  for (const [kind, list] of byKind) {
    if (!(kind in FURNISHING_CATALOG)) continue;
    const spec = furnishingSpec(kind as FurnishingType);
    lines.push({ id: `furn.qty.${kind}`, systemId: "furnishings", kind: "furnishings.object", label: pluralize(list.length, spec.label), quantity: list.length, unit: "ea", unitCostUsd: spec.unitCostUsd, elementIds: shapeIds(ids, list.flatMap((f) => f.source)) });
  }
  return lines;
}

// ---- Structure ------------------------------------------------------------------------------------------------------------

function structure(b: ResolvedBuilding, ids: LineIds, takeoff: Takeoff): QuantityLine[] {
  const lines: QuantityLine[] = [];
  const beams = takeoff.facts.filter((f) => f.group.startsWith("beam.length/"));
  if (beams.length > 0) {
    lines.push({ id: "struct.qty.beams", systemId: "structure", kind: "beam", label: "Beams", quantity: round2(sum(beams)), unit: "m", unitCostUsd: STRUCTURE_RATES_USD.beamM, elementIds: shapeIds(ids, b.beams.flatMap((x) => x.source)) });
  }
  if (b.posts.length > 0) {
    lines.push({ id: "struct.qty.posts", systemId: "structure", kind: "post", label: "Posts", quantity: b.posts.length, unit: "ea", unitCostUsd: STRUCTURE_RATES_USD.post, elementIds: shapeIds(ids, b.posts.flatMap((p) => p.source)) });
  }
  // The walls the building must have carry load: listed for the builder, priced with the walls.
  const bearing = new Set(b.bearing);
  const carrying = b.walls.filter((w) => bearing.has(w.wall));
  if (carrying.length > 0) {
    const length = sum(takeoff.facts.filter((f) => f.group.startsWith("wall.length/") && carrying.some((w) => w.id === f.product)));
    lines.push({ id: "struct.qty.lb-walls", systemId: "structure", kind: "wall", label: "Load-bearing walls (priced with the walls)", quantity: round2(length), unit: "m", priced: false, elementIds: shapeIds(ids, carrying.flatMap((w) => w.source), "walls") });
  }
  return lines;
}

// ---- Plumbing -------------------------------------------------------------------------------------------------------------

function plumbing(b: ResolvedBuilding, ids: LineIds, takeoff: Takeoff): QuantityLine[] {
  const lines: QuantityLine[] = [];
  const groups = new Map<string, { runType: RunType; material: PipeMaterial; diameter: string; mm: number; pipes: typeof b.pipes }>();
  for (const p of b.pipes) {
    const key = `${p.system}|${p.material}|${p.diameter}`;
    const dia = p.diameter / 10;
    const g = groups.get(key) ?? { runType: p.system as RunType, material: p.material as PipeMaterial, diameter: Number.isInteger(dia) ? String(dia) : dia.toFixed(1), mm: dia, pipes: [] };
    g.pipes.push(p);
    groups.set(key, g);
  }
  for (const g of groups.values()) {
    const metres = g.pipes.reduce((n, p) => n + p.length / 1e4, 0);
    lines.push({
      id: `plumb.qty.pipe.${g.runType}.${g.material}.${g.diameter}`,
      systemId: "plumbing",
      kind: "plumbing.run",
      label: `${g.material} Ø${g.diameter} mm ${(RUN_TYPE_LABELS[g.runType] ?? g.runType).toLowerCase()}`,
      quantity: round2(metres),
      unit: "m",
      unitCostUsd: pipeUnitCostUsd(g.material, g.mm),
      elementIds: shapeIds(ids, g.pipes.flatMap((p) => p.source)),
    });
  }
  const fixtures = new Map<string, typeof b.fixtures>();
  for (const f of b.fixtures) fixtures.set(f.kind, [...(fixtures.get(f.kind) ?? []), f]);
  for (const [kind, list] of fixtures) {
    if (!(FIXTURE_TYPES as readonly string[]).includes(kind)) continue;
    const type = kind as FixtureType;
    lines.push({ id: `plumb.qty.fixture.${type}`, systemId: "plumbing", kind: "plumbing.fixture", label: pluralize(list.length, fixtureSpec(type).label), quantity: list.length, unit: "ea", unitCostUsd: FIXTURE_COST_USD[type], elementIds: shapeIds(ids, list.flatMap((f) => f.source)) });
  }
  if (b.stacks.length > 0) {
    // (a stack runs through every storey it serves, and each storey's length of it is a stack to fit, as a stack drawn on each storey was)
    lines.push({ id: "plumb.qty.stacks", systemId: "plumbing", kind: "plumbing.stack", label: "Soil and vent stacks", quantity: b.stacks.reduce((n, k) => n + Math.max(1, k.storeys.length), 0), unit: "ea", unitCostUsd: STACK_COST_USD, elementIds: shapeIds(ids, b.stacks.flatMap((s) => s.source), "stacks") });
  }
  const bends = takeoff.facts.filter((f) => f.group === "pipe.bend");
  if (sum(bends) > 0) {
    lines.push({ id: "plumb.qty.elbows", systemId: "plumbing", kind: "fitting", label: "Elbows (estimated from bends)", quantity: sum(bends), unit: "ea", unitCostUsd: FITTING_COST_USD.elbow, elementIds: shapeIds(ids, bends.flatMap((f) => f.source)) });
  }
  const tees = takeoff.facts.filter((f) => f.group === "pipe.tee");
  if (sum(tees) > 0) {
    lines.push({ id: "plumb.qty.tees", systemId: "plumbing", kind: "fitting", label: "Tees (estimated from junctions)", quantity: sum(tees), unit: "ea", unitCostUsd: FITTING_COST_USD.tee, elementIds: shapeIds(ids, tees.flatMap((f) => f.source)) });
  }
  return lines;
}

// ---- Electrical -----------------------------------------------------------------------------------------------------------

function electrical(b: ResolvedBuilding, ids: LineIds): QuantityLine[] {
  const lines: QuantityLine[] = [];
  const fittings = b.fittings.filter((f) => f.system === "electrical");
  const devices = fittings.filter((f) => f.kind !== "panel");
  const byType = new Map<string, typeof devices>();
  for (const d of devices) byType.set(d.kind, [...(byType.get(d.kind) ?? []), d]);
  for (const [kind, list] of byType) {
    const spec = DEVICE_SPECS[kind as ElectricalDeviceType];
    if (!spec) continue;
    lines.push({ id: `elec.qty.device.${kind}`, systemId: "electrical", kind: "electrical.device", label: spec.label, quantity: list.length, unit: "ea", unitCostUsd: spec.unitCostUsd, elementIds: shapeIds(ids, list.flatMap((d) => d.source)) });
  }
  if (devices.length > 0) {
    lines.push({ id: "elec.qty.boxes", systemId: "electrical", kind: "electrical.device", label: "Device boxes", quantity: devices.length, unit: "ea", unitCostUsd: BOX_COST_USD, elementIds: shapeIds(ids, devices.flatMap((d) => d.source)) });
  }
  const cables = new Map<string, { type: CableType; mm: number; lines: typeof b.lines }>();
  const typeOf = new Map<string, CableType>((Object.keys(CABLE_COST_USD_PER_M) as CableType[]).map((t) => [cableId(t), t]));
  for (const l of b.lines.filter((x) => x.system === "electrical")) {
    const type = typeOf.get(l.kind) ?? (l.kind as CableType);
    const cur = cables.get(type) ?? { type, mm: 0, lines: [] };
    let len = 0;
    for (let i = 1; i < l.path.length; i++) len += Math.hypot(l.path[i]!.x - l.path[i - 1]!.x, l.path[i]!.y - l.path[i - 1]!.y);
    cur.mm += (len / 10) * WIRE_WASTE;
    cur.lines.push(l);
    cables.set(type, cur);
  }
  for (const [type, cur] of cables) {
    lines.push({ id: `elec.qty.wire.${type.replace(/\s+/g, "-")}`, systemId: "electrical", kind: "electrical.wire-run", label: `${type} cable (incl. 10% waste)`, quantity: round2(cur.mm / 1000), unit: "m", unitCostUsd: (CABLE_COST_USD_PER_M as Record<string, number>)[type] ?? 0, elementIds: shapeIds(ids, cur.lines.flatMap((l) => l.source)) });
  }
  const breakers = new Map<string, { amps: number; poles: number; circuits: string[] }>();
  for (const c of b.electrical.circuits) {
    const key = `${c.amps}-${c.poles}`;
    const cur = breakers.get(key) ?? { amps: c.amps, poles: c.poles, circuits: [] };
    cur.circuits.push(c.circuit);
    breakers.set(key, cur);
  }
  for (const [key, cur] of breakers) {
    lines.push({ id: `elec.qty.breaker.${key}`, systemId: "electrical", kind: "electrical.circuit", label: `${cur.amps} A ${cur.poles === 2 ? "2-pole" : "1-pole"} breakers`, quantity: cur.circuits.length, unit: "ea", unitCostUsd: BREAKER_COST_USD[key] ?? 10, elementIds: cur.circuits.map(ids.back).filter(ids.has) });
  }
  for (const panel of fittings.filter((f) => f.kind === "panel")) {
    const main = panel.numbers["main-amps"] ?? 200;
    lines.push({ id: `elec.qty.panel.${ids.back(panel.fitting)}`, systemId: "electrical", kind: "electrical.panel", label: `${main} A panel`, quantity: 1, unit: "ea", unitCostUsd: PANEL_COST_USD[main] ?? 200, elementIds: [panel.fitting].map(ids.back).filter(ids.has) });
  }
  return lines;
}

// ---- Heating and air ------------------------------------------------------------------------------------------------------

function hvac(b: ResolvedBuilding, ids: LineIds): QuantityLine[] {
  const lines: QuantityLine[] = [];
  const ducts = b.lines.filter((l) => l.system === "hvac");
  const groups = new Map<string, typeof ducts>();
  const shape = (d: (typeof ducts)[number]) => (d.height === 0 ? "round" : "rectangular");
  const sizeOf = (d: (typeof ducts)[number]) => (d.height === 0 ? `${Math.round(d.width / 10)}mm` : `${Math.round(d.width / 10)}x${Math.round(d.height / 10)}`);
  const keyOf = (d: (typeof ducts)[number]) => `${d.kind}.${shape(d)}.${sizeOf(d)}.${d.material}`;
  for (const d of ducts) groups.set(keyOf(d), [...(groups.get(keyOf(d)) ?? []), d]);
  for (const group of groups.values()) {
    const sample = group[0]!;
    let length = 0;
    for (const d of group) for (let i = 1; i < d.path.length; i++) length += Math.hypot(d.path[i]!.x - d.path[i - 1]!.x, d.path[i]!.y - d.path[i - 1]!.y);
    const size = sample.height === 0 ? `${Math.round(sample.width / 10)} mm round` : `${Math.round(sample.width / 10)} × ${Math.round(sample.height / 10)} mm`;
    const typeLabel = (DUCT_TYPE_LABELS as Record<string, string>)[sample.kind] ?? sample.kind;
    const materialLabel = (DUCT_MATERIAL_LABELS as Record<string, string>)[sample.material] ?? sample.material;
    lines.push({
      id: `hvac.qty.duct.${keyOf(sample)}`,
      systemId: "hvac",
      kind: "hvac.duct",
      label: `${typeLabel}, ${size}, ${materialLabel}`,
      quantity: round2(length / 1e4),
      unit: "m",
      unitCostUsd: (UNIT_COST_USD.ductM as Record<string, number>)[sample.material] ?? 0,
      elementIds: shapeIds(ids, group.flatMap((d) => d.source)),
    });
  }
  const fittings = b.fittings.filter((f) => f.system === "hvac");
  const isRegister = (k: string) => k in REGISTER_LABELS;
  const registers = new Map<string, typeof fittings>();
  for (const f of fittings.filter((x) => isRegister(x.kind))) {
    const key = `${f.kind}.${Math.round(f.width / 10)}x${Math.round(f.depth / 10)}`;
    registers.set(key, [...(registers.get(key) ?? []), f]);
  }
  for (const [key, group] of registers) {
    const sample = group[0]!;
    lines.push({ id: `hvac.qty.register.${key}`, systemId: "hvac", kind: "hvac.register", label: `${(REGISTER_LABELS as Record<string, string>)[sample.kind]} ${Math.round(sample.width / 10)} × ${Math.round(sample.depth / 10)} mm`, quantity: group.length, unit: "ea", unitCostUsd: UNIT_COST_USD.register, elementIds: shapeIds(ids, group.flatMap((f) => f.source)) });
  }
  const equipment = new Map<string, typeof fittings>();
  for (const f of fittings.filter((x) => x.kind in EQUIPMENT_LABELS)) equipment.set(f.kind, [...(equipment.get(f.kind) ?? []), f]);
  for (const [kind, group] of equipment) {
    lines.push({ id: `hvac.qty.equipment.${kind}`, systemId: "hvac", kind: "hvac.equipment", label: (EQUIPMENT_LABELS as Record<string, string>)[kind] ?? kind, quantity: group.length, unit: "ea", unitCostUsd: (UNIT_COST_USD.equipment as Record<string, number>)[kind] ?? 0, elementIds: shapeIds(ids, group.flatMap((f) => f.source)) });
  }
  const stats = fittings.filter((f) => f.kind === "thermostat");
  if (stats.length > 0) {
    lines.push({ id: "hvac.qty.thermostat", systemId: "hvac", kind: "hvac.thermostat", label: "Thermostat", quantity: stats.length, unit: "ea", unitCostUsd: UNIT_COST_USD.thermostat, elementIds: shapeIds(ids, stats.flatMap((f) => f.source)) });
  }
  // Boots and fittings: two for each branch (a branch, or any duct that turns), and one for each trunk or return, as the build sheet has always estimated them.
  const branches = ducts.filter((d) => d.kind === "supply-branch" || d.path.length >= 3);
  const estimated = branches.length * 2 + ducts.filter((d) => d.kind !== "supply-branch").length;
  if (estimated > 0) {
    lines.push({ id: "hvac.qty.fittings", systemId: "hvac", kind: "hvac.duct", label: "Boots and fittings (estimated)", quantity: estimated, unit: "ea", unitCostUsd: UNIT_COST_USD.fitting, elementIds: shapeIds(ids, ducts.flatMap((d) => d.source)) });
  }
  return lines;
}

// ---- Finishes -------------------------------------------------------------------------------------------------------------

type SurfaceClass = "wall" | "floor" | "ceiling" | "roof";
const CLASS_LABEL: Record<SurfaceClass, string> = { wall: "walls", floor: "floors", ceiling: "ceilings", roof: "roof" };
const CLASS_ORDER: SurfaceClass[] = ["wall", "floor", "ceiling", "roof"];

/**
 * The finish schedule in square metres, per material and surface. Architecture already prices a finished wall (clad and lined, one face), a floor "and finish", a roof covering and a stair flight: those
 * areas are listed here so the schedule says what is built, with `priced: false` so the money is not added twice, and a chosen finish that costs more than Hearth's own pick is priced for the
 * difference. Ceilings are in no architecture line, so they are priced in full at the catalogue rate.
 */
function finishes(b: ResolvedBuilding, ids: LineIds, takeoff: Takeoff): QuantityLine[] {
  interface Bucket { m2: number; sources: Set<string>; unitCostUsd: number; priced: boolean; material: string; cls: SurfaceClass; upgrade: boolean }
  const buckets = new Map<string, Bucket>();
  const cost = (material: string): number => (FINISH_MATERIALS as Record<string, { costPerM2Usd: number }>)[material]?.costPerM2Usd ?? 0;
  const add = (cls: SurfaceClass, material: string, m2: number, sources: readonly string[], priced: boolean, unitCostUsd: number, upgrade: boolean) => {
    if (m2 <= 0) return;
    const key = `${upgrade ? "up" : "qty"}:${cls}:${material}:${unitCostUsd}`;
    const bucket = buckets.get(key) ?? { m2: 0, sources: new Set<string>(), unitCostUsd, priced, material, cls, upgrade };
    bucket.m2 += m2;
    for (const s of sources) bucket.sources.add(s);
    buckets.set(key, bucket);
  };
  const sky = new Set(b.labels.filter((l) => l.intent === "open-to-sky").map((l) => l.space));
  const productOf = new Map<string, readonly string[]>([...b.walls, ...b.rooms, ...b.roofs].map((p) => [p.id, p.source]));
  const OF: Record<SurfaceClass, string> = { wall: "walls", floor: "spaces", ceiling: "spaces", roof: "roofs" };
  for (const f of takeoff.facts) {
    if (!f.group.startsWith("finish.")) continue;
    const [kind, material, base] = f.group.slice("finish.".length).split("/") as [string, string, string];
    const cls = kind as SurfaceClass;
    const sources = productOf.get(f.product.replace(/^finishes\//, "")) ?? f.source;
    // A ceiling is priced in full, and so is the paving of a space open to the sky (nothing else prices it); the others are listed, and a finish above the usual is priced for the difference.
    const space = cls === "floor" ? b.rooms.find((r) => r.id === f.product.replace(/^finishes\//, ""))?.space : undefined;
    if (cls === "ceiling" || (space !== undefined && sky.has(space))) {
      add(cls, material, f.quantity, sources, true, cost(material), false);
      continue;
    }
    add(cls, material, f.quantity, sources, false, cost(material), false);
    const delta = cost(material) - cost(base);
    if (delta > 0) add(cls, material, f.quantity, sources, true, delta, true);
  }
  const chosen = b.finishes.chosen;
  const chosenFor = (cls: SurfaceClass, material: string): string[] =>
    chosen
      .filter((c) => c.material === material && (cls === "wall" ? c.of === "walls" || (c.of === "spaces" && c.surface === "walls") : cls === "roof" ? c.of === "roofs" : c.of === "spaces" && c.surface === cls))
      .map((c) => ids.finish(ids.back(c.host), c.surface))
      .filter((id): id is string => id !== undefined);
  const lines: QuantityLine[] = [];
  const ordered = [...buckets.values()].sort((p, q) => CLASS_ORDER.indexOf(p.cls) - CLASS_ORDER.indexOf(q.cls) || (p.upgrade === q.upgrade ? 0 : p.upgrade ? 1 : -1) || (p.material < q.material ? -1 : p.material > q.material ? 1 : 0));
  for (const bucket of ordered) {
    const quantity = Math.round(bucket.m2 * 10) / 10;
    if (quantity < 0.05) continue;
    const label = (FINISH_MATERIALS as Record<string, { label: string }>)[bucket.material]?.label ?? bucket.material;
    const where = CLASS_LABEL[bucket.cls];
    lines.push({
      id: bucket.upgrade ? `finishes.upgrade.${bucket.cls}.${bucket.material}.${bucket.unitCostUsd}` : `finishes.qty.${bucket.cls}.${bucket.material}`,
      systemId: "finishes",
      kind: bucket.upgrade ? "finish-upgrade" : "finish",
      label: bucket.upgrade ? `${label} — ${where}, above the usual finish` : `${label} — ${where}`,
      quantity,
      unit: "m²",
      unitCostUsd: bucket.unitCostUsd,
      ...(bucket.priced ? {} : { priced: false }),
      // what it covers, and the finishes somebody chose that make it (the shape draws a finish as `fin.<host>.<surface>`)
      elementIds: [...shapeIds(ids, [...bucket.sources], OF[bucket.cls]), ...chosenFor(bucket.cls, bucket.material)],
    });
  }
  return lines;
}
