import type { Point2 } from "./points";

interface Bounds { min: Point2; max: Point2 }

/** Route a path around the house bounds when the street lies beyond another facade. */
export function routeSitePath(a: Point2, b: Point2, outward: Point2, house: Bounds, width: number): Point2[] {
  const pad = width / 2 + 500;
  const box = { min: { x: house.min.x - pad, y: house.min.y - pad }, max: { x: house.max.x + pad, y: house.max.y + pad } };
  let exit = { x: a.x + outward.x * pad, y: a.y + outward.y * pad };
  // The door can be on a diagonal facade. Continue out until the padded bounds are clear.
  for (let i = 0; i < 100 && inside(exit, box); i++) exit = { x: exit.x + outward.x * 500, y: exit.y + outward.y * 500 };
  if (!crosses(exit, b, box)) return [a, exit, b];
  const nodes = [exit, b, box.min, { x: box.max.x, y: box.min.y }, box.max, { x: box.min.x, y: box.max.y }];
  const cost = nodes.map(() => Infinity); const previous = nodes.map(() => -1); const done = nodes.map(() => false); cost[0] = 0;
  for (let pass = 0; pass < nodes.length; pass++) {
    let current = -1;
    for (let i = 0; i < nodes.length; i++) if (!done[i] && (current < 0 || cost[i]! < cost[current]!)) current = i;
    if (current < 0 || !Number.isFinite(cost[current])) break;
    done[current] = true;
    if (current === 1) break;
    for (let next = 0; next < nodes.length; next++) {
      if (done[next] || crosses(nodes[current]!, nodes[next]!, box)) continue;
      const distance = cost[current]! + Math.hypot(nodes[next]!.x - nodes[current]!.x, nodes[next]!.y - nodes[current]!.y);
      if (distance < cost[next]!) { cost[next] = distance; previous[next] = current; }
    }
  }
  const route = [b]; let current = previous[1]!;
  while (current >= 0) { route.unshift(nodes[current]!); current = previous[current]!; }
  return [a, ...route];
}

function inside(p: Point2, box: Bounds): boolean {
  return p.x > box.min.x + 0.01 && p.x < box.max.x - 0.01 && p.y > box.min.y + 0.01 && p.y < box.max.y - 0.01;
}
function crosses(a: Point2, b: Point2, box: Bounds): boolean {
  let lo = 0; let hi = 1;
  for (const axis of ["x", "y"] as const) {
    const delta = b[axis] - a[axis];
    if (Math.abs(delta) < 1e-8) { if (a[axis] <= box.min[axis] + 0.01 || a[axis] >= box.max[axis] - 0.01) return false; }
    else {
      const t0 = (box.min[axis] - a[axis]) / delta; const t1 = (box.max[axis] - a[axis]) / delta;
      lo = Math.max(lo, Math.min(t0, t1)); hi = Math.min(hi, Math.max(t0, t1));
    }
  }
  return hi - lo > 1e-8 && inside({ x: a.x + (b.x - a.x) * (lo + hi) / 2, y: a.y + (b.y - a.y) * (lo + hi) / 2 }, box);
}
