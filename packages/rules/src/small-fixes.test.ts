import { applyCommandsToClone } from "@hearth/engine/src/ai/apply";
import { distanceToPolygonBoundary, pointInPolygon } from "@hearth/engine/src/core/geometry/polygons";
import { stairLocalToPlan } from "@hearth/engine/src/core/geometry/stairs";
import { isHvacEquipment, type HvacEquipmentElement } from "@hearth/engine/src/systems/hvac/elements";
import type { RoomElement, WallElement } from "@hearth/engine/src/core/model/elements";
import { isDoor, isRoom } from "@hearth/engine/src/core/model/guards";
import { stairPlanBetween, wallsOnLevel } from "@hearth/engine/src/core/model/queries";
import { sortedLevels, type HouseModel } from "@hearth/engine/src/core/model/types";
import { describe, expect, it } from "vitest";
import { exhaustOf } from "./air";
import { sampleHouses } from "./defects/houses";
import { egressOf, headroomOf } from "./life";

function clone(house: HouseModel): HouseModel {
  return JSON.parse(JSON.stringify(house)) as HouseModel;
}

function nas(): HouseModel {
  return clone(sampleHouses().find((h) => h.id === "not-a-square")!.house);
}

function room(house: HouseModel, id: string): RoomElement {
  const el = house.elements[id];
  if (!el || !isRoom(el)) throw new Error(id);
  return el;
}

describe("a short outside wall beside a stair", () => {
  it("asks whether that wall is a parapet, and still fails when a beam is lower", () => {
    const house = nas();
    const stair = room(house, "gf_stair");
    const upper = room(house, "up_stair");
    const beside = wallsOnLevel(house, upper.levelId).filter((wall) => {
      const mid = { x: (wall.a.x + wall.b.x) / 2, y: (wall.a.y + wall.b.y) / 2 };
      return wall.wallRole === "external" && distanceToPolygonBoundary(mid, upper.polygon) <= wall.thicknessMm / 2 + 250;
    });
    expect(beside.length).toBeGreaterThan(0);
    for (const wall of beside) (house.elements[wall.id] as WallElement).heightMm = 900;
    const asked = headroomOf(house, stair);
    expect(asked.state).toBe("needs-input");
    expect(asked.missing.map((m) => m.what)).toContain("stair.parapet");

    const levels = sortedLevels(house);
    const plan = stairPlanBetween(house, stair.polygon, levels[0]!, levels[1]!)!;
    const risePerMm = plan.riserMm / plan.goingMm;
    const targetZ = levels[0]!.heightMm - 250;
    const lowerEnd = plan.kind === "straight" ? Math.min(plan.arrivalMm, plan.runLenMm) : plan.footMm + Math.max(0, plan.n1 - 1) * plan.goingMm;
    let u = plan.footMm + (targetZ - plan.riserMm) / risePerMm;
    let vLo = 0;
    let vHi = plan.flightWidthMm;
    if (u > lowerEnd) {
      u = lowerEnd - (targetZ - (plan.n1 + 1) * plan.riserMm) / risePerMm;
      vLo = plan.widthMm - plan.flightWidthMm;
      vHi = plan.widthMm;
    }
    const withBeam = applyCommandsToClone(house, [{
      type: "structure.addBeam",
      payload: { id: "parapet_beam", levelId: stair.levelId, a: stairLocalToPlan(plan, u, vLo), b: stairLocalToPlan(plan, u, vHi), widthMm: 200, depthMm: 600 },
    }]);
    const failed = headroomOf(withBeam, withBeam.elements[stair.id] as RoomElement);
    expect(failed.state).toBe("failed");
  });
});

describe("a fan in a wall two bathrooms share", () => {
  function sharedWall(house: HouseModel, bath: RoomElement, other: RoomElement) {
    const wall = wallsOnLevel(house, bath.levelId).find((w) => {
      const mid = { x: (w.a.x + w.b.x) / 2, y: (w.a.y + w.b.y) / 2 };
      const half = w.thicknessMm / 2;
      return distanceToPolygonBoundary(mid, bath.polygon) <= half + 1 && distanceToPolygonBoundary(mid, other.polygon) <= half + 1;
    });
    if (!wall) throw new Error("no shared wall");
    return wall;
  }

  it("asks which bathroom it exhausts when no side is recorded, and a fan inside one room counts only there", () => {
    const house = nas();
    for (const el of Object.values(house.elements)) {
      if (isHvacEquipment(el) && el.equipmentType === "exhaust-fan") delete house.elements[el.id];
    }
    const bath = room(house, "up_bath");
    const laundry = room(house, "up_laundry");
    laundry.roomType = "bathroom";
    const wall = sharedWall(house, bath, laundry);
    const mid = { x: (wall.a.x + wall.b.x) / 2, y: (wall.a.y + wall.b.y) / 2 };
    const fan: HvacEquipmentElement = {
      id: "fan_shared",
      kind: "hvac.equipment",
      systemId: "hvac",
      levelId: bath.levelId,
      equipmentType: "exhaust-fan",
      position: mid,
      rotation: 0,
      cfm: 80,
      elevationMm: 2400,
    };
    house.elements[fan.id] = fan;
    for (const here of [bath, laundry]) {
      const row = exhaustOf(house, here);
      expect(row.state).toBe("needs-input");
      expect(row.missing.map((m) => m.what)).toContain("fan.which-bathroom");
    }

    const cx = bath.polygon.reduce((n, p) => n + p.x, 0) / bath.polygon.length;
    const cy = bath.polygon.reduce((n, p) => n + p.y, 0) / bath.polygon.length;
    fan.position = pointInPolygon({ x: cx, y: cy }, bath.polygon) ? { x: cx, y: cy } : { x: (cx + mid.x) / 2, y: (cy + mid.y) / 2 };
    expect(pointInPolygon(fan.position, bath.polygon)).toBe(true);
    expect(pointInPolygon(fan.position, laundry.polygon)).toBe(false);
    expect(exhaustOf(house, bath).state).toBe("proven");
    expect(exhaustOf(house, laundry).state).not.toBe("proven");
  });

  it("counts only for the bathroom the recorded wall side faces", () => {
    const house = nas();
    for (const el of Object.values(house.elements)) {
      if (isHvacEquipment(el) && el.equipmentType === "exhaust-fan") delete house.elements[el.id];
    }
    const bath = room(house, "up_bath");
    const laundry = room(house, "up_laundry");
    laundry.roomType = "bathroom";
    const wall = sharedWall(house, bath, laundry);
    const mid = { x: (wall.a.x + wall.b.x) / 2, y: (wall.a.y + wall.b.y) / 2 };
    const dx = wall.b.x - wall.a.x;
    const dy = wall.b.y - wall.a.y;
    const length = Math.hypot(dx, dy);
    const nx = -dy / length;
    const ny = dx / length;
    const towardBath = pointInPolygon({ x: mid.x + nx * 30, y: mid.y + ny * 30 }, bath.polygon) ? 1 : -1;
    const fan: HvacEquipmentElement = {
      id: "fan_shared",
      kind: "hvac.equipment",
      systemId: "hvac",
      levelId: bath.levelId,
      equipmentType: "exhaust-fan",
      position: { x: mid.x + towardBath * nx * (wall.thicknessMm / 2 - 5), y: mid.y + towardBath * ny * (wall.thicknessMm / 2 - 5) },
      rotation: 0,
      cfm: 80,
      elevationMm: 2400,
      wallId: wall.id,
      offsetMm: ((mid.x - wall.a.x) * dx + (mid.y - wall.a.y) * dy) / length,
    };
    house.elements[fan.id] = fan;
    expect(exhaustOf(house, bath).state).toBe("proven");
    expect(exhaustOf(house, laundry).state).not.toBe("proven");
    expect(exhaustOf(house, laundry).missing.map((m) => m.what)).not.toContain("fan.which-bathroom");
  });
});

describe("the storey a person enters on", () => {
  it("prefers the front door over a wider garage door on the floor below", () => {
    const house = nas();
    const guest = room(house, "gf_guest");
    const garageDoor = house.elements["gf_door_kitchen_terrace"];
    if (!garageDoor || !isDoor(garageDoor)) throw new Error("no kitchen door");
    garageDoor.doorType = "double";
    garageDoor.widthMm = 3000;
    room(house, "gf_kitchen").roomType = "garage";
    delete house.elements["gf_door_front"];
    const upstairs = applyCommandsToClone(house, [{
      type: "architecture.addDoor",
      payload: { id: "up_front", levelId: "lvl_upper", wallId: "up_ext_n", offsetMm: 1500, widthMm: 900, doorType: "single" },
    }]);
    const result = egressOf(upstairs, upstairs.elements[guest.id] as RoomElement);
    expect(result.missing.map((m) => m.what)).toContain("window-well.clearance");
    expect(result.state).not.toBe("proven");
  });

  it("asks which storey when two floors each have a front door", () => {
    const house = nas();
    const guest = room(house, "gf_guest");
    const upstairs = applyCommandsToClone(house, [{
      type: "architecture.addDoor",
      payload: { id: "up_front", levelId: "lvl_upper", wallId: "up_ext_n", offsetMm: 1500, widthMm: 900, doorType: "single" },
    }]);
    const result = egressOf(upstairs, upstairs.elements[guest.id] as RoomElement);
    expect(result.missing.map((m) => m.what)).toContain("house.entry-storey");
    expect(result.missing.map((m) => m.what)).not.toContain("window-well.clearance");
  });
});
