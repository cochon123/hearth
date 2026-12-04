/**
 * Old findings against the building's, on the bench, sample and fixture houses. The old structure check is frozen in `fixtures/structure-findings.json` (the findings of the deleted validator on each
 * house as the shape draws it). Every difference has an exact inventory entry, with a reason that is checked against the building's own facts; nothing is "fewer findings, so better".
 */
import { describe, expect, it } from "vitest";
import type { Issue } from "@hearth/engine/src/core/validation/types";
import { importHouse } from "@hearth/model/adapter";
import { pointInPolygon } from "@hearth/engine/src/core/geometry/polygons";
import { realHouses } from "@hearth/compiler/testing";
import { buildingOfDoc, shapeIdOf, sourceOf, structureFindings } from "./index";
import frozen from "../fixtures/structure-findings.json";
import explained from "../fixtures/structure-differences.json";
import explainedDetails from "../fixtures/structure-detail-differences.json";

const REASONS: Record<string, string> = {
  "flag-not-declared": "The old check asked for a load-bearing flag on a wall the plan needs to carry load. The building measures what bears, so there is nothing to declare, and the wall bears in it.",
  "not-required-here": "The old check required this wall to carry load. The building's bearing search, on its physical walls and measured members, does not.",
  "header-piece-not-bearing": "The opening's wall is not a wall the building needs to carry load where the opening is, so it owes no header there.",
  "bracing-line-not-measured": "The building's bracing line on that side has no wall of this one and nothing wrong with it.",
  "roof-outline-rederived": "The roof is drawn over the spaces it covers (the importer lists the old polygon as rederived): its span and edges are measured there, and hold.",
  "roof-span-on-covered-spaces": "The span is measured on the roof over the spaces it covers, and it exceeds the limit.",
  "room-not-in-building": "The old room has no compiled room of its own (the fixture draws rooms with no walls closing them), so no floor span is measured for it.",
  "bearing-search-on-building": "Which walls the engine's span search promotes to bearing is decided on the building's physical walls: the floor span of this room differs from the shape's.",
};


type Building = ReturnType<typeof buildingOfDoc>;
type P = { x: number; y: number };
const distToSegment = (p: P, a: P, b: P): number => {
  const dx = b.x - a.x, dy = b.y - a.y, len2 = dx * dx + dy * dy;
  const t = len2 === 0 ? 0 : Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / len2));
  return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy));
};
/** Where segment p→q crosses segment a→b, as the fraction along p→q; null when they do not cross (or run alongside). */
const crossing = (p: P, q: P, a: P, b: P): number | null => {
  const rx = q.x - p.x, ry = q.y - p.y, sx = b.x - a.x, sy = b.y - a.y, det = rx * sy - ry * sx;
  if (Math.abs(det) < 1e-9) return null;
  const t = ((a.x - p.x) * sy - (a.y - p.y) * sx) / det, u = ((a.x - p.x) * ry - (a.y - p.y) * rx) / det;
  return t >= 0 && t <= 1 && u >= 0 && u <= 1 ? t : null;
};
/**
 * The span the building reports is measured, not just present: it runs along its axis for the length it says, each end stands at a bearing wall, a beam or the room's own outline, and nothing the
 * building holds as a support (a bearing wall of the storey, a beam, a post) crosses it in between, so a solver that skipped a real support would fail here.
 */
function expectSpanMeasured(building: Building, span: Building["structure"]["spans"][number], ring: P[], what: string): void {
  const from = { x: span.from.x / 10, y: span.from.y / 10 }, to = { x: span.to.x / 10, y: span.to.y / 10 };
  const length = Math.hypot(to.x - from.x, to.y - from.y);
  expect(Math.abs(length - span.span / 10), `${what}: the ends are the length apart that it says`).toBeLessThan(1);
  expect(Math.min(Math.abs(to.x - from.x), Math.abs(to.y - from.y)), `${what}: along its axis`).toBeLessThan(1);
  const bearing = new Set(building.structure.bearing.filter((v) => v.storey === span.storey).map((v) => v.wall));
  const walls = building.walls.filter((w) => bearing.has(w.wall)).map((w) => ({ a: { x: w.axis[0].x / 10, y: w.axis[0].y / 10 }, b: { x: w.axis[1].x / 10, y: w.axis[1].y / 10 }, half: w.thickness / 20 }));
  const beams = building.beams.filter((v) => v.storey === span.storey).map((v) => ({ a: { x: v.a.x / 10, y: v.a.y / 10 }, b: { x: v.b.x / 10, y: v.b.y / 10 }, half: v.width / 20 }));
  const supports = [...walls, ...beams];
  const onEdge = (p: P) => ring.some((q, i) => distToSegment(p, q, ring[(i + 1) % ring.length]!) <= 60);
  for (const end of [from, to]) {
    const held = supports.some((l) => distToSegment(end, l.a, l.b) - l.half <= 60) || onEdge(end);
    expect(held, `${what}: the end ${JSON.stringify(end)} stands at a support or the room's outline`).toBe(true);
  }
  // nothing the building calls a support crosses the open span (a margin at each end, where it rests)
  const margin = 80 / Math.max(length, 1);
  for (const l of supports) {
    const t = crossing(from, to, l.a, l.b);
    expect(t === null || t < margin || t > 1 - margin, `${what}: a support crosses the span at ${t}`).toBe(true);
  }
  for (const post of building.posts.filter((v) => v.storey === span.storey)) {
    const at = { x: post.at.x / 10, y: post.at.y / 10 };
    const d = distToSegment(at, from, to) - post.size / 20;
    expect(d > 0 || distToSegment(at, from, from) <= 80 || distToSegment(at, to, to) <= 80, `${what}: a post stands in the span`).toBe(true);
  }
}

describe("structure findings of the building against the old shape's", () => {
  it("accounts for every difference on the bench, samples and fixture houses", () => {
    const was = frozen as unknown as Record<string, Issue[]>;
    const houses = realHouses();
    expect(houses.map((h) => h.label).sort()).toEqual(Object.keys(was).sort());
    const actual: string[] = [];
    const details: unknown[] = [];
    for (const house of houses) {
      const source = sourceOf(house.old);
      expect(source, house.label).not.toBeNull();
      if (!source) throw new Error(`${house.label}: no building`);
      const back = shapeIdOf(source);
      const building = buildingOfDoc(source.doc);
      const now = structureFindings(house.old);
      const key = (i: Issue) => `${i.code}\t${i.severity}\t${i.elementIds[0] ?? ""}`;
      const count = (list: Issue[]) => {
        const out = new Map<string, number>();
        for (const i of list) out.set(key(i), (out.get(key(i)) ?? 0) + 1);
        return out;
      };
      const a = count(was[house.label]!);
      const b = count(now);
      for (const k of new Set([...a.keys(), ...b.keys()])) {
        const delta = (b.get(k) ?? 0) - (a.get(k) ?? 0);
        if (delta) actual.push(`${house.label}\t${delta > 0 ? "GAINED" : "LOST"}\t${Math.abs(delta)}\t${k}`);
      }
      // What matches keeps its words, except where the numbers are the building's.
      for (const old of was[house.label]!) {
        const m = now.filter((i) => key(i) === key(old));
        if (m.length !== 1) continue;
        const next = m[0]!;
        const fields = ["id", "title", "message", "suggestion", "elementIds", "levelId", "fix"] as const;
        const same = (f: (typeof fields)[number]) => JSON.stringify(f === "elementIds" ? [...old.elementIds].sort() : (old[f] ?? null)) === JSON.stringify(f === "elementIds" ? [...next.elementIds].sort() : (next[f] ?? null));
        const differing = fields.filter((f) => !same(f));
        if (differing.length) details.push({ house: house.label, id: old.id, fields: differing, before: Object.fromEntries(differing.map((f) => [f, f === "elementIds" ? [...old.elementIds].sort() : (old[f] ?? null)])), after: Object.fromEntries(differing.map((f) => [f, f === "elementIds" ? [...next.elementIds].sort() : (next[f] ?? null)])) });
      }
      // Each reason against the building's own facts.
      const made = importHouse(house.old);
      const losses = made.ok ? made.history.losses : [];
      const bearing = new Set(building.structure.bearing.map((v) => back(v.wall)));
      for (const row of explained.filter((r) => r.house === house.label)) {
        expect(REASONS[row.reason], JSON.stringify(row)).toBeTruthy();
        const wallsOf = (subject: string) => building.structure.lintels.filter((l) => back(l.wall) === subject);
        if (row.reason === "flag-not-declared") {
          expect(row.code, JSON.stringify(row)).toBe("struct.wall.bearing.missing");
          expect(bearing.has(row.subject), JSON.stringify(row)).toBe(true);
        } else if (row.reason === "not-required-here") {
          expect(row.code, JSON.stringify(row)).toBe("struct.wall.bearing.missing");
          expect(bearing.has(row.subject), JSON.stringify(row)).toBe(false);
        } else if (row.reason === "header-piece-not-bearing") {
          expect(row.direction).toBe("LOST");
          expect(wallsOf(row.subject).some((l) => l.required && l.material === null), JSON.stringify(row)).toBe(false);
        } else if (row.reason === "bracing-line-not-measured") {
          expect(row.direction).toBe("LOST");
          expect(building.structure.bracing.some((v) => (v.tooOpen || v.bareCorners.length > 0) && v.walls.some((w) => back(w) === row.subject)), JSON.stringify(row)).toBe(false);
        } else if (row.reason === "roof-outline-rederived") {
          expect(row.direction).toBe("LOST");
          expect(losses.some((l) => (l.code === "roof.outline-rederived" || l.code === "roof.nothing-to-cover") && l.at === `elements/${row.subject}`), JSON.stringify(row)).toBe(true);
          // (the old check's span and edge findings of a roof share one code and one subject: of the two it made, the building makes one fewer, and it makes no edge finding)
          expect(building.structure.roofEdges.some((e) => !e.ok && e.roof.startsWith(`${row.subject}/`)), JSON.stringify(row)).toBe(false);
        } else if (row.reason === "roof-span-on-covered-spaces") {
          expect(row.direction).toBe("GAINED");
          expect(building.structure.spans.some((s) => s.kind === "roof" && !s.ok && s.region.startsWith(`${row.subject}/`)), JSON.stringify(row)).toBe(true);
        } else if (row.reason === "room-not-in-building") {
          expect(row.direction).toBe("LOST");
          expect(building.rooms.some((r) => back(r.space) === row.subject), JSON.stringify(row)).toBe(false);
        } else if (row.reason === "bearing-search-on-building") {
          const room = building.rooms.find((r) => back(r.space) === row.subject);
          expect(room, JSON.stringify(row)).toBeDefined();
          const spanOf = building.structure.spans.find((s) => s.kind === "floor" && s.region === room!.id);
          const ring = room!.ring.map((q) => ({ x: q.x / 10, y: q.y / 10 }));
          if (row.direction === "GAINED") {
            expect(spanOf, JSON.stringify(row)).toBeDefined();
            expect(spanOf!.ok, JSON.stringify(row)).toBe(false);
          }
          if (spanOf) {
            expect(!spanOf.ok, JSON.stringify(row)).toBe(row.direction === "GAINED");
            expectSpanMeasured(building, spanOf, ring, JSON.stringify(row));
          } else {
            // no span is measured where no floor above rests on the room: no floor plate of a higher storey covers its middle
            const floorOf = building.storeys.find((q) => q.id === room!.storey)!.floor;
            const centre = { x: ring.reduce((n, q) => n + q.x, 0) / ring.length, y: ring.reduce((n, q) => n + q.y, 0) / ring.length };
            const above = building.floors.filter((f) => (building.storeys.find((q) => q.id === f.storey)?.floor ?? 0) > floorOf);
            expect(above.some((f) => pointInPolygon(centre, f.outer.map((q) => ({ x: q.x / 10, y: q.y / 10 })))), JSON.stringify(row)).toBe(false);
          }
        }
      }
    }
    const inventory = explained.map((r) => `${r.house}\t${r.direction}\t${r.count}\t${r.code}\t${r.severity}\t${r.subject}`);
    expect(actual.sort()).toEqual(inventory.sort());
    expect(details).toEqual(explainedDetails);
  }, 300_000);
});
