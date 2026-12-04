/** Furnished rooms read from compiler products. No old-house elements are reconstructed. */
import { distanceToSegment, distanceToBoundary } from "@hearth/look";
import { buildProps, listDressing, type PropContext, type PropFacts, type PropFurniture, type PropFixture } from "@hearth/look/props";
import { FURNISHING_TYPES } from "@hearth/look/props/catalog";
import { outsideNormal, siteGrade, visitEntrance } from "./site-facts";
import { sampleGroundHeight } from "./site-support";
import { readVisit, visitPoint, visitRing, visitContains, type VisitSource } from "./visit";

const cache = new WeakMap<VisitSource, PropFacts>();
const knownFurniture = new Set<string>(FURNISHING_TYPES);

export function propFacts(source: VisitSource, entrance?: PropFacts["entrance"]): PropFacts {
  const hit = cache.get(source);
  if (hit) return { ...hit, entrance };
  const visit = readVisit(source), b = source.building;
  const levelOf = (s: string) => source.levelOfStorey.get(s) ?? s;
  const idOf = (s: string) => source.oldIdOf(s) ?? s;
  const furniture: PropFurniture[] = b.furniture.filter(f => knownFurniture.has(f.kind)).map(f => ({
    id: idOf(`furniture/${f.furniture}`), dressingAnchor: f.furniture, levelId: levelOf(f.storey),
    objectType: f.kind as PropFurniture["objectType"], position: visitPoint(f.at), rotation: f.rotation,
    widthMm: f.width / 10, depthMm: f.depth / 10, heightMm: f.height / 10, elevationMm: f.elevation / 10,
    ...(f.openStorage ? { tags: ["open-storage"] } : {}),
  }));
  const fixtures: PropFixture[] = b.fixtures.map(f => ({
    id: idOf(`fixtures/${f.fixture}`), levelId: levelOf(f.storey), fixtureType: f.kind as PropFixture["fixtureType"],
    position: visitPoint(f.at), rotation: f.rotation,
    elevationMm: f.elevation !== undefined ? f.elevation / 10 : f.kind === "hose-bib" ? 400 : 0,
  }));
  const facts: PropFacts = {
    rooms: visit.rooms, walls: visit.walls.map(w => ({ ...w, segmentId: w.productId, openings: w.openings.map(o => ({ ...o, dressingAnchor: o.opening.id })) })),
    openings: visit.openings.map(o => ({ ...o, dressingAnchor: o.opening.id })),
    furniture, fixtures, devices: [], hvac: [], entranceDressing: b.house.entranceDressing,
  };
  for (const f of b.fittings) {
    const position = visitPoint(f.at), levelId = levelOf(f.storey);
    const host = f.host && visit.walls.find(w => w.solid.wall === f.host && w.levelId === levelId &&
      distanceToSegment(position, w.a, w.b) <= w.thicknessMm / 2 + 180);
    const base = {
      ...(host ? { wallId: host.id, segmentId: host.productId } : {}),
      id: idOf(`fittings/${f.fitting}`), levelId, position, rotation: f.rotation,
    };
    if (f.system === "electrical") facts.devices.push({
      ...base, kind: f.kind === "panel" ? "electrical.panel" : "electrical.device",
      deviceType: f.kind, mountHeightMm: f.elevation / 10,
    });
    else facts.hvac.push({
      ...base,
      kind: f.kind === "thermostat" ? "hvac.thermostat" : f.kind.startsWith("supply-") || f.kind.startsWith("return-") ? "hvac.register" : "hvac.equipment",
      equipmentType: f.kind, registerType: f.kind, sizeMm: [f.width / 10, f.depth / 10],
      elevationMm: f.elevation / 10, mountHeightMm: f.elevation / 10,
    });
  }
  cache.set(source, facts);
  return { ...facts, entrance };
}

export function listVisitDressing(visit: ReturnType<typeof readVisit>, roomId: string | null) {
  const entrance = roomId === null ? visitEntrance(visit) : undefined;
  const levelId = roomId === null ? entrance?.door.levelId : visit.rooms.find(r => r.id === roomId)?.levelId;
  const level = visit.levels.find(l => l.id === levelId);
  if (!level) return [];
  const facts = propFacts(visit.source, entrance && { id: entrance.door.id, outward: outsideNormal(visit, entrance.wall) });
  // Other rooms on the same storey can affect where dressing fits.
  return listDressing(facts, level).filter(piece => piece.roomId === roomId);
}

export function buildVisitProps(source: VisitSource, levelId: string,
  options: Pick<PropContext, "finishes" | "quality" | "lite"> & { hiddenIds?: ReadonlySet<string>; groundTriangles?: Float32Array }) {
  const visit = readVisit(source);
  const level = visit.levels.find(l => l.id === levelId);
  if (!level) return { pieces: [], lights: [] };
  const hidden = options.hiddenIds;
  const entrance = visitEntrance(visit, hidden);
  const facts = propFacts(source, entrance && { id: entrance.door.id, outward: outsideNormal(visit, entrance.wall) });
  if (hidden?.size) {
    facts.rooms = facts.rooms.filter(r => !hidden.has(r.id));
    facts.openings = facts.openings.filter(o => !hidden.has(o.id) && !hidden.has(o.wallId));
    facts.walls = facts.walls.filter(w => !hidden.has(w.id)).map(w => ({
      ...w, openings: w.openings.filter(o => !hidden.has(o.id)),
    }));
    facts.furniture = facts.furniture.filter(f => !hidden.has(f.id));
    facts.fixtures = facts.fixtures.filter(f => !hidden.has(f.id));
    facts.devices = facts.devices.filter(f => !hidden.has(f.id));
    facts.hvac = facts.hvac.filter(f => !hidden.has(f.id));
  }
  const rooms = visit.rooms.filter(r => r.levelId === levelId);
  const walls = visit.walls.filter(w => w.levelId === levelId);
  const above = visit.levels.find(l => l.elevationMm > level.elevationMm);
  const top = above ? above.elevationMm - 262 : Infinity;
  const defaultCeiling = Math.min(level.elevationMm + level.heightMm - 8, top);
  const heights = rooms.map(room => ({
    room,
    height: Math.min(defaultCeiling, ...walls.filter(w => distanceToBoundary({
      x: (w.a.x + w.b.x) / 2, y: (w.a.y + w.b.y) / 2,
    }, room.polygon) <= w.thicknessMm / 2 + 250).map(w => w.elevationMm + w.heightMm - 8)),
  }));
  const ceilingAtMm = (point: { x: number; y: number }) =>
    heights.find(({ room }) => visitContains(point, room.polygon, room.holes))?.height ?? defaultCeiling;
  const grade = siteGrade(visit);
  const slabs = source.building.floors.filter(plate => plate.storey === level.storey)
    .map(plate => ({ outer: visitRing(plate.outer), holes: plate.holes.map(visitRing) }));
  const groundAtMm = options.groundTriangles && grade.level?.id === levelId ? (point: { x: number; y: number }) => {
    if (slabs.some(slab => visitContains(point, slab.outer, slab.holes))) return undefined;
    return sampleGroundHeight(point.x / 1000, point.y / 1000, options.groundTriangles, grade.y) * 1000;
  } : undefined;
  return buildProps({ facts, level, ...options, ceilingAtMm, groundAtMm });
}
