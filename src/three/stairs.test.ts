import { describe, expect, it } from "vitest";
import { planStair, stairLocalToPlan, stairwellOpeningMm } from "./stairs";
import { guardSpansClearOf } from "@/core/geometry/stairs";

function rectMm(w: number, d: number) {
  return [
    { x: 0, y: 0 },
    { x: w, y: 0 },
    { x: w, y: d },
    { x: 0, y: d },
  ];
}

const STAIR_ROOM = [
  { x: 200, y: 6600 },
  { x: 3400, y: 6600 },
  { x: 3400, y: 8300 },
  { x: 200, y: 8300 },
];

describe("planStair", () => {
  it("plans a switchback with code-sized steps for the sample stair bay", () => {
    const plan = planStair(STAIR_ROOM, 2700);
    expect(plan?.kind).toBe("switchback");
    expect(plan!.risers).toBe(15);
    expect(plan!.riserMm).toBeCloseTo(180);
    expect(plan!.goingMm).toBeGreaterThanOrEqual(240);
    expect(plan!.flightWidthMm).toBeGreaterThanOrEqual(700);
    // Deep arrival landing, not a one-going ledge.
    expect(plan!.arrivalMm).toBeGreaterThanOrEqual(600);
    // Climbed height matches the storey.
    expect(plan!.riserMm * plan!.risers).toBeCloseTo(2700);
  });

  it("plans a straight flight with a landing at both ends when the room is long enough", () => {
    const plan = planStair(rectMm(5600, 1200), 2700)!;
    expect(plan.kind).toBe("straight");
    expect(plan.fits).toBe(true);
    expect(plan.goingMm).toBeGreaterThanOrEqual(250);
    // Floor to step on before the first riser and off past the top nosing.
    expect(plan.footMm).toBeGreaterThanOrEqual(900);
    expect(plan.runLenMm - plan.arrivalMm).toBeGreaterThanOrEqual(900);
    // Narrow room: the flight spans wall to wall.
    expect(plan.flightWidthMm).toBe(plan.widthMm);
  });

  it("keeps a wide room walkable: the flight hugs one wall", () => {
    const plan = planStair(rectMm(5600, 2800), 2700)!;
    expect(plan.kind).toBe("straight");
    expect(plan.flightWidthMm).toBe(1000);
    expect(plan.widthMm - plan.flightWidthMm).toBeGreaterThanOrEqual(700);
  });

  it("never stretches a flight wall to wall without landings", () => {
    // 4 m is too short for 14 goings plus two landings: it must not claim to fit.
    const plan = planStair(rectMm(1200, 4000), 2700)!;
    expect(plan.fits).toBe(false);
    expect(plan.footMm).toBeGreaterThan(0);
    expect(plan.runLenMm - plan.arrivalMm).toBeGreaterThan(0);
  });

  it("turns the flight so each floor's door opens onto a landing", () => {
    // Doors on the east wall: ground floor near the south end, upper floor
    // near the north end. The foot must be south, the top north, and the
    // flight against the west wall so the doors open onto the walkway.
    const room = rectMm(2750, 4000);
    const plan = planStair(room, 2700, {
      lower: [{ x: 2750, y: 3450 }],
      upper: [{ x: 2750, y: 650 }],
    })!;
    expect(plan.blockedDoors).toBe(0);
    const foot = stairLocalToPlan(plan, plan.footMm / 2, plan.flightWidthMm / 2);
    const top = stairLocalToPlan(plan, (plan.arrivalMm + plan.runLenMm) / 2, plan.flightWidthMm / 2);
    expect(foot.y).toBeGreaterThan(top.y);
    expect(foot.x).toBeLessThan(1375);
  });

  it("opens the floor above over the flight only", () => {
    const plan = planStair(rectMm(5600, 2800), 2700)!;
    const opening = stairwellOpeningMm(plan)!;
    expect(opening.x1 - opening.x0).toBeCloseTo(plan.arrivalMm - plan.footMm, 0);
    expect(opening.y1 - opening.y0).toBeCloseTo(plan.flightWidthMm, 0);
  });

  it("returns null for rooms too small to hold any stair", () => {
    expect(planStair([{ x: 0, y: 0 }, { x: 500, y: 0 }, { x: 500, y: 500 }], 2700)).toBeNull();
    expect(planStair(STAIR_ROOM, 200)).toBeNull();
  });

  it("cuts the stairwell opening over the whole bay", () => {
    const plan = planStair(STAIR_ROOM, 2700)!;
    const opening = stairwellOpeningMm(plan)!;
    // Full-room well: the arrival platform is its only floor, so the slab
    // must not double-cover any of it.
    expect(opening.x0).toBeCloseTo(200 + 50, 0);
    expect(opening.x1).toBeCloseTo(200 + 50 + plan.runLenMm, 0);
    expect(opening.y0).toBe(6600 + 50);
    expect(opening.y1).toBe(8300 - 50);
  });
});

describe("guardSpansClearOf", () => {
  const bay = rectMm(3600, 4800);

  it("leaves the foot of a stacked flight open and keeps the rest of the guard", () => {
    const plan = planStair(bay, 3000)!;
    expect(plan.kind).toBe("switchback");
    const vUpper = plan.widthMm - plan.flightWidthMm;
    const u = plan.arrivalMm - 36;
    const spans = guardSpansClearOf(plan, u, 36, vUpper - 36, [plan]);
    expect(spans.every(([a, b]) => b - a < 80 || a >= plan.flightWidthMm)).toBe(true);
  });

  it("keeps the whole guard on the top floor, where no flight continues", () => {
    const plan = planStair(bay, 3000)!;
    const vUpper = plan.widthMm - plan.flightWidthMm;
    expect(guardSpansClearOf(plan, plan.arrivalMm - 36, 36, vUpper - 36, [])).toEqual([[36, vUpper - 36]]);
  });

  it("ignores a flight that starts somewhere else", () => {
    const plan = planStair(bay, 3000)!;
    const elsewhere = planStair(bay.map((p) => ({ x: p.x + 14400, y: p.y })), 3000)!;
    const vUpper = plan.widthMm - plan.flightWidthMm;
    expect(guardSpansClearOf(plan, plan.arrivalMm - 36, 36, vUpper - 36, [elsewhere])).toEqual([[36, vUpper - 36]]);
  });
});
