import type { Command } from "@/core/commands/types";
import type { Point2 } from "@/core/geometry/points";
import { polygonCentroid } from "@/core/geometry/polygons";
import { isRoom, isWall } from "@/core/model/guards";
import type { HouseModel } from "@/core/model/types";
import type { RoomElement } from "@/core/model/elements";
import { snapFixturePlacement } from "./geometry";
import { specFor, type FixtureType } from "./catalog";

function roomsOf(model: HouseModel, levelId: string, type: RoomElement["roomType"]): RoomElement[] {
  return Object.values(model.elements).filter(
    (el): el is RoomElement => isRoom(el) && el.levelId === levelId && el.roomType === type,
  );
}

function addFixture(
  id: string,
  levelId: string,
  fixtureType: FixtureType,
  origin: Point2,
  model: HouseModel,
  name: string,
  extra?: { preferExternal?: boolean },
): Command {
  const placed = snapFixturePlacement(model, levelId, origin, specFor(fixtureType).depthMm, extra);
  return {
    type: "plumbing.addFixture",
    payload: {
      id,
      levelId,
      fixtureType,
      position: placed.position,
      rotation: placed.rotation,
      wallId: placed.wallId,
      offsetMm: placed.offsetMm,
      name,
    },
  };
}

/**
 * Overlay a full working plumbing layout onto the Willow Street sample:
 * kitchen, powder room, laundry and the upstairs bathroom around one stack in
 * the wet wall, a water service and heater in the laundry, and the building
 * drain out to the sewer. Drains, vents and supply are laid by the same
 * commands the studio and the AI use.
 */
export function seedPlumbing(model: HouseModel): Command[] {
  const gf = [...model.levels].sort((a, b) => a.order - b.order)[0];
  const l1 = [...model.levels].sort((a, b) => a.order - b.order)[1];
  if (!gf) return [];

  const kitchen = roomsOf(model, gf.id, "kitchen")[0];
  const powder = roomsOf(model, gf.id, "powder")[0];
  const laundry = roomsOf(model, gf.id, "laundry")[0];
  const bath = l1 ? roomsOf(model, l1.id, "bathroom")[0] : undefined;

  const cmds: Command[] = [];
  const powderOrigin = powder ? polygonCentroid(powder.polygon) : { x: 4000, y: 6900 };
  // The stack snaps into the nearest wall standing on both floors.
  cmds.push({
    type: "plumbing.addStack",
    payload: { id: "plumb_stack_gf", levelId: gf.id, position: { x: powderOrigin.x, y: powderOrigin.y + 400 }, diameterMm: 100, name: "Soil / vent stack" },
  });

  cmds.push(
    addFixture("plumb_gf_toilet", gf.id, "toilet", { x: powderOrigin.x - 350, y: powderOrigin.y + 500 }, model, "Powder toilet"),
  );
  cmds.push(
    addFixture("plumb_gf_lav", gf.id, "lavatory", { x: powderOrigin.x + 150, y: powderOrigin.y - 400 }, model, "Powder lavatory"),
  );

  const kit = kitchen ? polygonCentroid(kitchen.polygon) : { x: 9500, y: 2200 };
  const kitTop = kitchen ? Math.min(...kitchen.polygon.map((p) => p.y)) : 200;
  cmds.push(addFixture("plumb_gf_sink", gf.id, "kitchen-sink", { x: kit.x - 1000, y: kitTop + 150 }, model, "Kitchen sink"));
  cmds.push(addFixture("plumb_gf_dw", gf.id, "dishwasher", { x: kit.x - 1700, y: kitTop + 150 }, model, "Dishwasher"));

  const laun = laundry ? polygonCentroid(laundry.polygon) : { x: 9500, y: 6900 };
  const launBottom = laundry ? Math.max(...laundry.polygon.map((p) => p.y)) : 8300;
  const launRight = laundry ? Math.max(...laundry.polygon.map((p) => p.x)) : 11800;
  // Washer, tub and heater along the back wall; the floor drain in front of the washer.
  cmds.push(addFixture("plumb_gf_washer", gf.id, "washing-machine", { x: laun.x - 1500, y: launBottom - 150 }, model, "Washing machine"));
  cmds.push(
    addFixture("plumb_gf_fd", gf.id, "floor-drain", { x: laun.x - 700, y: launBottom - 700 }, model, "Laundry floor drain"),
  );
  cmds.push(addFixture("plumb_gf_util", gf.id, "utility-sink", { x: laun.x - 300, y: launBottom - 150 }, model, "Utility sink"));
  cmds.push(
    addFixture("plumb_gf_wh", gf.id, "water-heater", { x: launRight - 350, y: launBottom - 350 }, model, "Water heater"),
  );
  cmds.push(
    addFixture("plumb_gf_ws", gf.id, "water-service", { x: launRight - 100, y: laun.y - 600 }, model, "Water service", { preferExternal: true }),
  );
  cmds.push(
    addFixture(
      "plumb_gf_hb",
      gf.id,
      "hose-bib",
      { x: 2400, y: 8600 },
      model,
      "Hose bib",
      { preferExternal: true },
    ),
  );
  // Just outside the south wall, under the powder room: where the building drain leaves for the street.
  cmds.push({
    type: "plumbing.addFixture",
    payload: {
      id: "plumb_gf_san",
      levelId: gf.id,
      fixtureType: "sewer-connection",
      position: { x: powderOrigin.x, y: southFace(model, gf.id) + 300 },
      name: "Sewer connection",
    },
  });

  if (l1 && bath) {
    const c = polygonCentroid(bath.polygon);
    cmds.push(addFixture("plumb_l1_shower", l1.id, "shower", { x: c.x - 700, y: c.y - 200 }, model, "Bathroom shower"));
    cmds.push(addFixture("plumb_l1_toilet", l1.id, "toilet", { x: c.x + 700, y: c.y + 350 }, model, "Bathroom toilet"));
    cmds.push(addFixture("plumb_l1_lav", l1.id, "lavatory", { x: c.x + 700, y: c.y - 450 }, model, "Bathroom lavatory"));
  }

  cmds.push({ type: "plumbing.connectAllToNearestStack", payload: {} });
  cmds.push({ type: "plumbing.supplyAllFromHeater", payload: { heaterId: "plumb_gf_wh" } });
  return cmds;
}

/** Outer face of the storey's southernmost outside wall. */
function southFace(model: HouseModel, levelId: string): number {
  let face = -Infinity;
  for (const el of Object.values(model.elements)) {
    if (!isWall(el) || el.levelId !== levelId || el.wallRole !== "external") continue;
    if (Math.abs(el.a.y - el.b.y) > 1) continue;
    face = Math.max(face, el.a.y + el.thicknessMm / 2);
  }
  return Number.isFinite(face) ? face : 8600;
}

/**
 * Plumbing for "Not a Square", laid the way a plumber would on these walls:
 * every bathroom backs onto the main wet wall (x = 6600), toilets back to back
 * against the soil stack in it; the kitchen sink drains under the slab to the
 * building drain; the laundry sits on the same wet wall upstairs; water comes
 * in at the utility closet on the west wall, where an electric heater stands.
 */
export function seedNotASquarePlumbing(model: HouseModel): Command[] {
  const levels = [...model.levels].sort((a, b) => a.order - b.order);
  const gf = levels[0]?.id;
  const up = levels[1]?.id;
  if (!gf || !up) return [];
  const fixture = (
    id: string,
    levelId: string,
    fixtureType: FixtureType,
    x: number,
    y: number,
    rotation: number,
    name: string,
    extra: Record<string, unknown> = {},
  ): Command =>
    ({
      type: "plumbing.addFixture",
      payload: { id, levelId, fixtureType, position: { x, y }, rotation, name, ...extra },
    }) as Command;
  const E = 0;
  const W = 180;
  const S = 90;
  const N = -90;
  return [
    // Ground: shower room on the west face of the wet wall.
    fixture("nas_gf_shower", gf, "shower", 6070, 575, W, "Shower"),
    fixture("nas_gf_toilet", gf, "toilet", 6170, 1450, W, "Toilet"),
    fixture("nas_gf_lav", gf, "lavatory", 6295, 2250, W, "Basin"),
    // Kitchen: sink under the south window, dishwasher beside it, the kitchen stack in the corner behind.
    fixture("nas_gf_sink", gf, "kitchen-sink", 6600, 10400, N, "Kitchen sink"),
    fixture("nas_gf_dw", gf, "dishwasher", 7300, 10375, N, "Dishwasher"),
    // Utility closet: the main comes in through the west wall.
    fixture("nas_gf_ws", gf, "water-service", 225, 5450, E, "Water service"),
    fixture("nas_gf_hb", gf, "hose-bib", 12400, 6795, S, "Terrace hose bib"),
    // Where the building drain leaves for the street, in front of the house.
    fixture("nas_gf_san", gf, "sewer-connection", 6600, -600, N, "Sewer connection"),
    // Upper: family bathroom mirrors the shower room, ensuite on the other face.
    fixture("nas_up_tub", up, "bathtub", 6140, 975, W, "Bathtub"),
    fixture("nas_up_toilet", up, "toilet", 6170, 2250, W, "Toilet"),
    fixture("nas_up_lav", up, "lavatory", 6295, 3050, W, "Basin"),
    fixture("nas_up_ens_shower", up, "shower", 7130, 575, E, "Ensuite shower"),
    fixture("nas_up_ens_toilet", up, "toilet", 7030, 1450, E, "Ensuite toilet"),
    fixture("nas_up_ens_lav", up, "lavatory", 6905, 2250, E, "Ensuite basin"),
    // Laundry, in the middle of the house: the heater stands here, a short run from every tap, its relief valve and pan piped to the washer standpipe.
    fixture("nas_up_washer", up, "washing-machine", 6195, 4150, W, "Washing machine"),
    fixture("nas_up_wh", up, "water-heater", 5160, 3960, E, "Water heater", { fuel: "electric" }),
    // The soil stack, behind the toilets, from the building drain up through the roof.
    { type: "plumbing.addStack", payload: { id: "nas_stack", levelId: up, position: { x: 6600, y: 1100 }, diameterMm: 100, name: "Soil and vent stack", snapToWall: false } },
    // Kitchen stack in the outside wall's corner, up through bedroom 5's wall to the roof.
    { type: "plumbing.addStack", payload: { id: "nas_stack_kitchen", levelId: up, position: { x: 8400, y: 10200 }, diameterMm: 75, name: "Kitchen stack", snapToWall: false } },
    { type: "plumbing.connectAllToNearestStack", payload: {} },
    { type: "plumbing.supplyAllFromHeater", payload: { heaterId: "nas_up_wh" } },
  ];
}
