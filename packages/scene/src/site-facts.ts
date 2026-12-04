import type { Pt } from "@hearth/compiler";
import { siteBoundaryDistance, siteSegmentDistance, siteEdges, siteTriangles as triangulateRing, siteBox as addBox, siteCylinder as addCylinder, sitePlate as addPlate, type SitePieces as Pieces, type SiteVector as V3 } from "@hearth/look";
import { visitContains, type VisitBuilding, type VisitWall } from "./visit";
export interface WindowWell { windowId: string; p: Pt; n: Pt; widthMm: number; depthMm: number; bottomY: number; topY: number; hole: Pt[] }
/** The surveyed lot in the visit's millimetre frame. */
export function visitLot(visit: VisitBuilding) {
  const site = visit.source.building.house.site;
  const boundary = site?.boundary?.map(p => ({ x: p.x / 10, y: p.y / 10 }));
  return boundary && boundary.length >= 3 ? { boundary, streetEdge: site?.streetEdge } : undefined;
}

export function siteGrade(visit: VisitBuilding) {
  const lowest = visit.levels[0];
  let level = lowest;
  if (lowest && lowest.elevationMm < 0) {
    let above = visit.levels.filter(l => l.elevationMm >= 0);
    if (!above.length && visit.source.building.house.site?.foundation === "basement") {
      above = visit.levels.filter(l => l.elevationMm > lowest.elevationMm);
    }
    level = above.find(l => visit.walls.some(w => w.levelId === l.id && w.wallRole === "external" &&
      w.openings.some(o => o.kind === "door" && o.doorType !== "opening"))) ?? above[0] ?? lowest;
  }
  const basement = visit.levels.some(l => l.elevationMm < (level?.elevationMm ?? 0));
  return { level, basement, y: (level?.elevationMm ?? 0) * .001 - (basement ? .2 : .3) };
}

export function outsideNormal(visit: VisitBuilding, wall: VisitWall): Pt {
  const dx = wall.b.x-wall.a.x, dy = wall.b.y-wall.a.y, len = Math.hypot(dx,dy) || 1;
  const n = { x: -dy/len, y: dx/len };
  const rooms = visit.rooms.filter(r => r.levelId === wall.levelId);
  const at = (sign: number) => ({ x: (wall.a.x+wall.b.x)/2+n.x*(wall.thicknessMm/2+10)*sign, y: (wall.a.y+wall.b.y)/2+n.y*(wall.thicknessMm/2+10)*sign });
  if (rooms.some(r => visitContains(at(1), r.polygon, r.holes))) return { x: -n.x, y: -n.y };
  if (rooms.some(r => visitContains(at(-1), r.polygon, r.holes))) return n;
  const bounds = visit.bounds(wall.levelId);
  if (bounds && n.x*((bounds.minX+bounds.maxX)/2-wall.a.x)+n.y*((bounds.minY+bounds.maxY)/2-wall.a.y)>0) return { x: -n.x, y: -n.y };
  return n;
}
export function visitEntrance(visit: VisitBuilding, hidden?: ReadonlySet<string>) {
  const { level, basement } = siteGrade(visit);
  if (!level) return undefined;
  const lot = visitLot(visit);
  const street = lot && siteEdges(lot).find(e => e.side === "front");
  const bounds = visit.bounds();
  const aim = bounds && { x: (bounds.minX + bounds.maxX) / 2, y: bounds.maxY + 4000 };
  const halls = visit.rooms.filter(r => r.levelId === level.id && (r.roomType === "hall" || basement && r.roomType === "lobby"));
  let best: { door: VisitWall["openings"][number]; wall: VisitWall; centre: Pt; score: number } | undefined;
  for (const wall of visit.walls) {
    if (wall.levelId !== level.id || wall.wallRole !== "external" || hidden?.has(wall.id)) continue;
    for (const door of wall.openings) {
      if (door.kind !== "door" || door.doorType === "opening" || hidden?.has(door.id)) continue;
      const centre = { x: (door.a.x + door.b.x) / 2, y: (door.a.y + door.b.y) / 2 };
      const distance = street ? siteSegmentDistance(centre, street.a, street.b) ** 2 :
        aim ? (centre.x - aim.x) ** 2 + (centre.y - aim.y) ** 2 : 0;
      const hall = !street && halls.some(r => siteBoundaryDistance(centre, r.polygon) < wall.thicknessMm + 300);
      const score = distance - (hall ? 1e12 : 0);
      if (!best || score < best.score || score === best.score &&
          (centre.x < best.centre.x || centre.x === best.centre.x && centre.y < best.centre.y)) {
        best = { door, wall, centre, score };
      }
    }
  }
  return best;
}
export function basementCuts(visit: VisitBuilding): Pt[][] {
  const grade=siteGrade(visit);
  if (!grade.basement) return [];
  return [...visit.rooms.filter(r=>visit.levels.some(l=>l.id===r.levelId && l.elevationMm*.001<grade.y)).flatMap(r=>triangulateRing(r.polygon, r.holes)), ...visit.walls.filter(w=>w.elevationMm*.001<grade.y).flatMap(w=>triangulateRing(w.polygon))];
}
export function basementWindowWells(visit: VisitBuilding, hidden?: ReadonlySet<string>): WindowWell[] {
  const grade=siteGrade(visit); if (!grade.basement) return [];
  return visit.openings.flatMap(o=> {
    const sill=o.opening.sill/10000;
    const wall=visit.walls.find(w=>w.openings.includes(o) && w.wallRole==="external");
    if(o.kind!=="window" || sill>=grade.y || !wall || hidden?.has(o.id) || hidden?.has(wall.id)) return [];
    const n=outsideNormal(visit,wall), p={x:(o.a.x+o.b.x)/2+n.x*wall.thicknessMm/2,y:(o.a.y+o.b.y)/2+n.y*wall.thicknessMm/2};
    const widthMm=o.widthMm+600, depthMm=1100;
    const point=(across:number,out:number)=>({x:p.x+n.y*across+n.x*out,y:p.y-n.x*across+n.y*out});
    return [{windowId:o.id,p,n,widthMm,depthMm,bottomY:sill-.15,topY:grade.y+.075,hole:[point(-widthMm/2-100,-60),point(widthMm/2+100,-60),point(widthMm/2+100,depthMm+100),point(-widthMm/2-100,depthMm+100)]}];
  });
}
/** Three retaining sides leave the window clear, with a draining gravel base. */
export function buildWindowWells(wells: readonly WindowWell[], pieces: Pieces): void {
  for (const well of wells) {
    const spec = { elementId: `site:well-${well.windowId}`, levelId: null, layer: "site" as const, castShadow: true, receiveShadow: true };
    const concrete = pieces.surf({ ...spec, material: { look: "concrete-raw" } });
    const gravel = pieces.surf({ ...spec, material: { look: "gravel" } });
    const metal = pieces.surf({ ...spec, material: { look: "frame-aluminium" } });
    const x: V3 = [well.n.y, 0, -well.n.x], up: V3 = [0, 1, 0], out: V3 = [well.n.x, 0, well.n.y];
    const at = (across: number, y: number, depth: number): V3 => [well.p.x * .001 + x[0] * across + out[0] * depth, y, well.p.y * .001 + x[2] * across + out[2] * depth];
    const width = well.widthMm * .001, depth = well.depthMm * .001, height = well.topY - well.bottomY;
    const mid = (well.topY + well.bottomY) / 2;
    addBox(concrete, at(0, mid, depth + .05), [width + .2, height, .1], x, up, out);
    for (const sign of [-1, 1]) addBox(concrete, at(sign * (width / 2 + .05), mid, (depth - .06) / 2), [.1, height, depth + .06], x, up, out);
    addPlate(gravel, well.hole, [], well.bottomY - .12, well.bottomY);
    // Deep wells need a way out that does not obstruct the opening.
    if (height > 1.1) {
      for (const sign of [-1, 1]) addCylinder(metal, at(sign * .18, well.bottomY + .15, depth - .08), at(sign * .18, well.topY - .1, depth - .08), .018, .018, 8);
      for (let y = well.bottomY + .3; y < well.topY - .1; y += .3) addCylinder(metal, at(-.18, y, depth - .12), at(.18, y, depth - .12), .016, .016, 8);
    }
  }
}
