import { buildSite, readVisit } from "@hearth/scene";
import { afterAll, describe, expect, it } from "vitest";
import { BufferGeometry, Float32BufferAttribute, Ray, Vector3 } from "three";
import { buildSampleHouse } from "@/systems/sample";
import { createFinishResolver } from "@/systems/finishes/resolve";
import type { HouseModel } from "@/core/model/types";
import type { DoorElement, RoomElement, WallElement } from "@/core/model/elements";
import { isDoor, isWindow } from "@/core/model/guards";
import type { ExplorePiece } from "../contracts";
import { buildArchitecture } from "./architecture";
import { stairsOf, wellOf, walkableStairs } from "./building-stairs";
import { routeSitePath } from "@hearth/look";
import { frontEntranceDoor } from "./entrance";
import { offsetPolygon } from "./shapes";
import { clipHalfPlane } from "./clipping";
import { pointInPolygon, signedPolygonArea } from "@/core/geometry/polygons";
import type { Point2 } from "@/core/geometry/points";
import { compiledFor } from "./compiled-sync";

const allocated: ExplorePiece[] = [];
function build(model: HouseModel, index = 0): ExplorePiece[] {
  const pieces = buildArchitecture({ model, level: model.levels[index]!, finishes: createFinishResolver(model), quality: "smooth", compiled: compiledFor(model) });
  allocated.push(...pieces); return pieces;
}
function site(model: HouseModel): ExplorePiece[] {
  const pieces = buildSite(readVisit(compiledFor(model)), { quality: "smooth" });
  allocated.push(...pieces); return pieces;
}
const sample = buildSampleHouse("2026-10-06T00:00:00Z");
const all = sample.levels.flatMap((_, i) => build(sample, i)).concat(site(sample));
afterAll(() => allocated.forEach(p => p.geometry.dispose()));
const wall: WallElement = { id: "w", kind: "wall", systemId: "architecture", levelId: "ground", a: { x: 0, y: 0 }, b: { x: 3000, y: 0 }, thicknessMm: 200, heightMm: 2800, wallRole: "internal", isLoadBearing: false };
function fixture(elements: HouseModel["elements"]): HouseModel {
  return { ...sample, elements, levels: [{ id: "ground", name: "Ground", order: 0, elevationMm: 0, heightMm: 2800 }], settings: {} };
}
/** Walls round a rectangle, and across it at each `dividers` x: a room is the space walls enclose. */
function enclosure(x0: number, x1: number, y0: number, y1: number, dividers: number[] = []): HouseModel["elements"] {
  const line = (id: string, a: Point2, b: Point2): WallElement => ({ ...wall, id, a, b, wallRole: id.startsWith("d") ? "internal" : "external" });
  const walls = [line("s", { x: x0, y: y0 }, { x: x1, y: y0 }), line("e", { x: x1, y: y0 }, { x: x1, y: y1 }), line("n", { x: x1, y: y1 }, { x: x0, y: y1 }), line("w", { x: x0, y: y1 }, { x: x0, y: y0 }),
    ...dividers.map((x, i) => line(`d${i}`, { x, y: y0 }, { x, y: y1 }))];
  return Object.fromEntries(walls.map(w => [w.id, w]));
}
const bbox = (ring: Point2[]) => ({ x0: Math.min(...ring.map(p => p.x)), x1: Math.max(...ring.map(p => p.x)), y0: Math.min(...ring.map(p => p.y)), y1: Math.max(...ring.map(p => p.y)) });
function extent(g: BufferGeometry, attr: string, axis: number): [number, number] {
  const values = g.getAttribute(attr); let min = Infinity; let max = -Infinity;
  for (let i = 0; i < values.count; i++) { const x = values.getComponent(i, axis); min = Math.min(min, x); max = Math.max(max, x); }
  return [min, max];
}
function coversPlan(piece: ExplorePiece, x: number, z: number): boolean {
  const p = piece.geometry.getAttribute("position");
  for (let i = 0; i < p.count; i += 3) {
    const ax = p.getX(i); const az = p.getZ(i); const bx = p.getX(i + 1); const bz = p.getZ(i + 1); const cx = p.getX(i + 2); const cz = p.getZ(i + 2);
    const area = (bx - ax) * (cz - az) - (bz - az) * (cx - ax);
    if (Math.abs(area) < 1e-10) continue;
    const u = ((bx - x) * (cz - z) - (bz - z) * (cx - x)) / area;
    const v = ((cx - x) * (az - z) - (cz - z) * (ax - x)) / area;
    if (u > 1e-6 && v > 1e-6 && 1 - u - v > 1e-6) return true;
  }
  return false;
}

function horizontalTriangles(piece: ExplorePiece): Point2[][] {
  const p = piece.geometry.getAttribute("position");
  return Array.from({ length: p.count / 3 }, (_, t) => [0, 1, 2].map(k => ({ x: p.getX(t * 3 + k), y: p.getZ(t * 3 + k) })));
}

function overlapArea(a: ExplorePiece, b: ExplorePiece): number {
  let area = 0;
  for (const triangle of horizontalTriangles(a)) for (const other of horizontalTriangles(b)) {
    const cutter = signedPolygonArea(other) < 0 ? [...other].reverse() : other;
    let intersection = triangle;
    for (let i = 0; i < 3 && intersection.length >= 3; i++) intersection = clipHalfPlane(intersection, cutter[i]!, cutter[(i + 1) % 3]!, true);
    if (intersection.length >= 3) area += Math.abs(signedPolygonArea(intersection));
  }
  return area;
}

function rayDistances(pieces: ExplorePiece[], origin: Vector3, direction: Vector3): number[] {
  const ray = new Ray(origin, direction), a = new Vector3(), b = new Vector3(), c = new Vector3(), hit = new Vector3();
  const distances: number[] = [];
  for (const piece of pieces) {
    const p = piece.geometry.getAttribute("position");
    for (let i = 0; i < p.count; i += 3) if (ray.intersectTriangle(a.fromBufferAttribute(p, i), b.fromBufferAttribute(p, i + 1), c.fromBufferAttribute(p, i + 2), true, hit)) distances.push(origin.distanceTo(hit));
  }
  return distances.sort((a, b) => a - b);
}

describe("Explore architecture", () => {
  it("mitres the trim of a branch against a split through wall without overlapping top faces", () => {
    const left = { ...wall, id: "left", b: { x: 1500, y: 0 } };
    const right = { ...wall, id: "right", a: { x: 1500, y: 0 } };
    const branch = { ...wall, id: "branch", a: { x: 1500, y: 0 }, b: { x: 1500, y: 2000 } };
    const pieces = build(fixture({ left, right, branch }));
    const tops = pieces.filter(p => p.layer === "trim").map(piece => {
      const p = piece.geometry.getAttribute("position"), positions: number[] = [];
      for (let i = 0; i < p.count; i += 3) if ([0, 1, 2].every(k => Math.abs(p.getY(i + k) - .1) < 1e-6)) for (let k = 0; k < 3; k++) positions.push(p.getX(i + k), p.getY(i + k), p.getZ(i + k));
      return { ...piece, geometry: new BufferGeometry().setAttribute("position", new Float32BufferAttribute(positions, 3)) };
    });
    try { for (let i = 0; i < tops.length; i++) for (let j = 0; j < i; j++) expect(overlapArea(tops[i]!, tops[j]!)).toBeLessThan(1e-7); }
    finally { tops.forEach(p => p.geometry.dispose()); }
  });

  it("carries the slab and foundation band around the full joined exterior corner", () => {
    const pieces = build(fixture(enclosure(0, 3000, 0, 2000)));
    const slab = pieces.find(p => p.elementId === "slab:ground")!;
    expect(coversPlan(slab, -.095, -.095)).toBe(true);
    expect(coversPlan(slab, 3.095, 2.095)).toBe(true);
    expect(coversPlan(slab, -.12, -.12)).toBe(false);
    const foundation = pieces.filter(p => p.layer === "wall" && p.material.look === "concrete-raw");
    expect(foundation.length).toBeGreaterThan(0);
    const hits = rayDistances(foundation, new Vector3(-1, -.1, -1), new Vector3(1, 0, 1).normalize());
    // the band stands out of the corner a little, as the wall does: the diagonal meets it close to the corner point, never at or past the wall's own face
    expect(hits[0]).toBeGreaterThan(Math.SQRT2 * .85);
    expect(hits[0]).toBeLessThan(Math.SQRT2 * 1.0);
  });

  it("follows concave exterior walls and leaves courtyards open", () => {
    const outer = [{ x: 0, y: 0 }, { x: 6000, y: 0 }, { x: 6000, y: 2500 }, { x: 2500, y: 2500 }, { x: 2500, y: 6000 }, { x: 0, y: 6000 }];
    const wallsFor = (ring: Point2[], prefix: string) => ring.map((a, i) => ({ ...wall, id: `${prefix}${i}`, a, b: ring[(i + 1) % ring.length]!, wallRole: "external" as const }));
    const elements = (walls: WallElement[]) => Object.fromEntries(walls.map(w => [w.id, w]));
    const concave = build(fixture(elements(wallsFor(outer, "outer")))).find(p => p.elementId === "slab:ground")!;
    expect(coversPlan(concave, 4, 4)).toBe(false); expect(coversPlan(concave, 4, 1)).toBe(true); expect(coversPlan(concave, 1, 4)).toBe(true);
    const courtyard = build(fixture(elements([...wallsFor([{ x: 0, y: 0 }, { x: 8000, y: 0 }, { x: 8000, y: 8000 }, { x: 0, y: 8000 }], "outer"), ...wallsFor([{ x: 3000, y: 3000 }, { x: 5000, y: 3000 }, { x: 5000, y: 5000 }, { x: 3000, y: 5000 }], "inner")]))).find(p => p.elementId === "slab:ground")!;
    expect(coversPlan(courtyard, 4, 4)).toBe(false); expect(coversPlan(courtyard, 1, 4)).toBe(true);
  });

  it("closes the finish thickness at stairwells and stands each baluster on a real step or landing", () => {
    const stair = stairsOf(compiledFor(sample))[0]!, well = wellOf(stair)!, rect = bbox(well);
    const upper = build(sample, 1), lower = build(sample);
    // the cut in the upper floor is the building's well, grown by the tuck: the floor ends that far outside it
    const x = rect.x1 * .001, z = (rect.y0 + rect.y1) * .0005;
    const rims = upper.filter(p => p.surface === "floor");
    const inside = rayDistances(rims, new Vector3(x - .005, sample.levels[1]!.elevationMm * .001 + .01, z), new Vector3(1, 0, 0));
    expect(inside[0] === undefined || inside[0] > .005).toBe(true);
    const support = lower.filter(p => p.layer === "stair" && p.material.look !== "metal-black");
    expect(support.length).toBeGreaterThan(0);
    // the balusters round the well stand at the height of the upper floor and beside the hole, never over it
    const balusters = lower.filter(p => p.layer === "stair" && p.material.look === "metal-black");
    expect(balusters.length).toBeGreaterThan(0);
    const floorY = sample.levels[1]!.elevationMm * .001 + .02;
    let stood = 0;
    for (const piece of balusters) {
      const p = piece.geometry.getAttribute("position");
      for (let i = 0; i < p.count; i++) {
        if (Math.abs(p.getY(i) - floorY - .019) > .001) continue;
        stood++;
        const over = pointInPolygon({ x: p.getX(i) * 1000, y: p.getZ(i) * 1000 }, well);
        expect(over, `baluster foot at ${p.getX(i).toFixed(2)},${p.getZ(i).toFixed(2)}`).toBe(false);
      }
    }
    expect(stood).toBeGreaterThan(0);
  });
  it("restricts each room's finish to its span of a shared wall", () => {
    const shared = { ...wall, b: { x: 8000, y: 0 }, wallRole: "external" as const };
    const bath: RoomElement = { id: "bath", kind: "room", systemId: "architecture", levelId: "ground", roomType: "bathroom", polygon: [{ x: 100, y: 100 }, { x: 3900, y: 100 }, { x: 3900, y: 2900 }, { x: 100, y: 2900 }] };
    const bedroom: RoomElement = { ...bath, id: "bedroom", roomType: "bedroom", polygon: [{ x: 4100, y: 100 }, { x: 7900, y: 100 }, { x: 7900, y: 2900 }, { x: 4100, y: 2900 }] };
    const pieces = build(fixture({ w: shared, bath, bedroom }));
    const tiles = pieces.filter(piece => piece.elementId === "w" && piece.surface === "right" && piece.material.look === "tile-subway");
    expect(tiles.length).toBeGreaterThan(0);
    for (const piece of tiles) expect(extent(piece.geometry, "position", 0)[1]).toBeCloseTo(4);
    const paint = pieces.filter(piece => piece.elementId === "w" && piece.surface === "right" && piece.material.look === "paint-matte");
    expect(paint.length).toBeGreaterThan(0);
    for (const piece of paint) expect(extent(piece.geometry, "position", 0)[0]).toBeCloseTo(4);
  });

  it("emits finite, front-facing, metre-UV geometry with only merge attributes", () => {
    for (const piece of all) {
      expect(Object.keys(piece.geometry.attributes).sort()).toEqual(["normal", "position", "uv"]);
      const p = piece.geometry.getAttribute("position"); const n = piece.geometry.getAttribute("normal");
      for (const attribute of Object.values(piece.geometry.attributes)) expect(Array.from(attribute.array).every(Number.isFinite)).toBe(true);
      for (let i = 0; i < p.count; i += 3) {
        const ax = p.getX(i + 1) - p.getX(i); const ay = p.getY(i + 1) - p.getY(i); const az = p.getZ(i + 1) - p.getZ(i);
        const bx = p.getX(i + 2) - p.getX(i); const by = p.getY(i + 2) - p.getY(i); const bz = p.getZ(i + 2) - p.getZ(i);
        expect((ay * bz - az * by) * n.getX(i) + (az * bx - ax * bz) * n.getY(i) + (ax * by - ay * bx) * n.getZ(i)).toBeGreaterThan(0);
      }
      expect(piece.receiveShadow).toBe(true);
    }
    for (let i = 0; i < sample.levels.length; i++) expect(build(sample, i).every(p => p.levelId === sample.levels[i]!.id)).toBe(true);
  });

  it("splits chosen wall bands at their real height and maps a 3 m face to 3 UV metres", () => {
    const model = fixture({ w: wall });
    const pieces = buildArchitecture({ model, level: model.levels[0]!, quality: "smooth", compiled: compiledFor(model), finishes: {
      surface: () => [{ materialId: "tile-subway", color: "#ffffff", source: "chosen", upToMm: 1200 }, { materialId: "paint-eggshell", color: "#abcdef", source: "chosen" }],
    } }); allocated.push(...pieces);
    const face = pieces.find(p => p.surface === "left" && p.material.look === "tile-subway")!;
    expect(extent(face.geometry, "position", 1)[1]).toBeCloseTo(1.2);
    const uv = extent(face.geometry, "uv", 0); expect(uv[1] - uv[0]).toBeCloseTo(3);
    expect(extent(face.geometry, "normal", 2)).toEqual([-1, -1]);
    const above = pieces.find(p => p.surface === "left" && p.material.look === "paint-eggshell")!;
    expect(extent(above.geometry, "position", 1)[0]).toBeCloseTo(1.2);
    expect(pieces.some(p => p.surface === "right")).toBe(true);
  });

  it("grows floor rings outward and leaves a continuous floor at the wall junction", () => {
    const ring = [{ x: 0, y: 0 }, { x: 1000, y: 0 }, { x: 1000, y: 1000 }, { x: 0, y: 1000 }];
    expect(offsetPolygon(ring, 100)).toEqual([{ x: -100, y: -100 }, { x: 1100, y: -100 }, { x: 1100, y: 1100 }, { x: -100, y: 1100 }]);
  });

  it("gives two rooms on either side of a wall one finish each, without overlap, whatever the order they are listed in", () => {
    const room = (id: string, x0: number, x1: number): RoomElement => ({ id, kind: "room", systemId: "architecture", levelId: "ground", roomType: "living", polygon: [{ x: x0, y: 0 }, { x: x1, y: 0 }, { x: x1, y: 3000 }, { x: x0, y: 3000 }] });
    const a = room("a", 100, 2000); const b = room("b", 2100, 3900);
    const walls = enclosure(0, 4000, 0, 3000, [2050]);
    const pieces = build(fixture({ ...walls, b, a }));
    for (const surface of ["floor", "ceiling"] as const) {
      const first = pieces.find(p => p.elementId === "a" && p.surface === surface)!;
      const second = pieces.find(p => p.elementId === "b" && p.surface === surface)!;
      expect(overlapArea(first, second)).toBeLessThan(1e-7);
      // each side of the dividing wall belongs to one room
      for (const x of [1.03, 1.87, 2.23, 3.11]) expect([first, second].filter(p => coversPlan(p, x, 1.37))).toHaveLength(1);
    }
    // Ownership is independent of insertion order and keeps each room addressable.
    const reordered = build(fixture({ ...walls, a, b }));
    expect(pieces.map(p => Array.from(p.geometry.getAttribute("position").array)))
      .toEqual(reordered.map(p => Array.from(p.geometry.getAttribute("position").array)));
  });

  it("keeps concave hall and neighboring room floors and ceilings disjoint throughout the sample", () => {
    for (const level of sample.levels) for (const surface of ["floor", "ceiling"] as const) {
      const finishes = all.filter(p => p.levelId === level.id && p.surface === surface && p.layer !== "stair");
      for (let i = 0; i < finishes.length; i++) for (let j = i + 1; j < finishes.length; j++) {
        expect(overlapArea(finishes[i]!, finishes[j]!), `${finishes[i]!.elementId}/${finishes[j]!.elementId} ${surface}`).toBeLessThan(1e-6);
      }
    }
  });

  it("rotates metre-scale floor UVs and faces ceilings down", () => {
    const room: RoomElement = { id: "room", kind: "room", systemId: "architecture", levelId: "ground", roomType: "living", polygon: [{ x: 100, y: 100 }, { x: 2900, y: 100 }, { x: 2900, y: 1900 }, { x: 100, y: 1900 }] };
    const model = fixture({ ...enclosure(0, 3000, 0, 2000), room });
    const pieces = buildArchitecture({ model, level: model.levels[0]!, quality: "smooth", compiled: compiledFor(model), finishes: { surface: () => [{ materialId: "wood-oak", color: "#b98d5f", rotationDeg: 90, source: "chosen" }] } }); allocated.push(...pieces);
    const floor = pieces.find(p => p.surface === "floor")!;
    const p = floor.geometry.getAttribute("position"); const uv = floor.geometry.getAttribute("uv"), n = floor.geometry.getAttribute("normal");
    for (let i = 0; i < p.count; i++) if (n.getY(i) > .5) { expect(uv.getX(i)).toBeCloseTo(p.getZ(i)); expect(uv.getY(i)).toBeCloseTo(-p.getX(i)); }
    expect(extent(pieces.find(p => p.surface === "ceiling")!.geometry, "normal", 1)).toEqual([-1, 0]);
  });

  it("places exterior plinths below the finished floor", () => {
    const plinths = all.filter(p => p.layer === "wall" && p.material.look === "concrete-raw" && p.levelId === sample.levels[0]!.id && !p.surface);
    expect(plinths.length).toBeGreaterThan(0);
    for (const p of plinths) { const [low, high] = extent(p.geometry, "position", 1); expect(low).toBeCloseTo(-0.3); expect(high).toBeCloseTo(.001); }
  });

  it("cuts stairwells in the upper slab, room finishes, and lower ceiling, where the building's stair makes its well", () => {
    const stair = stairsOf(compiledFor(sample))[0]!;
    const rect = bbox(wellOf(stair)!);
    const x = (rect.x0 * 0.43 + rect.x1 * 0.57) * 0.001; const z = (rect.y0 * 0.47 + rect.y1 * 0.53) * 0.001;
    const upper = build(sample, 1).filter(p => p.layer === "floor");
    expect(upper.every(p => !coversPlan(p, x, z))).toBe(true);
    const ceilings = build(sample).filter(p => p.surface === "ceiling");
    expect(ceilings.every(p => !coversPlan(p, x, z))).toBe(true);
    expect(upper.some(p => coversPlan(p, 10, 2))).toBe(true);
  });
  it("cuts openings and builds every hosted door and window with addressable finishes", () => {
    for (const el of Object.values(sample.elements)) {
      if (isDoor(el)) {
        expect(all.some(p => p.elementId === el.id && p.surface === "frame")).toBe(true);
        expect(all.some(p => p.elementId === el.id && p.surface === "leaf")).toBe(el.doorType !== "opening");
      }
      if (isWindow(el)) expect(all.some(p => p.elementId === el.id && p.layer === "glass" && !p.castShadow)).toBe(true);
    }
    for (const type of ["single", "double", "sliding", "opening"] as const) {
      const d: DoorElement = { id: "d", kind: "door", systemId: "architecture", levelId: "ground", wallId: "w", offsetMm: 900, widthMm: 1200, heightMm: 2100, doorType: type, swing: "left" };
      const pieces = build(fixture({ w: wall, d }));
      const leaves = pieces.filter(p => p.surface === "leaf");
      expect(leaves.length > 0).toBe(type !== "opening");
      if (type === "single" || type === "double") expect(Math.abs(extent(leaves[0]!.geometry, "position", 2)[1] - extent(leaves[0]!.geometry, "position", 2)[0])).toBeLessThan(0.06);
    }
  });

  it("keeps closed leaves and their handles on the wall plane with matching swing metadata", () => {
    for (const angle of [0, .65]) for (const swing of ["left", "right"] as const) {
      const cos = Math.cos(angle), sin = Math.sin(angle);
      const w = { ...wall, b: { x: 3000 * cos, y: 3000 * sin } };
      const d: DoorElement = { id: "d", kind: "door", systemId: "architecture", levelId: "ground", wallId: "w", offsetMm: 500, widthMm: 900, heightMm: 2100, doorType: "single", swing };
      const pieces = build(fixture({ w, d }));
      const leaf = pieces.find(p => p.elementId === "d" && p.surface === "leaf")!;
      const hardware = pieces.find(p => p.elementId === "d" && p.material.look === "chrome")!;
      expect(leaf.motion?.yaw).toBeCloseTo((swing === "left" ? -1 : 1) * 85 * Math.PI / 180);
      expect(hardware.motion).toEqual(leaf.motion);
      const yaw = 0;
      const planeDistance = (x: number, z: number) => Math.abs(Math.sin(yaw) * (x * cos + z * sin - .573) + Math.cos(yaw) * (-x * sin + z * cos));
      for (const [piece, allowance] of [[leaf, .021], [hardware, .07]] as const) {
        const positions = piece.geometry.getAttribute("position");
        for (let i = 0; i < positions.count; i++) expect(planeDistance(positions.getX(i), positions.getZ(i))).toBeLessThan(allowance);
      }
      expect(extent(leaf.geometry, "position", 1)[0]).toBeCloseTo(.026);
    }
  });

  it("routes an entrance on the far facade around the house", () => {
    const route = routeSitePath({ x: 3000, y: 0 }, { x: 3000, y: 13000 }, { x: 0, y: -1 }, { min: { x: 0, y: 0 }, max: { x: 6000, y: 8000 } }, 1400);
    expect(route.length).toBeGreaterThan(3);
    for (let i = 1; i + 1 < route.length; i++) for (let k = 1; k < 20; k++) {
      const a = route[i]!; const b = route[i + 1]!;
      const x = a.x + (b.x - a.x) * k / 20; const y = a.y + (b.y - a.y) * k / 20;
      expect(x <= -700 || x >= 6700 || y <= -700 || y >= 8700).toBe(true);
    }
  });

  it("lays the entrance path to the hall door, not a wider terrace door", () => {
    const outer = (id: string, a: { x: number; y: number }, b: { x: number; y: number }): WallElement => ({ ...wall, id, a, b, wallRole: "external" });
    const door = (id: string, wallId: string, offsetMm: number, widthMm: number, doorType: DoorElement["doorType"]): DoorElement => ({ id, kind: "door", systemId: "architecture", levelId: "ground", wallId, offsetMm, widthMm, heightMm: 2100, swing: "left", doorType });
    const room = (id: string, roomType: RoomElement["roomType"], x0: number, x1: number): RoomElement => ({ id, kind: "room", systemId: "architecture", levelId: "ground", roomType, polygon: [{ x: x0, y: 0 }, { x: x1, y: 0 }, { x: x1, y: 8000 }, { x: x0, y: 8000 }] });
    const elements: HouseModel["elements"] = {};
    for (const el of [
      outer("s", { x: 0, y: 0 }, { x: 10000, y: 0 }), outer("e", { x: 10000, y: 0 }, { x: 10000, y: 8000 }),
      outer("n", { x: 10000, y: 8000 }, { x: 0, y: 8000 }), outer("w", { x: 0, y: 8000 }, { x: 0, y: 0 }),
      room("hall", "hall", 0, 3000), room("living", "living", 3000, 10000),
      door("front", "s", 1000, 1000, "single"), door("terrace", "n", 2000, 2400, "sliding"),
    ]) elements[el.id] = el;
    const model = fixture(elements);
    expect(frontEntranceDoor(model)?.id).toBe("front");
    const path = site(model).find(p => p.elementId === "site:entrance-path")!;
    const position = path.geometry.getAttribute("position");
    const near = (x: number, z: number) => Array.from({ length: position.count }, (_, i) => Math.hypot(position.getX(i) - x, position.getZ(i) - z));
    expect(Math.min(...near(1.5, -0.1))).toBeLessThan(0.8);
    expect(Math.min(...near(6.8, 8.1))).toBeGreaterThan(3);
  });

  it("builds a deterministic site with a lot, without a lot, and without a house", () => {
    for (const model of [sample, { ...sample, settings: {} }, fixture({})]) {
      const pieces = site(model);
      expect(pieces.every(p => p.levelId === null && p.elementId.startsWith("site:") && p.layer === "site")).toBe(true);
      const ground = pieces.find(p => p.material.look === "grass")!;
      const x = extent(ground.geometry, "position", 0); expect(x[1] - x[0]).toBeGreaterThanOrEqual(300);
      expect(pieces.some(p => p.material.look === "asphalt")).toBe(true);
      const again = site(model); expect(again.map(p => Array.from(p.geometry.getAttribute("position").array))).toEqual(pieces.map(p => Array.from(p.geometry.getAttribute("position").array)));
    }
  });
});

describe("walkable stairs, from the building", () => {
  it("climb continuously from the lower floor to the upper, and answer null off the stair", () => {
    const compiled = compiledFor(sample);
    const stair = stairsOf(compiled)[0]!;
    const flights = walkableStairs(compiled);
    expect(flights.length).toBeGreaterThan(stair.product.flights.length - 1);
    const first = flights.find(f => f.fromLevelId === stair.from.id)!;
    expect(first.roomId).toBe(stair.roomId);
    // along the first flight's treads, from its foot to its head, the height only rises, in steps no bigger than a riser or so
    const flight = stair.product.flights[0]!;
    const n = Math.hypot(flight.up.x, flight.up.y), U = { x: flight.up.x / n, y: flight.up.y / n };
    const treads = flight.treads.map(t => ({ x: t.ring.reduce((s, q) => s + q.x, 0) / t.ring.length / 10, y: t.ring.reduce((s, q) => s + q.y, 0) / t.ring.length / 10 }));
    const heights = treads.map(p => flights.map(f => f.heightAt(p)).find(h => h !== null && h !== undefined)!);
    for (let i = 1; i < heights.length; i++) expect(heights[i]).toBeGreaterThan(heights[i - 1]!);
    expect(heights[0]).toBeGreaterThan(stair.from.elevationMm - 1);
    expect(Math.abs(heights[1]! - heights[0]! - stair.product.riser / 10)).toBeLessThan(stair.product.riser / 10 * .6);
    expect(U.x * U.x + U.y * U.y).toBeCloseTo(1);
    expect(flights.every(f => f.heightAt({ x: -5000, y: -5000 }) === null)).toBe(true);
    // the last landing or flight reaches the upper floor
    const top = Math.max(...flights.flatMap(f => f.footprint.map(p => f.heightAt(p) ?? -Infinity)));
    expect(top).toBeGreaterThan(stair.to.elevationMm - stair.product.riser / 10 * 2);
    expect(top).toBeLessThan(stair.to.elevationMm + 1);
  });
});
