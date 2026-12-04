/**
 * Every shape in the model is described here, once. The TypeScript types are `z.infer` of these,
 * the runtime check is `.parse`, and the description handed to the AI is `z.toJSONSchema`
 * (see `./json-schema.ts`). Nothing else in the package declares a shape by hand.
 */
import { z } from "zod";
import { MAX_COORD } from "../tolerances";

// ---- Branded ids and lengths -----------------------------------------------------------------

/** The grammar of every id. */
export const ID_GRAMMAR = /^[a-z][a-z0-9._-]{0,62}$/;
const ID = ID_GRAMMAR;
const id = <K extends string>(kind: K) => z.string().regex(ID, "id").brand<K>().describe(`${kind}: lower-case letters, digits, dot, dash, underscore`);

export const NodeId = id("NodeId");
export const WallId = id("WallId");
export const OpeningId = id("OpeningId");
export const SpaceId = id("SpaceId");
export const StoreyId = id("StoreyId");
export const DatumId = id("DatumId");
export const WallTypeId = id("WallTypeId");
export const StairId = id("StairId");
export const RoofId = id("RoofId");
export const FixtureId = id("FixtureId");
export const StackId = id("StackId");
export const RunId = id("RunId");
export const PostId = id("PostId");
export const BeamId = id("BeamId");
export const FurnishingId = id("FurnishingId");
export const FittingId = id("FittingId");
export const CircuitId = id("CircuitId");
export const LineId = id("LineId");
export const ZoneId = id("ZoneId");
/**
 * A transaction id is capped at 48 characters, not 63: what an operation makes without being named is `<tx id>.<kind>.<n>`
 * (`.space.` is 7 characters, n is at most four digits), and that must itself be a legal id or the transaction could not be saved.
 */
export const TX_ID_MAX = 48;
export const TxId = z.string().regex(new RegExp(`^[a-z][a-z0-9._-]{0,${TX_ID_MAX - 1}}$`), "id").brand<"TxId">().describe(`TxId: as other ids, at most ${TX_ID_MAX} characters`);
export type NodeId = z.infer<typeof NodeId>;
export type WallId = z.infer<typeof WallId>;
export type OpeningId = z.infer<typeof OpeningId>;
export type SpaceId = z.infer<typeof SpaceId>;
export type StoreyId = z.infer<typeof StoreyId>;
export type DatumId = z.infer<typeof DatumId>;
export type WallTypeId = z.infer<typeof WallTypeId>;
export type StairId = z.infer<typeof StairId>;
export type RoofId = z.infer<typeof RoofId>;
export type FixtureId = z.infer<typeof FixtureId>;
export type StackId = z.infer<typeof StackId>;
export type RunId = z.infer<typeof RunId>;
export type PostId = z.infer<typeof PostId>;
export type BeamId = z.infer<typeof BeamId>;
export type FurnishingId = z.infer<typeof FurnishingId>;
export type FittingId = z.infer<typeof FittingId>;
export type CircuitId = z.infer<typeof CircuitId>;
export type LineId = z.infer<typeof LineId>;
export type ZoneId = z.infer<typeof ZoneId>;
export type TxId = z.infer<typeof TxId>;

/** A signed length or coordinate: an integer count of tenths of a millimetre, within the coordinate range. */
export const Len = z.number().int().min(-MAX_COORD).max(MAX_COORD).brand<"LenTenthMm">().describe("integer tenths of a millimetre");
export type Len = z.infer<typeof Len>;

/** Slope as an integer permille of rise over run (1000 is 45 degrees). */
export const Permille = z.number().int().min(0).max(10_000).brand<"Permille">().describe("integer permille, rise over run");
export type Permille = z.infer<typeof Permille>;

export const Point = z.strictObject({ x: Len, y: Len });
export type Point = z.infer<typeof Point>;

const Name = z.string().max(80);

/** A catalogue id. The catalogue is open: an id it does not have is stored and reported, never refused. */
export const CatalogueId = z.string().regex(ID, "id").describe("a catalogue id: lower-case letters, digits, dot, dash, underscore");
export type CatalogueId = z.infer<typeof CatalogueId>;

// ---- Finishes (v1.5; the furniture is below) -------------------------------------------------------------------------------

/**
 * What a surface is finished in. `material` is a catalogue id (open: one the collection does not have is stored and reported). `color` is `#rrggbb`, absent for the material's own colour.
 * `upTo` (walls only) is the height from the floor to which it runs, tenths of a millimetre; above it the next finish shows. `rotation` is the lay of planks or tiles on a floor, whole degrees.
 */
export const Finish = z.strictObject({
  material: CatalogueId,
  color: z.string().regex(/^#[0-9a-f]{6}$/).optional(),
  upTo: Len.optional(),
  rotation: z.number().int().min(0).max(359).optional(),
});
export type Finish = z.infer<typeof Finish>;

/**
 * Finishes live on the thing they cover, so they follow it: a room's floor, ceiling and walls (every wall face of the room unless that face has its own) on the space, which a room cut from
 * another inherits; a wall's two faces on the wall (left is the side on the left going from its first corner to its second), which both pieces keep when it is split; the leaf and frame of an
 * opening; the covering of a roof; the body and accent of a fixture or a piece of furniture.
 */
export const SpaceFinishes = z.strictObject({ floor: Finish.optional(), ceiling: Finish.optional(), walls: Finish.optional() });
export const WallFinishes = z.strictObject({ left: Finish.optional(), right: Finish.optional() });
export const OpeningFinishes = z.strictObject({ leaf: Finish.optional(), frame: Finish.optional() });
export const RoofFinishes = z.strictObject({ covering: Finish.optional() });
export const ObjectFinishes = z.strictObject({ body: Finish.optional(), accent: Finish.optional() });
export type SpaceFinishes = z.infer<typeof SpaceFinishes>;
export type WallFinishes = z.infer<typeof WallFinishes>;
export type OpeningFinishes = z.infer<typeof OpeningFinishes>;
export type RoofFinishes = z.infer<typeof RoofFinishes>;
export type ObjectFinishes = z.infer<typeof ObjectFinishes>;

/** The surfaces a thing can wear, by kind of thing: the closed list `finish.set` is held to. */
export const FINISH_SURFACES = { space: ["floor", "ceiling", "walls"], wall: ["left", "right"], opening: ["leaf", "frame"], roof: ["covering"], fixture: ["body", "accent"], furnishing: ["body", "accent"] } as const;
export type FinishHostKind = keyof typeof FINISH_SURFACES;
/** The surfaces a finish may have a height on: the faces of walls. */
export const HEIGHT_SURFACES = ["left", "right", "walls"] as const;


// ---- Datums and storeys ----------------------------------------------------------------------

/** A horizontal reference: a finished floor, or the plate the roof springs from. Heights are read from datums, never typed twice. */
export const Datum = z.strictObject({ id: DatumId, name: Name, elevation: Len });
export type Datum = z.infer<typeof Datum>;

/** A storey runs from one datum (its finished floor) to another (the next floor, or the plate). */
export const Storey = z.strictObject({ id: StoreyId, name: Name, floor: DatumId, top: DatumId });
export type Storey = z.infer<typeof Storey>;

/** What a wall is made of. A single thickness for now; layers arrive with assemblies. */
export const WallType = z.strictObject({ id: WallTypeId, name: Name, thickness: Len });
export type WallType = z.infer<typeof WallType>;

// ---- The wall graph --------------------------------------------------------------------------

export const Node = z.strictObject({ id: NodeId, storey: StoreyId, at: Point });
export type Node = z.infer<typeof Node>;

/**
 * What a boundary is. Only `wall`, `soft`, `outdoor-edge` and `guard` divide space; a half-height wall and a counter
 * stand inside one room.
 */
export const Role = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("wall") }),
  z.strictObject({ kind: z.literal("half"), height: Len }),
  z.strictObject({ kind: z.literal("counter"), height: Len }),
  z.strictObject({ kind: z.literal("soft") }),
  z.strictObject({ kind: z.literal("outdoor-edge") }),
  /** A guard at a floor edge (round a void, at a drop): divides the floor like a wall, is not a wall (no openings), and has a height. */
  z.strictObject({ kind: z.literal("guard"), height: Len }),
]);
export type Role = z.infer<typeof Role>;

export const Wall = z.strictObject({
  id: WallId,
  storey: StoreyId,
  a: NodeId,
  b: NodeId,
  type: WallTypeId,
  role: Role,
  /** The wall's own height, where it is not the storey's (a gable end, a parapet). Absent means the storey height. Full walls only: a half wall, counter or guard has its role's height. */
  height: Len.optional(),
  /** v1.5: what its two faces are finished in. */
  finishes: WallFinishes.optional(),
});
export type Wall = z.infer<typeof Wall>;

export const OPENING_KINDS = ["door", "window"] as const;
export const OPENING_STYLES = ["single", "double", "sliding", "opening", "fixed", "casement"] as const;
export const LINTEL_MATERIALS = ["timber", "lvl", "steel", "concrete"] as const;
/** v1.9: what holds up the wall over an opening: what it is made of, how deep it is, and how far it bears on the wall at each side. Whether it is enough is not stored: it is judged from the opening's width. */
export const Lintel = z.strictObject({ material: z.enum(LINTEL_MATERIALS), depth: Len, bearing: Len });
export type Lintel = z.infer<typeof Lintel>;
/** An opening is an interval of its wall, measured along the centreline from the wall's first corner. */
export const Opening = z.strictObject({
  id: OpeningId,
  wall: WallId,
  kind: z.enum(OPENING_KINDS),
  style: z.enum(OPENING_STYLES),
  from: Len,
  to: Len,
  /** Height of the bottom of the opening above the floor datum. */
  sill: Len,
  /** Height of the top of the opening above the floor datum. */
  head: Len,
  swing: z.enum(["left", "right"]),
  finishes: OpeningFinishes.optional(),
  /** v1.9: the header over it, where one is specified. Absent: nothing is specified (an opening in a bearing wall wider than the rules allow without one is then owed one). */
  lintel: Lintel.optional(),
});
export type Opening = z.infer<typeof Opening>;

// ---- Spaces ----------------------------------------------------------------------------------

export const USES = ["unassigned", "living", "dining", "kitchen", "bedroom", "bathroom", "powder", "laundry", "study", "hall", "stair", "closet", "garage", "elevator", "pantry", "outdoor", "other"] as const;
export const INTENTS = ["covered", "open-to-sky", "void"] as const;
export const Use = z.enum(USES);
export type Use = z.infer<typeof Use>;
export const Intent = z.enum(INTENTS);
export type Intent = z.infer<typeof Intent>;

export const DressingExclusions = z.strictObject({
  all: z.boolean().optional(),
  kinds: z.array(z.string().min(1)).optional(),
  pieces: z.array(z.string().min(1)).optional(),
});
export type DressingExclusions = z.infer<typeof DressingExclusions>;

/**
 * A space has a permanent id and is attached to one face of one storey. `anchor` is the attachment: a point
 * strictly inside that face, rewritten by the transaction whenever the face changes (see lineage.ts).
 */
export const Space = z.strictObject({
  id: SpaceId,
  storey: StoreyId,
  name: Name,
  use: Use,
  intent: Intent,
  floorFinish: z.string().max(40).nullable(),
  anchor: Point,
  /** The space this one was cut from, when a wall split its room. Null for a space that began as itself. */
  derivedFrom: SpaceId.nullable(),
  /**
   * A space that stands more than one storey tall (a double-height void) says which storey it reaches up to, and where: `span` is the
   * storey directly above its own, `spanAnchor` a point inside its footprint there, which is bounded by guards, not by a floor.
   * Both or neither; `intent` is `void` exactly when they are set.
   */
  span: StoreyId.optional(),
  spanAnchor: Point.optional(),
  /** v1.5: what its floor, ceiling and walls are finished in. A room cut from this one inherits it. */
  finishes: SpaceFinishes.optional(),
  dressing: DressingExclusions.optional(),
});
export type Space = z.infer<typeof Space>;

/** A space that no longer exists. Its id is never reused. */
export const RetiredSpace = Space.extend({ retiredBy: TxId, mergedInto: SpaceId.nullable() });
export type RetiredSpace = z.infer<typeof RetiredSpace>;

export const Lineage = z.strictObject({
  id: z.string(),
  tx: TxId,
  storey: StoreyId,
  kind: z.enum(["split", "join", "reshape", "begin", "end"]),
  from: z.array(SpaceId),
  to: z.array(SpaceId),
  /** Which rule chose the survivor, in words from a closed list. */
  rule: z.enum(["same-corners", "largest-piece", "named-piece", "ancestor", "largest-space", "named-survivor", "new-face", "face-gone"]),
});
export type Lineage = z.infer<typeof Lineage>;

// ---- Things that cross storeys ---------------------------------------------------------------

/** One assembly joining two datums, standing in a stairwell space on each storey. */
export const Stair = z.strictObject({
  id: StairId,
  lower: DatumId,
  upper: DatumId,
  lowerSpace: SpaceId,
  upperSpace: SpaceId,
});
export type Stair = z.infer<typeof Stair>;

/**
 * A roof sits on one storey and names the spaces it covers (at least one): its outline is the union of their faces there, found every time and never stored. A space is
 * covered by at most one roof of a storey. A void is covered by the roof of the storey it stands up into.
 */
export const Roof = z.strictObject({
  id: RoofId,
  storey: StoreyId,
  spaces: z.array(SpaceId).min(1).max(512),
  form: z.enum(["gable", "hip", "shed", "flat"]),
  pitch: Permille,
  overhang: Len,
  finishes: RoofFinishes.optional(),
});
export type Roof = z.infer<typeof Roof>;

// ---- Services --------------------------------------------------------------------------------

export const FixtureKind = CatalogueId;
export type FixtureKind = CatalogueId;

/** A fixture is a catalogue kind at a place. Its ports and its demand come from the catalogue; there is nothing to type. */
export const Fixture = z.strictObject({
  id: FixtureId,
  storey: StoreyId,
  kind: FixtureKind,
  at: Point,
  /** Whole degrees, counter-clockwise. */
  rotation: z.number().int().min(0).max(359),
  /** Body underside above the storey; omitted uses the catalogue placement. */
  elevation: Len.optional(),
  finishes: ObjectFinishes.optional(),
  /** v1.7: what the catalogue kind leaves to the house, named by the catalogue: a water heater's `fuel` (`electric`, `heat-pump`, `gas`) and, for gas, its `venting` (`direct-vent`, `power-vent`, `atmospheric`). Absent: none given. */
  traits: z.record(z.string().regex(ID, "id"), z.string().regex(ID, "id")).refine((o) => Object.keys(o).length <= 8, "at most 8 traits").optional(),
});
export type Fixture = z.infer<typeof Fixture>;

/** A vertical drain-waste-vent pipe through several storeys: one object, not one per floor. */
export const Stack = z.strictObject({ id: StackId, at: Point, from: DatumId, to: DatumId, diameter: Len });
export type Stack = z.infer<typeof Stack>;

/** One end of a pipe: a named port of a fixture, or a stack at the level of a storey. */
export const PortRef = z.union([
  z.strictObject({ fixture: FixtureId, port: z.string().min(1).max(20) }),
  z.strictObject({ stack: StackId, storey: StoreyId }),
]);
export type PortRef = z.infer<typeof PortRef>;

/**
 * A pipe is an edge between two ports. `path` is its routed plan geometry between them (the ends are the ports'
 * places and are not repeated). `drop` is how far the pipe falls from its start to its end; the slope is derived
 * from it and the length, never stored.
 */
/**
 * What a pipe ends at (v1.7): a port of a fixture, a stack at a storey, another pipe it taps (a branch leaves a main), or nothing (an open end: where it comes in from the street, or stops). The path
 * of a pipe holds the points between its ends; **an end that is another pipe or open has its own point, which is the first or the last of the path** (a port's and a stack's place come from the
 * catalogue and the stack). Routed geometry hangs on the edge and is never a second source of truth for what the pipe joins.
 */
export const RunEnd = z.union([
  z.strictObject({ fixture: FixtureId, port: z.string().min(1).max(20) }),
  z.strictObject({ stack: StackId, storey: StoreyId }),
  z.strictObject({ run: RunId }),
  z.strictObject({ open: z.literal(true) }),
]);
export type RunEnd = z.infer<typeof RunEnd>;

export const Run = z.strictObject({
  id: RunId,
  /** The pipe system, a catalogue id: `drain`, `vent`, `supply-cold`, `supply-hot`, or another; the first four have rules. */
  system: CatalogueId,
  from: RunEnd,
  to: RunEnd,
  path: z.array(Point).max(64),
  drop: Len,
  diameter: Len,
  /** v1.7: the height of the pipe above the floor datum of its storey, where it is not that of its first port (a supply line under the joists). */
  elevation: Len.optional(),
  /** v1.7: the storey it runs on, where its ends do not say (a pipe from the street to another pipe). Absent: the storey of its first fixture or stack end. */
  storey: StoreyId.optional(),
  /** The pipe material, a catalogue id (`PVC`, `ABS`, `cast-iron`, `PEX`, `copper`, ...). */
  material: z.string().min(1).max(30),
});
export type Run = z.infer<typeof Run>;

// ---- Structure -------------------------------------------------------------------------------------------------------------

export const POST_MATERIALS = ["timber", "steel"] as const;
export const BEAM_MATERIALS = ["timber", "steel", "lvl"] as const;

/**
 * A post stands on the floor of one storey and reaches up to a datum: the top of its own storey, or of one above it (a post that carries the next storey is one object, not one per
 * storey). `size` is its square section. Whether it carries anything, and what, is not stored: it is found from the beams that rest on it.
 */
export const Post = z.strictObject({ id: PostId, storey: StoreyId, at: Point, size: Len, material: z.enum(POST_MATERIALS), to: DatumId });
export type Post = z.infer<typeof Post>;

/** What a beam bears on: a wall, a post or another beam. A reference, not a place: a thing that moves is still the thing the beam rests on, and the checks say whether it still does. */
export const Support = z.union([z.strictObject({ wall: WallId }), z.strictObject({ post: PostId }), z.strictObject({ beam: BeamId })]);
export type Support = z.infer<typeof Support>;

/**
 * A beam runs from `a` to `b` at the top of its storey and bears on the things in `supports`: at least one under each end, and any it also crosses along its length. Its section is
 * `width` by `depth`. Whether a wall is load bearing is not stored on the wall either: it is the walls that beams (and the storeys above) rest on.
 */
export const Beam = z.strictObject({
  id: BeamId,
  storey: StoreyId,
  a: Point,
  b: Point,
  width: Len,
  depth: Len,
  material: z.enum(BEAM_MATERIALS),
  supports: z.array(Support).min(1).max(16),
});
export type Beam = z.infer<typeof Beam>;

/** A support as a `kind/id` string, the form it is sorted and compared in. */
export const supportKey = (s: Support): string => ("wall" in s ? `wall:${s.wall}` : "post" in s ? `post:${s.post}` : `beam:${s.beam}`);

// ---- Finishes and furniture (v1.5) ----------------------------------------------------------------------------------------

/**
 * A piece of furniture a person or the AI placed: a catalogue kind at a place on a storey, turned, with the size it has (the catalogue's, or the one it was given) and the height of its underside
 * above the floor (a wall cabinet hangs). It stands in a space: the space whose face holds its place, found each time, so it goes with its space when rooms split or join. What a decorating layer
 * adds for the look of a room is not in the house.
 */
export const Furnishing = z.strictObject({
  id: FurnishingId,
  storey: StoreyId,
  kind: CatalogueId,
  at: Point,
  /** Whole degrees, clockwise on the plan as drawn (+y points down the plan). At 0 a piece with a front (a seat, a bed, a desk) has its back toward -y and its front facing +y; 90 turns the front to -x. */
  rotation: z.number().int().min(0).max(359),
  width: Len,
  depth: Len,
  height: Len,
  elevation: Len,
  openStorage: z.boolean().optional(),
  finishes: ObjectFinishes.optional(),
});
export type Furnishing = z.infer<typeof Furnishing>;


// ---- Services, the rest of them (v1.6): fittings, lines, circuits, zones, and the house's own record -----------------------------------------------

/**
 * Something placed that serves the house: an electrical device, a panel, a piece of HVAC equipment, a register, a thermostat. One shape for all of them; what it is lives in `system` and `kind`
 * (a catalogue id: open, one the collection does not have is stored and reported) and what it measures in `numbers`, named by the catalogue, whole numbers in the unit the name says (watts, cfm, capacity-w, capacity-btuh, main-amps, spaces). It stands on a
 * storey at a place, turned (a thing on a wall faces out of the wall, into its room), with the height of its centre above the floor datum. The room it serves is the space whose face holds its place,
 * found each time (a thing on a wall: the face just in front of it), so it goes with its room when rooms split or join. `circuit`: the circuit that feeds it. `controls`: the fittings a switch operates.
 * `zone`: the zone a thermostat reads.
 */
export const SYSTEMS = ["electrical", "hvac"] as const;
export const System = z.enum(SYSTEMS);
export const Numbers = z.record(z.string().regex(ID, "id"), z.number().int()).refine((o) => Object.keys(o).length <= 12, "at most 12 numbers");
export const Fitting = z.strictObject({
  id: FittingId,
  storey: StoreyId,
  system: System,
  kind: CatalogueId,
  at: Point,
  /** Whole degrees, counter-clockwise. */
  rotation: z.number().int().min(0).max(359),
  elevation: Len,
  /** Its footprint, tenths of a millimetre; both zero for a thing that is a point (a switch). */
  width: Len,
  depth: Len,
  numbers: Numbers,
  label: Name.optional(),
  circuit: CircuitId.optional(),
  controls: z.array(FittingId).max(64).optional(),
  zone: ZoneId.optional(),
  /**
   * A hint, not a reference (v1.7): the wall the author hung it on, for where two walls are in reach of it (a core wall beside an outside wall). It is looked at every time against the walls: used
   * if that wall is still in reach of the fitting's place, ignored (the nearest wall is found) if not. A wall taken away, cut or moved leaves it stale and harmless; nothing is refused for it.
   */
  host: z.string().max(63).optional(),
});
export type Fitting = z.infer<typeof Fitting>;

/** What a run joins at an end: a fitting, or another run (a branch duct leaves a trunk). */
export const LineEnd = z.union([z.strictObject({ fitting: FittingId }), z.strictObject({ line: LineId })]);
export type LineEnd = z.infer<typeof LineEnd>;

/** A run of duct or cable: a path on a storey at an elevation, with a section (width and height; height 0 is round, width its diameter), between two fittings where it has them. */
export const Line = z.strictObject({
  id: LineId,
  storey: StoreyId,
  system: System,
  kind: CatalogueId,
  path: z.array(Point).min(2).max(256),
  elevation: Len,
  width: Len,
  height: Len,
  material: z.string().min(1).max(30),
  numbers: Numbers,
  from: LineEnd.optional(),
  to: LineEnd.optional(),
  circuit: CircuitId.optional(),
});
export type Line = z.infer<typeof Line>;

export const PROTECTIONS = ["none", "gfci", "afci", "dual"] as const;
/** A circuit of a panel: what its breaker is, the wire it is wired in, and what protects it. */
export const Circuit = z.strictObject({
  id: CircuitId,
  panel: FittingId,
  amps: z.number().int().min(1).max(1000),
  poles: z.union([z.literal(1), z.literal(2)]),
  gauge: z.number().int().min(1).max(40),
  protection: z.enum(PROTECTIONS),
  label: Name,
  slot: z.number().int().min(0).max(1000),
});
export type Circuit = z.infer<typeof Circuit>;

/** A heating and cooling zone: the rooms it serves, and the equipment that serves them. It follows its rooms when they split or join, as a roof does. */
export const Zone = z.strictObject({ id: ZoneId, name: Name, spaces: z.array(SpaceId).min(1).max(512), equipment: FittingId.optional() });
export type Zone = z.infer<typeof Zone>;

/** One layer of a wall, a roof or a floor: a material (a catalogue id) and its thickness. */
export const Layer = z.strictObject({ material: CatalogueId, thickness: Len });
export const Assembly = z.strictObject({ preset: CatalogueId.optional(), layers: z.array(Layer).max(24) });
export const Envelope = z.strictObject({ wall: Assembly.optional(), roof: Assembly.optional(), floor: Assembly.optional(), glazing: CatalogueId.optional() });
/** The lot, the ground and the services. Every part is optional: the drawings say what is not known. Lengths are tenths of a millimetre. */
export const Site = z.strictObject({
  boundary: z.array(Point).min(3).max(256).optional(),
  streetEdge: z.number().int().min(0).max(255).optional(),
  northDeg: z.number().min(0).max(360).optional(),
  setbacks: z.strictObject({ front: Len.optional(), side: Len.optional(), rear: Len.optional() }).optional(),
  soil: CatalogueId.optional(),
  foundation: CatalogueId.optional(),
  water: CatalogueId.optional(),
  waste: CatalogueId.optional(),
  /** The town, as the person named it. */
  locality: z.string().max(120).optional(),
});
export const Location = z.strictObject({ country: z.string().max(8), region: z.string().max(80).optional() });
/** What is true of the house as a whole and of no wall or room: its site, its envelope, its climate, units and rules. One record, always with the id `house`. */
/**
 * v1.10: the engineer's check and the building office's approval, each as the person recorded it: who or what number, when, and a fingerprint of the design it was recorded for. The model keeps
 * them as they were given (the fingerprints are the studio's, worked out on today's shape, and are only compared with it): a check or an approval is not a thing the model derives, and a house
 * on the history that could not keep one would lose it the moment it was recorded.
 */
export const EngineeringCheck = z.strictObject({ confirmedFor: z.string().max(80).optional(), confirmedOn: z.string().max(40).optional(), engineer: z.string().max(120).optional() });
export const LocalApproval = z.strictObject({ approvedFor: z.string().max(80).optional(), approvedOn: z.string().max(40).optional(), reference: z.string().max(120).optional() });
export type EngineeringCheck = z.infer<typeof EngineeringCheck>;
export type LocalApproval = z.infer<typeof LocalApproval>;

export const House = z.strictObject({
  id: z.literal("house"),
  entranceDressing: DressingExclusions.optional(),
  site: Site.optional(),
  envelope: Envelope.optional(),
  climate: CatalogueId.optional(),
  currency: z.string().max(8).optional(),
  units: CatalogueId.optional(),
  buildingCode: CatalogueId.optional(),
  location: Location.optional(),
  /** v1.10 */
  engineering: EngineeringCheck.optional(),
  approval: LocalApproval.optional(),
});
export type Site = z.infer<typeof Site>;
export type Envelope = z.infer<typeof Envelope>;
export type House = z.infer<typeof House>;

// ---- The document ----------------------------------------------------------------------------

const rec = <S extends z.ZodType>(s: S) => z.record(z.string(), s);

/**
 * v1.10: the name a person (or the old house) gave to a thing that has none of its own in the model: a wall, a door or window, a fixture, a stack, a pipe, a post, a beam, a roof, a piece of
 * furniture, a duct or a cable. (A space, a fitting, a zone and a circuit have a name or a label already; so do storeys, datums and wall types.) One record for each thing named, kept apart from
 * the thing so that no shape changes: `id` is `<collection>.<target>` (a collection name has no dot, so the split is unambiguous), and the record is taken away with the thing it names.
 */
export const NAMED = ["walls", "openings", "fixtures", "stacks", "runs", "posts", "beams", "roofs", "furnishings", "lines"] as const;
export type Named = (typeof NAMED)[number];
export const NameEntry = z
  .strictObject({ id: z.string().min(3).max(140), of: z.enum(NAMED), target: z.string().regex(ID, "id"), name: z.string().min(1).max(80) })
  .refine((e) => e.id === `${e.of}.${e.target}`, "the id of a name is the collection and the target");
export type NameEntry = z.infer<typeof NameEntry>;
export const nameKey = (of: Named, target: string): string => `${of}.${target}`;

export const Doc = z.strictObject({
  name: Name,
  datums: rec(Datum),
  storeys: rec(Storey),
  wallTypes: rec(WallType),
  nodes: rec(Node),
  walls: rec(Wall),
  openings: rec(Opening),
  spaces: rec(Space),
  retired: rec(RetiredSpace),
  lineage: rec(Lineage),
  stairs: rec(Stair),
  roofs: rec(Roof),
  fixtures: rec(Fixture),
  stacks: rec(Stack),
  runs: rec(Run),
  // Added in v1.4: a document without them (every file before) reads as one with none.
  posts: rec(Post).default({}),
  beams: rec(Beam).default({}),
  furnishings: rec(Furnishing).default({}),
  // Added in v1.6.
  fittings: rec(Fitting).default({}),
  lines: rec(Line).default({}),
  circuits: rec(Circuit).default({}),
  zones: rec(Zone).default({}),
  house: rec(House).default({}),
  // Added in v1.10.
  names: rec(NameEntry).default({}),
});
export type Doc = z.infer<typeof Doc>;

/** Collections of the document, with the entity type each holds. */
export type Collections = Omit<Doc, "name">;
export type CollectionName = keyof Collections;
export type EntityOf<C extends CollectionName> = Collections[C][string];
export const COLLECTIONS = ["datums", "storeys", "wallTypes", "nodes", "walls", "openings", "spaces", "retired", "lineage", "stairs", "roofs", "fixtures", "stacks", "runs", "posts", "beams", "furnishings", "fittings", "lines", "circuits", "zones", "house", "names"] as const satisfies readonly CollectionName[];
