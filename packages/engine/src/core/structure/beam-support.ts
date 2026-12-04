import { distance, type Point2 } from "@/core/geometry/points";
import { distanceToSegment } from "@/core/geometry/segments";
import type { BeamElement, PostElement, WallElement } from "@/core/model/elements";

type BeamLine = Pick<BeamElement, "a" | "b">;

function offsetOnBeam(point: Point2, beam: BeamLine): number {
  const dx = beam.b.x - beam.a.x;
  const dy = beam.b.y - beam.a.y;
  const length = Math.hypot(dx, dy) || 1;
  return ((point.x - beam.a.x) * dx + (point.y - beam.a.y) * dy) / length;
}

function cross(a: Point2, b: Point2): number {
  return a.x * b.y - a.y * b.x;
}

function beamWallSupportOffsets(beam: BeamLine, wall: Pick<WallElement, "a" | "b" | "thicknessMm">): number[] {
  const r = { x: beam.b.x - beam.a.x, y: beam.b.y - beam.a.y };
  const s = { x: wall.b.x - wall.a.x, y: wall.b.y - wall.a.y };
  const q = { x: wall.a.x - beam.a.x, y: wall.a.y - beam.a.y };
  const denominator = cross(r, s);
  if (Math.abs(denominator) > 1e-6) {
    const t = cross(q, s) / denominator;
    const u = cross(q, r) / denominator;
    if (t >= 0 && t <= 1 && u >= 0 && u <= 1) return [t * distance(beam.a, beam.b)];
  }
  const span = distance(beam.a, beam.b);
  return [wall.a, wall.b, { x: (wall.a.x + wall.b.x) / 2, y: (wall.a.y + wall.b.y) / 2 }]
    .filter((point) => distanceToSegment(point, beam.a, beam.b) <= wall.thicknessMm / 2 + 100)
    .map((point) => offsetOnBeam(point, beam))
    .filter((offset) => offset >= 0 && offset <= span);
}

export interface BeamGaps {
  span: number;
  marks: number[];
  longest: number;
  longestAt: [number, number];
}

/** The same unsupported runs for sizing, automatic framing, inspectors and schedules. */
export function beamSupportGaps(beam: BeamLine, bearingWalls: readonly Pick<WallElement, "a" | "b" | "thicknessMm">[], posts: readonly Pick<PostElement, "position">[]): BeamGaps {
  const span = distance(beam.a, beam.b);
  const postOffsets = posts
    .filter((post) => distanceToSegment(post.position, beam.a, beam.b) <= 200)
    .map((post) => offsetOnBeam(post.position, beam));
  const wallOffsets = bearingWalls.flatMap((wall) => beamWallSupportOffsets(beam, wall));
  const offsets = [...postOffsets, ...wallOffsets].filter((offset) => offset > 200 && offset < span - 200).sort((a, b) => a - b);
  const marks = [0, ...offsets, span];
  let longest = 0;
  let longestAt: [number, number] = [0, span];
  for (let i = 1; i < marks.length; i += 1) {
    const gap = marks[i]! - marks[i - 1]!;
    if (gap > longest) {
      longest = gap;
      longestAt = [marks[i - 1]!, marks[i]!];
    }
  }
  return { span, marks, longest, longestAt };
}
