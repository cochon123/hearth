/** Walking surfaces and open stairwell edges read from the compiler's stair, in tenths of a millimetre. Shared by model and visit readers; no old house or renderer state. */
import type { ResolvedBuilding, StairProduct } from "@hearth/compiler";
import type { P2 } from "./geo";

export interface StairSurface {
  ring: readonly P2[];
  heightAt(point: P2): number | null;
}

export interface StairEdge { a: P2; b: P2 }

/** Continuous ramps between the fronts of the treads, and level landings. The final riser is the step onto the landing or upper floor. */
export function stairSurfaces(stair: StairProduct): StairSurface[] {
  const out: StairSurface[] = [];
  for (const flight of stair.flights) {
    if (!flight.treads.length) continue;
    const n = Math.hypot(flight.up.x, flight.up.y);
    if (!n) continue;
    const up = { x: flight.up.x / n, y: flight.up.y / n };
    const along = (p: P2) => dot(p, up);
    const nodes = flight.treads.map(t => ({ at: Math.min(...t.ring.map(along)), z: t.z - stair.riser }));
    const last = flight.treads.at(-1)!;
    nodes.push({ at: Math.max(...last.ring.map(along)), z: last.z });
    out.push({
      ring: flight.ring,
      heightAt(point) {
        if (!inside(point, flight.ring)) return null;
        const at = along(point);
        if (at <= nodes[0]!.at) return nodes[0]!.z;
        for (let i = 1; i < nodes.length; i++) {
          const lo = nodes[i - 1]!, hi = nodes[i]!;
          if (at <= hi.at) return lo.z + (hi.z - lo.z) * (at - lo.at) / Math.max(1, hi.at - lo.at);
        }
        return last.z;
      },
    });
  }
  for (const landing of stair.landings) out.push({ ring: landing.ring, heightAt: p => inside(p, landing.ring) ? landing.z : null });
  return out;
}

/** The edge where the last flight reaches the upper floor: it must stay clear of a guard. */
export function stairArrival(stair: StairProduct): StairEdge | null {
  const flight = stair.flights.filter(f => f.treads.length).reduce<StairProduct["flights"][number] | null>((top, f) => !top || f.treads.at(-1)!.z > top.treads.at(-1)!.z ? f : top, null);
  if (!flight) return null;
  const n = Math.hypot(flight.up.x, flight.up.y);
  if (!n) return null;
  const up = { x: flight.up.x / n, y: flight.up.y / n }, side = { x: -up.y, y: up.x };
  const end = Math.max(...flight.ring.map(p => dot(p, up)));
  const across = flight.ring.map(p => dot(p, side));
  const at = (v: number): P2 => ({ x: up.x * end + side.x * v, y: up.y * end + side.y * v });
  return { a: at(Math.min(...across)), b: at(Math.max(...across)) };
}

/** Guards round the upper opening, standing 45 mm outside it. Wall-covered stretches and the arrival of the last flight stay clear. */
export function stairWellGuards(building: ResolvedBuilding, stair: StairProduct): StairEdge[] {
  const well = stair.well;
  if (!well || well.length < 3) return [];
  const walls = building.walls.filter(w => w.storey === stair.upperStorey).map(w => w.footprint);
  const arrival = stairArrival(stair);
  const continuing = building.stairs.filter(s => s.lowerStorey === stair.upperStorey)
    .flatMap(s => stairSurfaces(s).slice(0, 1));
  const out: StairEdge[] = [];
  for (let i = 0; i < well.length; i++) {
    const a = well[i]!, b = well[(i + 1) % well.length]!;
    const dx = b.x - a.x, dy = b.y - a.y, length = Math.hypot(dx, dy);
    if (length < 800) continue;
    let normal = { x: -dy / length, y: dx / length };
    const middle = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
    if (inside({ x: middle.x + normal.x * 200, y: middle.y + normal.y * 200 }, well)) normal = { x: -normal.x, y: -normal.y };
    const at = (t: number, offset: number): P2 => ({ x: a.x + dx * t + normal.x * offset, y: a.y + dy * t + normal.y * offset });
    const cuts = [0, 1];
    // Split at wall faces and where a stair continuing upstairs crosses this opening.
    const cutAt = (rings: readonly (readonly P2[])[], offset: number) => {
      const probeA = at(0, offset);
      for (const ring of rings) for (let j = 0; j < ring.length; j++) {
        const c = ring[j]!, d = ring[(j + 1) % ring.length]!;
        const ex = d.x - c.x, ey = d.y - c.y, cross = dx * ey - dy * ex;
        if (Math.abs(cross) < 1e-6) continue;
        const cx = c.x - probeA.x, cy = c.y - probeA.y;
        const t = (cx * ey - cy * ex) / cross, u = (cx * dy - cy * dx) / cross;
        if (t > 0 && t < 1 && u >= 0 && u <= 1) cuts.push(t);
      }
    };
    for (const offset of [450, 1200]) cutAt(walls, offset);
    cutAt(continuing.map(f => f.ring), 450);
    const onLine = (p: P2) => Math.abs((p.x - a.x) * dy - (p.y - a.y) * dx) / length < 1;
    const along = (p: P2) => ((p.x - a.x) * dx + (p.y - a.y) * dy) / (length * length);
    const exit = arrival && onLine(arrival.a) && onLine(arrival.b) ? [along(arrival.a), along(arrival.b)].sort((x, y) => x - y) : null;
    if (exit) cuts.push(...exit.filter(t => t > 0 && t < 1));
    cuts.sort((x, y) => x - y);
    for (let j = 1; j < cuts.length; j++) {
      const lo = cuts[j - 1]!, hi = cuts[j]!, mid = (lo + hi) / 2;
      if ((hi - lo) * length < 800 || exit && mid >= exit[0]! && mid <= exit[1]!) continue;
      if (walls.some(w => inside(at(mid, 450), w) || inside(at(mid, 1200), w))) continue;
      if (continuing.some(f => {
        const y = f.heightAt(at(mid, 450));
        return y !== null && y < stair.upper + 9000;
      })) continue;
      out.push({ a: at(lo, 450), b: at(hi, 450) });
    }
  }
  return out;
}

function dot(a: P2, b: P2): number { return a.x * b.x + a.y * b.y; }

/** Include an edge itself: adjacent flights and landings must not leave a gap at their shared boundary. */
function inside(p: P2, ring: readonly P2[]): boolean {
  let hit = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const a = ring[j]!, b = ring[i]!, dx = b.x - a.x, dy = b.y - a.y;
    const len2 = dx * dx + dy * dy;
    const t = len2 ? Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / len2)) : 0;
    if (Math.hypot(p.x - a.x - dx * t, p.y - a.y - dy * t) < .01) return true;
    if (a.y > p.y !== b.y > p.y && p.x < (b.x - a.x) * (p.y - a.y) / (b.y - a.y) + a.x) hit = !hit;
  }
  return hit;
}
