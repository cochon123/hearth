import type { Command } from "@/core/commands/types";
import { polygonCentroid } from "@/core/geometry/polygons";
import { isRoom } from "@/core/model/guards";
import type { HouseModel } from "@/core/model/types";
import type { RoomElement } from "@/core/model/elements";
import { specFor, type FurnishingType } from "./catalog";
import { isFurnishing } from "./elements";
import { snapFixturePlacement } from "@/systems/plumbing/geometry";
import { specFor as fixtureSpecFor } from "@/systems/plumbing/catalog";

function roomsOf(model: HouseModel, levelId: string, type: RoomElement["roomType"]): RoomElement[] {
  return Object.values(model.elements).filter(
    (el): el is RoomElement => isRoom(el) && el.levelId === levelId && el.roomType === type,
  );
}

function place(
  id: string,
  levelId: string,
  objectType: FurnishingType,
  x: number,
  y: number,
  rotation: number,
  name: string,
  elevationMm?: number,
  size?: { widthMm?: number; depthMm?: number },
): Command {
  return {
    type: "furnishings.addObject",
    payload: { id, levelId, objectType, position: { x, y }, rotation, name, elevationMm, ...size },
  };
}

function supportTop(model: HouseModel, id: string, type: FurnishingType): number {
  const element = model.elements[id];
  return element && isFurnishing(element) ? element.elevationMm + element.heightMm : specFor(type).heightMm;
}

export function seedFurnishings(model: HouseModel): Command[] {
  const gf = [...model.levels].sort((a, b) => a.order - b.order)[0];
  const l1 = [...model.levels].sort((a, b) => a.order - b.order)[1];
  if (!gf) return [];

  const living = roomsOf(model, gf.id, "living")[0];
  const kitchen = roomsOf(model, gf.id, "kitchen")[0];
  const study = roomsOf(model, gf.id, "study")[0];
  const entry = roomsOf(model, gf.id, "hall")[0];
  const cmds: Command[] = [];

  if (living) {
    const c = polygonCentroid(living.polygon);
    cmds.push(
      place("furn_gf_sofa", gf.id, "sofa-3", c.x - 900, c.y - 1600, 0, "Living sofa"),
      place("furn_gf_armchair", gf.id, "armchair", c.x + 1100, c.y - 900, -90, "Living chair"),
      place("furn_gf_coffee", gf.id, "coffee-table", c.x - 900, c.y - 500, 0, "Coffee table"),
      place("furn_gf_rug", gf.id, "rug", c.x - 400, c.y - 200, 0, "Living rug"),
      place("furn_gf_tvstand", gf.id, "tv-stand", c.x - 900, c.y + 1700, 180, "TV stand"),
      place("furn_gf_tv", gf.id, "television", c.x - 900, c.y + 1880, 180, "Television", supportTop(model, "furn_gf_tvstand", "tv-stand")),
      place("furn_gf_shelf", gf.id, "bookshelf", c.x + 1800, c.y - 1600, 0, "Bookshelf"),
      place("furn_gf_lamp", gf.id, "floor-lamp", c.x + 2100, c.y - 1000, 0, "Floor lamp"),
      place("furn_gf_plant", gf.id, "floor-plant", c.x + 1900, c.y + 1600, 0, "Floor plant"),
    );
  }

  if (kitchen) {
    const c = polygonCentroid(kitchen.polygon);
    const sinkSpec = fixtureSpecFor("kitchen-sink");
    const sink = snapFixturePlacement(model, gf.id, { x: c.x - 1000, y: Math.min(...kitchen.polygon.map(p => p.y)) + 150 }, sinkSpec.depthMm);
    cmds.push(
      place("furn_gf_fridge", gf.id, "refrigerator", c.x + 1800, c.y - 1700, 90, "Refrigerator"),
      place("furn_gf_range", gf.id, "range", c.x + 400, c.y - 1800, 0, "Range"),
      place("furn_gf_island", gf.id, "kitchen-island", c.x - 200, c.y + 200, 0, "Kitchen island"),
      place("furn_gf_stool_a", gf.id, "kitchen-stool", c.x - 200, c.y - 300, 0, "Island stool"),
      place("furn_gf_stool_b", gf.id, "kitchen-stool", c.x + 200, c.y - 300, 0, "Island stool"),
      place("furn_gf_base", gf.id, "base-cabinet", sink.position.x, sink.position.y, sink.rotation - 90, "Base cabinet", undefined, { widthMm: 1200, depthMm: sinkSpec.depthMm }),
      place("furn_gf_dtable", gf.id, "dining-table-4", c.x - 400, c.y + 1400, 0, "Kitchen table"),
      place("furn_gf_dchair_a", gf.id, "dining-chair", c.x - 400, c.y + 950, 0, "Chair"),
      place("furn_gf_dchair_b", gf.id, "dining-chair", c.x - 400, c.y + 1850, 180, "Chair"),
    );
  }

  if (study) {
    const c = polygonCentroid(study.polygon);
    cmds.push(
      place("furn_gf_desk", gf.id, "desk", c.x, c.y - 700, 0, "Study desk"),
      place("furn_gf_ochair", gf.id, "office-chair", c.x, c.y - 200, 180, "Desk chair"),
      place("furn_gf_cases", gf.id, "bookcase-tall", c.x + 600, c.y + 700, 90, "Bookcase"),
      place("furn_gf_desklamp", gf.id, "desk-lamp", c.x + 400, c.y - 800, 0, "Desk lamp", supportTop(model, "furn_gf_desk", "desk")),
    );
  }

  if (entry) {
    const c = polygonCentroid(entry.polygon);
    cmds.push(
      place("furn_gf_console", gf.id, "entry-console", c.x - 850, c.y, 0, "Entry console"),
      place("furn_gf_coats", gf.id, "coat-rack", c.x + 700, c.y - 800, 0, "Coat rack"),
    );
  }

  if (l1) {
    const primary = roomsOf(model, l1.id, "bedroom")[0];
    const others = roomsOf(model, l1.id, "bedroom").slice(1);
    if (primary) {
      const c = polygonCentroid(primary.polygon);
      cmds.push(
        place("furn_l1_bed", l1.id, "bed-king", c.x - 800, c.y - 400, 0, "Primary bed"),
        place("furn_l1_ns_a", l1.id, "nightstand", c.x - 2000, c.y - 900, 0, "Nightstand"),
        place("furn_l1_ns_b", l1.id, "nightstand", c.x + 400, c.y - 900, 0, "Nightstand"),
        place("furn_l1_dresser", l1.id, "dresser", c.x + 1800, c.y + 400, 90, "Dresser"),
        place("furn_l1_wardrobe", l1.id, "wardrobe", c.x + 1800, c.y - 1400, 90, "Wardrobe"),
        place("furn_l1_bench", l1.id, "bench-bed", c.x - 800, c.y + 925, 0, "Bed bench"),
      );
    }
    if (others[0]) {
      const c = polygonCentroid(others[0].polygon);
      cmds.push(
        place("furn_l1_bed2", l1.id, "bed-queen", c.x, c.y - 400, 0, "Bedroom 2 bed"),
        place("furn_l1_ns2", l1.id, "nightstand", c.x - 1100, c.y - 900, 0, "Nightstand"),
        place("furn_l1_desk2", l1.id, "desk", c.x + 800, c.y + 1000, 180, "Bedroom desk"),
      );
    }
    if (others[1]) {
      const c = polygonCentroid(others[1].polygon);
      cmds.push(
        place("furn_l1_bed3", l1.id, "bed-twin", c.x, c.y, 90, "Bedroom 3 bed"),
        place("furn_l1_crib", l1.id, "crib", c.x + 1450, c.y, 0, "Crib"),
      );
    }
  }

  return cmds.filter((cmd) => {
    if (cmd.type !== "furnishings.addObject") return true;
    const id = cmd.payload.id;
    return !id || !model.elements[id];
  });
}

/**
 * Furniture for "Not a Square": every room furnished the way it is meant to
 * be used, clear of doors, windows and the walkways between them.
 * Pieces face +y at rotation 0 (their back to the north).
 */
export function seedNotASquareFurnishings(model: HouseModel): Command[] {
  const levels = [...model.levels].sort((a, b) => a.order - b.order);
  const gf = levels[0]?.id;
  const up = levels[1]?.id;
  if (!gf || !up) return [];
  // Backs against: north 0, south 180, west -90, east 90.
  const N = 0;
  const S = 180;
  const W = -90;
  const E = 90;
  return [
    // Entry hall
    place("nas_f_console", gf, "entry-console", 4550, 2950, E, "Hall console"),
    place("nas_f_coats", gf, "coat-rack", 2950, 2650, 0, "Coat rack"),
    // Dining: a table for six under the light of the bay, sideboard in the bay.
    place("nas_f_dtable", gf, "dining-table-6", 6600, 4000, 0, "Dining table"),
    ...[6000, 6600, 7200].flatMap((x, i) => [
      place(`nas_f_dchair_n${i}`, gf, "dining-chair", x, 3240, N, "Dining chair"),
      place(`nas_f_dchair_s${i}`, gf, "dining-chair", x, 4760, S, "Dining chair"),
    ]),
    place("nas_f_sideboard", gf, "sideboard", 6905, 1400, W, "Sideboard"),
    // Living: seating round the fireplace, open to the terrace.
    place("nas_f_fire", gf, "fireplace", 8710, 5400, W, "Fireplace"),
    place("nas_f_sofa", gf, "sofa-3", 11500, 4700, E, "Sofa"),
    place("nas_f_rug", gf, "rug", 10150, 4700, E, "Living rug"),
    place("nas_f_coffee", gf, "coffee-table", 10150, 4700, E, "Coffee table"),
    place("nas_f_arm_n", gf, "armchair", 10150, 3050, N, "Armchair"),
    place("nas_f_lamp", gf, "floor-lamp", 12550, 3550, 0, "Floor lamp"),
    place("nas_f_shelf", gf, "bookshelf", 9100, 350, N, "Bookshelf"),
    place("nas_f_plant", gf, "floor-plant", 12700, 6100, 0, "Floor plant"),
    // Kitchen: range and fridge on the west wall, sink run on the south, island between.
    place("nas_f_range", gf, "range", 4005, 8300, W, "Range"),
    place("nas_f_fridge", gf, "refrigerator", 4030, 9900, W, "Refrigerator"),
    place("nas_f_base_w", gf, "base-cabinet", 5000, 10375, S, "Base cabinet"),
    place("nas_f_base_e", gf, "base-cabinet", 5800, 10375, S, "Base cabinet"),
    place("nas_f_island", gf, "kitchen-island", 6300, 8500, 0, "Kitchen island"),
    place("nas_f_stool_a", gf, "kitchen-stool", 5900, 7800, 0, "Island stool"),
    place("nas_f_stool_b", gf, "kitchen-stool", 6700, 7800, 0, "Island stool"),
    // Guest room
    place("nas_f_guest_bed", gf, "bed-queen", 1200, 7710, N, "Guest bed"),
    place("nas_f_guest_ns", gf, "nightstand", 2300, 6860, N, "Nightstand"),
    place("nas_f_guest_ward", gf, "wardrobe", 3220, 8600, E, "Wardrobe"),
    place("nas_f_guest_desk", gf, "desk", 1850, 10325, S, "Desk"),
    place("nas_f_guest_chair", gf, "office-chair", 1850, 9650, 0, "Desk chair"),
    // Terrace
    place("nas_f_terrace_table", gf, "outdoor-table", 10800, 8800, 0, "Terrace table"),
    place("nas_f_terrace_chair_n", gf, "outdoor-chair", 10400, 8000, N, "Terrace chair"),
    place("nas_f_terrace_chair_n2", gf, "outdoor-chair", 11200, 8000, N, "Terrace chair"),
    place("nas_f_terrace_chair_s", gf, "outdoor-chair", 10400, 9600, S, "Terrace chair"),
    place("nas_f_terrace_chair_s2", gf, "outdoor-chair", 11200, 9600, S, "Terrace chair"),
    place("nas_f_terrace_planter", gf, "planter", 12700, 10200, 0, "Planter"),

    // Reach-in linen closet off the landing, with shelves behind the door.
    place("nas_f_linen", up, "bookshelf", 3150, 1515, N, "Linen shelves", undefined, { widthMm: 900, depthMm: 380 }),
    // Walk-in closet: hanging clothes and shallow linen shelves leave a 760 mm aisle.
    place("nas_f_wic_w", up, "wardrobe", 6980, 4450, W, "Hanging clothes", undefined, { widthMm: 1500, depthMm: 600 }),
    place("nas_f_wic_e", up, "bookshelf", 8190, 4450, E, "Folded linen", undefined, { widthMm: 1500, depthMm: 300 }),
    { type: "elements.batch", payload: { update: [
      { id: "nas_f_linen", patch: { tags: ["open-storage"] } },
      { id: "nas_f_wic_w", patch: { tags: ["open-storage"] } },
      { id: "nas_f_wic_e", patch: { tags: ["open-storage"] } },
    ] } },

    // Primary bedroom
    place("nas_f_p_bed", up, "bed-king", 11300, 2490, S, "King bed"),
    place("nas_f_p_ns_a", up, "nightstand", 10000, 3340, S, "Nightstand"),
    place("nas_f_p_ns_b", up, "nightstand", 12600, 3340, S, "Nightstand"),
    place("nas_f_p_dresser", up, "dresser", 9300, 375, N, "Dresser"),
    // Bedroom 2
    place("nas_f_b2_bed", up, "bed-twin", 11000, 5475, S, "Bed"),
    place("nas_f_b2_desk", up, "desk", 12000, 4010, N, "Desk"),
    place("nas_f_b2_ward", up, "wardrobe", 12775, 6100, E, "Wardrobe", undefined, { widthMm: 750 }),
    // Bedrooms 3, 4, 5: bed, desk under the window, wardrobe.
    place("nas_f_b3_bed", up, "bed-twin", 1125, 8300, W, "Bed"),
    place("nas_f_b3_desk", up, "desk", 825, 10325, S, "Desk"),
    place("nas_f_b3_ward", up, "wardrobe", 2440, 9850, E, "Wardrobe"),
    place("nas_f_b4_bed", up, "bed-twin", 4540, 8300, E, "Bed"),
    place("nas_f_b4_desk", up, "desk", 4800, 10325, S, "Desk"),
    place("nas_f_b4_ward", up, "wardrobe", 3160, 9850, W, "Wardrobe"),
    place("nas_f_b5_bed", up, "bed-twin", 6660, 8300, W, "Bed"),
    place("nas_f_b5_desk", up, "desk", 6360, 10325, S, "Desk"),
    place("nas_f_b5_ward", up, "wardrobe", 7975, 9850, E, "Wardrobe"),
  ];
}
