import { describe, expect, it } from "vitest";
import { pointInPolygon } from "@/core/geometry/polygons";
import type { Point2 } from "@/core/geometry/points";
import { STAIR, twoStorey } from "./fixtures";
import { cavityLevelsOf, cavityNeighboursIn, cavityRunsOf, inspectServiceRun, levelsBetween, riserPoint, riserPointIn, routeService, routeServiceIn, routeServiceThrough, routeServiceThroughIn, sceneOf, serviceSpace } from "./index";
import { houseClimate } from "@/core/model/settings";

function along(points: readonly Point2[], step = 25): Point2[] {
  const out: Point2[] = [];
  for (let k = 1; k < points.length; k += 1) {
    const a = points[k - 1]!;
    const b = points[k]!;
    const n = Math.max(1, Math.ceil(Math.hypot(b.x - a.x, b.y - a.y) / step));
    for (let s = 0; s <= n; s += 1) out.push({ x: a.x + ((b.x - a.x) * s) / n, y: a.y + ((b.y - a.y) * s) / n });
  }
  return out;
}

function isOrthogonal(points: readonly Point2[]): boolean {
  return points.slice(1).every((p, k) => Math.abs(p.x - points[k]!.x) < 0.5 || Math.abs(p.y - points[k]!.y) < 0.5);
}

describe("service routing", () => {
  it("takes a ceiling cable around the stair opening under an upper storey", () => {
    const model = twoStorey();
    const from = { x: 4600, y: 3500 };
    const hallEnd = { x: 7000, y: 1500 };
    const drawn = [from, { x: 4600, y: 1500 }, hallEnd];
    expect(inspectServiceRun(model, "g", "power", drawn).map((f) => f.kind)).toContain("opening");

    const routed = routeService(model, "g", "power", from, hallEnd)!;
    expect(routed).not.toBeNull();
    expect(isOrthogonal(routed)).toBe(true);
    expect(along(routed).some((p) => pointInPolygon(p, STAIR))).toBe(false);
    expect(inspectServiceRun(model, "g", "power", routed)).toEqual([]);
  });

  it("lets a top-storey cable cross over the stair, where there is ceiling above", () => {
    const model = twoStorey();
    const crossing = [{ x: 4600, y: 3500 }, { x: 4600, y: 1500 }, { x: 7000, y: 1500 }];
    expect(inspectServiceRun(model, "u", "power", crossing)).toEqual([]);
  });

  it("flags water in an outside wall by climate and keeps new lines out of it where it freezes", () => {
    const inWall = [{ x: 1000, y: 3000 }, { x: 1000, y: 0 }, { x: 3500, y: 0 }, { x: 3500, y: 3000 }];
    const cold = inspectServiceRun(twoStorey({ climate: "cold" }), "u", "water", inWall);
    expect(cold.find((f) => f.kind === "freeze")?.severity).toBe("error");
    const mixed = inspectServiceRun(twoStorey({ climate: "mixed" }), "u", "water", inWall);
    expect(mixed.find((f) => f.kind === "freeze")?.severity).toBe("warning");
    expect(inspectServiceRun(twoStorey({ climate: "hot-dry" }), "u", "water", inWall)).toEqual([]);

    const model = twoStorey({ climate: "cold" });
    const routed = routeService(model, "u", "water", { x: 300, y: 300 }, { x: 3700, y: 300 })!;
    expect(inspectServiceRun(model, "u", "water", routed)).toEqual([]);
  });

  it("reaches a hose bib through the outside wall but flags a line laid outdoors", () => {
    const model = twoStorey();
    const bib = { x: 2000, y: 6250 };
    const routed = routeService(model, "g", "water", { x: 2000, y: 3000 }, bib)!;
    expect(routed).not.toBeNull();
    expect(inspectServiceRun(model, "g", "water", routed)).toEqual([]);

    const outdoors = [{ x: 500, y: 5000 }, { x: 500, y: 6400 }, { x: 3500, y: 6400 }, { x: 3500, y: 5000 }];
    const flags = inspectServiceRun(model, "g", "water", outdoors);
    expect(flags.find((f) => f.kind === "outside")?.severity).toBe("error");
  });

  it("judges a wide duct by its edges and keeps them off the stair opening", () => {
    const model = twoStorey();
    const hugging = [{ x: 4300, y: 3150 }, { x: 7500, y: 3150 }];
    expect(inspectServiceRun(model, "g", "duct", hugging, { depthMm: 200 })).toEqual([]);
    const flags = inspectServiceRun(model, "g", "duct", hugging, { depthMm: 200, widthMm: 600 });
    expect(flags.map((f) => f.kind)).toContain("opening");

    const routed = routeService(model, "g", "duct", { x: 4300, y: 5000 }, { x: 7500, y: 5000 }, { depthMm: 200, widthMm: 600 })!;
    expect(inspectServiceRun(model, "g", "duct", routed, { depthMm: 200, widthMm: 600 })).toEqual([]);
  });

  it("flags a duct too deep for the floor framing over a living room, not over a hall", () => {
    const model = twoStorey();
    const overLiving = inspectServiceRun(model, "g", "duct", [{ x: 500, y: 2000 }, { x: 3500, y: 2000 }], { depthMm: 350 });
    expect(overLiving.map((f) => f.kind)).toEqual(["bulkhead"]);
    const overHall = inspectServiceRun(model, "g", "duct", [{ x: 5800, y: 1500 }, { x: 7600, y: 1500 }], { depthMm: 350 });
    expect(overHall).toEqual([]);
    // Under the roof there is no floor framing to fit inside.
    expect(inspectServiceRun(model, "u", "duct", [{ x: 500, y: 2000 }, { x: 3500, y: 2000 }], { depthMm: 350 })).toEqual([]);
  });

  it("goes around a post with a duct's full width", () => {
    const model = twoStorey({ post: true });
    const routed = routeService(model, "g", "duct", { x: 500, y: 3000 }, { x: 3500, y: 3000 }, { depthMm: 200 })!;
    const clearance = Math.min(...along(routed).map((p) => Math.hypot(p.x - 2000, p.y - 3000)));
    expect(clearance).toBeGreaterThanOrEqual(45 + 100);
  });

  it("finds a riser inside a wall that stands on both storeys, clear of the stair", () => {
    const model = twoStorey();
    const riser = riserPoint(model, ["g", "u"], "water", { x: 2000, y: 3000 })!;
    expect(riser).not.toBeNull();
    for (const levelId of ["g", "u"]) {
      const band = serviceSpace(model, levelId).wallAt(riser.point);
      expect(band?.wall.wallRole).toBe("internal");
    }
  });

  it("forgives a short stub to a device mid-chain, not a long crossing", () => {
    const model = twoStorey();
    const light = { x: 4800, y: 2500 };
    const chain = [{ x: 4600, y: 3500 }, { x: 4800, y: 3500 }, light, { x: 4800, y: 3500 }, { x: 7000, y: 3500 }];
    expect(inspectServiceRun(model, "g", "power", chain, { terminals: [light] })).toEqual([]);
    expect(inspectServiceRun(model, "g", "power", chain).map((f) => f.kind)).toContain("opening");
  });

  it("routes on a scene of plain facts the way it routes on the house", () => {
    // a duct hung beside another keeps clear of it: the neighbours are facts, passed in
    const model = twoStorey();
    const from = { x: 4600, y: 3500 }, hall = { x: 7000, y: 1500 };
    const scene = { space: serviceSpace(model, "g"), climate: houseClimate(model.settings), neighbours: cavityNeighboursIn(cavityRunsOf(model), cavityLevelsOf(model), "g", "power") };
    expect(scene).toEqual(sceneOf(model, "g", "power"));
    expect(routeServiceIn(scene, "power", from, hall)).toEqual(routeService(model, "g", "power", from, hall));
    expect(routeServiceThroughIn(scene, "power", [from, { x: 4800, y: 3500 }, hall])).toEqual(routeServiceThrough(model, "g", "power", [from, { x: 4800, y: 3500 }, hall]));
    // a neighbouring duct on the same storey is avoided, and it is a fact the caller can say: lay one along the path the first duct takes and the second goes round it
    const free = routeServiceIn(sceneOf(model, "g", "duct"), "duct", { x: 4400, y: 3300 }, { x: 5400, y: 1500 }, { depthMm: 150 })!;
    const leg = free.slice(1).map((q, k) => ({ a: free[k]!, b: q })).sort((l, m) => Math.hypot(m.b.x - m.a.x, m.b.y - m.a.y) - Math.hypot(l.b.x - l.a.x, l.b.y - l.a.y))[0]!;
    const duct = { id: "d", family: "duct" as const, levelId: "g", points: [leg.a, leg.b], halfWidthMm: 100 };
    const crowded = { ...sceneOf(model, "g", "duct"), neighbours: cavityNeighboursIn([duct], cavityLevelsOf(model), "g", "duct") };
    expect(crowded.neighbours.map((r) => r.id)).toEqual(["d"]);
    const round = routeServiceIn(crowded, "duct", { x: 4400, y: 3300 }, { x: 5400, y: 1500 }, { depthMm: 150 });
    expect(round).not.toBeNull();
    expect(round).not.toEqual(free);
    expect(routeServiceIn(crowded, "duct", { x: 4400, y: 3300 }, { x: 5400, y: 1500 }, { depthMm: 150, ignoreIds: ["d"] })).toEqual(free);
  });

  it("finds the riser on facts the way it finds it on the house", () => {
    const model = twoStorey();
    const levels = levelsBetween(model, "g", "u");
    const near = { x: 300, y: 3000 };
    const openings = new Map<string, [number, number][]>();
    for (const el of Object.values(model.elements)) if ("wallId" in el && "offsetMm" in el && "widthMm" in el) {
      const o = el as unknown as { wallId: string; offsetMm: number; widthMm: number };
      openings.set(o.wallId, [...(openings.get(o.wallId) ?? []), [o.offsetMm - 150, o.offsetMm + o.widthMm + 150]]);
    }
    expect(riserPointIn(levels.map((id) => serviceSpace(model, id)), houseClimate(model.settings), openings, "power", near)).toEqual(riserPoint(model, levels, "power", near));
  });
});
