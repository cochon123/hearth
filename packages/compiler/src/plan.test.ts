import { describe, expect, it } from "vitest";
import { compile, cutStorey, planBody, planDrawing, WEIGHTS, type Prim } from "./index";
import { area2 } from "./geom";
import { loadDoc } from "./houses";

const count = (prims: Prim[], role: string) => prims.filter((p) => p.role === role).length;

describe("a plain plan: fewer things written, none of them smaller", () => {
  const b = compile(loadDoc("slice"));
  const figures = (prims: Prim[]) => prims.filter((p) => p.role === "dim-figure");

  it("keeps the overall dimensions and the names of the rooms, and leaves out the strings between the corners and openings and every tag of a door and a window", () => {
    const full = planDrawing(b, "s_ground", {});
    const plain = planDrawing(b, "s_ground", { detail: "plain" });
    // the tags of the openings are in the full plan and not in the plain one
    expect(count(full.prims, "door-tag") + count(full.prims, "window-tag")).toBeGreaterThan(0);
    expect(count(plain.prims, "door-tag") + count(plain.prims, "window-tag")).toBe(0);
    // fewer strings of dimensions: the overall one of each side only
    expect(figures(plain.prims).length).toBeGreaterThan(0);
    expect(figures(plain.prims).length).toBeLessThan(figures(full.prims).length);
    expect(count(plain.prims, "dim-line")).toBeLessThan(count(full.prims, "dim-line"));
    expect(count(plain.prims, "dim-line")).toBeLessThanOrEqual(4);
    // the names of the rooms stay; the area and the size under a name do not (they are what crowds a small plan)
    expect(count(plain.prims, "room-name")).toBeGreaterThan(0);
    expect(count(plain.prims, "room-name")).toBeGreaterThanOrEqual(count(full.prims, "room-name"));
    expect(count(full.prims, "room-area")).toBeGreaterThan(0);
    expect(count(plain.prims, "room-area") + count(plain.prims, "room-size")).toBe(0);
    // what is written is not smaller: every figure and name that is left has the size it has in the full plan
    const sizes = (d: { prims: Prim[] }) => new Set(d.prims.filter((p) => p.t === "text").map((p) => (p as { size: number }).size));
    for (const size of sizes(plain)) expect(sizes(full).has(size)).toBe(true);
    // and the walls, the cut and the swings are the full plan's, to the primitive
    const body = (d: { prims: Prim[] }) => d.prims.filter((p) => p.layer === "cut").map((p) => JSON.stringify(p));
    expect(body(plain)).toEqual(body(full));
  });

  it("is the full plan where nothing is asked: the default writes everything", () => {
    expect(JSON.stringify(planDrawing(b, "s_ground", { detail: "full" }).prims)).toBe(JSON.stringify(planDrawing(b, "s_ground", {}).prims));
  });
});

describe("the plan painter: a true cut first, the drafting layer apart from it", () => {
  const b = compile(loadDoc("slice"));

  it("without the drafting layer nothing of a convention is drawn, and every pen is the same", () => {
    const d = planDrawing(b, "s_ground", { conventions: false });
    expect(d.prims.filter((p) => p.layer === "convention")).toHaveLength(0);
    expect(new Set(d.prims.map((p) => p.weight))).toEqual(new Set([WEIGHTS.thin]));
    // nothing over the plane is drawn: no dashes, no text
    expect(d.prims.filter((p) => p.dash || p.t === "text")).toHaveLength(0);
    // the cut is there: the solid the plane passes through, and what is under it (treads, here)
    expect(count(d.prims, "cut")).toBeGreaterThan(0);
    expect(count(d.prims, "tread")).toBeGreaterThan(0);
  });

  it("the drafting layer adds the swings, the glass, the break line and the dashes, and does not move what was cut", () => {
    const plain = planDrawing(b, "s_ground", { conventions: false });
    const drawn = planDrawing(b, "s_ground", { conventions: true, bearing: false });
    const cutOf = (prims: Prim[]) => prims.filter((p) => p.layer === "cut").map((p) => (p.t === "area" ? JSON.stringify([p.ring, p.holes]) : ""));
    expect(cutOf(drawn.prims)).toEqual(cutOf(plain.prims));
    // three doors on the ground floor, each with its leaf and its arc
    expect(count(drawn.prims, "door-swing")).toBe(3 * 2);
    // windows: four windows, each with two glass lines
    expect(count(drawn.prims, "window-glass")).toBe(3 * 2);
    expect(count(drawn.prims, "break")).toBe(1);
    expect(count(drawn.prims, "stair-arrow")).toBe(1);
    // the treads and landing over the plane are dashed
    expect(drawn.prims.filter((p) => p.role === "overhead" && p.dash).length).toBeGreaterThan(5);
    // the cut is the heaviest line
    const cut = drawn.prims.find((p) => p.role === "cut")!;
    expect(cut.weight).toBe(WEIGHTS.cut);
    for (const p of drawn.prims) expect(p.weight).toBeLessThanOrEqual(cut.weight);
  });

  it("the plane decides what a window is: a wall under a high sill, glass where it is cut", () => {
    const upper = planDrawing(b, "s_upper", { height: 12000 });
    // the bathroom window has its sill at 1.5 m: not cut at 1.2 m, so a dashed overhead window on the wall
    expect(count(upper.prims, "window-high")).toBe(2);
    expect(count(upper.prims, "window-glass")).toBe(3 * 2);
    // cut at 0.5 m every sill (0.9 m and more) is over the plane: all four windows are overhead, and the glass is not drawn
    const low = planDrawing(b, "s_upper", { height: 5000 });
    expect(count(low.prims, "window-high")).toBe(4 * 2);
    expect(count(low.prims, "window-glass")).toBe(0);
    // cut at 2.5 m (over every head): the doors and windows are walls again, and the treads over the plane are not
    expect(cutStorey(b, "s_ground", 25000).openings.every((o) => !o.cuts)).toBe(true);
  });

  it("the stair is cut like the rest: the treads under the plane are drawn, the ones over it dashed", () => {
    const low = planDrawing(b, "s_ground", { height: 5000 });
    const high = planDrawing(b, "s_ground", { height: 22000 });
    expect(count(low.prims, "tread")).toBeLessThan(count(high.prims, "tread"));
    expect(count(high.prims, "overhead")).toBeLessThan(count(low.prims, "overhead"));
  });

  it("the upper storey shows the stair going down through the hole in its floor", () => {
    const d = planDrawing(b, "s_upper");
    expect(d.prims.some((p) => p.role === "floor-stairwell")).toBe(true);
    expect(count(d.prims, "stair-arrow")).toBe(1);
    expect(d.prims.find((p) => p.role === "stair-word" && p.t === "text" && p.text === "DN")).toBeTruthy();
  });

  it("the body of the drawing is its elements without a page: a reader can turn the ink and leave primitives out", () => {
    const d = planDrawing(b, "s_ground");
    const body = planBody(d);
    expect(body.length).toBe(d.prims.length);
    expect(body.join("")).not.toContain("<svg");
    // the ink is the reader's: every colour passes through it
    const turned = planBody(d, { ink: (c) => (c === "#111111" ? "#eeeeee" : c) }).join("");
    expect(turned).toContain('stroke="#eeeeee"');
    expect(body.join("")).toContain('stroke="#111111"');
    // and a primitive can be left out
    const without = planBody(d, { keep: (p) => p.role !== "door-swing" });
    expect(without.length).toBe(d.prims.filter((p) => p.role !== "door-swing").length);
    expect(without.join("")).not.toContain('data-role="door-swing"');
  });

  it("the courtyard's walls are a ring of their own inside the house: the ring of rooms round it is one room with a hole", () => {
    const c = compile(loadDoc("courtyard"));
    const cut = cutStorey(c, "s_ground", 12000);
    // the house's outer walls and the courtyard's walls are separate masses of wall (the courtyard's windows and door cut its ring up; none is a hole of another)
    expect(cut.cut.length).toBeGreaterThanOrEqual(2);
    expect(cut.cut.every((r) => r.holes.length === 0)).toBe(true);
    const nameOf = (space: string) => cut.labels.find((l) => l.space === space)!.name;
    expect(cut.rooms.map((r) => nameOf(r.space)).sort()).toEqual(["Courtyard", "Living and kitchen"]);
    const living = cut.rooms.find((r) => nameOf(r.space) === "Living and kitchen")!;
    expect(living.holes).toHaveLength(1);
  });

  it("when told which walls bear, the ones that do not are drawn grey, and the cut is the same cut", () => {
    const outside = new Set(b.walls.filter((w) => w.wall.includes("_ext_") || w.wall.startsWith("t0")).map((w) => w.wall));
    const plain = planDrawing(b, "s_ground", { bearing: false });
    const told = planDrawing(b, "s_ground", { bearing: outside });
    expect(plain.prims.filter((p) => p.role === "cut-bearing" || p.role === "cut-partition")).toHaveLength(0);
    const parts = told.prims.filter((p) => p.t === "area" && (p.role === "cut-bearing" || p.role === "cut-partition")) as Extract<Prim, { t: "area" }>[];
    expect(parts.some((p) => p.role === "cut-partition" && p.fill === "#a8a8a8")).toBe(true);
    expect(parts.some((p) => p.role === "cut-bearing" && p.fill === "#262626")).toBe(true);
    // the same mass of wall: the area of the two classes is the area of the cut
    const cut = cutStorey(b, "s_ground", 12000, { bearing: outside });
    const sum = (rs: { outer: { x: number; y: number }[]; holes: { x: number; y: number }[][] }[]) => rs.reduce((n, r) => n + Math.abs(area2(r.outer)) / 2 - r.holes.reduce((m, h) => m + Math.abs(area2(h)) / 2, 0), 0);
    expect(Math.abs((sum(cut.classes!.bearing) + sum(cut.classes!.partition)) / sum(cut.cut) - 1)).toBeLessThan(1e-9);
    // without the drafting layer nothing is told apart
    expect(planDrawing(b, "s_ground", { bearing: outside, conventions: false }).prims.filter((p) => p.role === "cut-partition")).toHaveLength(0);
  });
});
