import { describe, expect, it } from "vitest";
import { straightSkeleton } from "./skeleton";

const P = (pts: [number, number][]) => pts.map(([x, y]) => ({ x, y }));

/** The roof height at a point, from the planes: the plane whose ring holds it. */
function heightAt(sk: NonNullable<ReturnType<typeof straightSkeleton>>, x: number, y: number): number | null {
  for (const f of sk.faces) {
    const r = f.ring.map((i) => sk.nodes[i]!);
    let inside = false;
    for (let i = 0, j = r.length - 1; i < r.length; j = i++) if (r[i]!.y > y !== r[j]!.y > y && x < ((r[j]!.x - r[i]!.x) * (y - r[i]!.y)) / (r[j]!.y - r[i]!.y) + r[i]!.x) inside = !inside;
    if (!inside) continue;
    // plane through the face's nodes: height = t of the node, linear: use the face's edge
    const e = f.edge;
    void e;
    // solve z = a x + b y + c through three non-collinear nodes
    for (let i = 0; i < r.length; i++)
      for (let j = i + 1; j < r.length; j++)
        for (let k = j + 1; k < r.length; k++) {
          const [p, q, s] = [r[i]!, r[j]!, r[k]!];
          const det = (q.x - p.x) * (s.y - p.y) - (q.y - p.y) * (s.x - p.x);
          if (Math.abs(det) < 1e-6) continue;
          const a = ((q.t - p.t) * (s.y - p.y) - (q.y - p.y) * (s.t - p.t)) / det;
          const b = ((q.x - p.x) * (s.t - p.t) - (q.t - p.t) * (s.x - p.x)) / det;
          return p.t + a * (x - p.x) + b * (y - p.y);
        }
  }
  return null;
}

describe("the straight skeleton", () => {
  it("a rectangle: four planes, a ridge as high as half the width", () => {
    const sk = straightSkeleton([P([[0, 0], [8000, 0], [8000, 4000], [0, 4000]])])!;
    expect(sk).not.toBeNull();
    expect(sk.faces).toHaveLength(4);
    expect(Math.max(...sk.nodes.map((n) => n.t))).toBeCloseTo(2000, 3);
    expect(heightAt(sk, 4000, 2000)).toBeCloseTo(2000, 3);
    expect(heightAt(sk, 1000, 2000)).toBeCloseTo(1000, 3);
  });

  it("a square: the four planes meet at one point", () => {
    const sk = straightSkeleton([P([[0, 0], [4000, 0], [4000, 4000], [0, 4000]])])!;
    expect(sk.faces).toHaveLength(4);
    expect(sk.nodes.filter((n) => n.t > 0)).toHaveLength(1);
    expect(heightAt(sk, 2000, 2000)).toBeCloseTo(2000, 3);
  });

  it("an L: a valley from the corner that turns in, planes that tile the outline", () => {
    // arms 4 m wide: [0,10]x[0,4] and [0,4]x[0,10] (m), in mm
    const sk = straightSkeleton([P([[0, 0], [10000, 0], [10000, 4000], [4000, 4000], [4000, 10000], [0, 10000]])])!;
    expect(sk).not.toBeNull();
    expect(sk.faces).toHaveLength(6);
    // the ridge of each arm is at half the width
    expect(heightAt(sk, 7000, 1500)).toBeCloseTo(1500, 3);
    expect(heightAt(sk, 1500, 7000)).toBeCloseTo(1500, 3);
    expect(Math.max(...sk.nodes.map((n) => n.t))).toBeCloseTo(2000, 3);
    // at the corner that turns in the roof comes down to the eaves
    expect(heightAt(sk, 4000 - 1, 4000 - 2)).toBeLessThan(300);
    // the valley runs along the diagonal of the square where the arms meet: each side of it is the plane of the arm's own eave
    expect(heightAt(sk, 3100, 2900)).toBeCloseTo(1100, 3);
    expect(heightAt(sk, 2900, 3100)).toBeCloseTo(1100, 3);
  });

  it("a T, a U and a plus", () => {
    const shapes: [number, number][][] = [
      [[0, 0], [12000, 0], [12000, 4000], [8000, 4000], [8000, 10000], [4000, 10000], [4000, 4000], [0, 4000]],
      [[0, 0], [12000, 0], [12000, 10000], [8000, 10000], [8000, 4000], [4000, 4000], [4000, 10000], [0, 10000]],
      [[4000, 0], [8000, 0], [8000, 4000], [12000, 4000], [12000, 8000], [8000, 8000], [8000, 12000], [4000, 12000], [4000, 8000], [0, 8000], [0, 4000], [4000, 4000]],
    ];
    for (const s of shapes) {
      const sk = straightSkeleton([P(s)]);
      expect(sk, JSON.stringify(s)).not.toBeNull();
      expect(sk!.faces).toHaveLength(s.length);
    }
  });

  it("a courtyard: a ring of a house round an open yard, planes on both sides of the ring", () => {
    const outer: [number, number][] = [[0, 0], [20000, 0], [20000, 16000], [0, 16000]];
    const yard: [number, number][] = [[6000, 5000], [6000, 11000], [14000, 11000], [14000, 5000]];
    const sk = straightSkeleton([P(outer), P(yard)])!;
    expect(sk).not.toBeNull();
    expect(sk.faces).toHaveLength(8);
    // the ring is 5 000 / 6 000 wide: the ridge over the narrower sides is at half of 5 000
    expect(heightAt(sk, 10000, 2400)).toBeCloseTo(2400, 3);
    expect(heightAt(sk, 10000, 2600)).toBeCloseTo(2400, 3);
    // the eaves are at the yard's edge too
    expect(heightAt(sk, 10000, 4990)).toBeCloseTo(10, 3);
  });

  it("a convex polygon that is not a rectangle, a triangle, and an oblique L", () => {
    expect(straightSkeleton([P([[0, 0], [9000, 0], [12000, 5000], [5000, 9000], [-2000, 4000]])])).not.toBeNull();
    expect(straightSkeleton([P([[0, 0], [9000, 0], [3000, 7000]])])!.faces).toHaveLength(3);
    const t = Math.PI / 6;
    const rot = (x: number, y: number): [number, number] => [x * Math.cos(t) - y * Math.sin(t), x * Math.sin(t) + y * Math.cos(t)];
    expect(straightSkeleton([P([[0, 0], [10000, 0], [10000, 4000], [4000, 4000], [4000, 10000], [0, 10000]].map(([x, y]) => rot(x!, y!)))])).not.toBeNull();
  });

  it("a ring turned the wrong way is refused: a hole that is counter-clockwise, an outer ring that is clockwise (the area checks cancel on such outlines)", () => {
    const outer = P([[0, 0], [20000, 0], [20000, 16000], [0, 16000]]);
    const yard = P([[6000, 5000], [6000, 11000], [14000, 11000], [14000, 5000]]);
    expect(straightSkeleton([outer, yard])).not.toBeNull();
    expect(straightSkeleton([outer, [...yard].reverse()])).toBeNull();
    expect(straightSkeleton([[...outer].reverse(), yard])).toBeNull();
  });

  it("outlines it cannot do give null and not a wrong roof", () => {
    // a bow tie crosses itself
    expect(straightSkeleton([P([[0, 0], [4000, 4000], [4000, 0], [0, 4000]])])).toBeNull();
  });
});
