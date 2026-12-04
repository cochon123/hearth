/**
 * The plumbing as products of the building (the pipes, the stacks, the ports of the fixtures) and as a layer of the plan with a role.
 */
import { describe, expect, it } from "vitest";
import { compile, planBody, planDrawing, type Prim } from "./index";
import { realHouses } from "../scripts/real-houses";

const house = (label: string) => compile(realHouses().find((h) => h.label === label)!.doc);
const withPlumbing = ["bench:b02-family", "sample:default", "bench:b11-farmhouse", "sample:services"].map((l) => [l, house(l)] as const).filter(([, b]) => b.pipes.length > 0);
const roles = (prims: readonly Prim[], prefix: string) => prims.filter((p) => p.role.startsWith(prefix));

describe("pipes, stacks and ports are products of the building", () => {
  it("a house with plumbing has pipes with ends that have places, a system, a size and a storey of the building", () => {
    expect(withPlumbing.length).toBeGreaterThan(0);
    for (const [label, b] of withPlumbing) {
      const storeys = new Set(b.storeys.map((s) => s.id));
      for (const p of b.pipes) {
        expect(storeys.has(p.storey), `${label} ${p.id}`).toBe(true);
        expect(p.path.length).toBeGreaterThanOrEqual(2);
        expect(p.diameter).toBeGreaterThan(0);
        expect(p.length).toBeGreaterThan(0);
        for (const end of [p.from, p.to]) expect(Number.isFinite(end.at.x) && Number.isFinite(end.at.y)).toBe(true);
        // the path starts and ends at the places of its ends
        expect(p.path[0]).toEqual(expect.objectContaining({ x: Math.round(p.from.at.x), y: Math.round(p.from.at.y) }));
        expect(p.path.at(-1)).toEqual(expect.objectContaining({ x: Math.round(p.to.at.x), y: Math.round(p.to.at.y) }));
      }
      for (const s of b.stacks) {
        expect(s.storeys.length).toBeGreaterThan(0);
        for (const id of s.storeys) expect(storeys.has(id)).toBe(true);
      }
    }
  });

  it("a fixture has its catalogue's ports, turned with it: a place in the plan for each, near the fixture", () => {
    const [, b] = withPlumbing[0]!;
    expect(b.fixtures.length).toBeGreaterThan(0);
    for (const f of b.fixtures) {
      expect(f.ports.length).toBeGreaterThan(0);
      for (const p of f.ports) {
        expect(p.name.length).toBeGreaterThan(0);
        expect(Math.hypot(p.at.x - f.at.x, p.at.y - f.at.y)).toBeLessThan(Math.max(f.width, f.depth) * 2);
      }
    }
  });

  it("a pipe that ends at a port ends at the port's place", () => {
    for (const [, b] of withPlumbing) {
      for (const p of b.pipes) {
        for (const end of [p.from, p.to]) {
          if (end.kind !== "port") continue;
          const f = b.fixtures.find((x) => x.fixture === end.fixture);
          const port = f?.ports.find((x) => x.name === end.port);
          if (port) expect(end.at).toEqual(port.at);
        }
      }
    }
  });

  it("a building with no plumbing has none", () => {
    const b = house("bench:b12-tiny");
    expect(b.pipes).toEqual([]);
    expect(b.stacks).toEqual([]);
  });
});

describe("the plumbing layer of a plan has a role", () => {
  const [label, b] = withPlumbing.find(([, x]) => x.pipes.some((p) => p.system === "drain") && x.stacks.length > 0) ?? withPlumbing[0]!;
  const storey = b.pipes.find((p) => p.system === "drain")?.storey ?? b.pipes[0]!.storey;
  const draw = (plumbing?: "active" | "ghost" | "off") => planDrawing(b, storey, { ratio: 50, ...(plumbing ? { trades: { plumbing } } : {}) });

  it(`${label}: active draws every pipe of the storey in the colour of its system, at its size, the flow of a drain, the joints, and the stacks tagged`, () => {
    const d = draw("active");
    const here = b.pipes.filter((p) => p.storey === storey);
    expect(roles(d.prims, "pipe-").filter((p) => p.t === "line").length).toBe(here.length);
    const ink = { drain: "#c4923a", vent: "#8a8680", "supply-hot": "#c45c48", "supply-cold": "#5b8fb8" } as Record<string, string>;
    for (const p of here) {
      const line = d.prims.find((x) => x.t === "line" && x.source === `runs/${p.pipe}` && x.role.startsWith("pipe-")) as Extract<Prim, { t: "line" }>;
      expect(line.stroke).toBe(ink[p.system] ?? "#8a8680");
      expect(line.weight).toBeGreaterThanOrEqual(0.3);
      expect(line.weight).toBeLessThanOrEqual(1.3);
      expect(line.pts.length).toBe(p.path.length);
      if (p.system === "vent") expect(line.dash).toBeDefined();
    }
    if (here.some((p) => p.system === "drain" && p.length > 1800)) expect(roles(d.prims, "flow-arrow").length).toBeGreaterThan(0);
    expect(roles(d.prims, "pipe-node").length).toBe(here.reduce((n, p) => n + p.path.length, 0));
    const stacks = b.stacks.filter((s) => s.storeys.includes(storey));
    expect(d.prims.filter((p) => p.role === "stack-tag")).toHaveLength(stacks.length);
    expect(d.prims.filter((p) => p.role === "stack" && p.t === "area")).toHaveLength(stacks.length);
  });

  it("ghost draws the same pipes and stacks faint, without the flow, the joints or the tags; off draws none", () => {
    const ghost = draw("ghost");
    const active = draw("active");
    expect(roles(ghost.prims, "pipe-").filter((p) => p.t === "line")).toHaveLength(roles(active.prims, "pipe-").filter((p) => p.t === "line").length);
    for (const p of [...roles(ghost.prims, "pipe-"), ...roles(ghost.prims, "stack")]) expect(p.opacity).toBe(0.4);
    for (const r of ["flow-arrow", "pipe-node", "stack-tag"]) expect(roles(ghost.prims, r)).toHaveLength(0);
    expect(planBody(ghost).join("")).toContain('opacity="0.4"');
    expect(draw("off").prims.some((p) => /^(pipe|stack|flow)/.test(p.role))).toBe(false);
    expect(draw().prims.some((p) => /^(pipe|stack|flow)/.test(p.role))).toBe(false);
  });

  it("the pipes are over the walls and under the writing", () => {
    const d = draw("active");
    const pipe = d.prims.findIndex((p) => p.role.startsWith("pipe-"));
    const wall = d.prims.findIndex((p) => p.role.startsWith("cut"));
    const text = d.prims.findIndex((p) => p.t === "text" && p.role === "room-name");
    expect(wall).toBeLessThan(pipe);
    if (text >= 0) expect(pipe).toBeLessThan(text);
  });
});
