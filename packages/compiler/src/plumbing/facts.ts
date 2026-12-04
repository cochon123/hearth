/** The facts the pipe networks are found from, read off the resolved building. A projection of what the compiler resolved, not a rebuilt house: ids are the building's, lengths come in millimetres (the engine's unit). */
import { specOf } from "@hearth/model";
import { stablePlumbingContext, type PlumbingContext } from "@hearth/engine/plumbing";
import { locate } from "../geom";
import type { Pt, ResolvedBuilding } from "../types";

const mm = (p: Pt): { x: number; y: number } => ({ x: p.x / 10, y: p.y / 10 });

/** A stack is one thing that crosses storeys; the algorithms see it once on each, as `<stack>@<storey>`. */
export const stackOn = (stack: string, storey: string): string => `${stack}@${storey}`;
const endId = (end: { kind: "port"; fixture: string } | { kind: "stack"; stack: string; storey: string } | { kind: "pipe"; pipe: string } | { kind: "open" }): string | undefined =>
  end.kind === "port" ? end.fixture : end.kind === "stack" ? stackOn(end.stack, end.storey) : end.kind === "pipe" ? end.pipe : undefined;

/** Whether a point stands outside the shell of a storey: in no wall and in no room (an open-to-sky space is outside). The way the editor's old service space answered it. */
function outsideOf(b: ResolvedBuilding): (storey: string, p: { x: number; y: number }) => boolean {
  const sky = new Set(b.labels.filter((l) => l.intent === "open-to-sky").map((l) => l.space));
  const rings = new Map<string, { wall: Pt[][]; room: Pt[][]; sky: Pt[][] }>();
  const of = (storey: string) => {
    let r = rings.get(storey);
    if (!r) rings.set(storey, (r = { wall: [], room: [], sky: [] }));
    return r;
  };
  for (const w of b.walls) for (const piece of w.pieces) of(w.storey).wall.push(piece.ring);
  for (const room of b.rooms) if (room.part === "own") (sky.has(room.space) ? of(room.storey).sky : of(room.storey).room).push(room.ring);
  return (storey, p) => {
    const at = { x: Math.round(p.x * 10), y: Math.round(p.y * 10) };
    const r = rings.get(storey);
    if (!r) return true;
    if (r.wall.some((ring) => locate(at, ring) !== "outside")) return false;
    if (r.sky.some((ring) => locate(at, ring) !== "outside")) return true;
    return !r.room.some((ring) => locate(at, ring) !== "outside");
  };
}

export function plumbingFacts(b: ResolvedBuilding): PlumbingContext {
  const order = [...b.storeys].sort((a, c) => a.floor - c.floor || (a.id < c.id ? -1 : 1));
  const levels = order.map((s, i) => ({ id: s.id, name: s.name, elevationMm: s.floor / 10, order: i }));
  const fixtures = b.fixtures.flatMap((f) => {
    const spec = specOf(f.kind);
    // a kind the catalogue does not have has no demand and no ports: nothing to join
    if (!spec) return [];
    return [{ id: f.fixture, levelId: f.storey, fixtureType: f.kind as never, position: mm(f.at), rotation: f.rotation, dfu: spec.demand.drainageFixtureUnits, sfu: spec.demand.supplyFixtureUnits, hot: spec.demand.hot, cold: spec.demand.cold, name: b.names[`fixtures.${f.fixture}`] }];
  });
  const runs = b.pipes.flatMap((p) => {
    if (!["drain", "vent", "supply-hot", "supply-cold"].includes(p.system)) return [];
    let plan = 0;
    for (let i = 0; i + 1 < p.path.length; i++) plan += Math.hypot(p.path[i + 1]!.x - p.path[i]!.x, p.path[i + 1]!.y - p.path[i]!.y);
    // the fall as a share of the plan length, as the model states it; only a drain, or a pipe with a fall, has one
    const slope = p.system === "drain" || p.drop !== 0 ? (plan === 0 ? 0 : (p.drop / plan) * 100) : undefined;
    const from = endId(p.from), to = endId(p.to);
    return [{ id: p.pipe, levelId: p.storey, runType: p.system as never, points: p.path.map(mm), diameterMm: p.diameter / 10, ...(slope !== undefined ? { slopePercent: slope } : {}), ...(from ? { fromId: from } : {}), ...(to ? { toId: to } : {}), name: b.names[`runs.${p.pipe}`] }];
  });
  const stacks = b.stacks.flatMap((s) => s.storeys.map((storey) => ({ id: stackOn(s.stack, storey), levelId: storey, position: mm(s.at), diameterMm: s.diameter / 10, name: b.names[`stacks.${s.stack}`] })));
  return stablePlumbingContext({ levels, fixtures, runs, stacks, outside: outsideOf(b) });
}
