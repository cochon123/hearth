/**
 * The compiler's roof planes against today's 3D roof, house by house: the height over the eaves at points on a grid inside both.
 *
 *   tsx tools/compiler-compare/roofs.ts [step mm]
 *
 * Today's roof is `buildRoofTopGeometry` (src/three/roof-geometry.ts) on the old house's own roof element, read as a surface: a vertical line through each point meets one of its
 * triangles. The compiler's is a vertical line through the planes of the roof the importer's house compiles to. Heights are over the eaves in both. Where the two roofs have a
 * different outline (the importer rebuilds the outline from the walls and the overhang) only the points in both are compared.
 *
 * This is a tool, not a package: it reads the old 3D code (three.js) and the new compiler.
 */
import { compile } from "../../packages/compiler/src/index";
import { planesOver } from "../../packages/compiler/src/roofs";
import { realHouses } from "../../packages/compiler/scripts/real-houses";
import { buildRoofTopGeometry } from "@/three/roof-geometry";
import type { RoofElement } from "@/core/model/elements";

const step = Number(process.argv[2] ?? 500);

type Tri = { a: [number, number, number]; b: [number, number, number]; c: [number, number, number] };

function oldSurface(roof: RoofElement): Tri[] {
  const g = buildRoofTopGeometry(roof, 0);
  const pos = g.getAttribute("position");
  if (!pos) return [];
  const idx = g.index;
  const n = idx ? idx.count : pos.count;
  const read = (i: number): [number, number, number] => [pos.getX(i) * 1000, pos.getY(i) * 1000, pos.getZ(i) * 1000];
  const out: Tri[] = [];
  for (let i = 0; i + 2 < n; i += 3) out.push({ a: read(idx ? idx.getX(i) : i), b: read(idx ? idx.getX(i + 1) : i + 1), c: read(idx ? idx.getX(i + 2) : i + 2) });
  return out;
}

/** The surface's height (y) over the plan point (x, z), or null. Plan y of the old house is z of the geometry. */
function heightOld(tris: Tri[], x: number, y: number): number | null {
  for (const t of tris) {
    const d = (t.b[2] - t.c[2]) * (t.a[0] - t.c[0]) + (t.c[0] - t.b[0]) * (t.a[2] - t.c[2]);
    if (Math.abs(d) < 1e-9) continue;
    const l1 = ((t.b[2] - t.c[2]) * (x - t.c[0]) + (t.c[0] - t.b[0]) * (y - t.c[2])) / d;
    const l2 = ((t.c[2] - t.a[2]) * (x - t.c[0]) + (t.a[0] - t.c[0]) * (y - t.c[2])) / d;
    const l3 = 1 - l1 - l2;
    if (l1 >= -1e-9 && l2 >= -1e-9 && l3 >= -1e-9) return l1 * t.a[1] + l2 * t.b[1] + l3 * t.c[1];
  }
  return null;
}

function heightNew(planes: { ring: { x: number; y: number; z: number }[]; kind: string }[], eave: number, x: number, y: number): number | null {
  for (const p of planes) {
    const r = p.ring;
    let inside = false;
    for (let i = 0, j = r.length - 1; i < r.length; j = i++) if (r[i]!.y / 10 > y !== r[j]!.y / 10 > y && x < ((r[j]!.x - r[i]!.x) / 10 * (y - r[i]!.y / 10)) / ((r[j]!.y - r[i]!.y) / 10) + r[i]!.x / 10) inside = !inside;
    if (!inside) continue;
    if (p.kind !== "slope") return (r[0]!.z - eave) / 10;
    for (let i = 0; i < r.length; i++)
      for (let j = i + 1; j < r.length; j++)
        for (let k = j + 1; k < r.length; k++) {
          const [a, b, c] = [r[i]!, r[j]!, r[k]!];
          const det = (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);
          if (Math.abs(det) < 1) continue;
          const gx = ((b.z - a.z) * (c.y - a.y) - (b.y - a.y) * (c.z - a.z)) / det;
          const gy = ((b.x - a.x) * (c.z - a.z) - (b.z - a.z) * (c.x - a.x)) / det;
          return (a.z - eave + gx * (x * 10 - a.x) + gy * (y * 10 - a.y)) / 10;
        }
  }
  return null;
}

const area2 = (r: { x: number; y: number }[]) => r.reduce((n, a, i) => n + a.x * r[(i + 1) % r.length]!.y - r[(i + 1) % r.length]!.x * a.y, 0);

interface Stat { n: number; mean: number; max: number; near: number }
function compare(planes: { ring: { x: number; y: number; z: number }[]; kind: string }[], tris: Tri[]): Stat {
  const xs = planes.flatMap((p) => p.ring.map((q) => q.x / 10));
  const ys = planes.flatMap((p) => p.ring.map((q) => q.y / 10));
  let n = 0, sum = 0, max = 0, near = 0;
  for (let x = Math.min(...xs); x <= Math.max(...xs); x += step) {
    for (let y = Math.min(...ys); y <= Math.max(...ys); y += step) {
      const a = heightNew(planes, 0, x, y);
      const b = heightOld(tris, x, y);
      if (a === null || b === null) continue;
      const d = Math.abs(a - b);
      n++; sum += d; max = Math.max(max, d); if (d <= 100) near++;
    }
  }
  return { n, mean: n ? sum / n : 0, max, near: n ? (100 * near) / n : 0 };
}
const fmt = (s: Stat) => `${String(s.n).padStart(5)} pts  mean ${s.mean.toFixed(0).padStart(4)}  max ${s.max.toFixed(0).padStart(5)}  within 100 mm ${s.near.toFixed(0).padStart(3)} %`;

console.log("heights over the eaves, mm. A: the compiler's planes over TODAY's own roof outline (planes only). B: the compiler's roof over the outline it makes from the walls.");
console.log("house                                form    A: on today's outline                                  B: on its own outline");
for (const h of realHouses()) {
  const building = compile(h.doc);
  const olds = Object.values(h.old.elements).filter((e) => e.kind === "roof") as RoofElement[];
  const levels = [...h.old.levels].sort((a, b) => a.elevationMm - b.elevationMm);
  for (const roof of building.roofs) {
    const level = levels[building.storeys.findIndex((s) => s.id === roof.storey)];
    const old = olds.filter((r) => r.levelId === level?.id);
    if (old.length === 0 || roof.planes.length === 0) continue;
    const tris = old.flatMap(oldSurface);
    // A: the same outline as today's roof
    const plates = old.map((r) => {
      const ring = r.polygon.map((p) => ({ x: Math.round(p.x * 10), y: Math.round(p.y * 10) }));
      return { outer: area2(ring) < 0 ? [...ring].reverse() : ring, holes: [] as { x: number; y: number }[][] };
    });
    const pitch = Math.round(Math.tan((old[0]!.pitchDeg * Math.PI) / 180) * 1000);
    const a = planesOver(plates, old[0]!.roofType === "flat" ? "flat" : roof.form, pitch, 0, "x", []);
    const A = compare(a.planes, tris);
    const B = compare(roof.planes.map((p) => ({ ...p, ring: p.ring.map((q) => ({ ...q, z: q.z - roof.eave })) })), tris);
    console.log(`${h.label.padEnd(36)} ${roof.form.padEnd(6)} ${fmt(A)}    ${fmt(B)}`);
  }
}
