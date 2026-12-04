import { describe, expect, it } from "vitest";
import { createSampleHouse } from "@/core/samples";
import { compiledFor } from "../../build/compiled-sync";
import { stairsOf } from "../../build/building-stairs";
import { LOOK } from "../look";
import { buildWalkWorld } from "./world";
import { resolveNavTarget } from "./targets";
import { dropToWalk, stepWalker, type WalkerPose } from "./step";

const house = createSampleHouse();
const compiled = compiledFor(house);
const world = buildWalkWorld(house, undefined, undefined, compiled);
const stair = stairsOf(compiled)[0]!;
const centre = (ring: readonly { x: number; y: number }[]) => ({ x: ring.reduce((s, p) => s + p.x, 0) / ring.length / 10, y: ring.reduce((s, p) => s + p.y, 0) / ring.length / 10 });

function standAt(point: { x: number; y: number }, yaw: number): WalkerPose {
  return dropToWalk({ x: point.x / 1000, z: point.y / 1000, eyeY: stair.from.elevationMm / 1000 + 1.65, yaw, pitch: 0, vx: 0, vz: 0, feetY: 0, levelId: stair.from.id, roomId: null }, world);
}

describe("walking the stairs", () => {
  it("climbs the building's stair, flight by flight and over its landing, and comes back down", () => {
    expect(stair.product.kind).toBe("switchback");
    // the middle of the first flight's first tread, the middle of the landing, the middle of the last tread of the last flight
    const flights = stair.product.flights, landing = stair.product.landings[0]!;
    const route = [centre(flights[0]!.treads[0]!.ring), centre(landing.ring), centre(flights.at(-1)!.treads.at(-1)!.ring)];
    for (const run of [false, true]) {
      let pose = standAt(route[0]!, 0);
      for (const path of [route, [...route].reverse()]) {
        let next = 0;
        for (let tick = 0; tick < 60 * 30 && next < path.length; tick++) {
          const dx = path[next]!.x / 1000 - pose.x, dz = path[next]!.y / 1000 - pose.z;
          if (Math.hypot(dx, dz) < 0.2) { next++; continue; }
          pose.yaw = Math.atan2(-dx, -dz);
          pose = stepWalker(pose, { forward: 1, strafe: 0, up: 0, run }, 1 / 60, world, "walk", pose);
        }
        expect(next, `${run ? "run" : "walk"} ${path === route ? "up" : "down"}`).toBe(path.length);
        expect(pose.levelId).toBe(path === route ? stair.to.id : stair.from.id);
      }
    }
  });

  it("stands on the upper floor when sent to the stair room there", () => {
    const room = Object.values(house.elements).find((element) => element.kind === "room" && element.levelId === stair.to.id && element.roomType === "stair");
    const pose = resolveNavTarget(house, world, { kind: "room", roomId: room!.id });
    expect(pose?.levelId).toBe(stair.to.id);
    let walker = dropToWalk({ x: pose!.x, z: pose!.z, eyeY: pose!.y, yaw: pose!.yaw, pitch: 0, vx: 0, vz: 0, feetY: pose!.y - LOOK.walk.eye, levelId: pose!.levelId, roomId: null }, world);
    for (let tick = 0; tick < 90; tick++) walker = stepWalker(walker, { forward: 0, strafe: 0, up: 0, run: false }, 1 / 60, world, "walk");
    expect(walker.levelId).toBe(stair.to.id);
    expect(walker.feetY).toBeGreaterThan(stair.to.elevationMm / 1000 - LOOK.walk.storeyReach);
  });

  it("never drops through the well when climbing at an angle", () => {
    const flight = stair.product.flights[0]!;
    const n = Math.hypot(flight.up.x, flight.up.y), U = { x: flight.up.x / n, y: flight.up.y / n };
    const treads = flight.treads.map((t) => centre(t.ring));
    for (const run of [false, true]) for (let angle = -40; angle <= 40; angle += 10) {
      const start = treads[0]!;
      let pose = standAt(start, Math.atan2(-U.x, -U.y) + angle * Math.PI / 180);
      let highest = pose.feetY;
      for (let tick = 0; tick < 60 * 6; tick++) {
        pose = stepWalker(pose, { forward: 1, strafe: 0, up: 0, run }, 1 / 60, world, "walk", pose);
        highest = Math.max(highest, pose.feetY);
        expect(highest - pose.feetY).toBeLessThan(0.3);
      }
    }
  });
});
