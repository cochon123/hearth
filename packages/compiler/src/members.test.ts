/**
 * Posts and beams as products: their solids, the bearing of a beam measured against what it rests on, and the derived bearing role of walls.
 */
import { describe, expect, it } from "vitest";
import { commit } from "@hearth/model";
import { compile, compileFull, compileIncremental, cutStorey, planDrawing } from "./index";
import { dirtyKeys } from "./invalidate";
import { loadHouse } from "./houses";
import { structureHouse, walk } from "./testing";

describe("posts and beams", () => {
  const h = structureHouse();
  const b = compile(h.head);

  it("a post is its square section from the floor of its storey to its head, and stands up to the beam it carries; a beam hangs from the top of its storey", () => {
    expect(b.posts).toHaveLength(1);
    const p = b.posts[0]!;
    expect(p.id).toBe("post/p_living");
    expect(p.key).toBe("post/p_living");
    expect(p.source).toEqual(["posts/p_living"]);
    // 140 mm square about (3 000, 3 500), from the floor to the top of the storey (2.7 m); it stands to the underside of the 300 mm beam over it: 2.4 m
    expect(p.ring.map((q) => `${q.x},${q.y}`).sort()).toEqual(["29300,34300", "29300,35700", "30700,34300", "30700,35700"]);
    expect([p.z0, p.z1, p.head]).toEqual([0, 27000, 24000]);
    expect(b.beams.map((m) => m.id)).toEqual(["beam/b_cross", "beam/b_living"]);
    const m = b.beams.find((x) => x.beam === "b_living")!;
    expect([m.z0, m.z1]).toEqual([27000 - 3000, 27000]);
    expect(m.length).toBe(60000);
    // the supports, in the order the model keeps them (sorted by kind and id)
    expect(m.source).toEqual(["beams/b_living", "posts/p_living", "walls/g_ext_3", "walls/g_mid"]);
  });

  it("the bearing of a beam is measured against what it rests on: the length of the beam that lies in each support", () => {
    const m = b.beams.find((x) => x.beam === "b_living")!;
    // west end on the 200 mm outside wall whose centreline it ends on: 100 mm; east end on the 100 mm partition: 50 mm; over the post (140 mm) in the middle
    expect(m.bearing).toEqual({ a: 1000, b: 500 });
    const by = (k: string) => m.seats.filter((s) => s.support === k);
    expect(by("wall:g_ext_3").map((s) => [s.end, s.from, s.to, s.length])).toEqual([["a", 0, 1000, 1000]]);
    expect(by("wall:g_mid").map((s) => [s.end, s.from, s.to, s.length])).toEqual([["b", 59500, 60000, 500]]);
    expect(by("post:p_living").map((s) => [s.end, s.from, s.to, s.length])).toEqual([["along", 29300, 30700, 1400]]);
    // a beam on a beam: the cross beam ends in the first one's section (89 mm wide: 44.5 mm of bearing) and on a wall at its other end; the face they share is the lesser depth
    const c = b.beams.find((x) => x.beam === "b_cross")!;
    expect(c.seats.find((s) => s.support === "beam:b_living")).toMatchObject({ end: "a", from: 0, length: 445, depth: 3000 });
    expect(c.bearing.b).toBeGreaterThan(0);
  });

  it("the bearing is measured, not typed: a wider wall under the beam is a longer bearing", () => {
    const r = commit(h, { id: "wide", at: "2026-11-12T10:00:00.000Z", author: { person: "t" }, ops: [{ op: "wallType.set", id: "wt_int", thickness: 2000 }] } as never);
    expect(r.ok, JSON.stringify(!r.ok && r.reasons)).toBe(true);
    if (!r.ok) return;
    const m = compile(r.history.head).beams.find((x) => x.beam === "b_living")!;
    expect(m.bearing.b).toBe(1000);
  });

  it("the bearing walls are the outside, the walls a beam rests on, and the walls under a load; a partition of the upper floor puts nothing on the wall under it", () => {
    for (const id of ["g_ext_0", "g_ext_3", "g_mid", "t02.wall.3"]) expect(b.bearing).toContain(id);
    // The beam loads the continuous g_mid run across its T split (t02.wall.3); the hall and upper partitions carry nothing.
    for (const id of ["g_hall", "u_mid", "u_hall"]) expect(b.bearing, id).not.toContain(id);
    // the plain slice house: no beam, and nothing of the upper floor stands on the dividing wall; but the floor over the 9 m by 7 m ground floor reaches 8.8 m without it, so the span rule
    // (packages/model/src/span.ts) makes it bearing; the hall wall and the upper partitions still carry nothing
    const plain = compile(loadHouse("slice").head).bearing;
    expect(plain).toContain("g_mid");
    for (const id of ["g_hall", "u_mid", "u_hall"]) expect(plain, id).not.toContain(id);
    for (const id of ["g_ext_0", "g_ext_1", "g_ext_2", "g_ext_3", "u_ext_0", "u_ext_3"]) expect(plain, id).toContain(id);
  });

  it("the plan draws the post's section cut with its cross, the beams overhead dashed with their axis, and greys the walls that do not bear, from the building", () => {
    const d = planDrawing(b, "s_ground");
    // on both floors the partitions that carry nothing are grey, and the walls that bear (the outside, the one with a beam on it) are black
    expect(planDrawing(b, "s_upper").prims.some((p) => p.role === "cut-partition")).toBe(true);
    expect(d.prims.some((p) => p.role === "cut-partition")).toBe(true);
    expect(d.prims.filter((p) => p.role === "post-mark")).toHaveLength(2);
    expect(d.prims.filter((p) => p.role === "beam-above")).toHaveLength(2);
    expect(d.prims.filter((p) => p.role === "beam-axis")).toHaveLength(2);
    expect(d.prims.filter((p) => p.role === "beam-above" && p.dash)).toHaveLength(2);
    expect(d.prims.some((p) => p.role === "cut-bearing")).toBe(true);
    // a plane through the beams cuts them (they are 2.4 to 2.7 m up); a plane over them sees them
    expect(cutStorey(b, "s_ground", 26000).beams.every((x) => x.side === "cut")).toBe(true);
    expect(cutStorey(b, "s_ground", 12000).beams.every((x) => x.side === "above")).toBe(true);
    // the post is cut by every plane under its head, on the storey above too if it reaches it
    expect(cutStorey(b, "s_ground", 12000).posts).toHaveLength(1);
    // drawn the same without the walls told apart
    expect(planDrawing(b, "s_ground", { bearing: false }).prims.some((p) => p.role === "cut-partition")).toBe(false);
  });
});

describe("posts and beams in the incremental compile", () => {
  it("every post and beam that an edit changes is announced by the model's map, and the incremental building is the whole one, on random edits of houses that have them", () => {
    let members = 0;
    let steps = 0;
    for (const seed of [31, 32, 33, 34, 35]) {
      const start = structureHouse();
      let prev = compileFull(start.head);
      for (const step of walk(start, seed, 120)) {
        const next = compileIncremental(prev, step.history.head, step.patch);
        const whole = compileFull(step.history.head);
        expect(JSON.stringify(next.building), `seed ${seed} step ${steps}`).toBe(JSON.stringify(whole.building));
        const dirty = dirtyKeys(step.history.head, prev.doc, step.patch);
        const missed = [...next.changed].filter((k) => /^(post|beam)\//.test(k) && !dirty.has(k));
        expect(missed, `seed ${seed} step ${steps}: changed but not announced`).toEqual([]);
        members += [...next.changed].filter((k) => /^(post|beam)\//.test(k)).length;
        prev = next;
        steps++;
      }
    }
    expect(steps).toBeGreaterThan(150);
    expect(members).toBeGreaterThan(30);
  }, 900_000);
});
