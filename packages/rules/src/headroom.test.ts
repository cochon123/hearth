import { applyCommandsToClone } from "@hearth/engine/src/ai/apply";
import type { Command } from "@hearth/engine/src/core/commands/types";
import { stairLocalToPlan, type StairPlan } from "@hearth/engine/src/core/geometry/stairs";
import type { RoomElement } from "@hearth/engine/src/core/model/elements";
import { isRoom } from "@hearth/engine/src/core/model/guards";
import { stairPlanBetween } from "@hearth/engine/src/core/model/queries";
import { sortedLevels, type HouseModel, type Level } from "@hearth/engine/src/core/model/types";
import { describe, expect, it } from "vitest";
import { sampleHouses } from "./defects/houses";
import { headroomOf } from "./life";

function openFlight(): { house: HouseModel; room: RoomElement } {
  for (const { house } of sampleHouses()) {
    const levels = sortedLevels(house);
    for (const el of Object.values(house.elements)) {
      if (!isRoom(el) || el.roomType !== "stair") continue;
      const i = levels.findIndex((l) => l.id === el.levelId);
      if (!levels[i + 1]) continue;
      const result = headroomOf(house, el);
      if (result.state === "proven" && typeof result.measured === "number" && result.measured > 2500) return { house, room: el };
    }
  }
  throw new Error("no open flight in the sample houses");
}

function flight(house: HouseModel, room: RoomElement): { plan: StairPlan; lower: Level } {
  const levels = sortedLevels(house);
  const i = levels.findIndex((l) => l.id === room.levelId);
  const plan = stairPlanBetween(house, room.polygon, levels[i]!, levels[i + 1]!);
  if (!plan) throw new Error("no flight");
  return { plan, lower: levels[i]! };
}

function lowerRun(plan: StairPlan): { u0: number; u1: number; v: (fraction: number) => number } {
  const u1 = plan.kind === "straight" ? Math.min(plan.arrivalMm, plan.runLenMm) : plan.footMm + Math.max(0, plan.n1 - 1) * plan.goingMm;
  return { u0: plan.footMm, u1, v: (fraction) => plan.flightWidthMm * fraction };
}

describe("clear height over a stair", () => {
  const { house, room } = openFlight();
  const open = headroomOf(house, room).measured;

  it("counts a beam the nosing line cuts through", () => {
    const { plan, lower } = flight(house, room);
    const risePerMm = plan.riserMm / plan.goingMm;
    const targetZ = lower.heightMm - 250;
    const lowerEnd = plan.kind === "straight" ? Math.min(plan.arrivalMm, plan.runLenMm) : plan.footMm + Math.max(0, plan.n1 - 1) * plan.goingMm;
    let u = plan.footMm + (targetZ - plan.riserMm) / risePerMm;
    let vLo = 0;
    let vHi = plan.flightWidthMm;
    if (u > lowerEnd) {
      u = lowerEnd - (targetZ - (plan.n1 + 1) * plan.riserMm) / risePerMm;
      vLo = plan.widthMm - plan.flightWidthMm;
      vHi = plan.widthMm;
    }
    const next = applyCommandsToClone(house, [{
      type: "structure.addBeam",
      payload: { id: "synthetic_beam", levelId: room.levelId, a: stairLocalToPlan(plan, u, vLo), b: stairLocalToPlan(plan, u, vHi), widthMm: 200, depthMm: 600 },
    }]);
    const after = headroomOf(next, next.elements[room.id] as RoomElement);
    expect(after.state).toBe("failed");
    expect(after.measured).toBe(0);
  });

  it("sees a duct that runs along the quarter of the flight", () => {
    const { plan } = flight(house, room);
    const run = lowerRun(plan);
    const v = run.v(0.25);
    const next = applyCommandsToClone(house, [{
      type: "hvac.addDuct",
      payload: {
        id: "synthetic_duct",
        levelId: room.levelId,
        points: [stairLocalToPlan(plan, run.u0, v), stairLocalToPlan(plan, run.u1, v)],
        ductType: "supply-trunk",
        shape: "round",
        diameterMm: 150,
        elevationMm: 2300,
      },
    } satisfies Command]);
    const after = headroomOf(next, next.elements[room.id] as RoomElement);
    expect(after.measured).toBeLessThan((open as number) - 200);
    expect(after.measured).toBeLessThan(2400);
  });

  it("ignores a duct buried in the side wall", () => {
    const { plan } = flight(house, room);
    const run = lowerRun(plan);
    const next = applyCommandsToClone(house, [{
      type: "hvac.addDuct",
      payload: {
        id: "wall_duct",
        levelId: room.levelId,
        points: [stairLocalToPlan(plan, run.u0, 0), stairLocalToPlan(plan, run.u1, 0)],
        ductType: "supply-trunk",
        shape: "round",
        diameterMm: 150,
        elevationMm: 2300,
      },
    } satisfies Command]);
    const after = headroomOf(next, next.elements[room.id] as RoomElement);
    expect(after.state).toBe("proven");
    expect(after.measured).toBe(open);
  });
});
