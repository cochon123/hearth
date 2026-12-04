import type { Flight, ResolvedBuilding, StairProduct } from "@hearth/compiler";
import { STAIR } from "@hearth/look";
import { Geo, type P2, type P3 } from "./geo";

const mm = (n: number) => n * 10;
const TREAD = mm(40);
const TREAD_LAP = mm(4);

function flightFrame(flight: Flight, stair: StairProduct) {
  const length = Math.hypot(flight.up.x, flight.up.y);
  if (!length || !flight.treads.length) return;
  const ux = flight.up.x / length, uy = flight.up.y / length;
  const along = (p: P2) => p.x * ux + p.y * uy;
  const across = (p: P2) => p.y * ux - p.x * uy;
  const at = (a: number, b: number): P2 => ({ x: a * ux - b * uy, y: a * uy + b * ux });
  const strip = (a: number, b: number, low: number, high: number) => [at(a, low), at(b, low), at(b, high), at(a, high)];
  const steps = flight.treads.map(t => ({ from: Math.min(...t.ring.map(along)), to: Math.max(...t.ring.map(along)), z: t.z }));
  const base = stair.landings[flight.index - 2]?.z ?? stair.lower;
  const arrival = stair.landings[flight.index - 1]?.z ?? stair.upper;
  const start = steps[0]!.from, end = steps.at(-1)!.to;
  if (end <= start) return;
  const low = Math.min(...flight.ring.map(across)), high = Math.max(...flight.ring.map(across));
  return { at, strip, steps, base, arrival, start, end, low, high };
}

/** Closed-riser stairs with lapped treads and two continuous cut stringers. */
export function stairBoards(stair: StairProduct, landingThickness: number, treads: Geo, risers: Geo, stringers: Geo): void {
  for (const flight of stair.flights) {
    const frame = flightFrame(flight, stair);
    if (!frame) continue;
    const { at, strip, steps, base, arrival, start, end, low, high } = frame;
    const riserInset = mm(12);
    const profile: P2[] = [];
    for (const [i, step] of steps.entries()) {
      const rear = step.to + (i === steps.length - 1 ? mm(4) : mm(14));
      treads.prism(strip(step.from - mm(6), rear, low, high), step.z - TREAD, step.z);
      risers.prism(strip(step.from + mm(8), step.from + mm(26), low + riserInset, high - riserInset),
        (steps[i - 1]?.z ?? base) - TREAD_LAP, step.z - TREAD + TREAD_LAP);
      // Bear inside the tread so that no surface along the join shares a plane.
      const top = step.z - TREAD + mm(3);
      profile.push({ x: step.from, y: top }, { x: step.to, y: top });
    }
    // The last riser joins the walking surface at the story datum. Its
    // downhill face stays clear of the slab or landing edge.
    const last = steps.at(-1)!;
    risers.prism(strip(end - mm(9), end + mm(9), low + riserInset, high - riserInset),
      last.z - TREAD_LAP, arrival - mm(2));

    // The stringer is the board the compiler sized: laid along the line of the outside corners of its notches, its underside a board's depth below that line, square to the slope.
    const { depth, thickness } = stair.stringer;
    const slope = stair.riser / stair.going, outside = (a: number) => steps[0]!.z - TREAD + mm(3) + (a - steps[0]!.from) * slope;
    const under = (a: number) => outside(a) - depth * Math.hypot(1, slope);
    profile.push({ x: end, y: Math.max(base, under(end)) });
    if (under(start) < base) {
      // the underside meets the floor: the board is cut square to it there
      const foot = start + (base - under(start)) / slope;
      if (foot < end) profile.push({ x: foot, y: base });
      profile.push({ x: start, y: base });
    } else profile.push({ x: start, y: under(start) });
    for (const across of [low + mm(20), high - mm(20) - thickness]) stringers.section(profile, across, across + thickness, at);
  }
  for (const landing of stair.landings) treads.prism(landing.ring, landing.z - Math.max(landingThickness, stair.riser + mm(8)), landing.z);
}

function contains(p: P2, ring: readonly P2[]): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const a = ring[i]!, b = ring[j]!;
    if (a.y > p.y !== b.y > p.y && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) inside = !inside;
  }
  return inside;
}

/** Square-section rail with vertical ends, meeting the newels over the flight. */
function bar(geo: Geo, a: P3, b: P3, width: number, height: number): void {
  const length = Math.hypot(b.x - a.x, b.y - a.y);
  if (length < 1) return;
  const nx = (a.y - b.y) * width / (2 * length), ny = (b.x - a.x) * width / (2 * length);
  const top = [
    { x: a.x + nx, y: a.y + ny, z: a.z }, { x: b.x + nx, y: b.y + ny, z: b.z },
    { x: b.x - nx, y: b.y - ny, z: b.z }, { x: a.x - nx, y: a.y - ny, z: a.z },
  ];
  geo.plane(top, [], height);
}

export function flightRails(building: ResolvedBuilding, stair: StairProduct): Geo {
  const geo = new Geo();
  const walls = building.walls
    .filter(w => w.storey === stair.lowerStorey || w.storey === stair.upperStorey)
    .flatMap(w => w.pieces);
  for (const flight of stair.flights) {
    const frame = flightFrame(flight, stair);
    if (!frame) continue;
    const { at, strip, steps, arrival, start, end, low, high } = frame;
    const first = steps[0]!;
    const railTop = (a: number) => first.z + (arrival - first.z) * (a - start) / (end - start) + mm(STAIR.railHeightMm);
    for (const side of [-1, 1]) {
      const edge = side < 0 ? low : high;
      // Find a solid wall at bracket height. The upper wall or a wall
      // interrupted by a doorway cannot support the whole rail below it.
      const brackets = [0.09, 0.48, 0.91].map(fraction => {
        const a = start + (end - start) * fraction;
        const z = railTop(a) - mm(52);
        for (let out = mm(5); out <= mm(STAIR.wallReachMm); out += mm(5)) {
          const t = edge + side * out;
          if (walls.some(w => w.z0 < z && z < w.z1 && contains(at(a, t), w.ring))) return { a, t, z };
        }
      });
      const against = brackets.every(bracket => bracket !== undefined);
      const t = edge - side * mm(against ? STAIR.wallRailInsetMm : STAIR.guardRailInsetMm);
      const width = mm(against ? STAIR.wallRailMm : STAIR.guardRailMm);
      bar(geo, { ...at(start, t), z: railTop(start) }, { ...at(end, t), z: railTop(end) }, width, width);
      if (against) {
        for (const bracket of brackets) {
          if (!bracket) continue;
          const { a, z } = bracket;
          bar(geo, { ...at(a, t), z }, { ...at(a, bracket.t + side * mm(4)), z }, mm(18), mm(18));
          geo.prism(strip(a - mm(8), a + mm(8), t - mm(8), t + mm(8)), z - mm(12), railTop(a) - mm(20));
        }
        continue;
      }
      const newel = mm(60);
      const a0 = start + newel / 2 + mm(1), a1 = end - newel / 2 - mm(1);
      const count = Math.max(1, Math.ceil((a1 - a0) / mm(STAIR.balusterEveryMm)));
      for (let i = 0; i <= count; i++) {
        const a = a0 + (a1 - a0) * i / count;
        const endPost = i === 0 || i === count;
        const section = endPost ? newel : mm(STAIR.balusterMm);
        const support = steps.find(step => a - section / 2 < step.to) ?? steps.at(-1)!;
        const top = railTop(a) - (endPost ? mm(12) : width / 2);
        geo.prism(strip(a - section / 2, a + section / 2, t - section / 2, t + section / 2), support.z - TREAD_LAP, top);
      }
    }
  }
  return geo;
}
