import { readXrayServices } from "./xray-services";
import { visitPoint, type VisitBuilding } from "./visit";
import type { World } from "./xray";

/** Unknown/deleted elements must never fall back to highlighting the entire house. */
export function visitHighlight(model: VisitBuilding, ids: readonly string[], color: string, id: string, levelIds?: readonly string[]): { id: string; position: World; size: World; color: string } | null {
  const wanted = new Set(ids);
  const points: World[] = [];
  const add = (ring: readonly {x: number; y: number}[], lo: number, hi: number) => {
    for (const p of ring) { points.push([p.x / 1000, lo / 1000, p.y / 1000], [p.x / 1000, hi / 1000, p.y / 1000]); }
  };
  const on = (levelId: string) => !levelIds || levelIds.includes(levelId);
  for (const w of model.walls) if (on(w.levelId) && wanted.has(w.id)) add(w.polygon, w.elevationMm, w.elevationMm + w.heightMm);
  for (const r of model.rooms) if (on(r.levelId) && wanted.has(r.id)) add(r.polygon, model.levels.find(l => l.id === r.levelId)?.elevationMm ?? 0, r.ceilingMm);
  for (const body of [...model.furniture, ...model.fixtures]) if (on(body.levelId) && wanted.has(body.id)) add(body.polygon, body.minY * 1000, body.maxY * 1000);
  for (const o of model.openings) if (on(o.levelId) && wanted.has(o.id)) add([o.a, o.b], o.opening.sill / 10, o.opening.head / 10);
  for (const roof of model.source.building.roofs) {
    const level = model.source.levelOfStorey.get(roof.storey) ?? roof.storey;
    if (!on(level) || !wanted.has(model.idOf(`roofs/${roof.roof}`))) continue;
    for (const plane of roof.planes) for (const p of plane.ring) points.push([p.x / 10000, p.z / 10000, p.y / 10000]);
  }
  for (const fitting of model.source.building.fittings) {
    const level = model.source.levelOfStorey.get(fitting.storey) ?? fitting.storey;
    if (!on(level) || !wanted.has(model.idOf(`fittings/${fitting.fitting}`))) continue;
    const floor = model.levels.find(l => l.id === level)?.elevationMm ?? 0;
    const radius = Math.max(fitting.width, fitting.depth, 950) / 20;
    const centre = visitPoint(fitting.at);
    add([{ x: centre.x - radius, y: centre.y - radius }, { x: centre.x + radius, y: centre.y + radius }],
      floor + fitting.elevation / 10 - 50, floor + fitting.elevation / 10 + 50);
  }
  for (const m of model.source.building.physicalStructure.members) if (on(model.source.levelOfStorey.get(m.storey) ?? m.storey) && (wanted.has(m.id) || m.source.some(s => wanted.has(s) || wanted.has(model.idOf(s))))) {
    const pad = Math.max(m.width, m.depth) / 20000;
    for (const p of [m.a, m.b]) for (const sign of [-1, 1]) points.push([p.x / 10000 + sign * pad, p.z / 10000 + sign * pad, p.y / 10000 + sign * pad]);
  }
  for (const service of readXrayServices(model, { levelIds: levelIds ?? model.levels.map(l => l.id), layers: ["plumbing", "electrical", "hvac"], focusIds: ids })) {
    const pad = Math.max(service.width, service.height) / 2;
    for (const p of service.points) for (const sign of [-1, 1]) points.push([p[0] + sign * pad, p[1] + sign * pad, p[2] + sign * pad]);
  }
  if (!points.length) return null;
  const box = { min: { x: Math.min(...points.map(p => p[0])), y: Math.min(...points.map(p => p[1])), z: Math.min(...points.map(p => p[2])) }, max: { x: Math.max(...points.map(p => p[0])), y: Math.max(...points.map(p => p[1])), z: Math.max(...points.map(p => p[2])) } };
  const pad = 0.035;
  return {
    id,
    position: [(box.min.x + box.max.x) / 2, (box.min.y + box.max.y) / 2, (box.min.z + box.max.z) / 2],
    size: [box.max.x - box.min.x + pad * 2, box.max.y - box.min.y + pad * 2, box.max.z - box.min.z + pad * 2],
    color,
  };
}

/** Convert a picked world point through compiled storey datums. */
export function visitHitPoint(visit: VisitBuilding, hit: { elementId: string; point: World }, fallbackLevelId: string) {
  const levelId = [...visit.walls, ...visit.openings, ...visit.rooms, ...visit.furniture, ...visit.fixtures].find(p => p.id === hit.elementId)?.levelId ?? fallbackLevelId;
  const floor = visit.levels.find(l => l.id === levelId)?.elevationMm ?? 0;
  return { x: hit.point[0] * 1000, y: hit.point[2] * 1000, heightMm: hit.point[1] * 1000 - floor, levelId };
}
