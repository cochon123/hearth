/**
 * The catalogue: what each kind of fixture is. Its ports (typed), its footprint and its demand all live here, so nobody
 * who edits a house can type a demand: a toilet has the demand the catalogue says, in every house.
 *
 * Demand is stated as the Canadian record it rests on. The conformance test in `adapter/` reads those records from
 * `packages/rules` and fails if a number here drifts from them.
 */
import type { FixtureKind, Len } from "./schema/shapes";

/**
 * The ids a fixture kind and a pipe system may have are the catalogue's, but the catalogue is open: a document may name an id it does not have yet (a water heater,
 * a hose bib, a vent). That is stored and reported (`unknownCatalogueIds`, and an effect when a transaction makes it), never refused; its ports and demand are
 * simply not known, and nothing below them is checked.
 */

export type PortType = "drain" | "water-cold" | "water-hot" | "vent";

export interface PortSpec {
  /** Name within the fixture, e.g. `drain`. */
  name: string;
  type: PortType;
  /** Where the port is, in the fixture's own frame (x across, y out from the wall), tenths of a millimetre. */
  at: { x: number; y: number };
  /** Height of the port relative to the storey's floor datum, tenths of a millimetre (negative: below the floor). */
  elevation: number;
}

export interface FixtureSpec {
  kind: FixtureKind;
  label: string;
  /** Plan size, tenths of a millimetre. */
  width: number;
  depth: number;
  ports: readonly PortSpec[];
  /** v1.7: a kind that stands outside the house's rooms by nature (the water service, the sewer connection, a hose bib on an outside wall): it need not stand in a space. */
  outside?: true;
  demand: {
    /** Hydraulic load on the pipes that drain it, in fixture units. */
    drainageFixtureUnits: number;
    /** v1.7: the load on the supply pipes that feed it, in supply fixture units (today's engine catalogue's number; held to it by a test). */
    supplyFixtureUnits: number;
    cold: boolean;
    hot: boolean;
    /** The rule record the number comes from. */
    record: string;
  };
}

const DRAIN_ELEVATION = -1200;

type RawSpec = Omit<FixtureSpec, "demand"> & { demand: Omit<FixtureSpec["demand"], "supplyFixtureUnits"> };

const CORE: Record<string, RawSpec> = {
  toilet: {
    kind: "toilet",
    label: "Toilet",
    width: 3800,
    depth: 7000,
    ports: [
      { name: "drain", type: "drain", at: { x: 0, y: 1500 }, elevation: DRAIN_ELEVATION },
      { name: "cold", type: "water-cold", at: { x: 0, y: 0 }, elevation: 200 },
    ],
    demand: { drainageFixtureUnits: 4, cold: true, hot: false, record: "npc-2020/2.4.9.3-table" },
  },
  lavatory: {
    kind: "lavatory",
    label: "Basin",
    width: 5000,
    depth: 4500,
    ports: [
      { name: "drain", type: "drain", at: { x: 0, y: 500 }, elevation: 4500 },
      { name: "cold", type: "water-cold", at: { x: -500, y: 0 }, elevation: 5500 },
      { name: "hot", type: "water-hot", at: { x: 500, y: 0 }, elevation: 5500 },
    ],
    demand: { drainageFixtureUnits: 1.5, cold: true, hot: true, record: "npc-2020/2.4.9.3-table" },
  },
  bathtub: {
    kind: "bathtub",
    label: "Bath",
    // The engine's tub is 1700 wide and 760 deep: its long side runs along the wall it stands against (depth is the way it faces), as every other fixture's width and depth are the engine's.
    width: 17000,
    depth: 7600,
    ports: [
      { name: "drain", type: "drain", at: { x: 0, y: 500 }, elevation: DRAIN_ELEVATION },
      { name: "cold", type: "water-cold", at: { x: -500, y: 0 }, elevation: 6000 },
      { name: "hot", type: "water-hot", at: { x: 500, y: 0 }, elevation: 6000 },
    ],
    demand: { drainageFixtureUnits: 1.5, cold: true, hot: true, record: "npc-2020/2.4.9.3-table" },
  },
  shower: {
    kind: "shower",
    label: "Shower",
    width: 9000,
    depth: 9000,
    ports: [
      { name: "drain", type: "drain", at: { x: 0, y: 0 }, elevation: DRAIN_ELEVATION },
      { name: "cold", type: "water-cold", at: { x: -500, y: 4500 }, elevation: 10000 },
      { name: "hot", type: "water-hot", at: { x: 500, y: 4500 }, elevation: 10000 },
    ],
    demand: { drainageFixtureUnits: 1.5, cold: true, hot: true, record: "npc-2020/2.4.9.3-table" },
  },
};


const sinkPorts = (drainElevation: number): PortSpec[] => [
  { name: "drain", type: "drain", at: { x: 0, y: 500 }, elevation: drainElevation },
  { name: "cold", type: "water-cold", at: { x: -500, y: 0 }, elevation: 8000 },
  { name: "hot", type: "water-hot", at: { x: 500, y: 0 }, elevation: 8000 },
];
const NPC = "npc-2020/2.4.9.3-table";

/** The other kinds the saved houses have, whose demand is in the same verified record. */
const MORE: Record<string, RawSpec> = {
  "kitchen-sink": { kind: "kitchen-sink", label: "Kitchen sink", width: 8000, depth: 5500, ports: sinkPorts(4500), demand: { drainageFixtureUnits: 1.5, cold: true, hot: true, record: NPC } },
  "utility-sink": { kind: "utility-sink", label: "Utility sink", width: 6000, depth: 5000, ports: sinkPorts(4500), demand: { drainageFixtureUnits: 1.5, cold: true, hot: true, record: NPC } },
  "washing-machine": { kind: "washing-machine", label: "Washing machine", width: 6000, depth: 6500, ports: sinkPorts(8000), demand: { drainageFixtureUnits: 2, cold: true, hot: true, record: NPC } },
  dishwasher: {
    kind: "dishwasher",
    label: "Dishwasher",
    width: 6000,
    depth: 6000,
    ports: [
      { name: "drain", type: "drain", at: { x: 0, y: 500 }, elevation: 3000 },
      { name: "hot", type: "water-hot", at: { x: 500, y: 0 }, elevation: 2000 },
    ],
    demand: { drainageFixtureUnits: 0, cold: false, hot: true, record: NPC },
  },
  "floor-drain": { kind: "floor-drain", label: "Floor drain", width: 1500, depth: 1500, ports: [{ name: "drain", type: "drain", at: { x: 0, y: 0 }, elevation: DRAIN_ELEVATION }], demand: { drainageFixtureUnits: 2, cold: false, hot: false, record: NPC } },
};

/**
 * The four kinds of the utilities, which the saved houses have and the National Plumbing Code table has no row for (they take no drainage load, or are not fixtures a person uses): a water
 * heater, a hose bib, the water service and the sewer connection. Their sizes, and which water they draw, are the engine's own catalogue's (`record: "engine-catalog"`: today's source, held
 * to by a test), and their drainage units are 0. A heater's fuel and venting are not kept yet (stage 4 blockers, `step4-switch.md`).
 */
const UTILITIES: Record<string, RawSpec> = {
  "water-heater": {
    kind: "water-heater",
    label: "Water heater",
    width: 5000,
    depth: 5000,
    ports: [
      { name: "cold", type: "water-cold", at: { x: -500, y: 0 }, elevation: 14000 },
      { name: "hot", type: "water-hot", at: { x: 500, y: 0 }, elevation: 14000 },
    ],
    demand: { drainageFixtureUnits: 0, cold: true, hot: true, record: "engine-catalog" },
  },
  "hose-bib": { kind: "hose-bib", label: "Hose bib", width: 800, depth: 1400, ports: [{ name: "cold", type: "water-cold", at: { x: 0, y: 0 }, elevation: 4000 }], demand: { drainageFixtureUnits: 0, cold: true, hot: false, record: "engine-catalog" } },
  "water-service": { kind: "water-service", label: "Water service", width: 3000, depth: 2000, ports: [{ name: "cold", type: "water-cold", at: { x: 0, y: 0 }, elevation: 6000 }], demand: { drainageFixtureUnits: 0, cold: false, hot: false, record: "engine-catalog" } },
  "sewer-connection": { kind: "sewer-connection", label: "Sewer connection", width: 2000, depth: 2000, ports: [{ name: "drain", type: "drain", at: { x: 0, y: 0 }, elevation: DRAIN_ELEVATION }], demand: { drainageFixtureUnits: 0, cold: false, hot: false, record: "engine-catalog" } },
};

/** Supply fixture units, by kind: the engine's catalogue's numbers. */
const SFU: Record<string, number> = { toilet: 3, lavatory: 1, "kitchen-sink": 1.5, shower: 1.5, bathtub: 4, dishwasher: 1.5, "washing-machine": 2, "water-heater": 0, "hose-bib": 1, "utility-sink": 1.5, "floor-drain": 0, "water-service": 0, "sewer-connection": 0 };
/** Fixtures with a trap have a vent port: where the vent pipe of the fixture joins (v1.7). */
const VENT_PORT: PortSpec = { name: "vent", type: "vent", at: { x: 0, y: 0 }, elevation: 3000 };
const finish = (raw: Record<string, RawSpec>): Record<string, FixtureSpec> =>
  Object.fromEntries(
    Object.entries(raw).map(([k, v]) => [
      k,
      { ...v, ports: v.ports.some((p) => p.type === "drain") && k !== "sewer-connection" ? [...v.ports, VENT_PORT] : v.ports, demand: { ...v.demand, supplyFixtureUnits: SFU[k] ?? 0 } },
    ]),
  );

export const CATALOGUE: Readonly<Record<string, FixtureSpec>> = finish({ ...CORE, ...MORE, ...UTILITIES });

/**
 * What a kind leaves to the house, by trait name and the values the catalogue knows (v1.7). A water heater says what it burns and, if gas, how its flue leaves: the ledger reads both. A value
 * the catalogue does not list is stored and reported (`catalogue.unknown`), never refused, as every catalogue id is.
 */
export const TRAITS: Readonly<Record<string, Readonly<Record<string, readonly string[]>>>> = {
  "water-heater": { fuel: ["electric", "heat-pump", "gas"], venting: ["direct-vent", "power-vent", "atmospheric"] },
};
/** Kinds that need not stand in a space. */
export const standsOutside = (kind: string): boolean => OUTSIDE_KINDS.includes(kind);
const OUTSIDE_KINDS: readonly string[] = ["water-service", "sewer-connection", "hose-bib"];
export const knownTrait = (kind: string, name: string, value: string): boolean => !!TRAITS[kind]?.[name]?.includes(value);

/**
 * The finish materials and furnishing kinds the collection has, by id (v1.5). Names only: a material's look and a piece's catalogue size live with the readers; the model stores what a person
 * or the AI chose, and an id that is not here is stored and reported (`catalogue.unknown`), never refused. A test holds both lists to the engine's own.
 */
export const FINISH_MATERIAL_IDS: readonly string[] = [
  "paint-matte",
  "paint-eggshell",
  "paint-satin",
  "paint-exterior",
  "plaster-lime",
  "microcement",
  "wallpaper-linen",
  "wood-panel-oak",
  "tile-ceramic",
  "tile-subway",
  "tile-zellige",
  "tile-porcelain-large",
  "tile-terracotta",
  "tile-hex-mosaic",
  "terrazzo",
  "marble",
  "stone-slate",
  "stone-quartz",
  "wood-oak",
  "wood-walnut",
  "wood-light",
  "wood-herringbone",
  "vinyl-plank",
  "linoleum",
  "carpet",
  "concrete-polished",
  "concrete-raw",
  "render-smooth",
  "brick-red",
  "brick-buff",
  "brick-painted",
  "stone-cladding",
  "timber-horizontal",
  "timber-vertical",
  "timber-charred",
  "fibre-cement",
  "metal-seam-wall",
  "roof-clay-tile",
  "roof-slate",
  "roof-shingle",
  "roof-standing-seam",
  "roof-green",
  "roof-gravel",
  "frame-aluminium",
  "frame-upvc",
  "metal-black",
  "metal-brass",
  "metal-steel",
  "glass-clear",
  "lacquer",
  "fabric-linen",
  "fabric-velvet",
  "fabric-boucle",
  "leather",
];
export const FURNISHING_KINDS: readonly string[] = [
  "sofa-2",
  "sofa-3",
  "sofa-sectional",
  "armchair",
  "ottoman",
  "coffee-table",
  "side-table",
  "console-table",
  "tv-stand",
  "bookshelf",
  "fireplace",
  "rug",
  "dining-table-4",
  "dining-table-6",
  "dining-chair",
  "sideboard",
  "bar-stool",
  "bed-twin",
  "bed-queen",
  "bed-king",
  "nightstand",
  "dresser",
  "wardrobe",
  "bench-bed",
  "crib",
  "desk",
  "office-chair",
  "filing-cabinet",
  "desk-lamp",
  "bookcase-tall",
  "base-cabinet",
  "wall-cabinet",
  "tall-cabinet",
  "kitchen-island",
  "refrigerator",
  "range",
  "microwave",
  "kitchen-stool",
  "floor-lamp",
  "table-lamp",
  "floor-plant",
  "potted-plant",
  "floor-mirror",
  "coat-rack",
  "outdoor-table",
  "outdoor-chair",
  "bench",
  "planter",
  "entry-console",
  "television",
];
export const knownMaterial = (id: string): boolean => FINISH_MATERIAL_IDS.includes(id);
export const knownFurnishing = (id: string): boolean => FURNISHING_KINDS.includes(id);
/** These catalogue pieces may stand on a terrace or in the garden. */
export const furnishingStandsOutside = (id: string): boolean =>
  id === "outdoor-table" || id === "outdoor-chair" || id === "bench" || id === "planter";

/**
 * The kinds of fitting and of line the collection has, by system (v1.6): what a thing is named when it is an electrical device, a panel, a piece of HVAC equipment, a register, a thermostat, a duct or a cable.
 * Names only; the engine's own lists are held to these by a test. Open, as the rest of the catalogue: another id is stored and reported.
 */
export const FITTING_KINDS: Record<"electrical" | "hvac", readonly string[]> = {
  electrical: ["panel", "receptacle", "gfci-receptacle", "receptacle-20a", "usb-receptacle", "switch", "three-way-switch", "dimmer", "ceiling-light", "recessed-light", "pendant", "wall-sconce", "fan", "smoke-detector", "co-detector", "doorbell", "thermostat", "exterior-light", "range-outlet", "dryer-outlet", "ev-charger", "disconnect"],
  hvac: ["air-handler", "furnace", "heat-pump-outdoor", "mini-split-indoor", "mini-split-outdoor", "erv", "exhaust-fan", "range-hood", "supply-floor", "supply-ceiling", "supply-wall", "return-wall", "return-ceiling", "thermostat"],
};
export const LINE_KINDS: Record<"electrical" | "hvac", readonly string[]> = {
  electrical: ["nm-b-14-2", "nm-b-14-3", "nm-b-12-2", "nm-b-12-3", "nm-b-10-2", "nm-b-10-3", "nm-b-8-2", "nm-b-8-3", "nm-b-6-2", "nm-b-6-3"],
  hvac: ["supply-trunk", "supply-branch", "return"],
};
export const knownFitting = (system: string, id: string): boolean => (FITTING_KINDS[system as "electrical"] ?? []).includes(id);
export const knownLine = (system: string, id: string): boolean => (LINE_KINDS[system as "electrical"] ?? []).includes(id);

/** The ids the catalogue has. */
export const FIXTURE_IDS = (): string[] => Object.keys(CATALOGUE).sort();
/** The pipe systems the model knows the rules of today; a run of another system is stored and reported, and its network is not checked. */
export const KNOWN_SYSTEMS = ["drain", "vent", "supply-cold", "supply-hot"] as const;

export const specOf = (kind: string): FixtureSpec | undefined => CATALOGUE[kind];
export const portOf = (kind: string, name: string): PortSpec | undefined => CATALOGUE[kind]?.ports.find((p) => p.name === name);

/** The port of a stack at a storey is a drain port, at the storey's floor less the standard drain depth. */
export const STACK_PORT_TYPE: PortType = "drain";
export const STACK_PORT_ELEVATION = DRAIN_ELEVATION;

export type { Len };

/**
 * The pipes that stay in the model and out of today's shape because one end is on a fixture the catalogue does not have (so the shape has no fixture to hold that end): they are listed, and are
 * not drawn, never joined to some other fixture that happens to stand near. Pipes are by id; `id` is the fixture that is not known.
 */
export function runsLeftOut(doc: { fixtures: Record<string, { kind: string }>; runs: Record<string, { from: object; to: object }> }): { code: "run.left-out"; at: string; id: string }[] {
  const out: { code: "run.left-out"; at: string; id: string }[] = [];
  for (const [id, r] of Object.entries(doc.runs).sort(([a], [b]) => (a < b ? -1 : 1))) {
    for (const end of [r.from, r.to]) {
      if (!end) continue;
      const fixture = "fixture" in end ? (end.fixture as string) : undefined;
      const f = fixture === undefined ? undefined : doc.fixtures[fixture];
      if (fixture !== undefined && f && !specOf(f.kind)) {
        out.push({ code: "run.left-out", at: `runs/${id}`, id: fixture });
        break;
      }
    }
  }
  return out;
}

/** What a document names that the catalogue does not have: kept, and listed, so that nothing is lost and nothing is silent. */
export function unknownCatalogueIds(doc: { fixtures: Record<string, { kind: string }>; runs: Record<string, { system: string; from?: object; to?: object }> }): ({ code: "catalogue.unknown" | "run.left-out"; at: string; id: string })[] {
  const out: { code: "catalogue.unknown" | "run.left-out"; at: string; id: string }[] = [];
  for (const [id, f] of Object.entries(doc.fixtures).sort(([a], [b]) => (a < b ? -1 : 1))) if (!specOf(f.kind)) out.push({ code: "catalogue.unknown", at: `fixtures/${id}`, id: f.kind });
  for (const [id, r] of Object.entries(doc.runs).sort(([a], [b]) => (a < b ? -1 : 1))) if (!(KNOWN_SYSTEMS as readonly string[]).includes(r.system)) out.push({ code: "catalogue.unknown", at: `runs/${id}`, id: r.system });
  out.push(...runsLeftOut(doc as { fixtures: Record<string, { kind: string }>; runs: Record<string, { from: object; to: object }> }));
  return out;
}
