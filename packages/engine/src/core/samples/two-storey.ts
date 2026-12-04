import type { Point2 } from "../geometry/points";
import type { RoomType } from "../model/defaults";
import type {
  BeamElement,
  DoorElement,
  HouseElement,
  PostElement,
  RoofElement,
  RoomElement,
  WallElement,
  WindowElement,
} from "../model/elements";
import { DEFAULTS } from "../model/defaults";
import { DEFAULT_HOUSE_SETTINGS } from "../model/settings";
import type { HouseModel, Level } from "../model/types";

/**
 * Two-storey suburban house, ~187 m² of named floor area.
 * Centreline dimensions: 12.00 m × 8.50 m.
 */
const GF = "lvl_ground";
const L1 = "lvl_level1";
const W_EXT = DEFAULTS.wallThicknessExternalMm;
const W_INT = DEFAULTS.wallThicknessInternalMm;
const H = DEFAULTS.wallHeightMm;

function wall(
  id: string,
  levelId: string,
  a: Point2,
  b: Point2,
  role: WallElement["wallRole"],
  loadBearing: boolean,
  name?: string,
): WallElement {
  return {
    id,
    kind: "wall",
    systemId: "architecture",
    levelId,
    name,
    a,
    b,
    thicknessMm: role === "external" ? W_EXT : W_INT,
    heightMm: H,
    isLoadBearing: loadBearing,
    wallRole: role,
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
  };
}

function windowEl(
  id: string,
  levelId: string,
  wallId: string,
  offsetMm: number,
  widthMm: number,
  name: string,
): WindowElement {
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
    heightMm: DEFAULTS.windowHeightMm,
    sillHeightMm: DEFAULTS.windowSillMm,
  };
}

function room(
  id: string,
  levelId: string,
  name: string,
  roomType: RoomType,
  polygon: Point2[],
): RoomElement {
  return {
    id,
    kind: "room",
    systemId: "architecture",
    levelId,
    name,
    roomType,
    polygon,
  };
}

function rect(x0: number, y0: number, x1: number, y1: number): Point2[] {
  return [
    { x: x0, y: y0 },
    { x: x1, y: y0 },
    { x: x1, y: y1 },
    { x: x0, y: y1 },
  ];
}

export function createSampleHouse(now = new Date().toISOString()): HouseModel {
  const levels: Level[] = [
    { id: GF, name: "Ground", elevationMm: 0, heightMm: H, order: 0 },
    { id: L1, name: "Level 1", elevationMm: H, heightMm: H, order: 1 },
  ];

  const elements: HouseElement[] = [
    // --- Ground exterior ---
    wall("gf_ext_n", GF, { x: 0, y: 0 }, { x: 12000, y: 0 }, "external", true, "North wall"),
    wall("gf_ext_e", GF, { x: 12000, y: 0 }, { x: 12000, y: 8500 }, "external", true, "East wall"),
    wall("gf_ext_s", GF, { x: 0, y: 8500 }, { x: 12000, y: 8500 }, "external", true, "South wall"),
    wall("gf_ext_w", GF, { x: 0, y: 8500 }, { x: 0, y: 0 }, "external", true, "West wall"),
    // Spine + south rooms
    wall("gf_int_v7100", GF, { x: 7100, y: 0 }, { x: 7100, y: 8500 }, "internal", true, "Living spine"),
    wall("gf_int_h5400", GF, { x: 0, y: 5400 }, { x: 12000, y: 5400 }, "internal", true, "South rooms"),
    wall("gf_int_v3100", GF, { x: 3400, y: 5400 }, { x: 3400, y: 8500 }, "internal", false, "Entry / powder"),
    wall("gf_int_v4900", GF, { x: 4900, y: 5400 }, { x: 4900, y: 8500 }, "internal", false, "Powder / study"),
    wall("gf_int_h6500", GF, { x: 0, y: 6500 }, { x: 3400, y: 6500 }, "internal", false, "Entry / stair"),

    room("gf_room_living", GF, "Living", "living", rect(200, 200, 7000, 5300)),
    room("gf_room_kitchen", GF, "Kitchen", "kitchen", rect(7200, 200, 11800, 5300)),
    room("gf_room_entry", GF, "Entry", "hall", rect(200, 5500, 3300, 6500)),
    // Stair hall stacked under the upper stair: the front door lands here
    // and a door at the north end links back to the entry.
    room("gf_room_stair", GF, "Stair", "stair", rect(200, 6600, 3400, 8300)),
    room("gf_room_powder", GF, "Powder room", "powder", rect(3500, 5500, 4800, 8300)),
    room("gf_room_study", GF, "Study", "study", rect(5000, 5500, 7000, 8300)),
    room("gf_room_laundry", GF, "Laundry", "laundry", rect(7200, 5500, 11800, 8300)),

    door("gf_door_front", GF, "gf_ext_s", 1100, 1000, "Front door", "single", "right"),
    door("gf_door_living_entry", GF, "gf_int_h5400", 1200, 910, "Living to entry"),
    door("gf_door_kitchen", GF, "gf_int_v7100", 1800, 1100, "Living to kitchen", "opening"),
    door("gf_door_laundry", GF, "gf_int_h5400", 8600, 820, "Kitchen to laundry"),
    door("gf_door_powder", GF, "gf_int_v3100", 300, 720, "Powder room"),
    door("gf_door_stair", GF, "gf_int_h6500", 300, 910, "Stair"),
    door("gf_door_study", GF, "gf_int_v4900", 900, 820, "Study", "single", "right"),

    windowEl("gf_win_living_1", GF, "gf_ext_n", 900, 1200, "Living window west"),
    windowEl("gf_win_living_2", GF, "gf_ext_n", 3600, 1200, "Living window east"),
    windowEl("gf_win_kitchen_n", GF, "gf_ext_n", 8200, 1200, "Kitchen window"),
    windowEl("gf_win_kitchen_e", GF, "gf_ext_e", 900, 1200, "Kitchen side"),
    windowEl("gf_win_study", GF, "gf_ext_s", 5300, 1200, "Study window"),
    windowEl("gf_win_laundry", GF, "gf_ext_s", 9000, 1200, "Laundry window"),
    windowEl("gf_win_living_w", GF, "gf_ext_w", 5200, 1200, "Living west"),

    {
      id: "gf_beam_living",
      kind: "beam",
      systemId: "structure",
      levelId: GF,
      name: "Living binder",
      a: { x: 400, y: 2700 },
      b: { x: 6800, y: 2700 },
      widthMm: 45,
      depthMm: 300,
      material: "lvl",
    } satisfies BeamElement,
    // The kitchen floor carries the bedrooms above and runs 4.7 m between the
    // spine and the east wall: a steel binder on the living binder's line
    // breaks that span. It lands on the bearing wall at each end.
    {
      id: "gf_beam_kitchen",
      kind: "beam",
      systemId: "structure",
      levelId: GF,
      name: "Kitchen binder",
      a: { x: 7100, y: 2700 },
      b: { x: 12000, y: 2700 },
      widthMm: 100,
      depthMm: 250,
      material: "steel",
    } satisfies BeamElement,
    {
      id: "gf_post_living",
      kind: "post",
      systemId: "structure",
      levelId: GF,
      name: "Living post",
      position: { x: 3600, y: 2700 },
      sizeMm: 140,
      heightMm: H,
      material: "timber",
    } satisfies PostElement,

    // Continuous supports below the upper hall beam posts.
    {
      id: "gf_post_hall_west",
      kind: "post",
      systemId: "structure",
      levelId: GF,
      name: "Hall post west support",
      position: { x: 4000, y: 5750 },
      sizeMm: 140,
      heightMm: H,
      material: "timber",
    } satisfies PostElement,
    {
      id: "gf_post_hall_east",
      kind: "post",
      systemId: "structure",
      levelId: GF,
      name: "Hall post east support",
      position: { x: 8000, y: 5750 },
      sizeMm: 140,
      heightMm: H,
      material: "timber",
    } satisfies PostElement,

    // --- Level 1 ---
    wall("l1_ext_n", L1, { x: 0, y: 0 }, { x: 12000, y: 0 }, "external", true, "North wall"),
    wall("l1_ext_e", L1, { x: 12000, y: 0 }, { x: 12000, y: 8500 }, "external", true, "East wall"),
    wall("l1_ext_s", L1, { x: 0, y: 8500 }, { x: 12000, y: 8500 }, "external", true, "South wall"),
    wall("l1_ext_w", L1, { x: 0, y: 8500 }, { x: 0, y: 0 }, "external", true, "West wall"),
    wall("l1_int_v7000", L1, { x: 7000, y: 0 }, { x: 7000, y: 5000 }, "internal", true, "Primary / bed 2"),
    wall("l1_int_h5000", L1, { x: 0, y: 5000 }, { x: 12000, y: 5000 }, "internal", false, "Hall north"),
    wall("l1_int_h6500", L1, { x: 0, y: 6500 }, { x: 12000, y: 6500 }, "internal", false, "Hall south"),
    wall("l1_int_v3000", L1, { x: 3400, y: 6500 }, { x: 3400, y: 8500 }, "internal", false, "Stair / bath"),
    wall("l1_int_v6000", L1, { x: 6000, y: 6500 }, { x: 6000, y: 8500 }, "internal", false, "Bath / bed 3"),

    room("l1_room_primary", L1, "Primary bedroom", "bedroom", rect(200, 200, 6900, 4900)),
    room("l1_room_bed2", L1, "Bedroom 2", "bedroom", rect(7100, 200, 11800, 4900)),
    room("l1_room_hall", L1, "Hall", "hall", rect(200, 5100, 11800, 6400)),
    room("l1_room_stair", L1, "Stair", "stair", rect(200, 6600, 3400, 8300)),
    room("l1_room_bath", L1, "Bathroom", "bathroom", rect(3500, 6600, 5900, 8300)),
    room("l1_room_bed3", L1, "Bedroom 3", "bedroom", rect(6100, 6600, 11800, 8300)),

    door("l1_door_primary", L1, "l1_int_h5000", 2800, 910, "Primary"),
    door("l1_door_bed2", L1, "l1_int_h5000", 8600, 820, "Bedroom 2"),
    door("l1_door_stair", L1, "l1_int_h6500", 300, 910, "Stair"),
    door("l1_door_bath", L1, "l1_int_h6500", 5100, 720, "Bathroom", "single", "right"),
    door("l1_door_bed3", L1, "l1_int_h6500", 8200, 820, "Bedroom 3"),

    windowEl("l1_win_primary_n", L1, "l1_ext_n", 1200, 1200, "Primary north"),
    windowEl("l1_win_primary_w", L1, "l1_ext_w", 1800, 1200, "Primary west"),
    windowEl("l1_win_bed2", L1, "l1_ext_n", 8200, 1200, "Bedroom 2"),
    windowEl("l1_win_bath", L1, "l1_ext_s", 3800, 900, "Bathroom"),
    windowEl("l1_win_bed3", L1, "l1_ext_s", 8000, 1200, "Bedroom 3"),
    windowEl("l1_win_bed2_e", L1, "l1_ext_e", 1400, 1200, "Bedroom 2 east"),

    {
      id: "l1_beam_hall",
      kind: "beam",
      systemId: "structure",
      levelId: L1,
      name: "Hall beam",
      a: { x: 400, y: 5750 },
      b: { x: 11600, y: 5750 },
      widthMm: 45,
      depthMm: 250,
      material: "lvl",
    } satisfies BeamElement,
    {
      id: "l1_post_hall_1",
      kind: "post",
      systemId: "structure",
      levelId: L1,
      name: "Hall post west",
      position: { x: 4000, y: 5750 },
      sizeMm: 140,
      heightMm: H,
      material: "timber",
    } satisfies PostElement,
    {
      id: "l1_post_hall_2",
      kind: "post",
      systemId: "structure",
      levelId: L1,
      name: "Hall post east",
      position: { x: 8000, y: 5750 },
      sizeMm: 140,
      heightMm: H,
      material: "timber",
    } satisfies PostElement,

    {
      id: "roof_main",
      kind: "roof",
      systemId: "architecture",
      levelId: L1,
      name: "Main roof",
      polygon: rect(0, 0, 12000, 8500),
      pitchDeg: 22.5,
      roofType: "hip",
    } satisfies RoofElement,
  ];

  const record: Record<string, HouseElement> = {};
  for (const el of elements) record[el.id] = el;

  return {
    schemaVersion: 1,
    id: "house_sample_hearth",
    name: "Willow Street house",
    description:
      "A two-storey, three-bedroom house with an open living-kitchen, ground-floor study, and a compact upper hall. About 187 m² of named floor area.",
    levels,
    elements: record,
    settings: { ...DEFAULT_HOUSE_SETTINGS },
    createdAt: now,
    updatedAt: now,
  };
}
