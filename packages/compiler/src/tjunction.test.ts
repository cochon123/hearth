/**
 * Walls in one line with another wall standing against them (a T). Three houses: a full wall as the stem (a room on each side of it and one beyond the through wall), a wall that
 * ends free in the room beyond (the room goes round it), and a half wall (it bounds nothing). In each the rooms are the model's own clear outlines, to the tenth; the corner a
 * stem makes is a corner of the room's ring; no room's outline has a slanted edge, and none of its corners, nor the middle of any of its edges, lies inside a wall; and the floor is
 * its parts, with no overlap and no gap.
 */
import { describe, expect, it } from "vitest";
import { commit, createHistory, emptyDoc, facesOf, netHoles, netOutline, spaceOfFace, type Doc } from "@hearth/model";
import { compile } from "./index";
import { clean, locate, startAtLeast } from "./geom";
import { partitionError } from "./partition";

const AT = "2026-11-12T09:00:00.000Z";
const mm = (n: number) => Math.round(n * 10);
const at = (x: number, y: number) => ({ x: mm(x), y: mm(y) });

type Stem = "wall" | "free" | "half";

/** 8 m by 5 m, an interior wall along y = 2.5 m, and a stem from its middle (4 m) south to the outer wall, or a free wall running east from the middle. */
function house(kind: Stem): Doc {
  let h = createHistory(emptyDoc("t"));
  const run = (id: string, ops: unknown[]) => {
    const r = commit(h, { id, at: AT, author: { person: "t" }, ops } as never);
    if (!r.ok) throw new Error(`${id}: ${JSON.stringify(r.reasons.slice(0, 3))}`);
    h = r.history;
  };
  run("s", [
    { op: "datum.add", id: "d0", name: "F", elevation: mm(0) },
    { op: "datum.add", id: "d1", name: "T", elevation: mm(2700) },
    { op: "storey.add", id: "s0", name: "G", floor: "d0", top: "d1" },
    { op: "wallType.add", id: "wx", name: "X", thickness: mm(200) },
    { op: "wallType.add", id: "wi", name: "I", thickness: mm(100) },
  ]);
  const c = [at(0, 0), at(8000, 0), at(8000, 5000), at(0, 5000)];
  run("ring", c.map((p, i) => ({ op: "wall.add", id: `x${i}`, storey: "s0", a: i === 0 ? { at: p, as: "p0" } : { node: `p${i}` }, b: i === 3 ? { node: "p0" } : { at: c[i + 1], as: `p${i + 1}` }, type: "wx" })));
  // The through wall is two walls, one each side of the stem (a wall is split where another ends on it). The free wall is made last, so that nothing else makes it a boundary.
  run("through", [
    { op: "wall.add", id: "a", storey: "s0", a: { at: at(0, 2500), as: "w" }, b: { at: at(4000, 2500), as: "m" }, type: "wi" },
    { op: "wall.add", id: "b", storey: "s0", a: { node: "m" }, b: { at: at(kind === "free" ? 7000 : 8000, 2500), as: "e" }, type: "wi" },
  ]);
  run("stem", [{ op: "wall.add", id: "stem", storey: "s0", a: { node: "m" }, b: { at: at(4000, 5000), as: "s" }, type: "wi", ...(kind === "half" ? { role: { kind: "half", height: mm(1000) } } : {}) }]);
  return h.head;
}

const shape = (r: readonly { x: number; y: number }[]) => JSON.stringify(startAtLeast(clean(r)));

function checkRooms(doc: Doc, label: string) {
  const b = compile(doc);
  expect(b.diagnostics.filter((d) => d.code === "join.squared"), label).toEqual([]);
  for (const f of facesOf(doc, "s0" as never).faces) {
    const found = spaceOfFace(doc, f);
    const net = netOutline(doc, f);
    if (!found || !net) continue;
    const room = b.rooms.find((r) => r.space === found.space.id)!;
    // the model's own clear outline, to the tenth
    expect(shape(room.ring), `${label}: ${found.space.id}`).toBe(shape(net));
    expect(room.holes.map(shape).sort()).toEqual((netHoles(doc, f) ?? []).map(shape).sort());
    // every edge is square to the grid (the plan has no slanted wall)
    for (let i = 0; i < room.ring.length; i++) {
      const p = room.ring[i]!;
      const q = room.ring[(i + 1) % room.ring.length]!;
      expect(p.x === q.x || p.y === q.y, `${label}: ${found.space.id} edge ${JSON.stringify(p)} ${JSON.stringify(q)}`).toBe(true);
    }
  }
  const err = partitionError(doc).get("s0")!;
  expect(err.error, label).toBeLessThan(1e-9);
  expect(err.strayHoles, label).toBe(0);
  return b;
}

/** A point is in a wall when it is strictly inside the wall's outline or a corner's. */
const insideAWall = (b: ReturnType<typeof compile>, p: { x: number; y: number }, skip: ReadonlySet<string> = new Set()): string | null => {
  for (const w of b.walls) if (!skip.has(w.wall) && locate(p, w.footprint) === "inside") return w.wall;
  for (const c of b.joins) if (locate(p, c.ring) === "inside") return c.id;
  return null;
};

describe("a wall standing against two walls in one line", () => {
  it("a full wall: the rooms on each side take the stem's faces as corners, the room beyond the through wall has straight edges and no corner in a wall", () => {
    const doc = house("wall");
    const b = checkRooms(doc, "T");
    const rooms = b.rooms.filter((r) => r.storey === "s0");
    expect(rooms).toHaveLength(3);
    const corner = (x: number, y: number) => rooms.filter((r) => r.ring.some((p) => p.x === mm(x) && p.y === mm(y)));
    // the stem's two faces meet the through wall's south face at (3 950, 2 550) and (4 050, 2 550): a corner of the room on that side
    expect(corner(3950, 2550)).toHaveLength(1);
    expect(corner(4050, 2550)).toHaveLength(1);
    expect(corner(3950, 2550)[0]!.id).not.toBe(corner(4050, 2550)[0]!.id);
    // the room north of the through wall: the plain rectangle inside its walls, four corners
    const north = rooms.find((r) => r.ring.every((p) => p.y <= mm(2450)))!;
    expect(north.ring).toHaveLength(4);
    // no corner of any room, nor the middle of any of its edges, lies in a wall
    for (const r of rooms)
      for (let i = 0; i < r.ring.length; i++) {
        const p = r.ring[i]!;
        const q = r.ring[(i + 1) % r.ring.length]!;
        expect(insideAWall(b, p), `corner ${JSON.stringify(p)} of ${r.id}`).toBeNull();
        expect(insideAWall(b, { x: Math.round((p.x + q.x) / 2), y: Math.round((p.y + q.y) / 2) }), `edge of ${r.id}`).toBeNull();
      }
  });

  it("a wall that ends free in the room beyond: the room goes round it, its corner is where the faces meet, and the free wall butts against that corner", () => {
    const doc = house("free");
    const b = checkRooms(doc, "free");
    const rooms = b.rooms.filter((r) => r.storey === "s0");
    // the room round the free wall: north of the through wall, and east of the stem: its corner is (4 050, 2 450), as the model's own outline has it
    const round = rooms.find((r) => r.ring.some((p) => p.x === mm(4050) && p.y === mm(2450)))!;
    expect(round).toBeTruthy();
    // the free wall starts square against the stem's east face, over the through wall's whole thickness
    const free = b.walls.find((w) => w.wall === "b")!;
    expect(free.footprint.filter((p) => p.x === mm(4050)).map((p) => p.y).sort((m, n) => m - n)).toEqual([mm(2450), mm(2550)]);
    // and the room's own corners are not in a wall (the free wall is inside the room, as the model says a free wall is, and is the one thing allowed there)
    for (const p of round.ring) expect(insideAWall(b, p, new Set(["b"])), `corner ${JSON.stringify(p)}`).toBeNull();
  });

  it("a half wall for the stem: it bounds nothing, both sides of the through wall are rooms, the floor is whole", () => {
    const doc = house("half");
    const b = checkRooms(doc, "half");
    expect(b.rooms.filter((r) => r.storey === "s0")).toHaveLength(2);
  });
});
