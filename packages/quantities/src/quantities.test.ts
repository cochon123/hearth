import { describe, expect, it, vi } from "vitest";

// random edits compiled twice and measured twice at every step: slower than the root configuration's 5 s on a busy machine
vi.setConfig({ testTimeout: 120_000 });
import { commit } from "@hearth/model";
import { compile, compileFull, compileIncremental, type ResolvedBuilding } from "@hearth/compiler";
import { loadHouse, SLICE_HOUSES, structureHouse } from "@hearth/compiler/testing";
import { buildScene, type Scene } from "@hearth/scene";
import { DEFAULT_DRYWALL, drywallSheets, lineOf, M, M2, M3, measure, takeoffText, totalOf, updateTakeoff, wallKind, type Takeoff } from "./index";

const ring2 = (r: readonly { x: number; y: number }[]) => Math.abs(r.reduce((n, a, i) => n + a.x * r[(i + 1) % r.length]!.y - r[(i + 1) % r.length]!.x * a.y, 0)) / 2;

/** The volume a mesh encloses (divergence theorem), in the scene's own units: metres. */
function volume(scene: Scene, id: string): number {
  const p = scene.meshes.get(id)!.geometry.getAttribute("position");
  let v = 0;
  for (let i = 0; i < p.count; i += 3) {
    const a = [p.getX(i), p.getY(i), p.getZ(i)] as const;
    const b = [p.getX(i + 1), p.getY(i + 1), p.getZ(i + 1)] as const;
    const c = [p.getX(i + 2), p.getY(i + 2), p.getZ(i + 2)] as const;
    v += (a[0] * (b[1] * c[2] - b[2] * c[1]) - a[1] * (b[0] * c[2] - b[2] * c[0]) + a[2] * (b[0] * c[1] - b[1] * c[0])) / 6;
  }
  return v;
}

const factsOf = (t: Takeoff, product: string, prefix: string) => t.facts.filter((f) => f.product === product && f.group.startsWith(prefix));
const sum = (xs: readonly { quantity: number }[]) => xs.reduce((n, x) => n + x.quantity, 0);

const houses = [...SLICE_HOUSES.map((n) => ({ label: n as string, building: compile(loadHouse(n).head) })), { label: "structure", building: compile(structureHouse().head) }];

describe("what a wall measures", () => {
  for (const { label, building: b } of houses) {
    const t = measure(b);
    it(`${label}: the area of the faces of a wall is its footprint's sides times its height, less what the openings take from each face; its volume is the footprint less the gaps`, () => {
      for (const w of b.walls) {
        const kind = wallKind(w);
        // the sides of the footprint, by their own lengths: the edges that run along the axis
        const [a, c] = w.axis;
        const L = Math.hypot(c.x - a.x, c.y - a.y);
        let sides = 0;
        for (let i = 0; i < w.footprint.length; i++) {
          const p = w.footprint[i]!, q = w.footprint[(i + 1) % w.footprint.length]!;
          const ex = q.x - p.x, ey = q.y - p.y, l = Math.hypot(ex, ey);
          if (l > 0 && Math.abs(ex * (c.y - a.y) - ey * (c.x - a.x)) / (l * L) < 1e-3) sides += l;
        }
        const opening = w.openings.reduce((n, o) => n + Math.hypot(o.b.x - o.a.x, o.b.y - o.a.y) * (o.head - o.sill), 0);
        const faces = sum(factsOf(t, w.id, `wall.area/${kind}/`));
        expect(faces / M2, w.id).toBeCloseTo(sides * (w.z1 - w.z0) - 2 * opening, 0);
        const gaps = w.openings.reduce((n, o) => n + (o.gap ? ring2(o.gap) : 0) * (o.head - o.sill), 0);
        expect(sum(factsOf(t, w.id, "wall.volume/")) / M3, w.id).toBeCloseTo(ring2(w.footprint) * (w.z1 - w.z0) - gaps, -1);
        expect(sum(factsOf(t, w.id, "wall.length/")) / M, w.id).toBeCloseTo(L, 6);
      }
    });

    it(`${label}: every face is counted once, as looking at a room or not (outdoors, a void, a space open to the sky)`, () => {
      const outside = t.lines.filter((l) => l.group.startsWith("wall.area/") && l.group.endsWith("/outside"));
      const room = t.lines.filter((l) => l.group.startsWith("wall.area/") && l.group.endsWith("/room"));
      expect(sum(outside)).toBeGreaterThan(0);
      expect(sum(room)).toBeGreaterThan(0);
      expect(totalOf(t, "wall.area")).toBeCloseTo(sum(outside) + sum(room), 9);
    });

    it(`${label}: floors, rooms, openings, stairs: counted from the products`, () => {
      for (const f of b.floors) {
        expect(lineOf(t, `floor.area/${f.storey}`)!.quantity / M2).toBeCloseTo(ring2(f.outer) - f.holes.reduce((n, h) => n + ring2(h), 0), 0);
        expect(lineOf(t, `floor.edge/${f.storey}`)!.quantity / M).toBeCloseTo(f.outer.reduce((n, p, i) => n + Math.hypot(f.outer[(i + 1) % f.outer.length]!.x - p.x, f.outer[(i + 1) % f.outer.length]!.y - p.y), 0), 4);
      }
      // a room's area is its outline less its holes
      for (const r of b.rooms.filter((x) => x.part === "own")) expect(lineOf(t, `room.area/${r.space}`)!.quantity / M2).toBeCloseTo(ring2(r.ring) - r.holes.reduce((n, h) => n + ring2(h), 0), 0);
      expect(t.lines.filter((l) => l.group.startsWith("opening/")).reduce((n, l) => n + l.quantity, 0)).toBe(b.walls.reduce((n, w) => n + w.openings.length, 0));
      expect(totalOf(t, "stair.flight")).toBe(b.stairs.reduce((n, s) => n + s.flights.length, 0));
      expect(lineOf(t, "stair.riser")?.quantity ?? 0).toBe(b.stairs.reduce((n, s) => n + s.risers, 0));
      expect(totalOf(t, "roof.plan")).toBeGreaterThan(0);
      // a slope is longer than its plan
      expect(totalOf(t, "roof.surface")).toBeGreaterThanOrEqual(totalOf(t, "roof.plan") - 1e-9);
    });

    it(`${label}: every line names the products it adds up, and their document entities`, () => {
      for (const l of t.lines) {
        expect(l.products.length, l.group).toBeGreaterThan(0);
        expect(l.source.length, l.group).toBeGreaterThan(0);
        expect(l.facts).toBeGreaterThanOrEqual(l.products.length > 0 ? 1 : 0);
      }
      const solids = [...b.walls, ...b.joins, ...b.crowns, ...b.rooms, ...b.floors, ...b.roofs, ...b.stairs, ...b.posts, ...b.beams, ...b.pipes, ...b.stacks, ...b.fixtures, ...b.fittings, ...b.lines, ...b.furniture].map((p) => p.id);
      // what the surfaces wear is measured against the solid it lies on (`finishes/<solid>`), and the tees are found across the pipes
      const all = new Set([...solids, ...solids.map((id) => `finishes/${id}`), "pipes/junctions"]);
      for (const l of t.lines) for (const p of l.products) expect(all.has(p), p).toBe(true);
    });
  }
});

describe("a courtyard is outside", () => {
  const h = loadHouse("courtyard");
  const outsideOf = (x: Takeoff) => x.lines.filter((l) => l.group.startsWith("wall.area/") && l.group.endsWith("/outside")).reduce((n, l) => n + l.quantity, 0);
  it("the faces that look at a space open to the sky are outside, and the same walls look at a room once the space is covered", () => {
    const open = measure(compile(h.head));
    const b = compile(h.head);
    expect(b.labels.some((l) => l.intent === "open-to-sky")).toBe(true);
    const covered = measure({ ...b, labels: b.labels.map((l) => ({ ...l, intent: "covered" })) });
    expect(outsideOf(open)).toBeGreaterThan(outsideOf(covered));
    // the faces are the same faces: what moves is only what they look at
    expect(totalOf(open, "wall.area")).toBeCloseTo(totalOf(covered, "wall.area"), 9);
  });
  it("covering the courtyard (a change of the space and no wall) is picked up by the incremental takeoff, which measures the walls round it again", () => {
    const prev = compileFull(h.head);
    const take = measure(prev.building);
    const r = commit(h, { id: "cover", at: "2026-11-13T09:00:00.000Z", author: { person: "t" }, ops: [{ op: "space.set", id: "c03.space.1", intent: "covered" }] } as never);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const next = compileIncremental(prev, r.history.head, r.entry.patch);
    const updated = updateTakeoff(take, next.building, next.changed);
    expect(takeoffText(updated)).toBe(takeoffText(measure(compile(r.history.head))));
    expect(takeoffText(updated)).not.toBe(takeoffText(take));
    expect(outsideOf(updated)).toBeLessThan(outsideOf(take));
  });
});

describe("beams and posts", () => {
  const b = compile(structureHouse().head);
  const t = measure(b);
  it("the takeoff, the picture and the physical member give a post the one length", () => {
    for (const post of b.posts) {
      const length = post.head - post.z0;
      expect(post.head).toBeLessThan(post.z1);
      expect(lineOf(t, "post.length/timber")!.quantity, "takeoff").toBeCloseTo(length * M, 9);
      expect(volume(buildScene(b), post.id) / (ring2(post.ring) * length * M2 * M), "picture").toBeCloseTo(1, 4);
      const member = b.physicalStructure.members.find((m) => m.id === post.id)!;
      expect(Math.hypot(member.b.x - member.a.x, member.b.y - member.a.y, member.b.z - member.a.z), "physical member").toBeCloseTo(length, 6);
    }
  });
  it("a beam is as long as its axis and its volume is its section times that; a post is as tall as it is built, up to the beam it carries", () => {
    const beam = b.beams.find((x) => x.beam === "b_living")!;
    expect(beam.length).toBe(60000);
    expect(lineOf(t, "beam.length/lvl")!.quantity).toBeCloseTo((60000 + 35000) * M, 9);
    expect(lineOf(t, "beam.count/lvl")!.quantity).toBe(2);
    expect(lineOf(t, "beam.volume/lvl")!.quantity).toBeCloseTo((890 * 3000 * 60000 + 890 * 3000 * 35000) * M3, 9);
    const post = b.posts[0]!;
    // it stands to the underside of the beam over it, which fills the top of the storey
    expect(post.head).toBeLessThan(post.z1);
    expect(lineOf(t, "post.count/timber")!.quantity).toBe(1);
    expect(lineOf(t, "post.length/timber")!.quantity).toBeCloseTo((post.head - post.z0) * M, 9);
    expect(lineOf(t, "post.volume/timber")!.quantity).toBeCloseTo(1400 * 1400 * (post.head - post.z0) * M3, 9);
  });
});

describe("the estimate never disagrees with the picture about sizes", () => {
  for (const { label, building: b } of houses) {
    it(`${label}: the volume of every wall, cap, floor, beam and post in the takeoff is the volume of its mesh in the scene`, () => {
      const t = measure(b);
      const scene = buildScene(b);
      for (const w of b.walls) expect(volume(scene, w.id) / sum(factsOf(t, w.id, "wall.volume/")), w.id).toBeCloseTo(1, 4);
      for (const c of b.joins) expect(volume(scene, c.id) / sum(factsOf(t, c.id, "cap.volume")), c.id).toBeCloseTo(1, 4);
      // the slab is two meshes, the floor and its edge
      for (const f of b.floors) expect((volume(scene, f.id) + volume(scene, `${f.id}/edge`)) / sum(factsOf(t, f.id, "floor.volume/")), f.id).toBeCloseTo(1, 4);
      for (const p of b.posts) expect(volume(scene, p.id) / sum(factsOf(t, p.id, "post.volume/")), p.id).toBeCloseTo(1, 4);
      for (const x of b.beams) expect(volume(scene, x.id) / sum(factsOf(t, x.id, "beam.volume/")), x.id).toBeCloseTo(1, 4);
    });
  }
});

describe("trade conventions are a layer on top", () => {
  const b: ResolvedBuilding = compile(loadHouse("slice").head);
  const t = measure(b);
  it("drywall sheets for the room faces: each wall's area and a tenth over, in whole sheets of 1.2 by 2.4 m, and the area covered is the takeoff's own", () => {
    const d = drywallSheets(t);
    expect(d.covered).toBeCloseTo(t.lines.filter((l) => l.group.startsWith("wall.area/") && l.group.endsWith("/room")).reduce((n, l) => n + l.quantity, 0), 9);
    const sheet = 1.2 * 2.4;
    d.products.forEach((p, i) => {
      const area = factsOf(t, p, "wall.area/").filter((f) => f.group.endsWith("/room")).reduce((n, f) => n + f.quantity, 0);
      expect(d.perProduct[i]).toBe(Math.ceil((area * 1.1) / sheet - 1e-9));
      // never fewer sheets than the area needs
      expect(d.perProduct[i]! * sheet).toBeGreaterThanOrEqual(area * 1.1 - 1e-6);
    });
    expect(d.quantity).toBe(d.perProduct.reduce((n, k) => n + k, 0));
    expect(d.quantity).toBeGreaterThan(Math.ceil((d.covered * 1.1) / sheet) - 1);
  });
  it("another convention changes the sheets and not one number of the takeoff", () => {
    const before = takeoffText(t);
    const small = drywallSheets(t, { sheetWidth: 900, sheetHeight: 1800, waste: 0.15 });
    expect(small.quantity).toBeGreaterThan(drywallSheets(t).quantity);
    expect(small.covered).toBe(drywallSheets(t).covered);
    expect(takeoffText(t)).toBe(before);
    expect(drywallSheets(t, DEFAULT_DRYWALL).quantity).toBe(drywallSheets(t).quantity);
  });
});

describe("an incremental takeoff is the takeoff", () => {
  it("a whole compile's changed keys are every key: updating from them measures everything", () => {
    const full = compileFull(loadHouse("slice").head);
    const t = measure(full.building);
    const again = updateTakeoff(t, full.building, full.changed);
    expect(takeoffText(again)).toBe(takeoffText(t));
    for (const [id, entry] of again.measured) expect(t.measured.get(id) === entry, id).toBe(false);
  });
});
