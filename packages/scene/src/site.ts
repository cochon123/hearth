import type { Pt } from "@hearth/compiler";
import type { Quality, LookId, LandscapePiece } from "@hearth/look";
import { siteBoundaryDistance as distanceToPolygonBoundary, siteBounds as polygonBounds, siteArea as signedPolygonArea, siteSegmentDistance as distanceToSegment, siteAlong as pointAlongSegment, siteProject as projectPointOnSegment, SitePieces as Pieces, siteBox as addBox, siteLoft as addLoft, sitePlate as addPlate, sitePoint as planAt, type SiteSurface as Surf, type SiteVector as V3, siteHull as convexHull, siteMiter as miterPoint, routeSitePath, siteEdges as lotEdges, addVegetation, createTerrain, type ExteriorWall, type Opening, type SitePath, landscapeRandom as seeded, landscapeSeed as seedOf, SoupSet } from "@hearth/look";
import type { VisitBuilding } from "./visit";
import { siteGrade, visitEntrance, visitLot, outsideNormal, basementCuts, basementWindowWells, buildWindowWells } from "./site-facts";
type Point2 = Pt;
/** Site and garden read only compiler products, in the visit's millimetre frame. */
export interface SiteOptions { quality: Quality; lite?: boolean; hiddenIds?: ReadonlySet<string> }
/** How far the street runs either way before it vanishes into the haze, plan mm. */
const STREET_REACH = 1200000;

const comparePoint = (a: Pt, b: Pt) => a.x - b.x || a.y - b.y;
const compareOpening = (a: Opening, b: Opening) => comparePoint(a.p, b.p) || comparePoint(a.n, b.n);

/** Offline, deterministic yard with entrance paths, street, terraces and planting. */
export function buildSite(visit: VisitBuilding, { quality, lite, hiddenIds }: SiteOptions): LandscapePiece[] {
  const pieces = new Pieces();
  const soups = new SoupSet();
  const surf = (name: string, look: LookId, castShadow = true, color?: string) => pieces.surf({
    elementId: `site:${name}`, levelId: null, layer: "site", material: { look, color }, castShadow, receiveShadow: true,
  });
  const grade = siteGrade(visit);
  const level = grade.level;
  const walls = level ? visit.walls.filter(w => w.levelId === level.id && !hiddenIds?.has(w.id)) : [];
  const rooms = level ? visit.rooms.filter(r => r.levelId === level.id) : [];
  const all = [...rooms.flatMap(r => r.polygon), ...walls.flatMap(w => [w.a, w.b])];
  const box = polygonBounds(all);
  const center = box ? { x: (box.min.x + box.max.x) / 2, y: (box.min.y + box.max.y) / 2 } : { x: 0, y: 0 };
  const footprint = convexHull(all);
  const building = visit.source.building;
  const canopy = convexHull([...footprint, ...visit.walls.filter(w => w.elevationMm >= (level?.elevationMm ?? 0)).flatMap(w => w.polygon), ...building.roofs.filter(r => r.eave / 10 >= (level?.elevationMm ?? 0)).flatMap(r => r.planes.flatMap(p => p.ring.map(q => ({ x: q.x / 10, y: q.y / 10 })))), ...building.posts.filter(p => p.z1 / 10 >= (level?.elevationMm ?? 0)).flatMap(p => p.ring.map(q => ({ x: q.x / 10, y: q.y / 10 }))) ]);
  const bounds = polygonBounds(footprint) ?? { min: { x: -5000, y: -5000 }, max: { x: 5000, y: 5000 } };
  const base = grade.y;
  const wells = basementWindowWells(visit, hiddenIds);
  const doors = level ? visit.openings.filter(o => o.levelId === level.id && o.kind === "door" && !hiddenIds?.has(o.id)).flatMap(door => {
    const wall = walls.find(w => w.openings.includes(door));
    if (!wall || wall.wallRole !== "external" || door.doorType === "opening") return [];
    const p = pointAlongSegment(wall.a, wall.b, door.offsetMm + door.widthMm / 2);
    const n = outsideNormal(visit, wall);
    return [{ door, wall, p: { x: p.x + n.x * wall.thicknessMm / 2, y: p.y + n.y * wall.thicknessMm / 2 }, n }];
  }) : [];
  doors.sort(compareOpening);
  const windows: Opening[] = level ? visit.openings.filter(o => o.levelId === level.id && o.kind === "window" && !hiddenIds?.has(o.id)).flatMap(window => {
    const wall = walls.find(w => w.openings.includes(window));
    if (!wall || wall.wallRole !== "external") return [];
    const p = pointAlongSegment(wall.a, wall.b, window.offsetMm + window.widthMm / 2);
    const n = outsideNormal(visit, wall);
    return [{ p: { x: p.x + n.x * wall.thicknessMm / 2, y: p.y + n.y * wall.thicknessMm / 2 }, n }];
  }) : [];
  windows.sort(compareOpening);
  const exteriorWalls: ExteriorWall[] = walls.filter(w => w.wallRole === "external").map(w => ({ a: w.a, b: w.b, thicknessMm: w.thicknessMm, n: outsideNormal(visit, w) }));
  for (const wall of exteriorWalls) {
    if (comparePoint(wall.a, wall.b) > 0) [wall.a, wall.b] = [wall.b, wall.a];
  }
  exteriorWalls.sort((a, b) => comparePoint(a.a, b.a) || comparePoint(a.b, b.b) ||
    a.thicknessMm - b.thicknessMm || comparePoint(a.n, b.n));
  const site = visitLot(visit);
  const boundary = (site?.boundary && site.boundary.length >= 3) ? site.boundary : [
    { x: bounds.min.x - 8000, y: bounds.min.y - 8000 }, { x: bounds.max.x + 8000, y: bounds.min.y - 8000 },
    { x: bounds.max.x + 8000, y: bounds.max.y + 8000 }, { x: bounds.min.x - 8000, y: bounds.max.y + 8000 },
  ];
  const lot = { ...site, boundary };
  const frontId = visitEntrance(visit, hiddenIds)?.door.id;
  const main = doors.find(entry => entry.door.id === frontId) ?? [...doors].sort((a, b) => b.door.widthMm - a.door.widthMm)[0];
  if (!(site?.boundary && site.boundary.length >= 3) && main) {
    lot.streetEdge = boundary.reduce((best, a, i) => distanceToSegment(main.p, a, boundary[(i + 1) % boundary.length]!) < distanceToSegment(main.p, boundary[best]!, boundary[(best + 1) % boundary.length]!) ? i : best, 0);
  }
  const front = lotEdges(lot).find(e => e.side === "front")!;
  // Always traverse from the street in the same winding, even if the survey
  // stored its first vertex or winding differently.
  const positive = signedPolygonArea(boundary) > 0;
  const start = front.index + (positive ? 0 : 1);
  const ordered = boundary.map((_, i) => boundary[(start + (positive ? i : -i) + boundary.length) % boundary.length]!);
  const edges = lotEdges({ boundary: ordered, streetEdge: 0 });
  const street = edges[0]!;
  const dx = street.b.x - street.a.x; const dy = street.b.y - street.a.y; const length = Math.hypot(dx, dy) || 1;
  const outward = { x: dy / length, y: -dx / length };
  const frontMid = { x: (street.a.x + street.b.x) / 2, y: (street.a.y + street.b.y) / 2 };
  const farA = { x: frontMid.x - dx / length * STREET_REACH, y: frontMid.y - dy / length * STREET_REACH };
  const farB = { x: frontMid.x + dx / length * STREET_REACH, y: frontMid.y + dy / length * STREET_REACH };
  const gardenSeed = JSON.stringify({
    footprint, canopy, boundary: ordered, base,
    openings: [...doors.map(({ p, n }) => ({ p, n })), ...windows],
  });
  const seed = seedOf(gardenSeed);
  const terrain = createTerrain({ boundary, center, street: { a: farA, b: farB }, base, seed, quality, holes: [...basementCuts(visit), ...wells.map(well => well.hole)] });
  terrain.build(soups.soup("ground", "grass", grade.basement));
  buildWindowWells(wells, pieces);
  strip(surf("pavement", "paving", false), farA, farB, outward, 0, 1800, base + 0.005, base + 0.12);
  strip(surf("street", "asphalt", false), farA, farB, outward, 1850, 8850, base - 0.08, base + 0.012);
  addLoft(surf("street-kerb", "concrete-raw"), farA, farB, outward, base + 0.01, base + 0.135, 1750, 1850, 1850);
  const paths: SitePath[] = [];
  const routes: SitePath[][] = [];
  const terraces: SitePath[] = [];
  for (const entry of doors) {
    const garage = rooms.some(r => r.roomType === "garage" && distanceToPolygonBoundary(entry.p, r.polygon) < entry.wall.thicknessMm + 300);
    const approach = grade.basement && !garage ? { x: entry.p.x + entry.n.x * 1500, y: entry.p.y + entry.n.y * 1500 } : entry.p;
    if (grade.basement && !garage) {
      const landing = surf(`stoop-${entry.door.id}`, "concrete-raw");
      const width = Math.max(1400, entry.door.widthMm + 500);
      const overWell = wells.some(well => {
        const dx = well.p.x - entry.p.x, dy = well.p.y - entry.p.y;
        return well.n.x * entry.n.x + well.n.y * entry.n.y > .95 && Math.abs(dx * entry.n.x + dy * entry.n.y) < 300 && Math.abs(dx * entry.n.y - dy * entry.n.x) < (width + well.widthMm) / 2;
      });
      const a = { x: entry.p.x - entry.n.y * width / 2, y: entry.p.y + entry.n.x * width / 2 }, b = { x: entry.p.x + entry.n.y * width / 2, y: entry.p.y - entry.n.x * width / 2 };
      const top = (level?.elevationMm ?? 0) * .001 - .004;
      // A doorway over a basement window needs a light-permeable bridge.
      if (overWell) grateBridge(surf(`well-bridge-${entry.door.id}`, "frame-aluminium"), entry.p, entry.n, width, top);
      else strip(landing, a, b, entry.n, -40, 1200, base - .1, top);
      strip(landing, a, b, entry.n, 1200, 1500, base - .1, base + .098);
    }
    if (entry === main || garage) {
      const foot = projectPointOnSegment(entry.p, street.a, street.b);
      const to = pointAlongSegment(street.a, street.b, Math.max(0, Math.min(length, foot.offsetMm)));
      const path = { a: approach, b: to, width: garage ? Math.max(3000, entry.door.widthMm + 500) : 1400 };
      const route = routeSitePath(path.a, path.b, entry.n, bounds, path.width);
      const stretches = route.slice(0, -1).map((a, i) => ({ a, b: route[i + 1]!, width: path.width }));
      paths.push(...stretches);
      if (!garage && entry === main) routes.push(stretches);
      rampPolyline(surf(garage ? "driveway" : "entrance-path", "paving", false), route, path.width, grade.basement && !garage ? base + .016 : base + 0.3, base + 0.121);
    }
    const terrace = rooms.some(r => ["living", "dining"].includes(r.roomType) && distanceToPolygonBoundary(entry.p, r.polygon) < entry.wall.thicknessMm + 300);
    if (terrace) {
      const end = { x: entry.p.x + entry.n.x * 2600, y: entry.p.y + entry.n.y * 2600 };
      const path = { a: grade.basement ? approach : entry.p, b: end, width: Math.max(3000, entry.door.widthMm + 800) };
      paths.push(path); terraces.push(path);
      rampPath(surf(`terrace-${entry.door.id}`, "paving", false), path, base + 0.04, base + 0.04);
    }
  }
  const kerb = surf("lot-edging", "concrete-raw");
  for (const edge of edges) {
    if (edge.side === "front") continue;
    const d = { x: edge.b.x - edge.a.x, y: edge.b.y - edge.a.y }; const len = Math.hypot(d.x, d.y) || 1;
    const n = { x: d.y / len, y: -d.x / len };
    addLoft(kerb, edge.a, edge.b, n, base + 0.003, base + 0.095, -45, 45, 45);
  }
  addVegetation({
    soup: (name, look, castShadow, color) => soups.soup(name, look, castShadow, color), solid: surf, random: seeded(gardenSeed), seed, quality, lite, base, terrain, boundary, footprint, canopy, rooms: rooms.map(r => r.polygon), edges, outward, frontMid, paths, routes, terraces,
    doors: [...doors.map(({ p, n }) => ({ p, n })), ...wells.map(({ p, n }) => ({ p, n }))].sort(compareOpening), windows, walls: exteriorWalls, center,
    streetDistance: (x, z) => distanceToSegment({ x: x * 1000, y: z * 1000 }, farA, farB) * 0.001,
  });
  return [...pieces.toPieces(), ...soups.toPieces()];
};

function grateBridge(surf: Surf, p: Point2, n: Point2, widthMm: number, y: number): void {
  const width = widthMm * .001;
  const x: V3 = [n.y, 0, -n.x], up: V3 = [0, 1, 0], out: V3 = [n.x, 0, n.y];
  const at = (across: number, down: number, depth: number): V3 => [p.x * .001 + x[0] * across + out[0] * depth, y - down, p.y * .001 + x[2] * across + out[2] * depth];
  for (let depth = -.025; depth <= 1.18; depth += .05) addBox(surf, at(0, .025, depth), [width, .05, .015], x, up, out);
  for (const across of [-width / 2 + .025, 0, width / 2 - .025]) addBox(surf, at(across, .06, .58), [.05, .12, 1.24], x, up, out);
}

function strip(surf: Surf, a: Point2, b: Point2, n: Point2, near: number, far: number, y0: number, y1: number): void {
  const shift = (p: Point2, d: number) => ({ x: p.x + n.x * d, y: p.y + n.y * d });
  addPlate(surf, [shift(a, near), shift(b, near), shift(b, far), shift(a, far)], [], y0, y1);
}

function rampPath(surf: Surf, path: SitePath, yA: number, yB: number): void {
  rampPolyline(surf, [path.a, path.b], path.width, yA, yB);
}

function rampPolyline(surf: Surf, points: Point2[], width: number, yA: number, yB: number): void {
  const normals = points.slice(1).map((p, i) => {
    const a = points[i]!; const length = Math.hypot(p.x - a.x, p.y - a.y) || 1;
    return { x: (p.y - a.y) / length, y: (a.x - p.x) / length };
  });
  const distances = [0];
  for (let i = 1; i < points.length; i++) distances.push(distances[i - 1]! + Math.hypot(points[i]!.x - points[i - 1]!.x, points[i]!.y - points[i - 1]!.y));
  const total = distances.at(-1)!;
  if (total < 10) return;
  const rows = points.map((p, i) => {
    const n = normals[Math.min(i, normals.length - 1)]!;
    const previous = normals[Math.max(0, i - 1)]!;
    return { left: miterPoint(p, n, previous, width / 2), right: miterPoint(p, n, previous, -width / 2), y: yA + (yB - yA) * distances[i]! / total };
  });
  for (let i = 0; i + 1 < rows.length; i++) {
    const a = rows[i]!; const b = rows[i + 1]!; const normal = normals[i]!;
    const al = planAt(a.left, a.y); const ar = planAt(a.right, a.y); const bl = planAt(b.left, b.y); const br = planAt(b.right, b.y);
    const alb = planAt(a.left, a.y - 0.036); const arb = planAt(a.right, a.y - 0.036); const blb = planAt(b.left, b.y - 0.036); const brb = planAt(b.right, b.y - 0.036);
    surf.oriented(al, bl, br, ar, [0, 1, 0]); surf.oriented(alb, arb, brb, blb, [0, -1, 0]);
    surf.oriented(al, alb, blb, bl, [normal.x, 0, normal.y]); surf.oriented(ar, br, brb, arb, [-normal.x, 0, -normal.y]);
    if (i === 0) surf.oriented(al, ar, arb, alb, [points[i]!.x - points[i + 1]!.x, 0, points[i]!.y - points[i + 1]!.y]);
    if (i === rows.length - 2) surf.oriented(bl, blb, brb, br, [points[i + 1]!.x - points[i]!.x, 0, points[i + 1]!.y - points[i]!.y]);
  }
}
