import { describe, expect, it } from "vitest";
import { planStair, STAIR_MAX_RISER_MM, STAIR_MIN_GOING_MM, STAIR_MIN_RISER_MM, STAIR_MIN_WIDTH_MM, SWITCHBACK_MIN_ROOM_WIDTH_MM } from "./stairs";
import { buildSampleHouse } from "@/systems/sample";
import { stairPlanForRoom } from "@/core/model/queries";
import { isRoom } from "@/core/model/guards";

const rect = (w: number, d: number) => [{ x: 0, y: 0 }, { x: w, y: 0 }, { x: w, y: d }, { x: 0, y: d }];

/**
 * Step dimensions of a stair in a single dwelling unit, National Building Code – 2023 Alberta Edition: rise 125 to 200 mm (Table 9.8.4.1.,
 * page 9-23), run 255 to 355 mm (Table 9.8.4.2., page 9-23), width at least 860 mm (9.8.2.1.(4), page 9-21).
 */
describe("a stair the planner says fits meets the Code, rise and run together", () => {
  it("holds the verified limits", () => {
    expect([STAIR_MIN_GOING_MM, STAIR_MIN_RISER_MM, STAIR_MIN_WIDTH_MM]).toEqual([255, 125, 860]);
    expect(STAIR_MAX_RISER_MM).toBeLessThanOrEqual(200);
  });
  const rooms: [string, number, number, number][] = [];
  for (const w of [1700, 1900, 2100, 2400, 3000]) for (const d of [3000, 3600, 4200, 5400, 6000]) for (const rise of [2400, 2700, 3000]) rooms.push([`${w}x${d} rise ${rise}`, w, d, rise]);
  it.each(rooms)("room %s: whenever it fits, going >= 255, flight >= 860, riser within 125 to 200", (_name, w, d, rise) => {
    const plan = planStair(rect(w, d), rise);
    if (!plan || !plan.fits) return;
    expect(plan.goingMm).toBeGreaterThanOrEqual(STAIR_MIN_GOING_MM - 1e-6);
    expect(plan.flightWidthMm).toBeGreaterThanOrEqual(STAIR_MIN_WIDTH_MM - 1e-6);
    expect(plan.riserMm).toBeGreaterThanOrEqual(STAIR_MIN_RISER_MM);
    expect(plan.riserMm).toBeLessThanOrEqual(200);
  });
  it("still draws a turn when a room holds two flights narrower than 860 mm, and says it does not fit", () => {
    const plan = planStair(rect(3200, 1700), 2700)!;
    expect(plan.kind).toBe("switchback");
    expect(plan.fits).toBe(false);
    expect(plan.flightWidthMm).toBeGreaterThanOrEqual(700);
    expect(plan.flightWidthMm).toBeLessThan(STAIR_MIN_WIDTH_MM);
    // Drawn so that a person could climb it: goings of at least the Code's 255 mm and floor at both ends, not a squeezed straight flight.
    expect(plan.goingMm).toBeGreaterThanOrEqual(STAIR_MIN_GOING_MM);
    expect(plan.footMm).toBeGreaterThan(300);
    expect(plan.arrivalMm).toBeGreaterThan(300);
  });
  it("draws Willow Street's own stair rooms as that turn, with fits false", () => {
    const house = buildSampleHouse();
    const stairs = Object.values(house.elements).filter(isRoom).filter((r) => r.roomType === "stair");
    expect(stairs.length).toBe(2);
    for (const room of stairs) {
      const plan = stairPlanForRoom(house, room)!;
      expect(plan.kind).toBe("switchback");
      expect(plan.fits).toBe(false);
      expect(plan.goingMm).toBeGreaterThanOrEqual(255);
      expect(plan.footMm).toBeGreaterThan(300);
      expect(plan.arrivalMm).toBeGreaterThan(300);
    }
  });
  it("fits a room wide enough for two Code flights, a gap and the wall clearances: 1 920 mm", () => {
    expect(SWITCHBACK_MIN_ROOM_WIDTH_MM).toBe(2 * 860 + 100 + 100);
    const plan = planStair(rect(3400, SWITCHBACK_MIN_ROOM_WIDTH_MM), 2700)!;
    expect(plan.kind).toBe("switchback");
    expect(plan.fits).toBe(true);
    expect(plan.flightWidthMm).toBeGreaterThanOrEqual(860);
    expect(planStair(rect(3400, SWITCHBACK_MIN_ROOM_WIDTH_MM - 20), 2700)?.fits).toBe(false);
  });
  it("does not call a 250 mm going a stair that fits", () => {
    // A straight flight just long enough for 250 mm goings, not 255.
    const risers = 15;
    const lengthMm = 2 * 900 + (risers - 1) * 250 + 100;
    const plan = planStair(rect(1200, lengthMm), 2700);
    expect(plan?.fits === true && plan.goingMm < 255).toBe(false);
  });
  it("fits a room that is long enough and wide enough, at 255 mm or more", () => {
    const plan = planStair(rect(1200, 5600), 2700);
    expect(plan?.fits).toBe(true);
    expect(plan!.goingMm).toBeGreaterThanOrEqual(255);
  });
});
