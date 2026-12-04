/**
 * The tags of doors and windows: the numbers and letters a plan writes at each opening and a schedule lists them under. They are a naming rule of the drawing set, not a fact of the
 * building, and they are the rule today's schedules use, so a door has the same number in both:
 *
 *   doors    numbered by storey, from the lowest (101, 102 ... on the first, 201 ... on the next), in reading order on the plan: the rows of the plan 600 mm deep from the top, and
 *            along each row from the left (an opening's place is the middle of its opening on its wall's centreline)
 *   windows  lettered by type for the whole house (A, B ... AA), a type being its width, height and sill in whole millimetres, the largest first
 */
import type { ResolvedBuilding, ResolvedOpening } from "./types";

const mm = (tenths: number): number => tenths / 10;

/** A, B ... Z, AA, AB ... */
export function typeLetter(i: number): string {
  let s = "";
  let n = i;
  do {
    s = String.fromCharCode(65 + (n % 26)) + s;
    n = Math.floor(n / 26) - 1;
  } while (n >= 0);
  return s;
}

/** An opening's size in whole millimetres, its sill taken from the floor of its storey (the building's heights are from the document's zero). */
const size = (o: ResolvedOpening, floor: number) => ({ w: Math.round(mm(Math.hypot(o.b.x - o.a.x, o.b.y - o.a.y))), h: Math.round(mm(o.head - o.sill)), sill: Math.round(mm(o.sill - floor)) });
const typeKey = (o: ResolvedOpening, floor: number): string => {
  const s = size(o, floor);
  return `${s.w}x${s.h}@${s.sill}`;
};

/** Every opening's tag, by opening id. */
export function openingTags(b: ResolvedBuilding): Map<string, string> {
  const tags = new Map<string, string>();
  const centre = (o: ResolvedOpening) => ({ x: mm((o.a.x + o.b.x) / 2), y: mm((o.a.y + o.b.y) / 2) });
  b.storeys.forEach((s, level) => {
    const doors = b.walls
      .filter((w) => w.storey === s.id)
      .flatMap((w) => w.openings.filter((o) => o.kind === "door"))
      .sort((p, q) => Math.round(centre(p).y / 600) - Math.round(centre(q).y / 600) || centre(p).x - centre(q).x || (p.id < q.id ? -1 : p.id > q.id ? 1 : 0));
    doors.forEach((d, i) => tags.set(d.id, String((level + 1) * 100 + i + 1)));
  });
  const floorOf = new Map(b.storeys.map((s) => [s.id, s.floor]));
  const types = new Map<string, { area: number; sill: number }>();
  for (const w of b.walls) for (const o of w.openings) if (o.kind === "window") types.set(typeKey(o, floorOf.get(w.storey) ?? 0), { area: size(o, 0).w * size(o, 0).h, sill: size(o, floorOf.get(w.storey) ?? 0).sill });
  const letters = new Map([...types.entries()].sort((a, c) => c[1].area - a[1].area || a[1].sill - c[1].sill || (a[0] < c[0] ? -1 : a[0] > c[0] ? 1 : 0)).map(([key], i) => [key, typeLetter(i)]));
  for (const w of b.walls) for (const o of w.openings) if (o.kind === "window") tags.set(o.id, letters.get(typeKey(o, floorOf.get(w.storey) ?? 0))!);
  return tags;
}

/**
 * The marks of beams and posts: B1, B2 ... for the beams and P1, P2 ... for the posts of the whole house, lowest storey first and, on a storey, from the top of the plan to the bottom and
 * along each row from the left (today's structure marks). A beam's place is the middle of its axis.
 */
export function memberTags(b: ResolvedBuilding): Map<string, string> {
  const tags = new Map<string, string>();
  const byPosition = (p: { x: number; y: number; id: string }, q: { x: number; y: number; id: string }) => p.y - q.y || p.x - q.x || (p.id < q.id ? -1 : p.id > q.id ? 1 : 0);
  let beams = 0, posts = 0;
  for (const s of b.storeys) {
    const here = b.beams.filter((m) => m.storey === s.id).map((m) => ({ id: m.id, x: (m.a.x + m.b.x) / 20, y: (m.a.y + m.b.y) / 20 })).sort(byPosition);
    for (const m of here) tags.set(m.id, `B${++beams}`);
    const standing = b.posts.filter((p) => p.storey === s.id).map((p) => ({ id: p.id, x: p.at.x / 10, y: p.at.y / 10 })).sort(byPosition);
    for (const p of standing) tags.set(p.id, `P${++posts}`);
  }
  return tags;
}


/** The equipment schedule and every storey's heating plan use the same house-wide marks. */
export function equipmentTags(b: ResolvedBuilding): Map<string, string> {
  const prefixes: Record<string, string> = { "air-handler": "AHU", furnace: "FUR", "heat-pump-outdoor": "HP", "mini-split-indoor": "FCU", "mini-split-outdoor": "CU", erv: "ERV", "exhaust-fan": "EF", "range-hood": "RH" };
  const counts = new Map<string, number>();
  const tags = new Map<string, string>();
  for (const f of b.fittings) {
    const prefix = prefixes[f.kind];
    if (f.system !== "hvac" || !prefix) continue;
    const n = (counts.get(f.kind) ?? 0) + 1;
    counts.set(f.kind, n);
    tags.set(f.fitting, `${prefix}-${n}`);
  }
  return tags;
}
