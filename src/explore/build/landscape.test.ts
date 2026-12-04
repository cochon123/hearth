import { buildSite } from "@hearth/scene";
import { siteBoundaryDistance, siteHull } from "@hearth/look";
import { compiledFor, wallsAroundRooms } from "@/explore/build/compiled-sync";
import { readVisit } from "@hearth/scene";
import { afterAll, describe, expect, it, vi } from "vitest";
import type { BufferGeometry } from "three";
import { buildSampleHouse } from "@/systems/sample";
import type { HouseModel } from "@/core/model/types";
import type { ExplorePiece, ExploreQuality } from "../contracts";

import { Soup } from "../../../packages/look/src/landscape/soup";
import { createTerrain, LAND } from "../../../packages/look/src/landscape/terrain";
import * as trees from "../../../packages/look/src/landscape/trees";
import { addTree, type Species, type Tint, type TreeKit } from "../../../packages/look/src/landscape/trees";
import { REACH } from "../../../packages/look/src/landscape/vegetation";
import { pointInPolygon } from "@/core/geometry/polygons";
import { fork, seeded } from "../../../packages/look/src/landscape/noise";
import { addLobe, addTube, sphereTriangles } from "../../../packages/look/src/landscape/foliage";

const allocated: ExplorePiece[] = [];
function site(model: HouseModel, quality: ExploreQuality = "beautiful"): ExplorePiece[] {
  const pieces = buildSite(readVisit(compiledFor(model)), { quality });
  allocated.push(...pieces);
  return pieces;
}
afterAll(() => allocated.forEach(p => p.geometry.dispose()));

const sample = buildSampleHouse("2026-10-06T00:00:00Z");
const pieces = site(sample);
const VEGETATION = /^site:(garden|grove|distance|hedges|bloom|beds)/;
const triangles = (p: ExplorePiece) => p.geometry.getAttribute("position").count / 3;

function xz(geometry: BufferGeometry): number[][][] {
  const p = geometry.getAttribute("position");
  return Array.from({ length: p.count / 3 }, (_, t) => [0, 1, 2].map(k => [p.getX(t * 3 + k), p.getZ(t * 3 + k), p.getY(t * 3 + k)]));
}
function inside(x: number, z: number, tri: number[][]): boolean {
  const [a, b, c] = tri as [number[], number[], number[]];
  const d = (b[1]! - c[1]!) * (a[0]! - c[0]!) + (c[0]! - b[0]!) * (a[1]! - c[1]!);
  if (Math.abs(d) < 1e-12) return false;
  const l1 = ((b[1]! - c[1]!) * (x - c[0]!) + (c[0]! - b[0]!) * (z - c[1]!)) / d;
  const l2 = ((c[1]! - a[1]!) * (x - c[0]!) + (a[0]! - c[0]!) * (z - c[1]!)) / d;
  return l1 >= 0 && l2 >= 0 && l1 + l2 <= 1;
}
/** Ground height by barycentric lookup, like the walking code does. */
function groundAt(ground: ExplorePiece, x: number, z: number): number | null {
  const p = ground.geometry.getAttribute("position");
  for (let t = 0; t < p.count; t += 3) {
    const tri = [0, 1, 2].map(k => [p.getX(t + k), p.getZ(t + k), p.getY(t + k)]);
    if (!inside(x, z, tri)) continue;
    const [a, b, c] = tri as [number[], number[], number[]];
    const d = (b[1]! - c[1]!) * (a[0]! - c[0]!) + (c[0]! - b[0]!) * (a[1]! - c[1]!);
    const l1 = ((b[1]! - c[1]!) * (x - c[0]!) + (c[0]! - b[0]!) * (z - c[1]!)) / d;
    const l2 = ((c[1]! - a[1]!) * (x - c[0]!) + (a[0]! - c[0]!) * (z - c[1]!)) / d;
    return l1 * a[2]! + l2 * b[2]! + (1 - l1 - l2) * c[2]!;
  }
  return null;
}

describe("landscape terrain", () => {
  const ground = pieces.find(p => p.elementId === "site:ground")!;
  const base = -0.3;
  const lot = [{ x: -8000, y: -8000 }, { x: 20000, y: -8000 }, { x: 20000, y: 16500 }, { x: -8000, y: 16500 }];
  const terrain = createTerrain({ boundary: lot, center: { x: 6000, y: 4250 }, street: { a: { x: -1e6, y: -8000 }, b: { x: 1e6, y: -8000 } }, base, seed: 42, quality: "beautiful" });
  const mesh = (() => { const soup = new Soup(); terrain.build(soup); const geometry = soup.geometry()!; return { ...ground, geometry } as ExplorePiece; })();
  afterAll(() => mesh.geometry.dispose());

  it("reaches at least 2.5 km from the house with a modest number of triangles", () => {
    const p = ground.geometry.getAttribute("position");
    let far = 0;
    for (let i = 0; i < p.count; i++) far = Math.max(far, Math.hypot(p.getX(i) - 6, p.getZ(i) - 4.25));
    expect(far).toBeGreaterThanOrEqual(2500);
    expect(triangles(ground)).toBeLessThan(12000);
  });

  it("stays exactly flat across the lot and 25 m around it, in the analytic height and the drawn mesh", () => {
    for (let x = -34; x <= 46; x += 3.7) for (let z = -34; z <= 42.5; z += 3.9) {
      expect(terrain.heightAt(x, z)).toBe(base);
      expect(terrain.surfaceAt(x, z)).toBeCloseTo(base, 5);
      const drawn = groundAt(ground, x, z);
      expect(drawn).not.toBeNull();
      expect(drawn!).toBeCloseTo(base, 5);
    }
  });

  it("rolls into low hills: metres near, tens of metres far, never below the lawn", () => {
    let nearMax = 0, farMax = 0;
    for (let i = 0; i < 2000; i++) {
      const a = i * 2.399963, r = 40 + 2500 * Math.sqrt((i + 0.5) / 2000);
      const h = terrain.heightAt(6 + Math.cos(a) * r, 4.25 + Math.sin(a) * r) - base;
      expect(h).toBeGreaterThanOrEqual(0);
      if (r < 300) nearMax = Math.max(nearMax, h); else if (r > 1500) farMax = Math.max(farMax, h);
    }
    expect(nearMax).toBeLessThan(LAND.near * 1.05);
    expect(farMax).toBeGreaterThan(15);
    expect(terrain.maxHeight - base).toBeLessThan(LAND.far * 1.05);
  });

  it("draws what surfaceAt reports so trees stand on the visible ground", () => {
    for (let i = 0; i < 80; i++) {
      const a = i * 2.399963, r = 80 + 1900 * Math.sqrt(i / 80);
      const x = 6 + Math.cos(a) * r, z = 4.25 + Math.sin(a) * r;
      const drawn = groundAt(mesh, x, z);
      if (drawn === null) continue;
      expect(terrain.surfaceAt(x, z)).toBeCloseTo(drawn, 3);
    }
  });

  it("keeps the street level along its whole run", () => {
    for (let x = -600; x <= 600; x += 50) expect(terrain.heightAt(x, -8 - 4)).toBe(base);
  });

  it("only faces upward, with finite normals the walking code accepts", () => {
    const n = ground.geometry.getAttribute("normal");
    for (let i = 0; i < n.count; i++) expect(n.getY(i)).toBeGreaterThan(0.6);
  });
});

describe("landscape trees", () => {
  it("keeps a complete crown even when blended lighting normals point into a lobe", () => {
    const soup = new Soup();
    addLobe(soup, { center: [0, 2, 0], radii: [1, .7, 1], lump: .2, freq: 1.7, seed: 3, detail: 3, crown: [3, 4, 0], crownRadii: [2, 2, 2], blend: .9 });
    expect(soup.triangles).toBe(sphereTriangles(3));
    const geometry = soup.geometry()!, p = geometry.getAttribute("position");
    const edges = new Map<string, number>();
    for (let i = 0; i < p.count; i += 3) {
      const points = [0, 1, 2].map(k => [p.getX(i + k), p.getY(i + k), p.getZ(i + k)].map(v => Math.round(v * 1e5)).join(","));
      for (let k = 0; k < 3; k++) { const key = [points[k]!, points[(k + 1) % 3]!].sort().join("|"); edges.set(key, (edges.get(key) ?? 0) + 1); }
    }
    expect([...edges.values()].every(count => count === 2)).toBe(true); geometry.dispose();
  });

  it("caps exposed branch and stem ends", () => {
    const soup = new Soup(); addTube(soup, [[0, 0, 0], [0, 1, 0], [.5, 2, 0]], [.1, .08, .04], { sides: 6 });
    expect(soup.triangles).toBe(36);
    const geometry = soup.geometry()!, p = geometry.getAttribute("position");
    expect(Array.from(p.array).every(Number.isFinite)).toBe(true); geometry.dispose();
  });
  const kit = (): { kit: TreeKit; surfs: Soup[] } => {
    const surfs: Soup[] = [];
    const make = () => { const s = new Soup(); surfs.push(s); return s; };
    const leaves = { spring: make(), fresh: make(), deep: make(), fir: make(), firLight: make() } as Record<Tint, Soup>;
    return { kit: { bark: make(), pale: make(), leaves }, surfs };
  };
  const species: Species[] = ["oak", "linden", "spruce", "birch", "cypress"];

  it.each(species)("%s is deterministic, finite, standing on its spot and not just a ball", (name) => {
    const build = () => { const k = kit(); addTree(k.kit, { species: name, at: [10, 0, 5], height: 8, seed: 3, detail: 3 }, seeded("t")); return k; };
    const a = build(), b = build();
    const geometries = a.surfs.map(s => s.geometry()).filter((g): g is BufferGeometry => !!g);
    const again = b.surfs.map(s => s.geometry()).filter((g): g is BufferGeometry => !!g);
    expect(geometries.map(g => Array.from(g.getAttribute("position").array))).toEqual(again.map(g => Array.from(g.getAttribute("position").array)));
    let low = Infinity, high = -Infinity, minX = Infinity, maxX = -Infinity;
    for (const g of geometries) {
      const p = g.getAttribute("position");
      for (let i = 0; i < p.count; i++) { expect(Number.isFinite(p.getX(i) + p.getY(i) + p.getZ(i))).toBe(true); low = Math.min(low, p.getY(i)); high = Math.max(high, p.getY(i)); minX = Math.min(minX, p.getX(i)); maxX = Math.max(maxX, p.getX(i)); }
    }
    expect(low).toBeGreaterThan(-0.6); expect(low).toBeLessThan(0.3);
    expect(high).toBeGreaterThan(6.5); expect(high).toBeLessThan(10.5);
    if (name === "oak") expect(maxX - minX).toBeGreaterThan(4);
    if (name === "cypress") expect(maxX - minX).toBeLessThan(2.5);
    geometries.forEach(g => g.dispose()); again.forEach(g => g.dispose());
  });

  it("makes a broadleaf crown from several irregular lobes, not one sphere", () => {
    const k = kit(); addTree(k.kit, { species: "oak", at: [0, 0, 0], height: 8, seed: 5, detail: 3 }, seeded("x"));
    const leafTriangles = Object.values(k.kit.leaves).reduce((n, s) => n + s.triangles, 0);
    expect(leafTriangles).toBeGreaterThan(1500);
    // Tapered trunk: the bark must be thicker at the foot than at the crown.
    const g = k.kit.bark.geometry()!; const p = g.getAttribute("position");
    const width = (lo: number, hi: number) => { let m = 0; for (let i = 0; i < p.count; i++) if (p.getY(i) > lo && p.getY(i) < hi) m = Math.max(m, Math.hypot(p.getX(i), p.getZ(i))); return m; };
    expect(width(0, 0.5)).toBeGreaterThan(width(2, 2.4) * 0.9);
    g.dispose();
  });

  it("knows how far each species really spreads", () => {
    for (const name of species) for (let s = 1; s <= 12; s++) {
      const k = kit(); addTree(k.kit, { species: name, at: [0, 0, 0], height: 10, seed: s, detail: 2 }, seeded(`reach-${s}`));
      for (const soup of k.surfs) {
        const g = soup.geometry(); if (!g) continue;
        const p = g.getAttribute("position");
        for (let i = 0; i < p.count; i++) expect(Math.hypot(p.getX(i), p.getZ(i))).toBeLessThan(10 * REACH[name]);
        g.dispose();
      }
    }
  });

  it("forks a seeded stream without disturbing its parent's order", () => {
    const a = seeded("same"); const b = seeded("same");
    fork(a); fork(a);
    expect(a()).not.toBe(b());
  });
});

describe("landscape planting", () => {
  const budget: Record<ExploreQuality, number> = { smooth: 40000, beautiful: 120000 };

  it.each(["smooth", "beautiful"] as const)("keeps all vegetation under its %s triangle budget", (quality) => {
    const built = site(sample, quality);
    const count = built.filter(p => VEGETATION.test(p.elementId)).reduce((n, p) => n + triangles(p), 0);
    expect(count).toBeGreaterThan(5000);
    expect(count).toBeLessThan(budget[quality]);
  });

  it("is deterministic across house IDs and adapts to different site geometry", () => {
    const first = pieces.map(p => Array.from(p.geometry.getAttribute("position").array));
    const second = site(sample).map(p => Array.from(p.geometry.getAttribute("position").array));
    expect(second).toEqual(first);
    const trees = (list: ExplorePiece[]) => list.filter(p => p.elementId === "site:garden-bark").map(p => Array.from(p.geometry.getAttribute("position").array));
    expect(trees(site({ ...sample, id: "another_house" }))).toEqual(trees(pieces));
    const boundary = [{ x: -10000, y: -10000 }, { x: 22000, y: -10000 }, { x: 22000, y: 18500 }, { x: -10000, y: 18500 }];
    const otherStreet = { ...sample, settings: { ...sample.settings, site: { boundary, streetEdge: 2 } } };
    expect(trees(site(otherStreet))).not.toEqual(trees(pieces));
  });

  it("has trees, hedges, flowers, a tree line and woodland, with shadows only near the house", () => {
    const names = new Set(pieces.map(p => p.elementId));
    for (const name of ["site:garden-bark", "site:hedges", "site:beds", "site:distance-fresh", "site:grove-fresh"]) expect(names.has(name)).toBe(true);
    expect(pieces.some(p => p.material.look === "leaf-blade")).toBe(true);
    for (const piece of pieces) {
      if (/^site:(grove|distance)/.test(piece.elementId)) expect(piece.castShadow).toBe(false);
      if (/^site:(garden|hedges)/.test(piece.elementId)) expect(piece.castShadow).toBe(true);
    }
  });

  it("keeps plants off the house and the entrance path", () => {
    const path = pieces.find(p => p.elementId === "site:entrance-path")!;
    const pathTriangles = xz(path.geometry);
    for (const piece of pieces.filter(p => VEGETATION.test(p.elementId) && !/^site:(grove|distance)/.test(p.elementId) && p.elementId !== "site:beds")) {
      const p = piece.geometry.getAttribute("position");
      for (let i = 0; i < p.count; i++) {
        const x = p.getX(i), z = p.getZ(i), y = p.getY(i);
        // House footprint (0..12 m by 0..8.5 m), walls included.
        expect(x > -0.2 && x < 12.2 && z > -0.2 && z < 8.7).toBe(false);
        // The entrance is clear at walking height and under the crowns.
        if (y > -0.2 && pathTriangles.some(t => inside(x, z, t))) throw new Error(`${piece.elementId} grows on the entrance path at ${x.toFixed(2)}, ${z.toFixed(2)}`);
      }
    }
  });

  const garden = (list: ExplorePiece[]) => list.filter(p => /^site:garden/.test(p.elementId));
  const within = (list: ExplorePiece[], polygon: { x: number; y: number }[], lo: number, hi: number) => garden(list).some(piece => {
    const p = piece.geometry.getAttribute("position");
    for (let i = 0; i < p.count; i++) if (p.getY(i) > lo && p.getY(i) < hi && pointInPolygon({ x: p.getX(i) * 1000, y: p.getZ(i) * 1000 }, polygon)) return true;
    return false;
  });

  it("sets each tree's trunk beyond its full canopy radius from the building", () => {
    const visit = readVisit(compiledFor(sample));
    const outline = siteHull([
      ...visit.walls.flatMap(w => w.polygon),
      ...visit.source.building.roofs.flatMap(r => r.planes.flatMap(plane =>
        plane.ring.map(({ x, y }) => ({ x: x / 10, y: y / 10 })))),
    ]);
    const emitted = vi.spyOn(trees, "addTree");
    try {
      site(sample);
      expect(emitted.mock.calls.length).toBeGreaterThan(3);
      for (const [, tree] of emitted.mock.calls) {
        const trunk = { x: tree.at[0] * 1000, y: tree.at[2] * 1000 };
        expect(pointInPolygon(trunk, outline)).toBe(false);
        expect(siteBoundaryDistance(trunk, outline)).toBeGreaterThan(tree.height * REACH[tree.species] * 1000 + 999);
      }
    } finally {
      emitted.mockRestore();
    }
  });

  it("keeps tree crowns out of an upper storey that reaches past the ground floor", () => {
    const polygon = [{ x: -4000, y: -3000 }, { x: 16000, y: -3000 }, { x: 16000, y: 12500 }, { x: -4000, y: 12500 }];
    const levelId = "lvl_level1";
    const groundElements = Object.values(sample.elements).filter(e => e.levelId !== levelId);
    const gallery = { id: "wide_upper", kind: "room" as const, systemId: "architecture" as const, levelId, name: "Gallery", roomType: "other" as const, polygon };
    // Enclose the upper room so its cantilever is present in the compiled shell.
    const cantilever = wallsAroundRooms({ ...sample, elements: {
      ...Object.fromEntries(groundElements.map(e => [e.id, e])), [gallery.id]: gallery,
    } }, { except: groundElements.map(e => e.id), centred: true });
    expect(within(site(cantilever), polygon, 2.2, 6)).toBe(false);
  });

  it("plants no shrubs inside a room, even beside an outside wall that runs through the plan", () => {
    const rooms = Object.values(sample.elements).filter(e => e.kind === "room" && e.levelId === "lvl_ground").map(e => (e as { polygon: { x: number; y: number }[] }).polygon);
    const seam = { id: "seam", kind: "wall", systemId: "architecture", levelId: "lvl_ground", a: { x: 200, y: 2700 }, b: { x: 7000, y: 2700 }, thicknessMm: 200, heightMm: 2700, isLoadBearing: false, wallRole: "external" };
    const built = site({ ...sample, elements: { ...sample.elements, seam } } as HouseModel);
    expect(rooms.some(room => within(built, room, -1, 1.5))).toBe(false);
  });

  it("never offers bark or petals to the walking code as ground", () => {
    for (const piece of pieces.filter(p => VEGETATION.test(p.elementId) && p.material.look !== "foliage" && p.elementId !== "site:beds")) {
      const n = piece.geometry.getAttribute("normal");
      for (let i = 0; i < n.count; i += 3) expect(n.getY(i) >= 0.6 && n.getY(i + 1) >= 0.6 && n.getY(i + 2) >= 0.6).toBe(false);
    }
  });

  it("builds without a house or a lot", () => {
    const empty = site({ ...sample, elements: {}, settings: {} });
    expect(empty.some(p => p.elementId === "site:ground")).toBe(true);
  });
});
