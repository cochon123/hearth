/** Service display reads resolved paths and network direction; z is native vertical. */
import type { PipeSolid } from "@hearth/compiler";
import type { VisitBuilding } from "./visit";
import type { World, BuildXrayOptions } from "./xray";
export interface XrayService { id: string; elementIds: string[]; family: "plumbing" | "electrical" | "hvac"; points: World[]; width: number; height: number; color: string; flowReversed?: boolean }
const COLORS: Record<string, string> = { drain: "#d4a054", vent: "#9a9a98", "supply-cold": "#3d86c4", "supply-hot": "#c45c4a", electrical: "#e0c35a", hvac: "#5eb8c8", return: "#7aa090" };
export function readXrayServices(visit: VisitBuilding, options: BuildXrayOptions): XrayService[] {
  const b = visit.source.building, out: XrayService[] = [];
  const plumbing = options.layers.includes("plumbing");
  if (!plumbing && !options.layers.includes("hvac") && !options.layers.includes("electrical")) return out;
  const floor = (storey: string) => b.storeys.find(s => s.id === storey)?.floor ?? 0;
  const wanted = (storey: string) => options.levelIds.includes(visit.source.levelOfStorey.get(storey) ?? storey);
  const add = (id: string, source: string[], family: XrayService["family"], system: string, points: World[], width: number, height = 0, flowReversed?: boolean) => {
    const elementIds = [...new Set([id, ...source.flatMap(s => [s, visit.idOf(s), ...(visit.source.oldIdsOf?.(s) ?? [])])])];
    if (!options.layers.includes(family) || (options.focusIds?.length && !elementIds.some(id => options.focusIds!.includes(id)))) return;
    out.push({ id, elementIds, family, points, width: width / 10000, height: height / 10000, color: COLORS[system] ?? COLORS[family]!, ...(flowReversed === undefined ? {} : { flowReversed }) });
  };
  const paths = new Map<string, World[]>();
  const fixtures = new Map(b.fixtures.map(f => [f.fixture, f]));
  const portElevation = (pipe: PipeSolid) => {
    for (const end of [pipe.from, pipe.to]) {
      if (end.kind !== "port") continue;
      const port = fixtures.get(end.fixture)?.ports.find(p => p.name === end.port);
      if (port) return port.elevation;
    }
    return 0;
  };
  for (const p of plumbing ? b.pipes : []) {
    const drain = b.plumbing.drains.find(d => d.pipe === p.pipe);
    const reversed = drain?.reversed ?? b.plumbing.supply.find(s => s.pipe === p.pipe)?.reversed ?? false;
    const recorded = p.elevation ?? portElevation(p);
    const elevation = p.system === "drain" && recorded === 0 ? -1200 :
      p.system.startsWith("supply-") && recorded === 3000 ? -600 : recorded;
    let distance = 0;
    const points: World[] = p.path.map((v, i) => {
      if (i) distance += Math.hypot(v.x - p.path[i-1]!.x, v.y - p.path[i-1]!.y);
      const t = p.length ? distance / p.length : 0;
      const drop = p.drop * t;
      return [v.x / 10000, (floor(p.storey) + elevation - drop) / 10000, v.y / 10000];
    });
    paths.set(p.pipe, points);
    if (wanted(p.storey)) add(p.id, p.source, "plumbing", p.system, points, p.diameter, 0, reversed);
  }
  const pipes = new Map(b.pipes.map(p => [p.pipe, p]));
  for (const supply of plumbing ? b.plumbing.supply : []) {
    const from = supply.from;
    if (from.kind !== "run" || !from.riser) continue;
    const child = pipes.get(supply.pipe), parent = pipes.get(from.id);
    if (!child || !parent || !(wanted(child.storey) || wanted(parent.storey))) continue;
    const path = paths.get(child.pipe)!;
    const [x, y, z] = supply.reversed ? path.at(-1)! : path[0]!;
    const sourceY = paths.get(parent.pipe)![0]![1];
    add(`${child.id}/riser`, [...child.source, ...parent.source], "plumbing", child.system,
      [[x, sourceY, z], [x, y, z]], child.diameter);
  }
  for (const s of plumbing ? b.plumbing.stacks : []) {
    const levels = b.storeys.filter(l => s.storeys.includes(l.id));
    if (!s.storeys.some(wanted) || !levels.length) continue;
    add(s.id, s.source, "plumbing", "drain", [[s.at.x / 10000, Math.min(...levels.map(l => l.floor)) / 10000, s.at.y / 10000], [s.at.x / 10000, Math.max(...levels.map(l => l.top)) / 10000, s.at.y / 10000]], s.diameter);
  }
  for (const f of plumbing ? b.fixtures : []) if (wanted(f.storey)) {
    const x = f.at.x / 10000, z = f.at.y / 10000, y = floor(f.storey) / 10000;
    const top = Math.max(1500, ...f.ports.map(p => p.elevation)) / 10000;
    add(f.id, f.source, "plumbing", "drain", [[x, y, z], [x, y + top, z]], f.width, f.depth);
  }
  for (const f of b.fittings) if (wanted(f.storey)) {
    const x = f.at.x / 10000, z = f.at.y / 10000, y = (floor(f.storey) + f.elevation) / 10000;
    add(f.id, f.source, f.system, f.system, [[x, y - .04, z], [x, y + .04, z]],
      Math.max(f.width, 900), Math.max(f.depth, 500));
  }
  for (const l of b.lines) if (wanted(l.storey)) add(l.id, l.source, l.system, l.system === "hvac" && l.kind === "return" ? "return" : l.system, l.path.map(p => [p.x / 10000, (floor(l.storey) + l.elevation) / 10000, p.y / 10000]), l.width, l.height);
  return out;
}
