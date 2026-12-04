import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { Box3, Vector3 } from "three";
import { readDressingPick } from "@hearth/look/props/dressing-selection";
import { ART_ATLAS, WALL_ART, artShape } from "@hearth/look/props/wall-art";
import { createEmptyHouse } from "@/core/samples/empty";
import type { RoomElement, WallElement } from "@/core/model/elements";
import { createFinishResolver } from "@/systems/finishes/resolve";
import { buildSampleHouse } from "@/systems/sample";
import type { ExplorePiece } from "../contracts";
import { buildDecor } from "./fixtures";

function shownCell(piece: ExplorePiece) {
  const uv = piece.geometry.getAttribute("uv");
  let u0 = Infinity, u1 = -Infinity, v0 = Infinity, v1 = -Infinity;
  for (let i = 0; i < uv.count; i += 1) {
    u0 = Math.min(u0, uv.getX(i));
    u1 = Math.max(u1, uv.getX(i));
    v0 = Math.min(v0, uv.getY(i));
    v1 = Math.max(v1, uv.getY(i));
  }
  return { u0, u1, v0, v1 };
}

/** The catalog work this frame cropped. The crop stays inside that work, and centred on it. */
function artCell(piece: ExplorePiece) {
  const cell = shownCell(piece);
  const cu = (cell.u0 + cell.u1) / 2, cv = (cell.v0 + cell.v1) / 2;
  return WALL_ART.find((art) => cu >= art.u0 - 1e-4 && cu <= art.u1 + 1e-4 && cv >= art.v0 - 1e-4 && cv <= art.v1 + 1e-4);
}

function insideRoom(x: number, y: number, polygon: readonly { x: number; y: number }[]): boolean {
  let inside = false;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i, i += 1) {
    const a = polygon[i]!, b = polygon[j]!;
    if (a.y > y !== b.y > y && x < ((b.x - a.x) * (y - a.y)) / (b.y - a.y || Number.EPSILON) + a.x) inside = !inside;
  }
  return inside;
}

const bedPoly = [{ x: 0, y: 0 }, { x: 13, y: 0 }, { x: 13, y: 4 }, { x: 0, y: 4 }];
const bathPoly = [{ x: 9.5, y: 0 }, { x: 13, y: 0 }, { x: 13, y: 4 }, { x: 9.5, y: 4 }];

/** Longer leg over shorter leg of the first triangle. That is the painting's shape, either way up. */
function legRatio(piece: ExplorePiece): number {
  const position = piece.geometry.getAttribute("position");
  const dist = (i: number, j: number) => Math.hypot(position.getX(i) - position.getX(j), position.getY(i) - position.getY(j), position.getZ(i) - position.getZ(j));
  const edges = [dist(0, 1), dist(1, 2), dist(0, 2)].sort((a, b) => a - b);
  return edges[1]! / edges[0]!;
}

function context() {
  const model = buildSampleHouse("2026-11-12T00:00:00Z");
  const level = model.levels[0]!;
  return { model, level, finishes: createFinishResolver(model), quality: "beautiful" as const };
}
function bounds(pieces: ExplorePiece[]): Box3 {
  const box = new Box3();
  const p = new Vector3();
  for (const piece of pieces) {
    const position = piece.geometry.getAttribute("position");
    for (let i = 0; i < position.count; i += 1) box.expandByPoint(p.fromBufferAttribute(position, i));
  }
  return box;
}

describe("the paintings", () => {
  it("is a small set of public-domain pictures, mixed in shape", () => {
    expect(WALL_ART.length).toBeGreaterThanOrEqual(8);
    expect(WALL_ART.length).toBeLessThanOrEqual(18);
    expect(WALL_ART.filter((art) => art.aspect < 0.9).length).toBeGreaterThanOrEqual(6);
    expect(WALL_ART.filter((art) => art.aspect > 1.15).length).toBeGreaterThanOrEqual(4);
    for (const art of WALL_ART) {
      expect(art.licence).toBe("CC0");
      expect(art.museum).toBe("Art Institute of Chicago");
      expect(art.sourceUrl).toMatch(/^https:\/\/www\.artic\.edu\/artworks\/\d+$/);
      expect(art.u0).toBeGreaterThanOrEqual(0);
      expect(art.v0).toBeGreaterThanOrEqual(0);
      expect(art.u1).toBeLessThanOrEqual(1);
      expect(art.v1).toBeLessThanOrEqual(1);
      const cell = ((art.u1 - art.u0) * ART_ATLAS.width) / ((art.v1 - art.v0) * ART_ATLAS.height);
      expect(cell).toBeCloseTo(art.aspect, 2);
    }
    const bytes = readFileSync(new URL("../../../packages/look/src/props/art/atlas.webp", import.meta.url));
    expect(bytes.length).toBeLessThan(3_000_000);
    expect(bytes.subarray(0, 4).toString("ascii")).toBe("RIFF");
  });
});

describe("house dressing", () => {
  it("hangs pictures and curtains in the lived-in rooms of a bare house", () => {
    const pieces = buildDecor(context());
    expect(pieces.length).toBeGreaterThan(0);
    for (const piece of pieces) {
      expect(Object.keys(piece.geometry.attributes).sort()).toEqual(["normal", "position", "uv"]);
      expect(piece.layer).toBe("furniture");
      expect(piece.surface).toBeUndefined();
    }
    pieces.forEach((piece) => piece.geometry.dispose());
  });

  it("is the same every time it is built", () => {
    const first = buildDecor(context()), second = buildDecor(context());
    expect(second.map((p) => `${p.elementId}|${p.material.look}|${p.material.color}`)).toEqual(first.map((p) => `${p.elementId}|${p.material.look}|${p.material.color}`));
    expect(bounds(second).equals(bounds(first))).toBe(true);
    [...first, ...second].forEach((piece) => piece.geometry.dispose());
  });

  it("stays between the floor and the ceiling of the storey", () => {
    const ctx = context();
    const pieces = buildDecor(ctx);
    const box = bounds(pieces);
    const floor = ctx.level.elevationMm / 1000;
    expect(box.min.y).toBeGreaterThanOrEqual(floor - 1e-6);
    expect(box.max.y).toBeLessThanOrEqual(floor + ctx.level.heightMm / 1000);
    pieces.forEach((piece) => piece.geometry.dispose());
  });

  it("dresses the outside walls of a room too, where the room is drawn to the wall's centre", () => {
    const model = JSON.parse(readFileSync("tools/yardstick/houses/willow.json", "utf8"));
    const level = model.levels[0];
    const pieces = buildDecor({ model, level, finishes: createFinishResolver(model), quality: "beautiful" });
    // A piece is named by where it hangs (or, for curtains, by their window): one of them is on an outside wall.
    const elements = model.elements as Record<string, { id: string; kind: string; a?: { x: number; y: number }; b?: { x: number; y: number }; wallId?: string }>;
    const outside = Object.values(elements).filter(e => e.kind === "wall" && e.id.startsWith("gf_ext_") && e.a && e.b);
    const onOutside = (x: number, y: number) => outside.some(w => {
      const a = w.a!, b = w.b!, len2 = (b.x - a.x) ** 2 + (b.y - a.y) ** 2 || 1;
      const t = Math.max(0, Math.min(1, ((x - a.x) * (b.x - a.x) + (y - a.y) * (b.y - a.y)) / len2));
      return Math.hypot(x - (a.x + t * (b.x - a.x)), y - (a.y + t * (b.y - a.y))) < 60;
    });
    expect(pieces.some(piece => {
      const decoration = readDressingPick(piece.elementId);
      if (!decoration) return false;
      const key = JSON.parse(decoration.key) as unknown[];
      if (decoration.kind === "curtain") return elements[String(key[2])]?.wallId?.startsWith("gf_ext_") === true;
      const [x, y] = key.slice(-2);
      return typeof x === "number" && typeof y === "number" && onOutside(x, y);
    })).toBe(true);
    pieces.forEach((piece) => piece.geometry.dispose());
  });

  it("hangs each stretch of a long wall by the room it faces: pictures in the bedroom, none in the bathroom", () => {
    const model = createEmptyHouse();
    model.levels = [{ id: "g", name: "Ground", order: 0, elevationMm: 0, heightMm: 3000 }];
    // One wall, 13 m long, with a bedroom along the first 9 m of its inside face and a bathroom along the last 3.
    const wall: WallElement = { id: "long", kind: "wall", systemId: "architecture", levelId: "g", a: { x: 0, y: 0 }, b: { x: 13000, y: 0 }, thicknessMm: 200, heightMm: 2700, isLoadBearing: false, wallRole: "external" };
    const room = (id: string, roomType: RoomElement["roomType"], x0: number, x1: number): RoomElement => ({ id, kind: "room", systemId: "architecture", levelId: "g", roomType, polygon: [{ x: x0, y: 0 }, { x: x1, y: 0 }, { x: x1, y: 4000 }, { x: x0, y: 4000 }] });
    // The bedroom's outline runs on over the whole wall, the bathroom drawn inside it at the end.
    model.elements = { long: wall, bed: room("bed", "bedroom", 0, 13000), bath: room("bath", "bathroom", 9500, 13000) };
    const pieces = buildDecor({ model, level: model.levels[0]!, finishes: createFinishResolver(model), quality: "beautiful" });
    const centres = pieces.map((piece) => {
      const box = new Box3().setFromBufferAttribute(piece.geometry.getAttribute("position") as never);
      return { x: box.getCenter(new Vector3()).x * 1000, look: piece.material.look };
    });
    // Pictures (paint on a frame) only over the bedroom's first 9.5 m; the bathroom's stretch holds a chrome rail and towels.
    const art = centres.filter((c) => c.look === "paint-matte" || c.look === "paint-satin");
    expect(art.length).toBeGreaterThan(0);
    expect(art.every((c) => c.x < 9500)).toBe(true);
    const towels = centres.filter((c) => c.look === "chrome" || c.look === "bedding");
    expect(towels.length).toBeGreaterThan(0);
    expect(towels.every((c) => c.x > 9500)).toBe(true);
    pieces.forEach((piece) => piece.geometry.dispose());
  });

  it("never hangs anything outside the stretch of wall that belongs to its room", () => {
    const model = createEmptyHouse();
    model.levels = [{ id: "g", name: "Ground", order: 0, elevationMm: 0, heightMm: 3000 }];
    const wall: WallElement = { id: "long", kind: "wall", systemId: "architecture", levelId: "g", a: { x: 0, y: 0 }, b: { x: 13000, y: 0 }, thicknessMm: 200, heightMm: 2700, isLoadBearing: false, wallRole: "external" };
    const room = (id: string, roomType: RoomElement["roomType"], x0: number, x1: number): RoomElement => ({ id, kind: "room", systemId: "architecture", levelId: "g", roomType, polygon: [{ x: x0, y: 0 }, { x: x1, y: 0 }, { x: x1, y: 4000 }, { x: x0, y: 4000 }] });
    // A bedroom, then a bathroom, then a bedroom again, side by side along one wall.
    model.elements = { long: wall, a: room("a", "bedroom", 0, 4500), b: room("b", "bathroom", 4500, 8000), c: room("c", "bedroom", 8000, 13000) };
    const pieces = buildDecor({ model, level: model.levels[0]!, finishes: createFinishResolver(model), quality: "beautiful" });
    // Pictures from the two bedrooms share materials, so look at every vertex, not at where a merged piece centres.
    const xs = (piece: (typeof pieces)[number]) => {
      const position = piece.geometry.getAttribute("position");
      return Array.from({ length: position.count }, (_, i) => position.getX(i) * 1000);
    };
    const holdsOnlyBath = (piece: (typeof pieces)[number]) => piece.material.look === "chrome" || piece.material.look === "bedding";
    // Nothing but a rail and towels stands in the bathroom's 3.5 m; everything else stays in a bedroom's.
    const strays = pieces.filter((piece) => !holdsOnlyBath(piece) && xs(piece).some((x) => x > 4500 && x < 8000));
    expect(strays).toHaveLength(0);
    expect(pieces.some((piece) => holdsOnlyBath(piece) && xs(piece).every((x) => x > 4500 && x < 8000))).toBe(true);
    pieces.forEach((piece) => piece.geometry.dispose());
  });

  it("hangs a real painting in each frame, the same one every time, facing the room", () => {
    const first = buildDecor(context());
    const second = buildDecor(context());
    const paintings = first.filter((piece) => piece.material.look === "artwork");
    expect(paintings.length).toBeGreaterThan(0);
    const openings = [780 / 480, 400 / 600, 300 / 440, 240 / 340].map((aspect) => Math.max(aspect, 1 / aspect));
    for (const piece of paintings) {
      const art = artCell(piece);
      expect(art).toBeDefined();
      const cell = shownCell(piece);
      // The crop is centred in the work, and the quad matches that crop, so nothing is stretched.
      expect((cell.u0 + cell.u1) / 2).toBeCloseTo((art!.u0 + art!.u1) / 2, 4);
      expect((cell.v0 + cell.v1) / 2).toBeCloseTo((art!.v0 + art!.v1) / 2, 4);
      const shown = ((cell.u1 - cell.u0) * ART_ATLAS.width) / ((cell.v1 - cell.v0) * ART_ATLAS.height);
      expect(legRatio(piece)).toBeCloseTo(Math.max(shown, 1 / shown), 2);
      expect(Math.abs(Math.log(art!.aspect / shown))).toBeLessThan(Math.log(1.25));
      expect(artShape(art!.aspect)).toBe(artShape(shown));
      // The painting fills the opening, so the mat is the same width on every side.
      expect(openings.some((aspect) => Math.abs(legRatio(piece) - aspect) < 0.03)).toBe(true);
      const normal = piece.geometry.getAttribute("normal");
      expect(Math.abs(normal.getY(0))).toBeLessThan(0.05);
      expect(Math.hypot(normal.getX(0), normal.getZ(0))).toBeGreaterThan(0.95);
    }
    const uvOf = (piece: ExplorePiece) => Array.from(piece.geometry.getAttribute("uv").array);
    expect(second.filter((piece) => piece.material.look === "artwork").map(uvOf)).toEqual(paintings.map(uvOf));
    [...first, ...second].forEach((piece) => piece.geometry.dispose());
  });

  it("keeps the paintings in the bedroom, and points them into that room", () => {
    const model = createEmptyHouse();
    model.levels = [{ id: "g", name: "Ground", order: 0, elevationMm: 0, heightMm: 3000 }];
    const wall: WallElement = { id: "long", kind: "wall", systemId: "architecture", levelId: "g", a: { x: 0, y: 0 }, b: { x: 13000, y: 0 }, thicknessMm: 200, heightMm: 2700, isLoadBearing: false, wallRole: "external" };
    const room = (id: string, roomType: RoomElement["roomType"], x0: number, x1: number): RoomElement => ({ id, kind: "room", systemId: "architecture", levelId: "g", roomType, polygon: [{ x: x0, y: 0 }, { x: x1, y: 0 }, { x: x1, y: 4000 }, { x: x0, y: 4000 }] });
    model.elements = { long: wall, bed: room("bed", "bedroom", 0, 13000), bath: room("bath", "bathroom", 9500, 13000) };
    const pieces = buildDecor({ model, level: model.levels[0]!, finishes: createFinishResolver(model), quality: "beautiful" });
    const paintings = pieces.filter((piece) => piece.material.look === "artwork");
    expect(paintings.length).toBeGreaterThan(0);
    for (const piece of paintings) {
      const position = piece.geometry.getAttribute("position");
      for (let i = 0; i < position.count; i += 1) expect(position.getX(i) * 1000).toBeLessThan(9500);
      const normal = piece.geometry.getAttribute("normal");
      const at = (i: number) => ({ x: position.getX(i), y: position.getY(i), z: position.getZ(i) });
      const a = at(0), b = at(1), c = at(2);
      const wx = (b.y - a.y) * (c.z - a.z) - (b.z - a.z) * (c.y - a.y);
      const wy = (b.z - a.z) * (c.x - a.x) - (b.x - a.x) * (c.z - a.z);
      const wz = (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);
      // The stored normal and the corner order name the same face, the one turned into the room.
      expect(wx * normal.getX(0) + wy * normal.getY(0) + wz * normal.getZ(0)).toBeGreaterThan(0);
      const cx = (a.x + b.x + c.x) / 3, cz = (a.z + b.z + c.z) / 3;
      const into = insideRoom(cx + normal.getX(0) * 0.2, cz + normal.getZ(0) * 0.2, bedPoly) && !insideRoom(cx + normal.getX(0) * 0.2, cz + normal.getZ(0) * 0.2, bathPoly);
      // Behind it is not the bedroom: outside it, or the bathroom drawn inside its outline.
      const behind = { x: cx - normal.getX(0) * 0.4, z: cz - normal.getZ(0) * 0.4 };
      const away = insideRoom(behind.x, behind.z, bedPoly) && !insideRoom(behind.x, behind.z, bathPoly);
      expect(into).toBe(true);
      expect(away).toBe(false);
      expect(Math.abs(normal.getY(0))).toBeLessThan(0.05);
    }
    pieces.forEach((piece) => piece.geometry.dispose());
  });

  it("shows a painting the right way round on both faces, in every direction", () => {
    // Hiroshige's print carries lettering. A mirrored face would turn it backwards.
    const directions = [
      { a: { x: 0, y: 0 }, b: { x: 8000, y: 0 } },
      { a: { x: 8000, y: 0 }, b: { x: 0, y: 0 } },
      { a: { x: 0, y: 0 }, b: { x: 0, y: 8000 } },
      { a: { x: 0, y: 8000 }, b: { x: 0, y: 0 } },
    ];
    for (const [index, ends] of directions.entries()) {
      let paintings: ExplorePiece[] = [];
      let held: ExplorePiece[] = [];
      for (let n = 0; n < 16; n += 1) {
        held.forEach((piece) => piece.geometry.dispose());
        held = paintingsOnBothFaces(ends.a, ends.b, `face-${index}-${n}`);
        paintings = held.filter((piece) => piece.material.look === "artwork");
        if (coversBothFaces(paintings, ends.a, ends.b)) break;
      }
      expect(coversBothFaces(paintings, ends.a, ends.b)).toBe(true);
      for (const piece of paintings) expect(readsTheRightWay(piece)).toBe(true);
      held.forEach((piece) => piece.geometry.dispose());
    }
  });
});

/** Two bedrooms, one against each face of a wall, so both sides hang pictures. */
function paintingsOnBothFaces(a: { x: number; y: number }, b: { x: number; y: number }, wallId: string): ExplorePiece[] {
  const model = createEmptyHouse();
  model.levels = [{ id: "g", name: "Ground", order: 0, elevationMm: 0, heightMm: 3000 }];
  const wall: WallElement = { id: wallId, kind: "wall", systemId: "architecture", levelId: "g", a, b, thicknessMm: 200, heightMm: 2700, isLoadBearing: false, wallRole: "external" };
  const len = Math.hypot(b.x - a.x, b.y - a.y) || 1;
  const along = { x: (b.x - a.x) / len, y: (b.y - a.y) / len };
  const left = { x: along.y, y: -along.x };
  const room = (id: string, sign: 1 | -1): RoomElement => {
    const at = (t: number, side: number) => ({ x: a.x + along.x * t + left.x * side * sign, y: a.y + along.y * t + left.y * side * sign });
    return { id, kind: "room", systemId: "architecture", levelId: "g", roomType: "bedroom", polygon: [at(-400, 80), at(len + 400, 80), at(len + 400, 4000), at(-400, 4000)] };
  };
  model.elements = { [wallId]: wall, left: room("left", 1), right: room("right", -1) };
  return buildDecor({ model, level: model.levels[0]!, finishes: createFinishResolver(model), quality: "beautiful" });
}

function coversBothFaces(paintings: readonly ExplorePiece[], a: { x: number; y: number }, b: { x: number; y: number }): boolean {
  const len = Math.hypot(b.x - a.x, b.y - a.y) || 1;
  const lx = (b.y - a.y) / len, lz = -(b.x - a.x) / len;
  let towardLeft = false, towardRight = false;
  for (const piece of paintings) {
    const normal = piece.geometry.getAttribute("normal");
    const dot = normal.getX(0) * lx + normal.getZ(0) * lz;
    if (dot > 0.9) towardLeft = true;
    if (dot < -0.9) towardRight = true;
  }
  return towardLeft && towardRight;
}

/** The right of the picture, as someone in the room sees it, is the right of the painting. The top stays the top. */
function readsTheRightWay(piece: ExplorePiece): boolean {
  const position = piece.geometry.getAttribute("position");
  const uv = piece.geometry.getAttribute("uv");
  const normal = piece.geometry.getAttribute("normal");
  const pts = Array.from({ length: position.count }, (_, i) => ({
    x: position.getX(i), y: position.getY(i), z: position.getZ(i), u: uv.getX(i), v: uv.getY(i),
  }));
  const minY = Math.min(...pts.map((p) => p.y));
  const maxY = Math.max(...pts.map((p) => p.y));
  const bottom = pts.filter((p) => Math.abs(p.y - minY) < 0.002);
  const top = pts.filter((p) => Math.abs(p.y - maxY) < 0.002);
  if (bottom.length < 2 || top.length < 2) return false;
  const low = bottom.reduce((p, q) => (p.u <= q.u ? p : q));
  const high = bottom.reduce((p, q) => (p.u >= q.u ? p : q));
  // The viewer looks toward the wall. Their right is forward crossed with up.
  const rx = normal.getZ(0);
  const rz = -normal.getX(0);
  const alongRight = (high.x - low.x) * rx + (high.z - low.z) * rz;
  return alongRight > 0.05 && Math.min(...top.map((p) => p.v)) > Math.max(...bottom.map((p) => p.v));
}
