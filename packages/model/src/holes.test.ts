/**
 * Faces with holes, the courtyard and the double-height void, and what happens to space identity when a hole appears or goes away.
 */
import { describe, expect, it } from "vitest";
import { parseHouseModel } from "@hearth/engine/src/core/model/schema";
import { isRoom, isRoof, isWall } from "@hearth/engine/src/core/model/guards";
import { applyTransaction, canonical, commit, facesOf, netHoles, netOutline, undo, type History, type Operation } from "./index";
import { checkAll } from "./history";
import { floorPlates, roofPlates, spaceOfFace } from "./derive";
import { inFace } from "./faces";
import { area2, type P } from "./geometry";
import { toEngine, STAMP, ledgerOf } from "./adapter";
import { courtyardHouse, COURT } from "./slice/courtyard";
import { voidHouse } from "./slice/void";
import { AT, mm, P as pt, tx } from "./slice/house";
import { must, outline, studio } from "./slice/lab";

const live = (h: History) => Object.values(h.head.spaces).sort((a, b) => (a.id < b.id ? -1 : 1));
const faces = (h: History, storey = "s0") => facesOf(h.head, storey as never).faces;
const ring = (x0: number, y0: number, x1: number, y1: number, prefix: string) => outline([pt(x0, y0), pt(x1, y0), pt(x1, y1), pt(x0, y1)], prefix);
const rows = (h: History, id: string) => Object.values(h.head.lineage).filter((l) => l.tx === id);
const lastEffects = (h: History) => {
  const e = h.entries.at(-1);
  return e && e.kind === "tx" ? e.effects.map((x) => x.code) : [];
};
const room = () => studio(8000, 6000);

describe("a group of walls inside a face is a hole in it", () => {
  it("a closed ring inside a room gives the room a hole, and the ring's inside a face of its own", () => {
    const h = must(room(), tx("box", ring(3000, 2000, 5000, 4000, "b"), "A box in the room"));
    const fs = faces(h);
    expect(fs).toHaveLength(2);
    const big = fs.find((f) => f.holes.length === 1)!;
    const small = fs.find((f) => f.holes.length === 0)!;
    // Twice the area: the room less the box, and the box.
    expect(big.area2).toBe(area2(big.outline) + area2(big.holes[0]!.outline));
    expect(big.area2 / 2).toBe(8000 * 6000 * 100 - 2000 * 2000 * 100);
    expect(small.area2 / 2).toBe(2000 * 2000 * 100);
    // The ring is walked with the room on its left: clockwise.
    expect(area2(big.holes[0]!.outline)).toBeLessThan(0);
    expect(big.walls.length).toBe(8);
    expect(checkAll(h.head)).toEqual([]);
  });

  it("a point in the hole is not in the room, a point on the ring is on neither, and no sample lies in the hole", () => {
    const h = must(room(), tx("box", ring(3000, 2000, 5000, 4000, "b")));
    const big = faces(h).find((f) => f.holes.length === 1)!;
    expect(inFace(big, pt(4000, 3000))).toBe(false);
    expect(inFace(big, pt(3000, 3000))).toBe(false);
    expect(inFace(big, pt(1000, 1000))).toBe(true);
    expect(big.samples.length).toBeGreaterThan(0);
    expect(big.samples.every((p) => inFace(big, p))).toBe(true);
  });

  it("a wall standing free, not closed, is inside the room and cuts nothing; a ring open at one wall is not a hole", () => {
    const u = ring(3000, 2000, 5000, 4000, "b").slice(0, 3);
    const h = must(room(), tx("u", u.map((op, i) => (i === 2 ? ({ ...op, b: { at: pt(3000, 4000), as: "b3" as never } } as typeof op) : op))));
    expect(faces(h)).toHaveLength(1);
    expect(faces(h)[0]!.holes).toEqual([]);
  });

  it("the room's net outline loses half of every wall round its holes too", () => {
    const h = must(room(), tx("box", ring(3000, 2000, 5000, 4000, "b")));
    const big = faces(h).find((f) => f.holes.length === 1)!;
    const holes = netHoles(h.head, big)!;
    const out = netOutline(h.head, big)!;
    // 100 mm walls: 50 mm each side. The hole grows from 2000 to 2100 mm, and the room shrinks by the same on its outer ring.
    expect(Math.abs(area2(holes[0]!)) / 2 / 100).toBe(2100 * 2100);
    expect(area2(out) / 2 / 100).toBe(7900 * 5900);
  });

  it("refuses a ring that crosses a wall, as before", () => {
    const base = must(room(), tx("mid", [{ op: "wall.add", id: "m" as never, storey: "s0" as never, a: { at: pt(4000, 0) }, b: { at: pt(4000, 6000) }, type: "wt" as never }]));
    const r = applyTransaction(base.head, tx("box", ring(3000, 2000, 5000, 4000, "b")));
    expect(r.ok === false && r.reasons.map((x) => x.code)).toContain("wall.crosses");
  });
});

describe("lineage when a hole appears or disappears", () => {
  it("walls added inside a room that close into a ring: the room keeps its space and says it was reshaped; the ring's inside is a new space", () => {
    const h0 = room();
    const studioId = live(h0)[0]!.id;
    const h = must(h0, tx("box", ring(3000, 2000, 5000, 4000, "b")));
    expect(live(h)).toHaveLength(2);
    const kept = h.head.spaces[studioId]!;
    expect(kept.name).toBe("Studio");
    expect(kept.use).toBe("living");
    // Its anchor left the hole: it is in the room, not in the box.
    const big = faces(h).find((f) => f.holes.length === 1)!;
    expect(inFace(big, kept.anchor)).toBe(true);
    const rs = rows(h, "box");
    expect(rs).toContainEqual(expect.objectContaining({ kind: "reshape", from: [studioId], to: [studioId], rule: "same-corners" }));
    expect(rs).toContainEqual(expect.objectContaining({ kind: "begin", rule: "new-face" }));
    expect(lastEffects(h)).toEqual(expect.arrayContaining(["space.reshaped", "space.created"]));
  });

  it("the anchor of a room moves out of the ring that grows round it, and the room keeps its identity", () => {
    // The room's anchor is at the middle of the widest stretch: put the box right over it.
    const h0 = room();
    const room0 = live(h0)[0]!;
    const h = must(h0, tx("around", ring(room0.anchor.x / 10 - 1000, room0.anchor.y / 10 - 1000, room0.anchor.x / 10 + 1000, room0.anchor.y / 10 + 1000, "a")));
    expect(h.head.spaces[room0.id]).toBeDefined();
    const big = faces(h).find((f) => f.holes.length === 1)!;
    expect(inFace(big, h.head.spaces[room0.id]!.anchor)).toBe(true);
    expect(checkAll(h.head)).toEqual([]);
  });

  it("taking one wall of the ring away opens it: the room gets its floor back and the space inside the ring is joined into it", () => {
    const h0 = room();
    const room0 = live(h0)[0]!.id;
    const boxed = must(h0, tx("box", ring(3000, 2000, 5000, 4000, "b")));
    const inner = live(boxed).find((s) => s.id !== room0)!.id;
    const open = must(boxed, tx("open", [{ op: "wall.remove", id: "bw0" as never }]));
    expect(live(open).map((s) => s.id)).toEqual([room0]);
    expect(open.head.retired[inner]!.mergedInto).toBe(room0);
    expect(faces(open)).toHaveLength(1);
    expect(faces(open)[0]!.holes).toEqual([]);
    const rs = rows(open, "open");
    expect(rs).toContainEqual(expect.objectContaining({ kind: "join", from: [room0, inner], to: [room0], rule: "same-corners" }));
    expect(rs).toContainEqual(expect.objectContaining({ kind: "reshape", from: [room0], rule: "same-corners" }));
    // The room is one room again, and the rest of the ring is just free-standing walls in it.
    expect(open.head.spaces[room0]!.name).toBe("Studio");
  });

  it("taking the whole ring away does the same, and undoing it puts the ring and the two spaces back exactly", () => {
    const h0 = room();
    const room0 = live(h0)[0]!.id;
    const boxed = must(h0, tx("box", ring(3000, 2000, 5000, 4000, "b")));
    const inner = live(boxed).find((s) => s.id !== room0)!.id;
    const gone = must(boxed, tx("gone", [0, 1, 2, 3].map((i): Operation => ({ op: "wall.remove", id: `bw${i}` as never }))));
    expect(live(gone).map((s) => s.id)).toEqual([room0]);
    expect(gone.head.retired[inner]!.mergedInto).toBe(room0);
    const back = undo(gone, { id: "u", at: AT, author: { person: "owner" } });
    expect(back.ok && canonical(back.history.head)).toBe(canonical(boxed.head));
  });

  it("closing a free-standing U into a ring gives the room a hole in a second transaction", () => {
    const h0 = room();
    const room0 = live(h0)[0]!.id;
    const u = ring(3000, 2000, 5000, 4000, "b");
    const h1 = must(h0, tx("u", u.slice(0, 3).map((op, i) => (i === 2 ? ({ ...op, b: { at: pt(3000, 4000), as: "b3" as never } } as typeof op) : op))));
    expect(live(h1).map((s) => s.id)).toEqual([room0]);
    const h2 = must(h1, tx("close", [{ op: "wall.add", id: "bw3" as never, storey: "s0" as never, a: { node: "b3" as never }, b: { node: "b0" as never }, type: "wt" as never }]));
    expect(faces(h2).filter((f) => f.holes.length === 1)).toHaveLength(1);
    expect(h2.head.spaces[room0]).toBeDefined();
    expect(rows(h2, "close").some((r) => r.kind === "reshape" && r.from[0] === room0)).toBe(true);
  });

  it("a wall from the ring to the outer wall joins the two rings: the hole goes, the room is the same room by overlap, and the ring's own space stays", () => {
    const h0 = room();
    const room0 = live(h0)[0]!.id;
    const boxed = must(h0, tx("box", ring(3000, 2000, 5000, 4000, "b")));
    const inner = live(boxed).find((s) => s.id !== room0)!.id;
    const bridged = must(boxed, tx("bridge", [{ op: "wall.add", id: "br" as never, storey: "s0" as never, a: { node: "b0" as never }, b: { at: pt(3000, 0) }, type: "wt" as never }]));
    expect(faces(bridged).every((f) => f.holes.length === 0)).toBe(true);
    expect(live(bridged).map((s) => s.id).sort()).toEqual([room0, inner].sort());
    expect(rows(bridged, "bridge")).toContainEqual(expect.objectContaining({ kind: "reshape", from: [room0], to: [room0] }));
    expect(checkAll(bridged.head)).toEqual([]);
  });

  it("two boxes in a room are two holes of one face, and the room is reshaped once for both", () => {
    const h = must(room(), tx("boxes", [...ring(1000, 1000, 2500, 2500, "p"), ...ring(5000, 3000, 7000, 5000, "q")]));
    const big = faces(h).find((f) => f.holes.length === 2)!;
    expect(big).toBeDefined();
    expect(live(h)).toHaveLength(3);
    expect(rows(h, "boxes").filter((r) => r.kind === "reshape")).toHaveLength(1);
  });

  it("a box inside a box inside a room: the inner box is a hole of the middle face, not of the room", () => {
    const h = must(room(), tx("nest", [...ring(1000, 1000, 7000, 5000, "m"), ...ring(3000, 2000, 5000, 4000, "n")]));
    const fs = faces(h);
    expect(fs).toHaveLength(3);
    const holes = fs.map((f) => f.holes.length).sort();
    expect(holes).toEqual([0, 1, 1]);
    const middle = fs.find((f) => f.holes.length === 1 && f.outline.some((p) => p.x === mm(1000)))!;
    expect(middle.holes[0]!.corners.every((c) => c.startsWith("n"))).toBe(true);
    expect(checkAll(h.head)).toEqual([]);
  });
});

describe("the courtyard", () => {
  const { history, ring: ringSpace, courtyard } = courtyardHouse();

  it("is a space open to the sky, enclosed by the house: the rooms round it are one face with a hole", () => {
    const fs = faces(history, "s_ground");
    expect(fs).toHaveLength(2);
    const around = fs.find((f) => f.holes.length === 1)!;
    expect(around.holes[0]!.corners).toHaveLength(4);
    expect(history.head.spaces[courtyard]).toMatchObject({ name: "Courtyard", intent: "open-to-sky" });
    expect(history.head.spaces[ringSpace]!.intent).toBe("covered");
    expect(checkAll(history.head)).toEqual([]);
    // The space round it stands in the face with the hole, and the courtyard in the face inside.
    expect(spaceOfFace(history.head, around)!.space.id).toBe(ringSpace);
  });

  it("the roof follows the spaces: it has a hole where the courtyard is open to the sky, hanging over by the overhang and half a wall", () => {
    const roof = history.head.roofs["roof_main"]!;
    const plates = roofPlates(history.head, roof);
    expect(plates).toHaveLength(1);
    const plate = plates[0]!;
    expect(plate.holes).toHaveLength(1);
    const xs = plate.outer.map((p) => p.x);
    expect([Math.min(...xs), Math.max(...xs)]).toEqual([-5500, 125500]);
    const hx = plate.holes[0]!.map((p) => p.x);
    // The courtyard's walls are at 4000 and 8000: 50 mm of wall and 450 mm of overhang come in from each.
    expect([Math.min(...hx), Math.max(...hx)]).toEqual([mm(COURT.x0 + 500), mm(COURT.x1 - 500)]);
    expect(area2(plate.holes[0]!)).toBeLessThan(0);
  });

  it("covering the courtyard (changing its intent) closes the hole in the roof, and nothing else changes", () => {
    const covered = must(history, tx("cover", [{ op: "space.set", id: courtyard as never, intent: "covered" }, { op: "roof.set", id: "roof_main" as never, storey: "s_ground" as never, form: "flat", pitch: 0 as never, overhang: mm(450), spaces: [ringSpace, courtyard] as never }]));
    const plate = roofPlates(covered.head, covered.head.roofs["roof_main"]!)[0]!;
    expect(plate.holes).toEqual([]);
    expect(Object.keys(covered.head.walls)).toEqual(Object.keys(history.head.walls));
  });

  it("closing it in with walls: the courtyard's walls come out, the courtyard space is joined into the house's, which keeps its identity", () => {
    const gone = must(history, tx("fill", [0, 1, 2, 3].map((i): Operation => ({ op: "wall.remove", id: `cy_${i}` as never, withOpenings: true }))));
    expect(live(gone).map((s) => s.id)).toEqual([ringSpace]);
    expect(gone.head.retired[courtyard]!.mergedInto).toBe(ringSpace);
    expect(gone.head.spaces[ringSpace]!.name).toBe("Living and kitchen");
    const rs = rows(gone, "fill");
    expect(rs).toContainEqual(expect.objectContaining({ kind: "join", from: [ringSpace, courtyard], rule: "same-corners" }));
    // The roof, which followed the spaces, is whole now.
    expect(roofPlates(gone.head, gone.head.roofs["roof_main"]!)[0]!.holes).toEqual([]);
    expect(checkAll(gone.head)).toEqual([]);
  });

  it("has a floor everywhere, courtyard included, centreline plates", () => {
    const plates = floorPlates(history.head, "s_ground" as never);
    expect(plates).toHaveLength(1);
    expect(plates[0]!.holes).toEqual([]);
  });

  describe("in today's engine shape", () => {
    const house = toEngine(history.head, { stamp: STAMP, id: "courtyard_house" });
    const elements = Object.values(house.elements);

    it("is a valid house for the engine as it is", () => {
      expect(() => parseHouseModel(JSON.parse(JSON.stringify(house)))).not.toThrow();
    });

    it("draws the rooms round the courtyard as one room with a hole, and the courtyard as a room of its own", () => {
      const rooms = elements.filter(isRoom);
      const around = rooms.find((r) => r.id === ringSpace)!;
      // Keyhole: the outer ring's 4 corners, 4 of the hole, and the two ends of the bridge: area is the room's less the hole's.
      expect(around.polygon).toHaveLength(10);
      const net = shoelace(around.polygon);
      // The house's 200 mm walls and the courtyard's 100 mm walls each give up half to the room: 11 800 x 9 800 less 4 100 x 4 100.
      expect(net).toBeCloseTo(11800 * 9800 - 4100 * 4100, -3);
      expect(rooms.find((r) => r.id === courtyard)!.polygon).toHaveLength(4);
    });

    it("draws the roof with a hole where the sky is open", () => {
      const roof = elements.filter(isRoof)[0]!;
      expect(roof.polygon).toHaveLength(10);
      expect(shoelace(roof.polygon)).toBeCloseTo(12000 * 10000 + 2 * 550 * (12000 + 10000) + 4 * 550 * 550 - 3000 * 3000, -3);
    });

    it("calls the courtyard's walls exterior, because the sky is on the other side of them", () => {
      const walls = elements.filter(isWall);
      expect(walls.filter((w) => w.id.startsWith("cy_")).every((w) => w.wallRole === "external")).toBe(true);
    });

    it("runs through the ledger", () => {
      expect(ledgerOf(history.head).obligations.length).toBeGreaterThan(0);
    });
  });
});

/** Area of a polygon in the engine's millimetres (the keyhole's bridge cancels). */
function shoelace(poly: readonly { x: number; y: number }[]): number {
  let s = 0;
  poly.forEach((a, i) => {
    const b = poly[(i + 1) % poly.length]!;
    s += a.x * b.y - b.x * a.y;
  });
  return Math.abs(s) / 2;
}

describe("the double-height void", () => {
  const { history, living, gallery } = voidHouse();
  const upper = () => faces(history, "s_upper");

  it("is one space on two storeys: it stands in the living room below and in the face inside the guards above", () => {
    const v = history.head.spaces[living]!;
    expect(v).toMatchObject({ storey: "s_ground", span: "s_upper", intent: "void" });
    const voidFace = upper().find((f) => inFace(f, v.spanAnchor!))!;
    expect(voidFace.outline).toHaveLength(4);
    expect(voidFace.holes).toEqual([]);
    const found = spaceOfFace(history.head, voidFace)!;
    expect(found).toMatchObject({ upper: true });
    expect(found.space.id).toBe(living);
    // No stray space was made for the face inside the guards.
    expect(Object.values(history.head.spaces).filter((s) => s.storey === "s_upper")).toHaveLength(3);
    expect(checkAll(history.head)).toEqual([]);
  });

  it("makes the gallery a face with a hole: the floor round the void", () => {
    const g = upper().find((f) => inFace(f, history.head.spaces[gallery]!.anchor))!;
    expect(g.holes).toHaveLength(1);
    expect(g.holes[0]!.corners).toHaveLength(4);
    const floor = floorPlates(history.head, "s_upper" as never);
    // The upper floor is the gallery, the stair and the bathroom with the void taken out: one plate, one hole.
    expect(floor).toHaveLength(1);
    expect(floor[0]!.holes).toHaveLength(1);
    expect(floorPlates(history.head, "s_ground" as never)[0]!.holes).toEqual([]);
  });

  it("is under the roof, whole: the void is open up to it", () => {
    const plates = roofPlates(history.head, history.head.roofs["roof_main"]!);
    expect(plates).toHaveLength(1);
    expect(plates[0]!.holes).toEqual([]);
  });

  it("must say both, or neither: a void needs its storey and its place, and an open space needs to be a void", () => {
    const noSpan = applyTransaction(history.head, tx("a", [{ op: "space.set", id: gallery as never, intent: "void" }]));
    expect(noSpan.ok === false && noSpan.reasons.map((r) => r.code)).toEqual(["space.void-span"]);
    const noPlace = applyTransaction(history.head, tx("b", [{ op: "space.set", id: gallery as never, intent: "void", span: "s_upper" as never }]));
    expect(noPlace.ok === false && noPlace.reasons.map((r) => r.code)).toEqual(["space.void-span"]);
    const noIntent = applyTransaction(history.head, tx("c", [{ op: "space.set", id: gallery as never, span: "s_ground" as never, spanAt: pt(1000, 1000) }]));
    expect(noIntent.ok === false && noIntent.reasons.map((r) => r.code)).toContain("space.void-span");
  });

  it("must reach the storey directly above its own", () => {
    const r = applyTransaction(history.head, tx("d", [{ op: "space.set", id: living as never, span: "s_ground" as never, spanAt: pt(3000, 3000) }]));
    expect(r.ok === false && r.reasons.map((x) => x.code)).toContain("void.span-order");
  });

  it("must stand over the room below: a void whose upper face is outside its lower one is refused", () => {
    // Move the void's place into the stair's face above: that face is not over the living room.
    const r = applyTransaction(history.head, tx("e", [{ op: "space.set", id: living as never, spanAt: pt(7500, 2000) }]));
    // The stair's room stands in that face, so the void does not get it: the face is shared, and the void is not over the room below either.
    expect(r.ok === false && r.reasons.map((x) => x.code)).toEqual(expect.arrayContaining(["space.shared-face", "void.footprint-misaligned"]));
  });

  it("is refused when its upper face is lost: taking one guard away would leave a void with no edge", () => {
    const r = applyTransaction(history.head, tx("f", [{ op: "wall.remove", id: "vg_1" as never }]));
    // The ring is open, its inside is the gallery's now, and the void would be in a face that already has a room.
    expect(r.ok === false && r.reasons.map((x) => x.code)).toContain("space.shared-face");
  });

  it("keeps its upper face when a guard is moved: same corners, same void", () => {
    const moved = must(history, tx("g", [{ op: "node.move", id: "vgn2" as never, to: pt(4800, 4800) }]));
    expect(moved.head.spaces[living]!.span).toBe("s_upper");
    expect(checkAll(moved.head)).toEqual([]);
  });

  it("can be ended: the storey above gets its floor back, and the space is an ordinary room", () => {
    const ended = must(history, tx("h", [
      { op: "space.set", id: living as never, intent: "covered", span: null },
      ...[0, 1, 2, 3].map((i): Operation => ({ op: "wall.remove", id: `vg_${i}` as never })),
    ]));
    expect(ended.head.spaces[living]!.span).toBeUndefined();
    expect(floorPlates(ended.head, "s_upper" as never)[0]!.holes).toEqual([]);
    expect(ended.head.spaces[gallery]!.name).toBe("Gallery");
    expect(Object.values(ended.head.spaces).filter((s) => s.storey === "s_upper")).toHaveLength(3);
  });

  it("is undone exactly", () => {
    const undone = undo(history, { id: "u", at: AT, author: { person: "owner" } });
    expect(undone.ok).toBe(true);
    expect(undone.ok && undone.history.head.spaces[living]!.span).toBeUndefined();
    expect(undone.ok && Object.values(undone.history.head.spaces).filter((s) => s.storey === "s_upper")).toHaveLength(3);
  });

  describe("in today's engine shape", () => {
    const house = toEngine(history.head, { stamp: STAMP, id: "void_house" });
    const elements = Object.values(house.elements);

    it("is a valid house for the engine as it is", () => {
      expect(() => parseHouseModel(JSON.parse(JSON.stringify(house)))).not.toThrow();
    });

    it("has the living room once, below, and no room on the storey above where the void is: so no floor", () => {
      const rooms = elements.filter(isRoom);
      expect(rooms.filter((r) => r.id === living).map((r) => r.levelId)).toEqual(["s_ground"]);
      const galleryRoom = rooms.find((r) => r.id === gallery)!;
      expect(galleryRoom.polygon).toHaveLength(10);
      // 6000 x 7000 between the centrelines, less the void's 3000 x 3000, in the engine's millimetres less half the walls.
      expect(shoelace(galleryRoom.polygon)).toBeCloseTo(5850 * 6800 - 3100 * 3100, -3);
      expect(rooms.filter((r) => r.levelId === "s_upper")).toHaveLength(3);
    });

    it("draws the guards as low walls", () => {
      const guards = elements.filter(isWall).filter((w) => w.id.startsWith("vg_"));
      expect(guards).toHaveLength(4);
      expect(guards.every((g) => g.heightMm === 1000 && g.wallRole === "partition")).toBe(true);
    });
  });
});

describe("a double-height room still joins the rules about stairs", () => {
  it("keeps the stair standing, and the stair standing over a room is not mistaken for the void", () => {
    const { history } = voidHouse();
    expect(Object.keys(history.head.stairs)).toEqual(["stair_main"]);
    const bare = commit(history, tx("noop", [{ op: "space.set", id: Object.keys(history.head.spaces)[0] as never, name: "Same" }]));
    expect(bare.ok).toBe(true);
  });
});

void (null as unknown as P);
