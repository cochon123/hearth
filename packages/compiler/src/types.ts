import type { PhysicalStructure } from "./physical-structure";
import type { StructureProduct } from "./structure";
import type { PlacementProduct } from "./services/placement";
import type { DressingExclusions, House } from "@hearth/model";
import type { PlumbingProduct } from "./plumbing";
import type { ElectricalProduct } from "./electrical";
import type { HvacProduct } from "./hvac";
import type { FinishesProduct } from "./finishes";
import type { RoutesProduct } from "./services/routes";

/**
 * The resolved building: what the compiler makes of a document, and the only thing a reader (the plan painter, later the 3D scene,
 * the quantities, the exports, the checks) is allowed to read. Plain data, every number an integer count of tenths of a millimetre (lengths,
 * coordinates, heights above the document's zero) or a whole count, so that two compiles of one document are the same bytes.
 *
 * Every product carries:
 *  - `id`     its own name, unique in the building;
 *  - `key`    the invalidation key it is rebuilt under (`solid/<wall>`, `floor/<storey>`, `roof/<id>`, `stairwell/<id>`, `faces/<storey>`:
 *             the names `invalidated` in the model gives), so an incremental compiler can replace exactly these;
 *  - `source` the document entities it comes from (`walls/<id>`, `spaces/<id>` ...), the stable way back to the document.
 */

/** A point of the plan, in tenths of a millimetre. */
export interface Pt {
  x: number;
  y: number;
}

/** A point in space: the plan point and a height above the document's zero. */
export interface Pt3 extends Pt {
  z: number;
}

/** A closed outline, not repeating its first point. Counter-clockwise round the outside of a region, clockwise round a hole in it. */
export type Ring = Pt[];

export interface Product {
  id: string;
  key: string;
  source: string[];
}

export interface ResolvedStorey {
  id: string;
  name: string;
  /** The finished floor, from its datum. */
  floor: number;
  /** The datum the storey runs up to. */
  top: number;
  /** Where its floor slab starts (the underside). */
  slabBottom: number;
}

export type WallPieceKind = "body" | "sill" | "head";

/** A height along a wall: `s` tenths from its first corner, `z` the height above the document's zero. */
export interface TopPoint {
  s: number;
  z: number;
}

/** One piece of a wall: a plan outline lifted between two heights. Between openings a wall is one body; at an opening, a sill below and a head above. */
export interface WallPiece {
  kind: WallPieceKind;
  /** The opening this piece frames (a sill or head), else null. */
  opening: string | null;
  ring: Ring;
  z0: number;
  z1: number;
}

/** An opening as the compiler resolved it: where it is cut in its wall. A reader draws the door or window from these; the swing of a door is a fact of the document, how it is drawn is not. */
export interface ResolvedOpening {
  id: string;
  kind: "door" | "window";
  style: string;
  /** Which way a door's leaf opens, looking along the wall from its first corner (the document's word). */
  swing: "left" | "right";
  /** The specified header section, if present. All lengths in tenths. */
  lintel: { material: "timber" | "lvl" | "steel" | "concrete"; depth: number; bearing: number } | null;
  /** The two ends of the opening on the wall's centreline, from the first corner. */
  a: Pt;
  b: Pt;
  /** The unit vector along the wall, as a pair of integers scaled by 1000 (a direction, not a length). */
  dir: Pt;
  /** The gap through the wall in plan: the wall's outline between the two ends. Null if the wall was too short to cut it. */
  gap: Ring | null;
  /** Heights above the document's zero. */
  sill: number;
  head: number;
}

export type JoinKind = "end" | "straight" | "corner" | "tee" | "cross" | "fan";

export interface WallSolid extends Product {
  wall: string;
  storey: string;
  /** The role of the boundary: `wall`, `half`, `counter`, `guard`, `outdoor-edge`. (A soft line has no solid.) */
  role: string;
  /** The wall type (its id): what a reader that counts by kind of wall groups on. */
  type: string;
  /** The wall type's thickness: the one number every reader takes. */
  thickness: number;
  z0: number;
  /** The top of the wall's body: the storey's top plate (under the slab above, if there is one), its own height, or its role's. */
  z1: number;
  /** The wall's centreline, from its first corner to its second. */
  axis: [Pt, Pt];
  /** The corners the wall runs between, in the document's order. */
  nodes: [string, string];
  /** What the wall meets at each end. */
  joins: [JoinKind, JoinKind];
  /** The whole wall's outline in plan, joins included, before openings are cut. */
  footprint: Ring;
  /** True when the joins could not be made and the wall ends square. */
  squared: boolean;
  openings: ResolvedOpening[];
  pieces: WallPiece[];
}

/** The place where three or more walls meet (or two of different thickness): what no wall owns. */
export interface JoinCap extends Product {
  node: string;
  storey: string;
  walls: string[];
  ring: Ring;
  z0: number;
  z1: number;
}

/** A room: the space standing in a face, as it can be used (the face less half of every wall round it). */
export interface ResolvedRoom extends Product {
  space: string;
  storey: string;
  /** `own`: on the storey the space belongs to; `upper`: the footprint of a void on the storey it stands up into. */
  part: "own" | "upper";
  /** Soft lines shared with other spaces, with no wall or floor edge to cross. */
  openBoundaries?: string[];
  ring: Ring;
  holes: Ring[];
  /** Twice the area, in tenths of a millimetre squared, holes taken out. */
  area2: number;
}

/**
 * What a space is called and for: the small product a reader that writes names reads, apart from the room's outline, so that a rename rebuilds no outline and no plate. One for
 * every space, under `labels/<storey>` (the storey the space belongs to); the room it labels is `room/<space>` (and, for a void, `room/<space>/upper` on the storey above).
 */
export interface Label extends Product {
  space: string;
  storey: string;
  name: string;
  use: string;
  intent: string;
  floorFinish: string | null;
  dressing?: DressingExclusions;
  /** A point inside the space on its own storey, where its name goes. */
  anchor: Pt;
}

export interface FloorOpening {
  /** `void`: the floor is not there (a double-height space); `stairwell`: the hole a stair rises through. */
  kind: "void" | "stairwell";
  source: string;
  ring: Ring;
}

/** One plate of a storey's floor: one outline and the holes in it, with the thickness of the slab. */
export interface FloorPlate extends Product {
  storey: string;
  z0: number;
  z1: number;
  outer: Ring;
  holes: Ring[];
  /** Which holes are what, in the order of `holes` after the structural ones: stair holes and voids. */
  openings: FloorOpening[];
}

export type RoofPlaneKind = "slope" | "flat" | "unresolved";

export interface RoofPlane {
  kind: RoofPlaneKind;
  /** The plane's outline, counter-clockwise seen from above, each corner at its own height. */
  ring: Pt3[];
  /** Holes (a flat roof round a courtyard). Clockwise seen from above. */
  holes: Pt3[][];
}

export interface RoofSolid extends Product {
  roof: string;
  storey: string;
  form: string;
  pitch: number;
  /** The eaves: the height of the plate the roof springs from. */
  eave: number;
  /** How far the outline hangs over the outside of the walls beyond half their thickness. */
  overhang: number;
  planes: RoofPlane[];
  /** Covered space faces at wall centrelines, before thickness and eaves: the domain of the shared structural span solve. */
  coverage: { outer: Ring; holes: Ring[] }[];
  /** The edges of the outline from which no plane springs: a wall under one rises to the roof. */
  gables: { a: Pt; b: Pt }[];
}

/**
 * What stands over the top of a wall under a gable end, up to the roof: a product of the ROOF (its key is `roof/<id>`), not of the wall. A wall stops at the plate whatever the roof
 * is; the roof's gable ends are made over the walls that stand under them, and change with the roof. Two kinds: the gable of a wall, and the crown of a corner between walls.
 */
export interface Crown extends Product {
  kind: "wall" | "corner";
  storey: string;
  /** The wall, or the corner (node). */
  of: string;
  /** The plan outline: the wall's footprint, or the corner's cap. */
  ring: Ring;
  /** The height it stands on (the top of the wall's body, or of the corner's cap) and the highest point. */
  z0: number;
  z1: number;
  /** A wall's gable: the height of its top along the wall's centreline (piecewise straight, from the first corner), and along each face (left and right looking from the first corner to the second): the roof can be higher over one face than over the other (a shed's side). */
  top?: TopPoint[];
  faces?: { left: TopPoint[]; right: TopPoint[] };
  /** A corner's crown: the height of its top at each vertex of `ring`, in order. */
  heights?: number[];
  /** A wall's gable: the wall's centreline, from its first corner to its second (what `top` is measured along). */
  axis?: [Pt, Pt];
}

/** A post: its square section from the floor of its storey up to its head. */
export interface PostSolid extends Product {
  post: string;
  storey: string;
  at: Pt;
  size: number;
  material: string;
  ring: Ring;
  z0: number;
  /** The top of the post as the model has it (the storey's top, or where its `to` datum is): what the rules compare to the storey's height. */
  z1: number;
  /**
   * Where it stands to: its `z1`, or the underside of the beam it carries when that beam fills the top of its storey. The length of the post as it is built, one value for the picture, the
   * takeoff, the schedules and the physical members (see `seatMembers`).
   */
  head: number;
}

/**
 * Where a beam meets one of the things it rests on, measured: the support (`wall:<id>`, `post:<id>`, `beam:<id>`), whether the stretch is at the beam's first end, its second, or in
 * between (`along`: a support it passes over), where along the beam (tenths from its first end) the support starts and ends, and so how long the seat is. For a support that is a beam,
 * `depth` is the depth of the face they share (the least of the two depths).
 */
export interface Seat {
  support: string;
  end: "a" | "b" | "along";
  from: number;
  to: number;
  length: number;
  depth: number | null;
}

/** A beam: its section along its axis, hanging from the top of its storey, and the bearing it has at each end. */
export interface BeamSolid extends Product {
  beam: string;
  storey: string;
  a: Pt;
  b: Pt;
  width: number;
  depth: number;
  material: string;
  /** The length of the axis, tenths of a millimetre. */
  length: number;
  ring: Ring;
  z0: number;
  z1: number;
  seats: Seat[];
  /** The longest seat at each end: the bearing length there (0: nothing under that end). */
  bearing: { a: number; b: number };
}

/**
 * A piece of furniture (model contract v1.5): a box of its width and depth on the floor of its storey, turned about its place, from its underside (`elevation` over the floor: a wall cabinet
 * hangs) up by its height. `kind` is the catalogue's word for it; how a kind is drawn is a reader's.
 */
export interface FurnitureSolid extends Product {
  furniture: string;
  openStorage?: boolean;
  storey: string;
  kind: string;
  at: Pt;
  /** Whole degrees, in the plan's axes (y down): the turn that carries the piece's frame (x across its width, y through its depth) onto the plan. */
  rotation: number;
  width: number;
  depth: number;
  height: number;
  elevation: number;
  /** The outline, counter-clockwise. */
  ring: Ring;
  z0: number;
  z1: number;
}

/**
 * A plumbing fixture: its place and turn, and the plan size the catalogue gives its kind. Its frame: x runs from the wall (at -depth / 2) to the front, y across the width. The catalogue has
 * no height, so a fixture has none here (it stands on the floor of its storey, and moves with no datum). (The model announces no key for a fixture, only for the pipes that run to it: the compiler makes fixtures
 * again on every compile and keeps the ones that came out the same; so they are in the building and not among its keyed products.)
 */
/** A place on a fixture where a pipe joins it (the catalogue's port, turned with the fixture): its name and pipe system (`drain`, `supply-cold`, ...), its place in the plan, and its height above the floor datum. */
export interface FixturePort {
  name: string;
  type: string;
  at: Pt;
  elevation: number;
}

export interface FixtureSolid extends Product {
  fixture: string;
  elevation?: number;
  storey: string;
  kind: string;
  at: Pt;
  rotation: number;
  width: number;
  depth: number;
  ring: Ring;
  /** Where its pipes join it. */
  ports: FixturePort[];
  /** What the document says of it beyond its kind (a water heater's fuel and flue), in the document's words. */
  traits: Record<string, string>;
}

/** What a pipe ends at: a port of a fixture, a stack at a storey, another pipe it taps, or nothing (open). Each has its place in the plan. */
export type PipeEnd =
  | { kind: "port"; fixture: string; port: string; at: Pt }
  | { kind: "stack"; stack: string; storey: string; at: Pt }
  | { kind: "pipe"; pipe: string; at: Pt }
  | { kind: "open"; at: Pt };

/**
 * A pipe (model contract v1.7) as a product: the plan path from end to end (the ends' places and the points between), what each end joins, the system it carries (`drain`, `vent`, `supply-cold`,
 * `supply-hot`, or another the catalogue has), its size and material, and the fall. Not a keyed product (the model announces no key of a pipe's own, as of a fixture): it is made again every
 * compile and the one that comes out the same is kept as it was.
 */
export interface PipeSolid extends Product {
  pipe: string;
  /** The storey it runs on (`runStorey`). */
  storey: string;
  system: string;
  material: string;
  diameter: number;
  /** How far it falls from its start to its end, tenths of a millimetre. */
  drop: number;
  /** Its height above the floor datum, where the document says. */
  elevation: number | null;
  path: Pt[];
  length: number;
  from: PipeEnd;
  to: PipeEnd;
}

/**
 * An electrical or heating fitting (model contract v1.6): a device, a panel, a piece of equipment, a register, a thermostat. Where it is, how it is turned and how high, its footprint (zero both
 * for a point), what it is called, the circuit that feeds it, the fittings a switch operates and the zone a thermostat reads. Not a keyed product, as the fixtures are.
 */
export interface FittingSolid extends Product {
  fitting: string;
  /** A wall hint, ignored by readers when out of reach. */
  host?: string;
  storey: string;
  system: "electrical" | "hvac";
  /** A catalogue id: `receptacle`, `switch`, `panel`, `air-handler`, `supply-floor`, ... */
  kind: string;
  at: Pt;
  rotation: number;
  elevation: number;
  width: number;
  depth: number;
  numbers: Record<string, number>;
  label: string | null;
  circuit: string | null;
  /** The number of its circuit on the panel (the breaker's slot), where it has one. */
  circuitSlot: number | null;
  controls: string[];
  zone: string | null;
}

/** A run of cable or duct: a path on a storey at an elevation, with a section (height 0 is round, width its diameter), between two fittings where it has them. */
export interface LineSolid extends Product {
  line: string;
  storey: string;
  system: "electrical" | "hvac";
  kind: string;
  path: Pt[];
  elevation: number;
  width: number;
  height: number;
  material: string;
  circuit: string | null;
  from: { fitting: string } | { line: string } | null;
  to: { fitting: string } | { line: string } | null;
  /** What the document says of it by the catalogue's names (a cable's gauge), whole numbers. */
  numbers: Record<string, number>;
}

/** A vertical drain-waste-vent pipe: its place, size and the storeys it goes through (the storeys whose floor lies between its two datums). */
export interface StackSolid extends Product {
  stack: string;
  at: Pt;
  diameter: number;
  storeys: string[];
}

export interface Tread {
  ring: Ring;
  /** The height of the top of the tread. */
  z: number;
}

export interface Flight {
  /** `1` the first from the lower floor. */
  index: number;
  /** The riser count of the flight (the number of climbs between its floor and its landing or the floor above). */
  risers: number;
  /** The direction a person climbs, a unit step along one axis (a stair is axis-aligned in this slice). */
  up: Pt;
  /** The outline of the flight in plan, from its first riser to its last. */
  ring: Ring;
  treads: Tread[];
}

export interface Landing {
  index: number;
  ring: Ring;
  z: number;
}

/** The board a stair's cut stringers are made of. `throat` is the depth left under the notches, measured square to the board's edge: the sound wood the stair hangs on. */
export interface Stringer {
  depth: number;
  thickness: number;
  throat: number;
}

export interface StairProduct extends Product {
  stair: string;
  lowerStorey: string;
  upperStorey: string;
  lower: number;
  upper: number;
  kind: "straight" | "switchback";
  /** The riser height, and how many risers climb from the lower floor to the upper. */
  risers: number;
  riser: number;
  going: number;
  /** The room the stair was placed in, clear of the walls. */
  rect: Ring;
  flights: Flight[];
  landings: Landing[];
  /** The hole in the floor above, or null if the flights leave room under it everywhere. */
  well: Ring | null;
  /** The cut stringers that carry the treads, two to a flight: the board, and what is left of it under the deepest notch (tenths of a millimetre). */
  stringer: Stringer;
  /** Whether the layout meets the rules it was planned against (flight width, going, landings); a layout that does not is still made, and says so. */
  fits: boolean;
}

export interface Diagnostic {
  code: "join.squared" | "roof.unresolved" | "roof.form-changed" | "stair.unplaced" | "stair.unfit" | "stairwell.outside-floor" | "wall.degenerate";
  at: string;
  detail: string;
}

export interface ResolvedBuilding {
  format: "hearth.resolved";
  version: 1;
  /** The document's name. */
  name: string;
  /** The numbers the compile was made under (heights and thicknesses the document does not hold yet). */
  policy: Record<string, number>;
  storeys: ResolvedStorey[];
  walls: WallSolid[];
  joins: JoinCap[];
  rooms: ResolvedRoom[];
  labels: Label[];
  floors: FloorPlate[];
  roofs: RoofSolid[];
  /** What the roof's gable ends add over the walls and corners under them. */
  crowns: Crown[];
  posts: PostSolid[];
  beams: BeamSolid[];
  /** The furniture and the plumbing fixtures: what a plan draws as symbols. */
  furniture: FurnitureSolid[];
  fixtures: FixtureSolid[];
  /** The pipes and the stacks they join: what the plumbing layer of a plan draws. */
  pipes: PipeSolid[];
  stacks: StackSolid[];
  /** The electrical and heating fittings and the cables and ducts between them. */
  fittings: FittingSolid[];
  lines: LineSolid[];
  stairs: StairProduct[];
  /** Wall ids required to carry load by structure/building, in stable order. */
  bearing: string[];
  /** Wall ids whose resolved faces meet the outside, in stable order. */
  outside: string[];
  /** The house record (site, envelope, climate, units), copied so a reader does not open the document. */
  house: House;
  /** Names keyed as the document does (`walls.<id>`, `openings.<id>`, ...). */
  names: Record<string, string>;
  /** How the pipes join up: drains, vents, supply, stacks and which traps are vented. One product, resolved from the whole building (`plumbing/building`). */
  plumbing: PlumbingProduct;
  structure: StructureProduct;
  physicalStructure: PhysicalStructure;
  electrical: ElectricalProduct;
  placement: PlacementProduct;
  /** What each room loses and gains, the air each duct carries and the zones. */
  hvac: HvacProduct;
  /** How each cable, duct and pipe runs through the walls, floors and ceilings: what breaks its trade's rules. */
  routes: RoutesProduct;
  /** What was chosen for each surface, and what each wall face has laid up it. */
  finishes: FinishesProduct;
  diagnostics: Diagnostic[];
}

export type AnyProduct = PhysicalStructure | PlacementProduct | ElectricalProduct | HvacProduct | RoutesProduct | FinishesProduct | PlumbingProduct | StructureProduct | WallSolid | JoinCap | ResolvedRoom | Label | PostSolid | BeamSolid | FurnitureSolid | FixtureSolid | FloorPlate | RoofSolid | Crown | StairProduct;
