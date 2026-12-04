/**
 * What the ledger measures on the compiler's building, as plain data.
 *
 * The ledger sits below the model, and the compiler and the checks sit above it, so this package cannot compute anything from the building itself: `@hearth/checks` does, once for each building, and
 * hands the answer over with the building (`provideLedgerBuilding`). A generator compares these numbers with what is required and writes the obligation; it does not measure. Lengths are millimetres,
 * the unit the ledger speaks. Every id is the building's.
 */

import type { PlumbingContext } from "@hearth/engine/src/systems/plumbing/analysis";

/** A fitting (an electrical device, a panel, a heating register or thermostat) as the building's placement product has it. */
export interface FittingFact {
  /** The fitting's id in the building. */
  id: string;
  system: "electrical" | "hvac";
  storey: string;
  /** The space it serves (the side of its wall it faces, or the room it stands in); null where it serves none. */
  room: string | null;
  /** The wall it hangs on (the piece of it), null where it stands on its own. */
  wall: string | null;
  /** Its wall is one that faces the outside. */
  outside: boolean;
  /** The surface that holds its back: a solid wall or a ceiling; null where it needs none. */
  support: "wall" | "ceiling" | null;
  /** Whether that surface holds all of its back; null where it needs none. */
  supported: boolean | null;
  /** Whether nothing crowds it: an air outlet clear of the others and of furniture standing over it. True for every other fitting. */
  clear: boolean;
}

/** A room of the building: the space its walls enclose, as it is used. */
export interface RoomFacts {
  id: string;
  storey: string;
  /** What it is for (its label's use; a space nobody assigned is `other`). */
  roomType: string;
  name: string;
  /** `room`, or `open-to-sky` for a court or a terrace the sky covers. */
  intent: string;
  /** A bed or a crib stands in it: a room people sleep in owes what a bedroom owes, whatever it is called. */
  sleeping: boolean;
  /** Heated and cooled. */
  conditioned: boolean;
  areaMm2: number;
  /** The width of the room between its two widest-apart parallel sides, as the room-size norms measure it. */
  clearWidthMm: number;
  /** The other rooms of its storey this one's outline overlaps. */
  overlaps: string[];
  /** Whether a roof or the floor of another storey is over every part of it (an open-to-sky space owes no cover). */
  floorCovered: boolean;
  /** The clear height under its ceiling, floor to finished ceiling. */
  ceilingClearMm: number;
  /** The height Table 9.5.3.1 asks of it; null for a room the table does not govern (a garage, a closet, a stair). */
  ceilingRequiredMm: number | null;
  /** A beam is over its floor: the clear height under it is a thing nobody measures yet. */
  beamOver: boolean;
  /** Doors opening into it, from any side. */
  doors: number;
  /** A soft boundary joins this room to another room it is meant to be open to. */
  openPassage: boolean;
  /** A bedroom, bathroom or powder room with a side that has no wall onto another room. */
  openToNeighbour: boolean;
  /** An occupied room whose storey has no missing stair to report first. */
  judged: boolean;
  /** …and by the building's doors and stacked stairs, can. */
  reached: boolean;
  /** A stair room: the stair the building planned in it, or null where it could plan none. Null for every other room. */
  stair: LedgerStair | null;
  /**
   * What supplies it with air: the supply registers the building's placement gives to this room (the side of the wall they face, or the room they stand in), and the indoor heads of a mini-split in it or
   * within 500 mm of its corners. A register is the room's by the building's assignment, never by where a drawn outline lies.
   */
  supply: { registers: string[]; heads: string[] };
  /** The plumbing fixtures standing in it (their kinds): a bathroom with a toilet, a basin and a shower or bath is complete. */
  fixtures: string[];
}

/** The stair the building planned in a room: its steps, and the floor it leaves at each end of its flight. */
export interface LedgerStair {
  riserMm: number;
  goingMm: number;
  /** `straight`, or `switchback` (a flight, a turn and a flight back). */
  kind: "straight" | "switchback";
  /** The floor before the first riser. */
  footMm: number;
  /** The floor past the top of a straight flight; for a turn, the platform where the flight back arrives. */
  topMm: number;
}

export interface StoreyFacts {
  id: string;
  name: string;
  elevationMm: number;
  /** The clear height of an empty storey's ceiling (a storey no room stands on is held to the living-space height too). */
  emptyCeilingClearMm: number;
  /** How this storey is served from an exterior entry. */
  stairAccess: "entry" | "stacked" | "missing-up" | "missing-down";
  /** How many stair rooms it has. */
  stairRooms: number;
}

export interface WallFacts {
  /** The run's own id: the piece that keeps the wall's id. */
  id: string;
  /** Every piece of the building that is part of the run, in order. */
  pieces: string[];
  storey: string;
  lengthMm: number;
  /** The widths of the openings cut in it added up. */
  openingsMm: number;
  openings: number;
}

export interface OpeningFacts {
  id: string;
  kind: "door" | "window";
  /** The wall it is cut in. */
  wall: string;
  storey: string;
  /** The style of a door (`single`, `double`, `sliding`, `opening`). */
  style: string;
  widthMm: number;
  heightMm: number;
  /** The wall left beside it on the tighter side; negative where it runs past the end. */
  marginMm: number;
}

/**
 * Something the importer left out of the building, or changed to make it fit: one entry of its own record of what the old house could not carry (`@hearth/model` `Loss`), handed over as plain data. The
 * building has no element for a thing that was left out, so it is named by the id the drawing gave it (`at`), the id the person knows it by.
 */
export interface LostFact {
  /** The importer's own code for it (`opening.dropped`, `room.no-face`, …). */
  code: string;
  /** The id the drawing gave the element it is about, or the storey (its level's id) for a loss about a floor as a whole. */
  at: string;
  /** `storey`: the loss is about a floor as a whole (a space no room was drawn for); otherwise about an element of the drawing. */
  about?: "storey" | "house";
  /** Why, as the importer's own record says it: a reason code, or a sentence. */
  why: string;
}

/**
 * What the building's structure says, as plain data in millimetres and in the building's ids (a wall is the run it is part of). Made by the checks from the compiler's `structure` product and its
 * beams (`ledger-facts.ts`); the generators compare these numbers with what is required. Nothing here is a mark somebody typed: a wall carries load because of what rests on it.
 */
/**
 * How one end of a beam rests. A wall or post is a seat only where it reaches the beam's underside (the beam hangs from the top of its storey), and only the material there counts: the parts of a wall under an
 * opening that starts below the beam's underside are not solid at that height. Another beam is never a seat: beams of one storey have one top, so overlapping in plan is not resting.
 */
export interface BeamEndFact {
  /**
   * `seat`: it rests on a wall or post, `bearingMm` long. `no-contact`: what is under it stops short of the beam. `over-opening`: what is under it is an opening there. `on-beam`: it meets another beam.
   * `beside`: it is drawn beside a support it does not touch. `loose`: nothing is near it.
   */
  kind: "seat" | "no-contact" | "over-opening" | "on-beam" | "beside" | "loose";
  /** The longest seat the solid wall or post gives, mm; 0 for any other kind. */
  bearingMm: number;
  /** Vertical gap to the nearest short support, when there is no contact. */
  gapMm?: number;
  /** The end is drawn to the middle of the wall or post it rests on (within 50 mm), which is how beams are drawn: half the support is what the drawing shows, not what it bears. */
  centred: boolean;
  /** The seat is cut by an opening: part of the wall at the end is a gap. */
  overOpening: boolean;
}

export interface StructureFacts {
  /** The walls (by run) that carry load, as the building's bearing search finds them: what rests on them, and nothing anybody marked. */
  carrying: string[];
  /** Every bearing wall and post above the lowest storey: how far it is from a support below. */
  loadPaths: { element: string; kind: "wall" | "post"; storey: string; unsupportedMm: number | null; nothingBelow: boolean; supported: boolean }[];
  /** A footing under each wall of the lowest storey that carries load or is on the outside, and under each post that stands on the ground. */
  footings: { id: string; kind: "strip" | "pad"; storey: string; sizeMm: number; carried: number }[];
  /** A floor by its space, a roof by its region (`<roof>/<n>`). */
  spans: { region: string; kind: "floor" | "roof"; storey: string; spanMm: number; limitMm: number; ok: boolean }[];
  roofEdges: { roof: string; storey: string; ok: boolean; unsupportedMm: number }[];
  /** The edges of the floor opening a stair climbs through, and the longest of them that nothing holds. */
  stairOpenings: { id: string; /** The stair room above, whose floor has the opening. */ upper: string; storey: string; longestUnsupportedMm: number; ok: boolean }[];
  /** A line of walls braced against sideways push. */
  bracing: { storey: string; side: string; walls: string[]; solidPercent: number; tooOpen: boolean; bareCorners: string[] }[];
  beams: {
    id: string;
    storey: string;
    material: string;
    widthMm: number;
    depthMm: number;
    carries: "floor" | "roof";
    /** The longest run between supports. */
    longestSpanMm: number;
    minDepthMm: number | null;
    maxSpanMm: number | null;
    minWidthMm: number | null;
    /** How each end rests, as the compiler measured the contact of the beam's end with what is under it. */
    ends: { a: BeamEndFact; b: BeamEndFact };
  }[];
  posts: { id: string; storey: string; material: string; sizeMm: number; heightMm: number; storeyHeightMm: number; storeysAbove: number; minSizeMm: number | null }[];
  /** An opening in a wall that carries load, with the header it has (if any). */
  openings: {
    opening: string;
    wall: string;
    storey: string;
    widthMm: number;
    header: { material: string; depthMm: number; bearingMm: number; requiredBearingMm: number; measuredBearingMm: { a: number; b: number }; minDepthMm: number; aboveWall: boolean } | null;
  }[];
}

/**
 * What the building's pipes are, as plain facts: the fixtures the catalogue knows (their demand is the catalogue's), the pipes and the stacks, each in the building's ids and in millimetres, and whether the
 * house says it connects to the public sewer. The compiler's own `plumbing` product is made from the same facts by the same engine algorithms (`engine-network-v1`); the ledger runs them again on these, so a
 * drain, a vent or a supply is measured once, from the building.
 */
export interface PlumbingFacts {
  context: PlumbingContext;
  publicSewer: boolean;
}

/** Receptacle coverage as measured on the walls of a compiled room. */
export interface ReceptacleCoverage {
  edges: number;
  walled: number;
  splitWallSpace: boolean;
  longestMm: number;
  gaps: number;
}

/** Compiled circuits, wiring and placements as used by the electrical checks. */
export interface ElectricalFacts {
  panels: { id: string; storey: string; spaces: number; usedSpaces: number }[];
  circuits: { id: string; storey: string; panelExists: boolean; amps: number; poles: 1 | 2; gauge: number; label: string; loadVa: number }[];
  /** An electrical fitting that is not a panel. */
  devices: {
    id: string;
    kind: string;
    storey: string;
    circuit: string | null;
    circuitExists: boolean;
    /** A cable of its circuit that runs back to the panel touches it. */
    wired: boolean;
    /** The space it serves (the placement's). */
    room: string | null;
    /** Where a receptacle must be shock-protected (`kitchen-counter`, `bathroom`, `exterior`...), or null; and whether its own device or its breaker protects it. */
    gfciWhere: string | null;
    gfciProtected: boolean;
    /** The circuits of the lights a switch controls. */
    lights: { circuit: string | null }[];
  }[];
  wires: { id: string; storey: string; circuitExists: boolean; joined: boolean; endsOk: boolean }[];
  /** For each room the building measured the wall space of: the compiler's coverage fact. */
  coverage: ReadonlyMap<string, ReceptacleCoverage>;
}

export interface LedgerFacts {
  electrical: ElectricalFacts;
  plumbing: PlumbingFacts;
  /** Every fitting of the building by its id. */
  fittings: ReadonlyMap<string, FittingFact>;
  /** The rooms of the building by their ids, with the storeys lowest first. */
  rooms: ReadonlyMap<string, RoomFacts>;
  storeys: readonly StoreyFacts[];
  walls: ReadonlyMap<string, WallFacts>;
  openings: ReadonlyMap<string, OpeningFacts>;
  structure: StructureFacts;
  /** The largest bedroom stands for the master bedroom (the lower id on a tie): the room the ceiling table asks most of. */
  masterBedroom: string | null;
}
