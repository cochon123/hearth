import type { Point2 } from "../geometry/points";
import type { RoomType } from "../model/defaults";
import type { BeamElement, DoorElement, HouseElement, Lintel, RoofElement, RoomElement, WallElement, WindowElement } from "../model/elements";
import { DEFAULTS } from "../model/defaults";
import { DEFAULT_HOUSE_SETTINGS } from "../model/settings";
import type { HouseModel, Level } from "../model/types";

/**
 * "Not a Square": the house every new person opens first.
 *
 * A two-storey family home on a stepped plan: a main bar across the north,
 * a south wing to the west, and between them a south-facing terrace that
 * the living room and kitchen both open onto. A covered entry court is cut
 * into the north-west corner. Five bedrooms and a laundry upstairs, three
 * bathrooms stacked on two wet walls, a guest room on the ground floor.
 *
 * Wall centrelines, millimetres, y running south. Rooms are drawn to the
 * finished faces of their walls.
 */

const GF = "lvl_ground";
const UP = "lvl_upper";
const H = DEFAULTS.wallHeightMm;

/** Insulated outside wall, plain partition, and a wet wall deep enough for a 100 mm stack. */
const EXT = 250;
const PART = 120;
const WET = 160;

function wall(id: string, levelId: string, a: Point2, b: Point2, thicknessMm: number, name: string, bearing = false): WallElement {
  const external = thicknessMm === EXT;
  return {
    id,
    kind: "wall",
    systemId: "architecture",
    levelId,
    name,
    a,
    b,
    thicknessMm,
    heightMm: H,
    isLoadBearing: external || bearing,
    wallRole: external ? "external" : bearing ? "internal" : "partition",
  };
}

function door(
  id: string,
  levelId: string,
  wallId: string,
  offsetMm: number,
  widthMm: number,
  name: string,
  doorType: DoorElement["doorType"] = "single",
  swing: DoorElement["swing"] = "left",
): DoorElement {
  return {
    id,
    kind: "door",
    systemId: "architecture",
    levelId,
    name,
    hostId: wallId,
    wallId,
    offsetMm,
    widthMm,
    heightMm: DEFAULTS.doorHeightMm,
    swing,
    doorType,
    ...(header(widthMm) ? { lintel: header(widthMm) } : {}),
  };
}

function win(
  id: string,
  levelId: string,
  wallId: string,
  offsetMm: number,
  widthMm: number,
  name: string,
  sillHeightMm = 600,
  heightMm = 1500,
): WindowElement {
  const lintel = header(widthMm);
  return {
    id,
    kind: "window",
    systemId: "architecture",
    levelId,
    name,
    hostId: wallId,
    wallId,
    offsetMm,
    widthMm,
    heightMm,
    sillHeightMm,
    ...(lintel ? { lintel } : {}),
  };
}

/** LVL header over any opening wider than 1.2 m: depth from span / 12, bearing 150 mm each side. */
function header(widthMm: number): Lintel | undefined {
  if (widthMm <= 1200) return undefined;
  return { material: "lvl", depthMm: widthMm > 2000 ? 240 : 200, bearingMm: 150 };
}

function room(id: string, levelId: string, name: string, roomType: RoomType, polygon: Point2[]): RoomElement {
  return { id, kind: "room", systemId: "architecture", levelId, name, roomType, polygon };
}

function rect(x0: number, y0: number, x1: number, y1: number): Point2[] {
  return [
    { x: x0, y: y0 },
    { x: x1, y: y0 },
    { x: x1, y: y1 },
    { x: x0, y: y1 },
  ];
}

const p = (x: number, y: number): Point2 => ({ x, y });

/**
 * A steel beam, flush with the ceiling. `depthMm` follows the span-to-depth
 * rule for what it carries: 1/20 of its longest clear span under a floor,
 * 1/24 under the roof alone.
 */
function beam(id: string, levelId: string, a: Point2, b: Point2, depthMm: number, name: string): BeamElement {
  return { id, kind: "beam", systemId: "structure", levelId, name, a, b, widthMm: 100, depthMm, material: "steel" };
}

/** The outside walls, the same on both floors: a stepped, not-quite-square outline. */
function shell(levelId: string, prefix: string): WallElement[] {
  const corners: [Point2, Point2, string][] = [
    [p(0, 1200), p(4800, 1200), "Entry court wall"],
    [p(4800, 1200), p(4800, 0), "Entry court return"],
    [p(4800, 0), p(13200, 0), "North wall"],
    [p(13200, 0), p(13200, 6600), "East wall"],
    [p(13200, 6600), p(8400, 6600), "Terrace wall north"],
    [p(8400, 6600), p(8400, 10800), "Terrace wall west"],
    [p(8400, 10800), p(0, 10800), "South wall"],
    [p(0, 10800), p(0, 1200), "West wall"],
  ];
  const keys = ["court", "return", "n", "e", "tn", "tw", "s", "w"];
  return corners.map(([a, b, name], i) => wall(`${prefix}_ext_${keys[i]}`, levelId, a, b, EXT, name));
}

// Finished faces: half of each wall in from its centreline.
const X = { w: 125, stairE: 2540, hallW: 2660, hallE: 4740, bathW: 4860, wetW: 6520, wetE: 6680, midW: 8340, midE: 8460, e: 13075 };

export function createNotASquareHouse(now = new Date().toISOString()): HouseModel {
  const levels: Level[] = [
    { id: GF, name: "Ground floor", elevationMm: 0, heightMm: H, order: 0 },
    { id: UP, name: "Upper floor", elevationMm: H, heightMm: H, order: 1 },
  ];

  const ground: HouseElement[] = [
    ...shell(GF, "gf"),
    wall("gf_stair_hall", GF, p(2600, 1200), p(2600, 6600), PART, "Stair and closet to hall", true),
    wall("gf_stair_closet", GF, p(0, 5000), p(2600, 5000), PART, "Stair to utility closet", true),
    wall("gf_hall_east", GF, p(4800, 1200), p(4800, 6600), PART, "Hall to shower room and dining", true),
    wall("gf_shower_s", GF, p(4800, 2700), p(6600, 2700), PART, "Shower room to dining"),
    wall("gf_wet_main", GF, p(6600, 0), p(6600, 2700), WET, "Main wet wall"),
    wall("gf_dining_living", GF, p(8400, 0), p(8400, 6600), PART, "Dining to living", true),
    wall("gf_wing", GF, p(0, 6600), p(8400, 6600), PART, "South wing", true),
    wall("gf_guest_kitchen", GF, p(3600, 6600), p(3600, 10800), PART, "Guest room to kitchen"),

    room("gf_stair", GF, "Stair", "stair", rect(X.w, 1325, X.stairE, 4940)),
    room("gf_utility", GF, "Utility closet", "closet", rect(X.w, 5060, X.stairE, 6540)),
    room("gf_hall", GF, "Entry hall", "hall", rect(X.hallW, 1325, X.hallE, 6540)),
    room("gf_shower", GF, "Shower room", "bathroom", rect(X.bathW, X.w, X.wetW, 2640)),
    room(
      "gf_dining",
      GF,
      "Dining",
      "dining",
      [p(X.wetE, X.w), p(X.midW, X.w), p(X.midW, 6540), p(X.bathW, 6540), p(X.bathW, 2760), p(X.wetE, 2760)],
    ),
    room("gf_living", GF, "Living room", "living", rect(X.midE, X.w, X.e, 6475)),
    room("gf_guest", GF, "Guest room", "bedroom", rect(X.w, 6660, 3520, 10675)),
    room("gf_kitchen", GF, "Kitchen", "kitchen", rect(3680, 6660, 8275, 10675)),
    // The paved terrace in the crook of the L, open to the sky: the outdoor
    // table sits on it rather than on bare ground.
    {
      ...room("gf_terrace", GF, "Terrace", "other", rect(8400, 6600, 13075, 10675)),
      tags: ["envelope:open-to-sky"],
    },

    // The living room floor carries the bedrooms above, and 4.6 m is further
    // than joists reach alone: a beam across it breaks the span in two. It
    // lands on the bearing wall at each end and sits clear of the ducts.
    beam("gf_beam_living", GF, p(8400, 2400), p(13200, 2400), 240, "Living room beam"),

    // Keep a 900 mm solid panel at the recessed entry corner.
    door("gf_door_front", GF, "gf_ext_court", 2900, 1000, "Front door", "single", "right"),
    door("gf_door_stair", GF, "gf_stair_hall", 2600, 1100, "Stair", "opening"),
    door("gf_door_utility", GF, "gf_stair_hall", 4050, 800, "Utility closet"),
    door("gf_door_shower", GF, "gf_hall_east", 300, 800, "Shower room", "single", "right"),
    door("gf_door_hall_dining", GF, "gf_hall_east", 2400, 1800, "Hall to dining", "opening"),
    door("gf_door_guest", GF, "gf_wing", 2750, 800, "Guest room", "single", "right"),
    door("gf_door_hall_kitchen", GF, "gf_wing", 3750, 900, "Hall to kitchen", "opening"),
    door("gf_door_dining_kitchen", GF, "gf_wing", 5400, 2400, "Dining to kitchen", "opening"),
    door("gf_door_dining_living", GF, "gf_dining_living", 2000, 2400, "Dining to living", "opening"),
    door("gf_door_terrace", GF, "gf_ext_tn", 1200, 2400, "Living to terrace", "sliding"),
    door("gf_door_kitchen_terrace", GF, "gf_ext_tw", 1000, 900, "Kitchen to terrace"),

    win("gf_win_living_n", GF, "gf_ext_n", 4900, 2000, "Living north"),
    win("gf_win_living_e", GF, "gf_ext_e", 1500, 2000, "Living east"),
    win("gf_win_living_e2", GF, "gf_ext_e", 4300, 1400, "Living east corner"),
    win("gf_win_dining_n", GF, "gf_ext_n", 2110, 1200, "Dining north"),
    win("gf_win_shower", GF, "gf_ext_n", 500, 700, "Shower room", 2250, 400),
    win("gf_win_kitchen_s", GF, "gf_ext_s", 1000, 2000, "Kitchen south", 1050, 1050),
    win("gf_win_kitchen_e", GF, "gf_ext_tw", 2100, 1200, "Kitchen east", 1050, 1050),
    win("gf_win_guest_s", GF, "gf_ext_s", 5800, 1500, "Guest south"),
    win("gf_win_guest_w", GF, "gf_ext_w", 1600, 1200, "Guest west"),
    win("gf_win_stair", GF, "gf_ext_w", 7400, 1000, "Stair west", 900, 1200),
  ];

  const upper: HouseElement[] = [
    ...shell(UP, "up"),
    wall("up_stair_hall", UP, p(2600, 1200), p(2600, 5000), PART, "Stair to landing", true),
    wall("up_stair_s", UP, p(0, 5000), p(2600, 5000), PART, "Stair to hall", true),
    wall("up_mech_e", UP, p(1300, 5000), p(1300, 6600), PART, "Mechanical closet"),
    wall("up_linen_e", UP, p(3700, 1200), p(3700, 2100), PART, "Linen closet"),
    wall("up_linen_s", UP, p(2600, 2100), p(3700, 2100), PART, "Linen closet to landing"),
    wall("up_hall_east", UP, p(4800, 1200), p(4800, 5400), PART, "Hall to bath and laundry", true),
    wall("up_bath_s", UP, p(4800, 3600), p(6600, 3600), PART, "Family bathroom to laundry"),
    wall("up_ensuite_s", UP, p(6600, 2700), p(8400, 2700), PART, "Ensuite to walk-in closet"),
    wall("up_wet_main", UP, p(6600, 0), p(6600, 5400), WET, "Main wet wall"),
    wall("up_primary_w", UP, p(8400, 0), p(8400, 5400), PART, "Primary suite", true),
    wall("up_primary_s", UP, p(8400, 3600), p(13200, 3600), PART, "Primary to bedroom 2"),
    wall("up_bed2_w", UP, p(9600, 3600), p(9600, 6600), PART, "Bedroom 2 to hall"),
    wall("up_corridor_n", UP, p(4800, 5400), p(8400, 5400), PART, "Hall to laundry and closet"),
    wall("up_wing", UP, p(0, 6600), p(8400, 6600), PART, "South wing", true),
    wall("up_bed34", UP, p(2800, 6600), p(2800, 10800), PART, "Bedrooms 3 and 4"),
    wall("up_bed45", UP, p(5600, 6600), p(5600, 10800), PART, "Bedrooms 4 and 5"),

    room("up_stair", UP, "Stair", "stair", rect(X.w, 1325, X.stairE, 4940)),
    room("up_linen", UP, "Linen closet", "closet", rect(X.hallW, 1325, 3640, 2040)),
    room("up_mech", UP, "Mechanical closet", "closet", rect(X.w, 5060, 1240, 6540)),
    room(
      "up_hall",
      UP,
      "Landing and hall",
      "hall",
      [
        p(X.hallW, 2160),
        p(3760, 2160),
        p(3760, 1325),
        p(X.hallE, 1325),
        p(X.hallE, 5460),
        p(X.midE, 5460),
        p(X.midE, 3660),
        p(9540, 3660),
        p(9540, 6540),
        p(1360, 6540),
        p(1360, 5060),
        p(X.hallW, 5060),
      ],
    ),
    room("up_bath", UP, "Family bathroom", "bathroom", rect(X.bathW, X.w, X.wetW, 3540)),
    room("up_laundry", UP, "Laundry", "laundry", rect(X.bathW, 3660, X.wetW, 5340)),
    room("up_ensuite", UP, "Ensuite", "bathroom", rect(X.wetE, X.w, X.midW, 2640)),
    room("up_wic", UP, "Walk-in closet", "closet", rect(X.wetE, 2760, X.midW, 5340)),
    room("up_primary", UP, "Primary bedroom", "bedroom", rect(X.midE, X.w, X.e, 3540)),
    room("up_bed2", UP, "Bedroom 2", "bedroom", rect(9660, 3660, X.e, 6475)),
    room("up_bed3", UP, "Bedroom 3", "bedroom", rect(X.w, 6660, 2740, 10675)),
    room("up_bed4", UP, "Bedroom 4", "bedroom", rect(2860, 6660, 5540, 10675)),
    room("up_bed5", UP, "Bedroom 5", "bedroom", rect(5660, 6660, 8275, 10675)),

    door("up_door_stair", UP, "up_stair_hall", 2600, 1100, "Stair", "opening"),
    door("up_door_linen", UP, "up_linen_s", 150, 800, "Linen closet"),
    door("up_door_mech", UP, "up_mech_e", 350, 800, "Mechanical closet", "sliding"),
    door("up_door_bath", UP, "up_hall_east", 300, 800, "Family bathroom", "single", "right"),
    door("up_door_laundry", UP, "up_corridor_n", 500, 800, "Laundry"),
    door("up_door_primary", UP, "up_primary_s", 150, 850, "Primary bedroom", "single", "right"),
    door("up_door_ensuite", UP, "up_primary_w", 900, 800, "Ensuite"),
    door("up_door_wic", UP, "up_ensuite_s", 400, 800, "Walk-in closet", "sliding"),
    door("up_door_bed2", UP, "up_bed2_w", 1900, 800, "Bedroom 2"),
    door("up_door_bed3", UP, "up_wing", 1700, 800, "Bedroom 3", "single", "right"),
    door("up_door_bed4", UP, "up_wing", 3000, 800, "Bedroom 4"),
    door("up_door_bed5", UP, "up_wing", 6500, 800, "Bedroom 5", "single", "right"),

    win("up_win_hall", UP, "up_ext_court", 3850, 600, "Landing north", 900, 1200),
    win("up_win_stair", UP, "up_ext_w", 7400, 1000, "Stair west", 900, 1200),
    win("up_win_bath", UP, "up_ext_n", 500, 700, "Family bathroom", 1500, 700),
    win("up_win_ensuite", UP, "up_ext_n", 2300, 700, "Ensuite", 2250, 400),
    win("up_win_primary_n", UP, "up_ext_n", 5000, 1800, "Primary north"),
    win("up_win_primary_e", UP, "up_ext_e", 900, 1500, "Primary east"),
    win("up_win_bed2_e", UP, "up_ext_e", 4200, 1500, "Bedroom 2 east"),
    win("up_win_bed2_s", UP, "up_ext_tn", 1200, 1500, "Bedroom 2 south"),
    win("up_win_bed3_s", UP, "up_ext_s", 5800, 1500, "Bedroom 3 south"),
    win("up_win_bed3_w", UP, "up_ext_w", 1600, 1200, "Bedroom 3 west"),
    win("up_win_bed4_s", UP, "up_ext_s", 3450, 1500, "Bedroom 4 south"),
    win("up_win_bed5_s", UP, "up_ext_s", 1050, 1500, "Bedroom 5 south"),
    win("up_win_bed5_e", UP, "up_ext_tw", 2100, 1200, "Bedroom 5 east"),

    // The flat roof is 6.4 m across: one steel beam along the line of the
    // bedroom and bathroom walls gives the roof joists a middle support. It
    // rests on the bearing walls it crosses, which stack down to the ground.
    beam("up_beam_roof", UP, p(2600, 3600), p(13200, 3600), 200, "Roof beam"),

    {
      id: "roof_main",
      kind: "roof",
      systemId: "architecture",
      levelId: UP,
      name: "Main roof",
      // Flat roof: it runs on over the entry court as the porch canopy.
      polygon: [p(0, 0), p(13200, 0), p(13200, 6600), p(8400, 6600), p(8400, 10800), p(0, 10800)],
      pitchDeg: 0,
      roofType: "flat",
    } satisfies RoofElement,
  ];

  const record: Record<string, HouseElement> = {};
  for (const el of [...ground, ...upper]) record[el.id] = el;

  return {
    schemaVersion: 1,
    id: "house_sample_hearth",
    name: "Not a Square",
    description:
      "A two-storey family home on a stepped plan. An open kitchen, dining and living room wrap a south-facing terrace; a guest room and shower room sit off the entry hall. Upstairs: a primary suite with ensuite and walk-in closet, four more bedrooms, a family bathroom and the laundry.",
    levels,
    elements: record,
    settings: { ...DEFAULT_HOUSE_SETTINGS, climate: "mixed", units: "metric" },
    createdAt: now,
    updatedAt: now,
  };
}
