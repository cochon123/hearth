export type P3 = [number, number, number];

const COS = Math.cos(Math.PI / 6);
const S = 22;

/** Isometric projection: x to the right-down, z to the left-down, y up. */
export function iso([x, y, z]: P3): [number, number] {
  return [(x - z) * COS * S, (x + z) * 0.5 * S - y * S];
}

export function path(points: P3[], close = false) {
  const d = points
    .map((p, i) => {
      const [x, y] = iso(p);
      return `${i ? "L" : "M"}${x.toFixed(1)} ${y.toFixed(1)}`;
    })
    .join("");
  return close ? `${d}Z` : d;
}

export const W = 6;
export const D = 4;
export const H = 2.6;
export const R = 4.2;

/** The shared little house every trade draws on. */
export const BASE_LINES: string[] = [
  path([[0, 0, 0], [W, 0, 0], [W, 0, D], [0, 0, D]], true),
  path([[0, H, 0], [W, H, 0], [W, H, D], [0, H, D]], true),
  path([[0, 0, 0], [0, H, 0]]),
  path([[W, 0, 0], [W, H, 0]]),
  path([[W, 0, D], [W, H, D]]),
  path([[0, 0, D], [0, H, D]]),
  path([[0, R, D / 2], [W, R, D / 2]]),
  path([[0, H, 0], [0, R, D / 2], [0, H, D]]),
  path([[W, H, 0], [W, R, D / 2], [W, H, D]]),
];

export const VIEWBOX = "-100 -100 250 240";
