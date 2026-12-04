import { wallLengthOf, type OpeningFact, type WallFact } from "./context";

/** Two wall ends this close, and this near to parallel, are one straight run. A T-junction splits a wall; the pieces are still one wall for openings. */
const JOIN_MM = 2;
const COLLINEAR = 0.02;

export interface RunPlace {
  start: number;
  length: number;
  /** Run distance of the piece's first corner. An opening's offset is measured from there. */
  origin: number;
  flipped: boolean;
}

export interface WallRun {
  /** The piece that keeps the wall's own id, when the split left one. */
  id: string;
  levelId: string;
  lengthMm: number;
  walls: WallFact[];
  place: Map<string, RunPlace>;
}

function collinear(a: WallFact, b: WallFact): boolean {
  const adx = a.b.x - a.a.x;
  const ady = a.b.y - a.a.y;
  const bdx = b.b.x - b.a.x;
  const bdy = b.b.y - b.a.y;
  const al = Math.hypot(adx, ady) || 1;
  const bl = Math.hypot(bdx, bdy) || 1;
  return Math.abs((adx / al) * (bdy / bl) - (ady / al) * (bdx / bl)) < COLLINEAR;
}

function touch(a: WallFact, b: WallFact): { x: number; y: number } | null {
  for (const p of [a.a, a.b]) {
    for (const q of [b.a, b.b]) {
      if (Math.hypot(p.x - q.x, p.y - q.y) <= JOIN_MM) return p;
    }
  }
  return null;
}

function canonical(walls: WallFact[]): string {
  const plain = walls.map((w) => w.id).filter((id) => !/\.\d+$/.test(id)).sort();
  return plain[0] ?? [...walls].sort((a, b) => a.id.localeCompare(b.id))[0]!.id;
}

/** Straight runs: pieces of one wall that meet end to end. A corner starts a new run. */
export function wallRuns(walls: WallFact[]): WallRun[] {
  const byLevel = new Map<string, WallFact[]>();
  for (const w of walls) {
    const list = byLevel.get(w.levelId) ?? [];
    list.push(w);
    byLevel.set(w.levelId, list);
  }
  const runs: WallRun[] = [];
  for (const [levelId, levelWalls] of byLevel) {
    const neighbours = new Map<string, { wall: WallFact; at: { x: number; y: number } }[]>();
    for (const w of levelWalls) neighbours.set(w.id, []);
    for (let i = 0; i < levelWalls.length; i += 1) {
      for (let j = i + 1; j < levelWalls.length; j += 1) {
        const a = levelWalls[i]!;
        const b = levelWalls[j]!;
        const at = touch(a, b);
        if (!at || !collinear(a, b)) continue;
        neighbours.get(a.id)!.push({ wall: b, at });
        neighbours.get(b.id)!.push({ wall: a, at });
      }
    }
    const seen = new Set<string>();
    for (const start of levelWalls) {
      if (seen.has(start.id)) continue;
      let end = start;
      const towardEnd = new Set<string>([end.id]);
      for (;;) {
        const next = (neighbours.get(end.id) ?? []).find((n) => !towardEnd.has(n.wall.id));
        if (!next) break;
        towardEnd.add(next.wall.id);
        end = next.wall;
      }
      const ordered: { wall: WallFact; enteredAt: { x: number; y: number } | null }[] = [{ wall: end, enteredAt: null }];
      seen.add(end.id);
      let cursor = end;
      for (;;) {
        const next = (neighbours.get(cursor.id) ?? []).find((n) => !seen.has(n.wall.id));
        if (!next) break;
        seen.add(next.wall.id);
        ordered.push({ wall: next.wall, enteredAt: next.at });
        cursor = next.wall;
      }
      let along = 0;
      const place = new Map<string, RunPlace>();
      for (let i = 0; i < ordered.length; i += 1) {
        const step = ordered[i]!;
        const length = wallLengthOf(step.wall);
        // The first piece was not entered from a neighbour. Its free end is the end the next piece does not touch.
        let flipped: boolean;
        if (step.enteredAt === null) {
          const joint = ordered[1]?.enteredAt;
          flipped = joint != null && Math.hypot(joint.x - step.wall.a.x, joint.y - step.wall.a.y) <= JOIN_MM;
        } else {
          flipped = Math.hypot(step.enteredAt.x - step.wall.b.x, step.enteredAt.y - step.wall.b.y) <= JOIN_MM;
        }
        place.set(step.wall.id, { start: along, length, origin: flipped ? along + length : along, flipped });
        along += length;
      }
      runs.push({ id: canonical(ordered.map((s) => s.wall)), levelId, lengthMm: along, walls: ordered.map((s) => s.wall), place });
    }
  }
  return runs;
}

/** Where an opening sits along the straight run, from the run's start. */
export function openingOnRun(run: WallRun, opening: OpeningFact): { start: number; end: number } | null {
  const place = run.place.get(opening.wallId);
  if (!place) return null;
  const start = place.flipped ? place.origin - opening.offsetMm - opening.widthMm : place.origin + opening.offsetMm;
  return { start, end: start + opening.widthMm };
}
