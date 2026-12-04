import { describe, expect, it } from "vitest";
import { compile } from "@hearth/compiler";
import { loadHouse } from "@hearth/compiler/testing";
import { buildScene, describeScene } from "./index";
import { drainageOf, DRAINAGE } from "./drainage";

const TENTHS_PER_M = 1e4;

describe("what a pitched roof is finished with at its edges", () => {
  const b = compile(loadHouse("slice").head);
  const roof = b.roofs.find((r) => r.planes.some((p) => p.kind === "slope"))!;
  const ground = Math.min(...b.storeys.map((s) => s.floor));

  it("has a fascia along its edges, a gutter on its eaves and a downpipe at the end of runs of them", () => {
    const d = drainageOf(roof, ground)!;
    expect(d.fascia.triangles).toBeGreaterThan(0);
    expect(d.gutter.triangles).toBeGreaterThan(0);
    expect(d.pipes.triangles).toBeGreaterThan(0);
  });

  it("brings the pipes down to just above the ground and no lower", () => {
    const d = drainageOf(roof, ground)!;
    const ys = d.pipes.positions.filter((_, i) => i % 3 === 1);
    expect(Math.min(...ys)).toBeCloseTo((ground + DRAINAGE.pipeAboveGroundMm * 10) / TENTHS_PER_M, 4);
    expect(Math.max(...ys)).toBeLessThan(roof.eave / TENTHS_PER_M);
  });

  it("is in the scene as edge parts of the roof (kind roof-edge), hidden and shown with it, and moves with the ground it is given", () => {
    const parts = describeScene(buildScene(b)).filter((m) => m.id.startsWith(`${roof.id}/`));
    expect(parts.map((m) => m.id).sort()).toEqual([`${roof.id}/fascia`, `${roof.id}/gutter`, `${roof.id}/pipes`].sort());
    for (const m of parts) expect(m.data.kind).toBe("roof-edge");
    const lower = drainageOf(roof, ground - 10000)!;
    expect(Math.min(...lower.pipes.positions.filter((_, i) => i % 3 === 1))).toBeLessThan(Math.min(...drainageOf(roof, ground)!.pipes.positions.filter((_, i) => i % 3 === 1)));
  });

  it("has none for a flat roof", () => {
    const flat = { ...roof, planes: roof.planes.map((p) => ({ ...p, kind: "flat" as const })) };
    expect(drainageOf(flat, ground)).toBeNull();
  });
});
