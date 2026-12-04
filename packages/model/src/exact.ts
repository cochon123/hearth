/**
 * Exact area of the overlap of two polygons with holes, on the integer grid. No floating point and no geometry library: the plane is cut into horizontal bands
 * at every height where a corner lies or where an edge of one polygon crosses an edge of the other, so inside a band every edge is a straight line that crosses
 * nothing, and the overlap's width is a straight line too. The area of a band is then exact (a trapezoid), in rational numbers.
 */
import type { P } from "./geometry";

/** A rational number, denominator positive, in lowest terms. */
export interface Q {
  n: bigint;
  d: bigint;
}

const ZERO = BigInt(0);
const ONE = BigInt(1);
const TWO = BigInt(2);

function gcd(a: bigint, b: bigint): bigint {
  a = a < ZERO ? -a : a;
  b = b < ZERO ? -b : b;
  while (b !== ZERO) [a, b] = [b, a % b];
  return a;
}

export const q = (n: bigint | number, d: bigint | number = ONE): Q => {
  let nn = BigInt(n);
  let dd = BigInt(d);
  if (dd < ZERO) {
    nn = -nn;
    dd = -dd;
  }
  const g = gcd(nn, dd) || ONE;
  return { n: nn / g, d: dd / g };
};
const add = (a: Q, b: Q): Q => q(a.n * b.d + b.n * a.d, a.d * b.d);
const sub = (a: Q, b: Q): Q => q(a.n * b.d - b.n * a.d, a.d * b.d);
const mul = (a: Q, b: Q): Q => q(a.n * b.n, a.d * b.d);

export const cmp = (a: Q, b: Q): number => {
  const l = a.n * b.d;
  const r = b.n * a.d;
  return l < r ? -1 : l > r ? 1 : 0;
};
const half = (a: Q): Q => q(a.n, a.d * TWO);

interface Edge {
  x0: bigint;
  y0: bigint;
  x1: bigint;
  y1: bigint;
}

/** The non-horizontal edges of some rings, each oriented upward. Horizontal edges bound no band. */
function edgesOf(rings: readonly (readonly P[])[]): Edge[] {
  const out: Edge[] = [];
  for (const ring of rings) {
    for (let i = 0; i < ring.length; i++) {
      const a = ring[i]!;
      const b = ring[(i + 1) % ring.length]!;
      if (a.y === b.y) continue;
      const [lo, hi] = a.y < b.y ? [a, b] : [b, a];
      out.push({ x0: BigInt(lo.x), y0: BigInt(lo.y), x1: BigInt(hi.x), y1: BigInt(hi.y) });
    }
  }
  return out;
}

/** The x of an edge at height y (an edge spanning y). */
const xAt = (e: Edge, y: Q): Q => add(q(e.x0), mul(sub(y, q(e.y0)), q(e.x1 - e.x0, e.y1 - e.y0)));

/** The height at which two edges meet, if they do (in both their spans). */
function meetY(a: Edge, b: Edge): Q | null {
  const rx = a.x1 - a.x0;
  const ry = a.y1 - a.y0;
  const sx = b.x1 - b.x0;
  const sy = b.y1 - b.y0;
  const den = rx * sy - ry * sx;
  if (den === ZERO) return null; // parallel: a shared stretch has no single crossing, and neither edge changes side inside a band
  const tn = (b.x0 - a.x0) * sy - (b.y0 - a.y0) * sx;
  const un = (b.x0 - a.x0) * ry - (b.y0 - a.y0) * rx;
  const t = q(tn, den);
  const u = q(un, den);
  if (cmp(t, q(ZERO)) < 0 || cmp(t, q(ONE)) > 0 || cmp(u, q(ZERO)) < 0 || cmp(u, q(ONE)) > 0) return null;
  return add(q(a.y0), mul(t, q(ry)));
}

/** Intervals [left edge, right edge] of a polygon (even-odd over all its rings) across a band, sorted left to right. */
function intervals(edges: readonly Edge[], y0: Q, y1: Q, ym: Q): [Edge, Edge][] {
  const active = edges.filter((e) => cmp(q(e.y0), y0) <= 0 && cmp(q(e.y1), y1) >= 0).sort((a, b) => cmp(xAt(a, ym), xAt(b, ym)));
  const out: [Edge, Edge][] = [];
  for (let i = 0; i + 1 < active.length; i += 2) out.push([active[i]!, active[i + 1]!]);
  return out;
}

/** The exact area of the overlap of two polygons, each given as its rings (outer first, then holes), as a rational. */
export function overlapArea(a: readonly (readonly P[])[], b: readonly (readonly P[])[]): Q {
  const ea = edgesOf(a);
  const eb = edgesOf(b);
  if (ea.length === 0 || eb.length === 0) return q(ZERO);
  const ys: Q[] = [];
  for (const e of [...ea, ...eb]) ys.push(q(e.y0), q(e.y1));
  for (const x of ea) for (const y of eb) {
    const m = meetY(x, y);
    if (m) ys.push(m);
  }
  ys.sort(cmp);
  const events = ys.filter((y, i) => i === 0 || cmp(y, ys[i - 1]!) !== 0);
  let total = q(ZERO);
  for (let i = 0; i + 1 < events.length; i++) {
    const y0 = events[i]!;
    const y1 = events[i + 1]!;
    const ym = half(add(y0, y1));
    const ia = intervals(ea, y0, y1, ym);
    if (ia.length === 0) continue;
    const ib = intervals(eb, y0, y1, ym);
    for (const [la, ra] of ia) {
      for (const [lb, rb] of ib) {
        // Which edge is the left of the overlap and which the right is fixed across the band: nothing crosses inside it.
        const left = cmp(xAt(la, ym), xAt(lb, ym)) >= 0 ? la : lb;
        const right = cmp(xAt(ra, ym), xAt(rb, ym)) <= 0 ? ra : rb;
        if (cmp(xAt(right, ym), xAt(left, ym)) <= 0) continue;
        const width = (y: Q): Q => sub(xAt(right, y), xAt(left, y));
        total = add(total, mul(half(add(width(y0), width(y1))), sub(y1, y0)));
      }
    }
  }
  return total;
}
