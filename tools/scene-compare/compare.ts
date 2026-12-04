/**
 * Today's 3D and the scene package's 3D of the same house, at the same camera, side by side as pictures.
 *
 *   hearth-heavy tsx tools/scene-compare/compare.ts <out dir> [label filter...]
 *
 * Today's 3D is React (`src/three`, react-three-fiber): it cannot be drawn without the app. What this tool draws as "today" is what that code builds, made by the same functions, called in
 * plain three.js: the wall boxes around the openings and the extruded runs with their joins (`wallBoxesMinusOpenings`, `wallRunPolygon`, `findWallJoins`), the 80 mm floor slab of each room,
 * the roof (`buildRoofGeometry`), the glass and the door leaves where they stand. Its stair flights are not drawn (they are laid out inside a React component); its stairwell holes are left
 * out with them. The tool reads `src/three` and never changes it.
 *
 * One script, one Chrome at a time: it starts Chrome for each picture, waits for it to finish, and ends no process it did not start. Run it under `hearth-heavy`.
 */
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { buildSync } from "esbuild";
import { BoxGeometry, BufferGeometry, ExtrudeGeometry, Matrix4, Quaternion, Shape, Vector3 } from "three";
import { toEngine, STAMP } from "@hearth/model/adapter";
import { compile } from "../../packages/compiler/src/index";
import { loadDoc, SLICE_HOUSES } from "../../packages/compiler/src/houses";
import { structureHouse } from "../../packages/compiler/src/testing";
import { realHouses } from "../../packages/compiler/scripts/real-houses";
import { buildScene, describeScene, DEFAULT_PALETTE } from "../../packages/scene/src/index";
import { findWallJoins, wallRunPolygon } from "@/core/geometry/walls";
import { pointAlongSegment } from "@/core/geometry/segments";
import { isDoor, isRoof, isRoom, isWall, isWindow } from "@/core/model/guards";
import { sortedLevels, type HouseModel } from "@/core/model/types";
import type { DoorElement, RoofElement, RoomElement, WallElement, WindowElement } from "@/core/model/elements";
import { wallBoxesMinusOpenings, type OpeningCut } from "../../src/three/geometry";
import { buildRoofGeometry } from "../../src/three/roof-geometry";
import { planPolygonForShape } from "../../src/three/winding";
import { scenePaintFor } from "../../src/three/scene-paint";

interface Item { positions: number[]; normals: number[]; color: string; opacity?: number }

const out = resolve(process.argv[2] ?? "scene-compare-out");
const filter = process.argv.slice(3);
mkdirSync(out, { recursive: true });

const paint = scenePaintFor("light");

function item(g: BufferGeometry, color: string, opacity?: number): Item {
  const flat = g.index ? g.toNonIndexed() : g;
  flat.computeVertexNormals();
  return { positions: Array.from(flat.getAttribute("position").array), normals: Array.from(flat.getAttribute("normal").array), color, ...(opacity !== undefined ? { opacity } : {}) };
}

function extrude(polygon: { x: number; y: number }[], bottomMm: number, heightMm: number): BufferGeometry | null {
  if (polygon.length < 3 || heightMm < 0.5) return null;
  const pts = planPolygonForShape(polygon);
  const shape = new Shape();
  shape.moveTo(pts[0]!.x * 0.001, pts[0]!.y * 0.001);
  for (let i = 1; i < pts.length; i++) shape.lineTo(pts[i]!.x * 0.001, pts[i]!.y * 0.001);
  shape.closePath();
  const g = new ExtrudeGeometry(shape, { depth: heightMm * 0.001, bevelEnabled: false });
  g.rotateX(-Math.PI / 2);
  g.translate(0, bottomMm * 0.001, 0);
  return g;
}

function boxAlong(a: { x: number; y: number }, b: { x: number; y: number }, bottomMm: number, h: number, thick: number): BufferGeometry {
  const len = Math.hypot(b.x - a.x, b.y - a.y);
  const g = new BoxGeometry(len * 0.001, h * 0.001, thick * 0.001);
  const dir = new Vector3(b.x - a.x, 0, b.y - a.y).normalize();
  const q = new Quaternion().setFromUnitVectors(new Vector3(1, 0, 0), dir);
  g.applyMatrix4(new Matrix4().compose(new Vector3(((a.x + b.x) / 2) * 0.001, (bottomMm + h / 2) * 0.001, ((a.y + b.y) / 2) * 0.001), q, new Vector3(1, 1, 1)));
  return g;
}

/** What today's 3D builds of an old house, as items. */
function todayItems(model: HouseModel): Item[] {
  const items: Item[] = [];
  for (const level of sortedLevels(model)) {
    const els = Object.values(model.elements).filter((e) => e.levelId === level.id);
    const walls = els.filter(isWall) as WallElement[];
    const rooms = els.filter(isRoom) as RoomElement[];
    const roofs = els.filter(isRoof) as RoofElement[];
    const doors = els.filter(isDoor) as DoorElement[];
    const windows = els.filter(isWindow) as WindowElement[];
    const elev = level.elevationMm;
    const cuts = new Map<string, OpeningCut[]>();
    for (const o of [...doors, ...windows]) {
      const c: OpeningCut = { kind: isDoor(o) ? "door" : "window", offsetMm: o.offsetMm, widthMm: o.widthMm, heightMm: o.heightMm, sillHeightMm: isWindow(o) ? o.sillHeightMm : 0 };
      cuts.set(o.wallId, [...(cuts.get(o.wallId) ?? []), c]);
    }
    const joins = findWallJoins(walls);
    for (const wall of walls) {
      const len = Math.hypot(wall.b.x - wall.a.x, wall.b.y - wall.a.y);
      const color = wall.wallRole === "external" ? paint.wallExternal : paint.wallInternal;
      for (const box of wallBoxesMinusOpenings(len, wall.heightMm, cuts.get(wall.id) ?? [])) {
        const h = box.topMm - box.bottomMm;
        const full = box.bottomMm <= 0.5 && Math.abs(box.topMm - wall.heightMm) < 0.5;
        let g: BufferGeometry | null = null;
        if (full && box.endMm - box.startMm >= 8 && h >= 0.5) {
          const j = joins.get(wall.id);
          g = extrude(wallRunPolygon(wall.a, wall.b, wall.thicknessMm, box.startMm, box.endMm, j?.atA, j?.atB), elev + box.bottomMm, h);
        } else {
          const a = pointAlongSegment(wall.a, wall.b, box.startMm);
          const b = pointAlongSegment(wall.a, wall.b, box.endMm);
          if (Math.hypot(b.x - a.x, b.y - a.y) >= 8) g = boxAlong(a, b, elev + box.bottomMm, h, wall.thicknessMm);
        }
        if (g) items.push(item(g, color));
      }
    }
    // windows: glass across the opening; doors: the leaf as a thin box
    for (const o of [...windows, ...doors]) {
      const wall = model.elements[o.wallId];
      if (!wall || !isWall(wall)) continue;
      const a = pointAlongSegment(wall.a, wall.b, o.offsetMm);
      const b = pointAlongSegment(wall.a, wall.b, o.offsetMm + o.widthMm);
      const sill = isWindow(o) ? o.sillHeightMm : 0;
      if (isDoor(o) && o.doorType === "opening") continue;
      items.push(item(boxAlong(a, b, elev + sill, o.heightMm, isWindow(o) ? 40 : 42), isWindow(o) ? "#9ec4d4" : "#8a6a4e", isWindow(o) ? 0.45 : undefined));
    }
    for (const room of rooms) {
      const pts = planPolygonForShape(room.polygon);
      if (pts.length < 3) continue;
      const g = extrude(room.polygon, elev, 80);
      if (g) items.push(item(g, "#7a624e"));
    }
    for (const roof of roofs) {
      const g = buildRoofGeometry(roof, elev + level.heightMm);
      if (g.getAttribute("position")) items.push(item(g, roof.roofType === "flat" ? paint.roofFlat : paint.roofPitched));
    }
  }
  return items;
}

/** The scene package's meshes, painted as today's are so that a picture differs in what is built and not in paint. */
function sceneItems(building: ReturnType<typeof compile>): Item[] {
  const palette = { ...DEFAULT_PALETTE, floor: { ...DEFAULT_PALETTE.floor, color: "#7a624e" }, wall: { ...DEFAULT_PALETTE.wall, color: paint.wallExternal }, door: { ...DEFAULT_PALETTE.door, color: "#8a6a4e" } };
  return describeScene(buildScene(building, { palette })).map((m) => {
    const p = palette[m.data.role];
    return { positions: m.positions, normals: m.normals, color: p.color, ...(p.opacity !== undefined ? { opacity: p.opacity } : {}) };
  });
}

interface Entry { label: string; model: HouseModel; doc: ReturnType<typeof loadDoc> }
const entries: Entry[] = [];
for (const name of SLICE_HOUSES) {
  const doc = loadDoc(name);
  entries.push({ label: `slice-${name}`, model: toEngine(doc, { stamp: STAMP, id: name }), doc });
}
// the slice house with a post and two beams (the posts and beams of the model's v1.4): today's 3D has no such thing, so its side shows the walls and floors only
{
  const doc = structureHouse().head;
  entries.push({ label: "slice-structure", model: toEngine(doc, { stamp: STAMP, id: "slice" }), doc });
}
// the imported houses are made only when a picture of one is asked for: importing all of them is the heavy part
if (filter.length === 0 || filter.some((f) => !f.startsWith("slice-"))) for (const h of realHouses()) if (filter.length === 0 || filter.some((f) => h.label.replace(":", "-").includes(f))) entries.push({ label: h.label.replace(":", "-"), model: h.old, doc: h.doc });

// The page, bundled once.
const dir = mkdtempSync(join(tmpdir(), "scene-compare-"));
const bundle = join(dir, "page.js");
buildSync({ entryPoints: [resolve(import.meta.dirname, "page.ts")], bundle: true, format: "iife", outfile: bundle, platform: "browser", logLevel: "silent", minify: true });
const pageJs = readFileSync(bundle, "utf8");

const VIEWS = [
  { dir: [-0.55, 0.75, 1.0] as [number, number, number], fov: 32 },
  { dir: [0.9, 0.55, -0.7] as [number, number, number], fov: 32 },
];
const chrome = process.env.CHROME ?? "google-chrome";
let n = 0;
for (const e of entries) {
  if (filter.length > 0 && !filter.some((f) => e.label.includes(f))) continue;
  const building = compile(e.doc);
  const data = { today: todayItems(e.model), scene: sceneItems(building), views: VIEWS, labels: [`Today's 3D: ${e.label} (walls, floors, roof, glass; no stairs)`, "packages/scene: walls, caps, crowns, floors (edge in the wall's material), roofs, stairs, glass, posts, beams"] };
  const html = join(dir, `${n}.html`);
  writeFileSync(html, `<!doctype html><meta charset="utf-8"><title>wait</title><body><script>window.DATA=${JSON.stringify(data)}</script><script>${pageJs}</script></body>`);
  const png = join(out, `${e.label.replace(/[^a-z0-9._-]/gi, "_")}.png`);
  if (process.env.SCENE_COMPARE_NO_CHROME) {
    console.log(`data for ${e.label}: today ${data.today.length} meshes, scene ${data.scene.length}`);
    n++;
    continue;
  }
  try {
    execFileSync(chrome, ["--headless=new", "--no-sandbox", "--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--hide-scrollbars", "--disable-dev-shm-usage", "--disable-extensions", "--disable-background-networking", "--renderer-process-limit=1", "--js-flags=--max-old-space-size=512", `--user-data-dir=${join(dir, `p${n}`)}`, "--virtual-time-budget=4000", `--screenshot=${png}`, "--window-size=1480,1100", `file://${html}`], { stdio: "ignore", timeout: 120_000 });
    console.log(png);
  } catch {
    console.log(`no picture for ${e.label}`);
  }
  n++;
}
