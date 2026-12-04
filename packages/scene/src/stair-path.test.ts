import { describe, expect, it } from "vitest";
import { compile, type StairProduct } from "@hearth/compiler";
import { loadHouse } from "@hearth/compiler/testing";
import { Geo } from "./geo";
import { stairBoards } from "./stair-mesh";
import { stairArrival, stairSurfaces, stairWellGuards } from "./stair-path";

const rect = (x0: number, y0: number, x1: number, y1: number) => [{ x: x0, y: y0 }, { x: x1, y: y0 }, { x: x1, y: y1 }, { x: x0, y: y1 }];
const building = compile(loadHouse("slice").head);
const stair: StairProduct = {
  id: "stair/s", key: "stair/s", source: [], stair: "s", lowerStorey: "lower", upperStorey: "upper", lower: 0, upper: 30000,
  kind: "straight", risers: 20, riser: 1500, going: 3000, rect: rect(0, 0, 80000, 10000),
  flights: [{ index: 1, risers: 20, up: { x: 1, y: 0 }, ring: rect(10000, 0, 67000, 10000),
    treads: Array.from({ length: 19 }, (_, i) => ({ ring: rect(10000 + i * 3000, 0, 13000 + i * 3000, 10000), z: (i + 1) * 1500 })) }],
  landings: [], well: rect(20000, 0, 67000, 10000), stringer: { depth: 2860, thickness: 380, throat: 1390 }, fits: true,
};

describe("reading a stair for a visit", () => {
  it("climbs continuously over its actual flight, including the shared edges, with a final riser onto the upper floor", () => {
    const [surface] = stairSurfaces(stair);
    let previous = -Infinity;
    for (let x = 10000; x <= 67000; x += 50) {
      const z = surface!.heightAt({ x, y: 5000 });
      expect(z).not.toBeNull();
      expect(z!).toBeGreaterThanOrEqual(previous);
      if (previous !== -Infinity) expect(z! - previous).toBeLessThan(30);
      previous = z!;
    }
    expect(surface!.heightAt({ x: 10000, y: 5000 })).toBe(0);
    expect(surface!.heightAt({ x: 67000, y: 5000 })).toBe(stair.upper - stair.riser);
    expect(surface!.heightAt({ x: 30000, y: 10001 })).toBeNull();
  });

  it("keeps the full arrival clear while guarding the other three open edges", () => {
    const arrival = stairArrival(stair)!;
    expect(arrival.a.x).toBe(67000);
    expect(arrival.b.x).toBe(67000);
    const guards = stairWellGuards({ ...building, walls: [] }, stair);
    expect(guards).toHaveLength(3);
    // A guard across the arrival would intersect a person walking straight off the flight.
    for (const edge of guards) {
      const lo = Math.min(edge.a.y, edge.b.y), hi = Math.max(edge.a.y, edge.b.y);
      expect(edge.a.x > 66000 && edge.b.x > 66000 && lo < 5000 && hi > 5000).toBe(false);
    }
  });

  it("guards only the uncovered part when a wall covers half an edge", () => {
    const wall = { ...building.walls[0]!, storey: stair.upperStorey, footprint: rect(40000, -2000, 67000, -500) };
    const guards = stairWellGuards({ ...building, walls: [wall] }, stair);
    const alongBottom = guards.filter(e => e.a.y === -450 && e.b.y === -450);
    expect(alongBottom).toHaveLength(1);
    const edge = alongBottom[0]!;
    expect(Math.min(edge.a.x, edge.b.x)).toBe(20000);
    expect(Math.max(edge.a.x, edge.b.x)).toBe(40000);
  });

  it("opens just the part of a well guard that crosses the start of a stair continuing upstairs", () => {
    const next = {
      ...stair, lowerStorey: "upper", upperStorey: "attic", lower: stair.upper, upper: stair.upper * 2,
      flights: stair.flights.map(flight => ({
        ...flight, ring: rect(10000, 2000, 67000, 9000),
        treads: flight.treads.map((t, i) => ({ ...t, ring: rect(10000 + i * 3000, 2000, 13000 + i * 3000, 9000), z: t.z + stair.upper })),
      })),
    };
    const guards = stairWellGuards({ ...building, walls: [], stairs: [stair, next] }, stair);
    const acrossFoot = guards.filter(e => e.a.x === 19550 && e.b.x === 19550);
    expect(acrossFoot.map(e => [Math.min(e.a.y, e.b.y), Math.max(e.a.y, e.b.y)])).toEqual([[9000, 10000], [0, 2000]]);
  });

  it("keeps the one-tread flight of a short rise walkable", () => {
    const short = { ...stair, flights: [{ ...stair.flights[0]!, treads: stair.flights[0]!.treads.slice(0, 1), ring: stair.flights[0]!.treads[0]!.ring }] };
    const surfaces = stairSurfaces(short);
    expect(surfaces).toHaveLength(1);
    expect(surfaces[0]!.heightAt({ x: 11500, y: 5000 })).toBe(750);
  });
});

describe("the stringers drawn are the board the compiler sized", () => {
  const volume = (geo: Geo) => {
    const p = geo.positions;
    let v = 0;
    for (let i = 0; i < p.length; i += 9) {
      const [ax, ay, az, bx, by, bz, cx, cy, cz] = p.slice(i, i + 9) as number[];
      v += (ax! * (by! * cz! - bz! * cy!) - ay! * (bx! * cz! - bz! * cx!) + az! * (bx! * cy! - by! * cx!)) / 6;
    }
    return Math.abs(v);
  };
  const lowest = (geo: Geo) => Math.min(...geo.positions.filter((_, i) => i % 3 === 1));
  const made = (stringer: StairProduct["stringer"]) => {
    const [treads, risers, stringers] = [new Geo(), new Geo(), new Geo()];
    stairBoards({ ...stair, stringer }, 2000, treads, risers, stringers);
    return stringers;
  };

  it("is as thick as the compiler says and its board is as deep as the compiler says", () => {
    const base = made(stair.stringer), thick = made({ ...stair.stringer, thickness: 760 }), deep = made({ ...stair.stringer, depth: 3370 });
    expect(volume(thick) / volume(base)).toBeCloseTo(2, 4);
    // a deeper board hangs lower under the same notches, and carries more wood
    expect(volume(deep)).toBeGreaterThan(volume(base));
    expect(lowest(deep)).toBeLessThanOrEqual(lowest(base));
  });
});
