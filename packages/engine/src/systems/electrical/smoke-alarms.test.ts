import { describe, expect, it } from "vitest";
import { applyCommands } from "@/systems/commands";
import { GROUND, houseOf, rectPoly, roof, room, shell, wall } from "@/core/structure/test-fixtures";
import { deviceRoom } from "./relationships";
import { isElectricalDevice } from "./elements";
import { placeDetectors } from "./auto";

/**
 * National Building Code – 2023 Alberta Edition, 9.10.19.3.(1)(b)(i) (page 9-79): a smoke alarm in each sleeping room. An alarm in the next room
 * does not stand in for it: two small bedrooms side by side each get their own.
 */
describe("the smoke-alarm generator puts one alarm in every bedroom", () => {
  const house = applyCommands(
    houseOf([
      ...shell(GROUND, "g", 3600, 3000),
      wall("div", GROUND, { x: 1800, y: 0 }, { x: 1800, y: 3000 }, "internal", false),
      room("bed_a", GROUND, "bedroom", 100, 100, 1750, 2900),
      room("bed_b", GROUND, "bedroom", 1850, 100, 3500, 2900),
      roof("roof", GROUND, rectPoly(0, 0, 3600, 3000), "flat"),
    ], 1),
    [],
  );
  it("gives each of two bedrooms whose centres are under 2 m apart an alarm of its own", () => {
    const added = placeDetectors(house, GROUND, []);
    const alarms = added.filter((d) => isElectricalDevice(d) && d.deviceType === "smoke-detector");
    const rooms = alarms.map((a) => deviceRoom({ ...house, elements: { ...house.elements, [a.id]: a } }, a)?.id).sort();
    expect(rooms).toEqual(["bed_a", "bed_b"]);
  });
  it("adds none to a bedroom that has one", () => {
    const first = placeDetectors(house, GROUND, []);
    const withAlarms = { ...house, elements: { ...house.elements, ...Object.fromEntries(first.map((d) => [d.id, d])) } };
    const again = placeDetectors(withAlarms, GROUND, first).filter((d) => d.deviceType === "smoke-detector");
    expect(again).toEqual([]);
  });
});
