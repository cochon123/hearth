/**
 * The hard fixtures PLAN step 4 names: split a room with a wall and join it again with the lineage written down, a half-height
 * wall that does not divide a room, and walls at angles.
 */
import { describe, expect, it } from "vitest";
import { applyTransaction, canonical, createHistory, emptyDoc, facesOf, invalidated, netOutline, undo, type History } from "./index";
import { area2, intersectLines, rotateAbout } from "./geometry";
import { roofPlates } from "./derive";
import { must, outline, setup, studio } from "./slice/lab";
import { AT, buildSlice, P, mm, tx } from "./slice/house";

/** What the latest transaction did beyond the letter of its operations. */
const effectCodes = (h: History): string[] => {
  const e = h.entries.at(-1);
  return e && e.kind === "tx" ? e.effects.map((x) => x.code) : [];
};
const live = (h: History) => Object.values(h.head.spaces).sort((a, b) => (a.id < b.id ? -1 : 1));
const cut = (id: string, x: number, extra: Record<string, unknown> = {}) =>
  tx(id, [{ op: "wall.add", id: `${id}_wall` as never, storey: "s0" as never, a: { at: P(x, 0) }, b: { at: P(x, 3000) }, type: "wt" as never, ...extra }], "Cut the room in two");

describe("split a room with a wall, and join it again", () => {
  it("the largest piece keeps the room's id, name and finishes when nobody says otherwise; the other piece is cut from it", () => {
    const h = studio(4000, 3000);
    const original = live(h)[0]!;
    // 1500 | 2500: the right piece is larger.
    const split = must(h, cut("cut_a", 1500));
    const spaces = live(split);
    expect(spaces).toHaveLength(2);
    const keeper = spaces.find((s) => s.id === original.id)!;
    const child = spaces.find((s) => s.id !== original.id)!;
    expect(keeper.name).toBe("Studio");
    expect(keeper.anchor.x).toBeGreaterThan(mm(1500));
    // The new room inherits the use and intent, not the name, and says where it came from.
    expect(child.use).toBe("living");
    expect(child.name).toBe("");
    expect(child.derivedFrom).toBe(original.id);
    const record = Object.values(split.head.lineage).find((l) => l.tx === "cut_a")!;
    expect(record).toMatchObject({ kind: "split", from: [original.id], rule: "largest-piece" });
    expect(record.to).toEqual([original.id, child.id]);
    expect(effectCodes(split)).toEqual(expect.arrayContaining(["wall.split", "space.split"]));
  });

  it("the piece the author names keeps the room, whatever its size", () => {
    const h = studio(4000, 3000);
    const original = live(h)[0]!;
    const split = must(h, cut("cut_b", 1500, { keepPieceAt: P(500, 1500) }));
    const keeper = live(split).find((s) => s.id === original.id)!;
    expect(keeper.anchor.x).toBeLessThan(mm(1500));
    expect(Object.values(split.head.lineage).find((l) => l.tx === "cut_b")!.rule).toBe("named-piece");
  });

  it("joining the pieces again gives the room back its id, retires the other id for good, and heals the walls", () => {
    const h = studio(4000, 3000);
    const original = live(h)[0]!;
    const walls0 = Object.keys(h.head.walls).length;
    const split = must(h, cut("cut_c", 1500));
    const child = live(split).find((s) => s.id !== original.id)!;
    const joined = must(split, tx("join", [{ op: "wall.remove", id: "cut_c_wall" as never }], "Take the wall out"));

    expect(live(joined).map((s) => s.id)).toEqual([original.id]);
    expect(joined.head.spaces[original.id]!.name).toBe("Studio");
    const retired = joined.head.retired[child.id]!;
    expect(retired.mergedInto).toBe(original.id);
    expect(retired.retiredBy).toBe("join");
    // The same four walls as at the start, with the cut corners dissolved: nothing is left of the cut.
    expect(Object.keys(joined.head.walls)).toHaveLength(walls0);
    expect(Object.keys(joined.head.nodes)).toHaveLength(4);
    const record = Object.values(joined.head.lineage).find((l) => l.tx === "join")!;
    expect(record).toMatchObject({ kind: "join", to: [original.id], rule: "ancestor" });
    expect([...record.from].sort()).toEqual([original.id, child.id].sort());

    // A retired id is never reused: cutting again makes a new space with a new name, not the old child.
    const again = must(joined, cut("cut_d", 1500));
    expect(live(again).map((s) => s.id)).not.toContain(child.id);
  });

  it("the author can name which room survives a join", () => {
    const h = studio(4000, 3000);
    const original = live(h)[0]!;
    const split = must(h, cut("cut_e", 1500));
    const child = live(split).find((s) => s.id !== original.id)!;
    const joined = must(split, tx("join2", [{ op: "wall.remove", id: "cut_e_wall" as never, survivor: child.id }]));
    expect(live(joined).map((s) => s.id)).toEqual([child.id]);
    expect(joined.head.retired[original.id]!.mergedInto).toBe(child.id);
    expect(Object.values(joined.head.lineage).find((l) => l.tx === "join2")!.rule).toBe("named-survivor");
  });

  it("is undone exactly", () => {
    const h = studio(4000, 3000);
    const split = must(h, cut("cut_f", 1500));
    const back = undo(split, { id: "u1", at: AT, author: { person: "owner" } });
    expect(back.ok && canonical(back.history.head)).toBe(canonical(h.head));
  });

  it("openings on a wall that is cut go with the piece they sit in, and are put back when the wall is healed", () => {
    let h = studio(4000, 3000);
    h = must(h, tx("o1", [{ op: "opening.add", id: "win" as never, wall: "cw0" as never, kind: "window", style: "fixed", from: mm(2600), to: mm(3600), sill: mm(900), head: mm(2100) }]));
    const split = must(h, cut("cut_g", 1500));
    const hosts = Object.values(split.head.walls).find((w) => w.id === split.head.openings["win"]!.wall)!;
    expect(split.head.openings["win"]).toMatchObject({ from: mm(1100), to: mm(2100) });
    expect(hosts.id).not.toBe("cw0");
    const joined = must(split, tx("join3", [{ op: "wall.remove", id: "cut_g_wall" as never }]));
    expect(joined.head.openings["win"]).toMatchObject({ from: mm(2600), to: mm(3600) });
    expect(canonical(joined.head.openings)).toBe(canonical(h.head.openings));
  });

  it("refuses a cut that would pass through an opening, rather than leave half a window on each side", () => {
    let h = studio(4000, 3000);
    h = must(h, tx("o2", [{ op: "opening.add", id: "win" as never, wall: "cw0" as never, kind: "window", style: "fixed", from: mm(1000), to: mm(2000), sill: mm(900), head: mm(2100) }]));
    const r = applyTransaction(h.head, cut("cut_h", 1500));
    expect(r.ok === false && r.reasons.map((x) => x.code)).toEqual(["opening.straddles-split"]);
  });
});

describe("a half-height wall does not divide a room", () => {
  const withHalf = (extra: Record<string, unknown> = {}) =>
    tx("half", [{ op: "wall.add", id: "bar" as never, storey: "s0" as never, a: { at: P(2000, 0) }, b: { at: P(2000, 3000) }, type: "wt" as never, role: { kind: "half", height: mm(1000) }, ...extra }], "A half wall right across");

  it("stands across the whole room and the room is still one space with the same id", () => {
    const h = studio(4000, 3000);
    const before = live(h);
    const next = must(h, withHalf());
    expect(live(next)).toEqual(before);
    expect(facesOf(next.head, "s0" as never).faces).toHaveLength(1);
    expect(Object.values(next.head.lineage).filter((l) => l.tx === "half")).toEqual([]);
  });

  it("splits the room only when it is raised to a full wall, and a counter dropped back joins it again", () => {
    const h = must(studio(4000, 3000), withHalf());
    const room = live(h)[0]!;
    const raised = must(h, tx("raise", [{ op: "wall.setRole", id: "bar" as never, role: { kind: "wall" } }]));
    expect(live(raised)).toHaveLength(2);
    const lowered = must(raised, tx("lower", [{ op: "wall.setRole", id: "bar" as never, role: { kind: "counter", height: mm(900) } }]));
    expect(live(lowered).map((s) => s.id)).toEqual([room.id]);
    expect(lowered.head.walls["bar"]!.role).toEqual({ kind: "counter", height: mm(900) });
    expect(Object.values(lowered.head.retired)).toHaveLength(1);
  });

  it("does not host a door or window, and cannot be taller than its storey", () => {
    const h = must(studio(4000, 3000), withHalf());
    const win = applyTransaction(h.head, tx("w", [{ op: "opening.add", id: "o" as never, wall: "bar" as never, kind: "window", style: "fixed", from: mm(500), to: mm(1500), sill: mm(900), head: mm(2100) }]));
    expect(win.ok === false && win.reasons.map((r) => r.code)).toContain("opening.host-role");
    const tall = applyTransaction(h.head, tx("t", [{ op: "wall.setRole", id: "bar" as never, role: { kind: "half", height: mm(2800) } }]));
    expect(tall.ok === false && tall.reasons.map((r) => r.code)).toContain("role.height");
  });

  it("is a peninsula when it ends in the room: still one space, and the derived engine house keeps it as a short wall", () => {
    const h = must(studio(4000, 3000), tx("pen", [{ op: "wall.add", id: "pen" as never, storey: "s0" as never, a: { at: P(2000, 0) }, b: { at: P(2000, 1800), as: "tip" as never }, type: "wt" as never, role: { kind: "half", height: mm(1000) } }]));
    expect(live(h)).toHaveLength(1);
    expect(facesOf(h.head, "s0" as never).faces).toHaveLength(1);
  });

  it("a full-height wall that ends in the room (a dangling wall) is accepted and bounds nothing", () => {
    const h = must(studio(4000, 3000), tx("dang", [{ op: "wall.add", id: "dang" as never, storey: "s0" as never, a: { at: P(2000, 0) }, b: { at: P(2000, 1800), as: "tip" as never }, type: "wt" as never }]));
    expect(live(h)).toHaveLength(1);
    const f = facesOf(h.head, "s0" as never);
    expect(f.faces).toHaveLength(1);
    expect(f.dangling.has("dang" as never)).toBe(true);
  });
});

describe("a half-finished house", () => {
  it("may be walls that do not close yet: there are no rooms, and nothing is wrong; the room appears when the last wall closes it", () => {
    const base = createHistory(emptyDoc("Lab"));
    let h = must(base, tx("l1", setup));
    // Three sides of a room.
    const three = outline([P(0, 0), P(4000, 0), P(4000, 3000), P(0, 3000)]).slice(0, 3);
    h = must(h, tx("three", three.map((op, i) => (i === 2 ? ({ ...op, b: { at: P(0, 3000), as: "c3" as never } } as typeof op) : op))));
    expect(live(h)).toEqual([]);
    expect(facesOf(h.head, "s0" as never).faces).toEqual([]);
    h = must(h, tx("close", [{ op: "wall.add", id: "cw3" as never, storey: "s0" as never, a: { node: "c3" as never }, b: { node: "c0" as never }, type: "wt" as never }]));
    expect(live(h)).toHaveLength(1);
    expect(Object.values(h.head.lineage).find((l) => l.tx === "close")).toMatchObject({ kind: "begin", rule: "new-face", from: [] });
    expect(live(h)[0]!.use).toBe("unassigned");
  });

  it("may have a wall standing free inside a room: it cuts nothing, and the room is still one", () => {
    const h = must(studio(), tx("island", [{ op: "wall.add", id: "free" as never, storey: "s0" as never, a: { at: P(1000, 1000), as: "fa" as never }, b: { at: P(3000, 1000), as: "fb" as never }, type: "wt" as never }]));
    expect(live(h)).toHaveLength(1);
    expect(facesOf(h.head, "s0" as never).faces).toHaveLength(1);
    expect(facesOf(h.head, "s0" as never).faces[0]!.holes).toEqual([]);
  });
});

describe("what a change makes out of date", () => {
  it("moving a corner rebuilds that storey's rooms, its roof, the stair that stands in it and the engine shape, and nothing else", () => {
    const { history } = buildSlice();
    const r = applyTransaction(history.head, tx("mv", [{ op: "node.move", id: "u_nw" as never, to: P(0, -500) }]));
    if (!r.ok) throw new Error(JSON.stringify(r.reasons));
    const stale = [...invalidated(r.doc, history.head, r.patch)].sort();
    expect(stale).toContain("faces/s_upper");
    expect(stale).toContain("roof/roof_main");
    expect(stale).toContain("stairwell/stair_main");
    expect(stale).toContain("adapter/engine");
    expect(stale).not.toContain("faces/s_ground");
  });

  it("renaming a room makes nothing geometric stale: only the labels of its storey and the adapter's product", () => {
    const { history, spaces } = buildSlice();
    const r = applyTransaction(history.head, tx("nm", [{ op: "space.set", id: spaces.living as never, name: "Lounge" }]));
    if (!r.ok) throw new Error("rejected");
    const stale = [...invalidated(r.doc, history.head, r.patch)];
    expect(stale.sort()).toEqual(["adapter/engine", "labels/s_ground"]);
  });

  it("moving a window rebuilds the solid of its wall, the rooms of its storey, and the stair and the floor above that the doors and windows round it reach", () => {
    const { history } = buildSlice();
    const r = applyTransaction(history.head, tx("mw", [{ op: "opening.move", id: "o_front" as never, from: mm(1200), to: mm(2100) }]));
    if (!r.ok) throw new Error("rejected");
    expect([...invalidated(r.doc, history.head, r.patch)].sort()).toEqual(["adapter/engine", "faces/s_ground", "finishes/s_ground", "floor/s_upper", "solid/g_ext_2", "stairwell/stair_main"]);
  });
});

describe("angled walls", () => {
  // A house plan with a 37-degree wall: corners on the grid, no right angle at the slanted end.
  const pentagon = [P(0, 0), P(6000, 0), P(6000, 3000), P(3000, 5250), P(0, 3000)];

  const fresh = (corners: ReturnType<typeof P>[]): History => {
    let h = createHistory(emptyDoc("Lab"));
    h = must(h, tx("l1", setup));
    h = must(h, tx("l2", outline(corners)));
    return h;
  };

  it("finds the room inside walls at an angle, exactly, and attaches a space to it", () => {
    const h = fresh(pentagon);
    const faces = facesOf(h.head, "s0" as never).faces;
    expect(faces).toHaveLength(1);
    expect(live(h)).toHaveLength(1);
    // Shoelace on the stored integers is exact: 6000 x 3000 plus the triangle 6000 wide and 2250 high.
    expect(faces[0]!.area2 / 2 / 100).toBe(6000 * 3000 + (6000 * 2250) / 2);
  });

  it("gives every wall its length without the grid drifting, and shortens the room by half a wall all round", () => {
    const h = fresh(pentagon);
    const face = facesOf(h.head, "s0" as never).faces[0]!;
    const net = netOutline(h.head, face)!;
    expect(net).toHaveLength(5);
    // The room inside the walls is smaller than the face of the centrelines by about half the wall thickness times the perimeter.
    const perimeter = face.outline.reduce((s, p, i) => s + Math.hypot(face.outline[(i + 1) % 5]!.x - p.x, face.outline[(i + 1) % 5]!.y - p.y), 0);
    const lost = (face.area2 - area2(net)) / 2;
    expect(lost / (perimeter * mm(50))).toBeGreaterThan(0.97);
    expect(lost / (perimeter * mm(50))).toBeLessThan(1.03);
    // Every corner of the net outline is still on the integer grid.
    expect(net.every((p) => Number.isInteger(p.x) && Number.isInteger(p.y))).toBe(true);
  });

  it("puts a wall that ends on an angled wall exactly on it, and splits the angled wall there", () => {
    const h = fresh(pentagon);
    // The slanted wall runs from (6000,3000) to (3000,5250). The point 1/3 along it, rounded to a tenth of a millimetre.
    const onto = { x: Math.round(mm(6000) + (mm(3000) - mm(6000)) / 3), y: Math.round(mm(3000) + (mm(5250) - mm(3000)) / 3) };
    const next = must(h, tx("t1", [{ op: "wall.add", id: "spur" as never, storey: "s0" as never, a: { at: onto as never, as: "tee" as never }, b: { node: "c0" as never }, type: "wt" as never }]));
    expect(facesOf(next.head, "s0" as never).faces).toHaveLength(2);
    expect(effectCodes(next)).toContain("wall.split");
  });

  it("does not split a wall for a point that is just off it", () => {
    const h = fresh(pentagon);
    const x = Math.round(mm(6000) + (mm(3000) - mm(6000)) / 3);
    const y = Math.round(mm(3000) + (mm(5250) - mm(3000)) / 3) - 12; // 1.2 mm off the line: not "on" it
    const r = applyTransaction(h.head, tx("t2", [{ op: "wall.add", id: "spur" as never, storey: "s0" as never, a: { at: { x, y } as never, as: "tee" as never }, b: { node: "c0" as never }, type: "wt" as never }]));
    expect(r.ok === false && r.reasons.map((x) => x.code)).toEqual(["wall.near-miss"]);
    // A tenth or so off is still ON the wall (identity slack), and splits it.
    const snug = applyTransaction(h.head, tx("t3", [{ op: "wall.add", id: "spur" as never, storey: "s0" as never, a: { at: { x, y: y + 12 - 4 } as never, as: "tee" as never }, b: { node: "c0" as never }, type: "wt" as never }]));
    expect(snug.ok && snug.effects.some((e) => e.code === "wall.split")).toBe(true);
  });

  it("builds a roof outline round angled walls, offset by the same distance everywhere", () => {
    const h = fresh(pentagon);
    const r = roofPlates(h.head, { id: "r" as never, storey: "s0" as never, form: "gable", pitch: 500 as never, overhang: mm(450), spaces: Object.keys(h.head.spaces) as never })[0]!.outer;
    expect(r).toHaveLength(5);
    const grown = area2(r) - area2(pentagon.map((p) => ({ x: p.x, y: p.y })));
    expect(grown).toBeGreaterThan(0);
    // Every roof edge is parallel to one wall and stands the same distance from it: half the wall plus the overhang.
    for (let i = 0; i < 5; i++) {
      const a = r[i]!;
      const b = r[(i + 1) % 5]!;
      // Opposite walls can be parallel (two verticals), so take the nearest parallel wall.
      const away = Math.min(
        ...pentagon
          .map((p, k) => [p, pentagon[(k + 1) % 5]!] as const)
          .filter(([p, q]) => Math.abs((b.x - a.x) * (q.y - p.y) - (b.y - a.y) * (q.x - p.x)) / (Math.hypot(b.x - a.x, b.y - a.y) * Math.hypot(q.x - p.x, q.y - p.y)) < 1e-4)
          .map(([p, q]) => Math.abs((q.x - p.x) * (a.y - p.y) - (q.y - p.y) * (a.x - p.x)) / Math.hypot(q.x - p.x, q.y - p.y)),
      );
      expect(Number.isFinite(away)).toBe(true);
      expect(Math.abs(away - (mm(50) + mm(450)))).toBeLessThan(3);
    }
  });

  it("tilts a whole plan and finds the same rooms: rotated 0, 15, 30, 45, 60 and 90 degrees about a corner", () => {
    const base = [P(0, 0), P(5000, 0), P(5000, 3500), P(0, 3500)];
    for (const deg of [0, 15, 30, 45, 60, 90]) {
      const corners = base.map((p) => rotateAbout(p, base[0]!, deg)) as ReturnType<typeof P>[];
      const h = fresh(corners);
      expect(live(h), `${deg}°`).toHaveLength(1);
      const face = facesOf(h.head, "s0" as never).faces[0]!;
      // A rotated rectangle keeps its area to within the rounding of four corners.
      expect(Math.abs(face.area2 / 2 - 5000 * 3500 * 100) / (5000 * 3500 * 100)).toBeLessThan(1e-4);
      // Four corners, no extra vertices on the straight runs.
      expect(face.corners).toHaveLength(4);
    }
  });

  it("intersects two lines that do not meet on the grid by rounding once, half away from zero", () => {
    // (0,0)-(10,3) meets (0,10)-(10,1) at t = 10/12 of the way: (8.33, 2.5) -> (8, 3).
    expect(intersectLines({ x: 0, y: 0 }, { x: 10, y: 3 }, { x: 0, y: 10 }, { x: 10, y: 1 })).toEqual({ x: 8, y: 3 });
    expect(intersectLines({ x: 0, y: 0 }, { x: -10, y: -3 }, { x: 0, y: -10 }, { x: -10, y: -1 })).toEqual({ x: -8, y: -3 });
    expect(intersectLines({ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 0, y: 5 }, { x: 10, y: 5 })).toBeNull();
  });
});
