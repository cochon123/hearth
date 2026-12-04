import { spanSection } from "./span-sizing";
import { commit, createHistory, emptyDoc } from "@hearth/model";
import { describe, expect, it } from "vitest";
import { compile, compileFull, compileIncremental, buildingDigest, canonicalText, resolvePhysicalStructure, memberIntervals } from "./index";
import { loadHouse, structureHouse, walk } from "./testing";
import type { PhysicalMember } from "./physical-structure";

const ring = [{ x: 0, y: 0 }, { x: 10000, y: 0 }, { x: 10000, y: 10000 }, { x: 0, y: 10000 }];
describe("physical framing and foundation", () => {
  it("clips members at a void rather than running them through it", () => {
    const hole = ring.map(p => ({ x: p.x * .2 + 4000, y: p.y * .2 + 4000 }));
    expect(memberIntervals(ring, [hole], "x", 5000)).toEqual([[0, 4000], [6000, 10000]]);
  });
  for (const name of ["slice", "courtyard", "void"] as const) it(`${name}: stable, finite integer physical members with source and explicit assumptions`, () => {
    const b = compile(loadHouse(name).head), members = b.physicalStructure.members;
    expect(members.length).toBeGreaterThan(0);
    expect(new Set(members.map(m => m.id)).size).toBe(members.length);
    expect(canonicalText(compile(loadHouse(name).head))).toBe(canonicalText(b));
    expect(() => buildingDigest(b)).not.toThrow();
    expect(members.some(m => m.kind === "stud")).toBe(true);
    expect(members.some(m => m.kind === "strip-footing")).toBe(true);
    for (const m of members) {
      expect(m.source.length, m.id).toBeGreaterThan(0);
      for (const n of [...Object.values(m.a), ...Object.values(m.b), m.width, m.depth]) expect(Number.isInteger(n), m.id).toBe(true);
      expect(m.width).toBeGreaterThan(0); expect(m.depth).toBeGreaterThan(0);
      if (!["beam", "post", "header"].includes(m.kind)) expect(m.assumed.length, m.id).toBeGreaterThan(0);
      for (const reason of m.assumed) { expect(reason.code).toBeTruthy(); expect(reason.reason).toBeTruthy(); }
    }
  });
  it("keeps studs and bottom plates clear of resolved doors and windows", () => {
    const b = compile(loadHouse("slice").head);
    for (const wall of b.walls) for (const o of wall.openings) {
      const dx = wall.axis[1].x - wall.axis[0].x, dy = wall.axis[1].y - wall.axis[0].y, length = Math.hypot(dx, dy);
      const along = (p: { x: number; y: number }) => ((p.x - wall.axis[0].x) * dx + (p.y - wall.axis[0].y) * dy) / length;
      const lo = along(o.a), hi = along(o.b);
      for (const m of b.physicalStructure.members.filter(m => m.id.startsWith(`${wall.id}/stud/`))) {
        const at = along(m.a);
        if (at <= lo || at >= hi) continue;
        expect(m.b.z <= o.sill || m.a.z >= o.head, m.id).toBe(true);
      }
      if (o.kind !== "door") continue;
      for (const m of b.physicalStructure.members.filter(m => m.id.startsWith(`${wall.id}/plate/0/`))) {
        expect(along(m.b) <= lo || along(m.a) >= hi, m.id).toBe(true);
      }
    }
  });
  it("limits each floor joist to the plate it supports", () => {
    const b = compile(loadHouse("slice").head);
    const joists = b.physicalStructure.members.filter(m => m.kind === "joist");
    expect(joists.length).toBeGreaterThan(0);
    const [first] = joists;
    const point = first!.a;
    const radius = 6000;
    const outer = [
      { x: point.x - radius, y: point.y - radius }, { x: point.x + radius, y: point.y - radius },
      { x: point.x + radius, y: point.y + radius }, { x: point.x - radius, y: point.y + radius },
    ];
    const clipped = { ...b, floors: b.floors.map(f => ({ ...f, outer, holes: [] })) };
    const members = resolvePhysicalStructure(clipped).members.filter(m => m.kind === "joist");
    expect(members.length).toBeGreaterThan(0);
    expect(members.length).toBeLessThan(joists.length);
    for (const m of members) for (const p of [m.a, m.b]) {
      expect(Math.abs(p.x - point.x), m.id).toBeLessThanOrEqual(radius);
      expect(Math.abs(p.y - point.y), m.id).toBeLessThanOrEqual(radius);
    }
  });
  it("runs continuous joists across a partition between same-direction rooms", () => {
    const b = compile(loadHouse("slice").head);
    const span = b.structure.spans.find(s => s.kind === "floor")!;
    const room = b.rooms.find(r => r.id === span.region)!;
    const upper = b.storeys.filter(s => s.floor > b.storeys.find(l => l.id === span.storey)!.floor).sort((a, c) => a.floor - c.floor)[0]!;
    const plate = b.floors.find(f => f.storey === upper.id)!;
    const rect = (lo: number, hi: number) => [{ x: lo, y: 0 }, { x: hi, y: 0 }, { x: hi, y: 8000 }, { x: lo, y: 8000 }];
    const rooms = [
      { ...room, id: "room/a", ring: rect(100, 4600), holes: [] },
      { ...room, id: "room/b", ring: rect(5400, 9900), holes: [] },
    ];
    const spans = rooms.map((r, i) => ({ ...span, id: `span/${i}`, region: r.id, axis: "x" as const, source: [r.id] }));
    const members = resolvePhysicalStructure({
      ...b, rooms, walls: [], beams: [], posts: [], roofs: [], bearing: [], outside: [],
      floors: [{ ...plate, outer: rect(0, 10000), holes: [] }],
      structure: { ...b.structure, spans, lintels: [] },
    }).members.filter(m => m.kind === "joist");
    expect(members).toHaveLength(2);
    for (const member of members) {
      expect([member.a.x, member.b.x]).toEqual([0, 10000]);
      expect(member.source).toEqual(["room/a", "room/b"]);
      expect(member.assumed.some(a => a.code === "bearing.unresolved")).toBe(true);
    }
  });
  it("carries an explicit compiler policy through incremental edits", () => {
    const doc = loadHouse("slice").head;
    const full = compileFull(doc, { members: { spacing: 6000, joistDepth: 3000 } });
    const next = compileIncremental(full, doc, []);
    expect(next.memberPolicy.spacing).toBe(6000);
    expect(next.building.physicalStructure).toBe(full.building.physicalStructure);
    expect(canonicalText(next.building)).toBe(canonicalText(compile(doc, { members: { spacing: 6000, joistDepth: 3000 } })));
    for (const m of next.building.physicalStructure.members.filter(m => m.kind === "joist")) {
      expect(m.depth).toBe(3000);
      expect(m.assumed.find(r => r.code === "spacing.default")?.reason).toContain("600");
    }
  });
  it("uses the resolved beam and post section, position and provenance", () => {
    const b = compile(structureHouse().head);
    const members = b.physicalStructure.members;
    for (const beam of b.beams) {
      const m = members.find(m => m.id === beam.id)!;
      expect(m.width).toBe(beam.width); expect(m.depth).toBe(beam.depth);
      expect(m.a.z).toBe(Math.round((beam.z0 + beam.z1) / 2));
      expect(m.assumed).toEqual([]);
    }
    for (const post of b.posts) expect(members.find(m => m.id === post.id)?.b.z).toBe(post.head);
  });
  it("does not store a framing direction in the document, and an unchanged incremental compile is equal", () => {
    const doc = loadHouse("slice").head, before = canonicalText(doc), full = compileFull(doc);
    const next = compileIncremental(full, doc, []);
    expect(canonicalText(doc)).toBe(before);
    expect(canonicalText(next.building.physicalStructure)).toBe(canonicalText(full.building.physicalStructure));
    expect([...next.changed]).toEqual([]);
  });
  it("updates the physical product on accepted edits and undo, exactly as a whole compile", () => {
    const start = loadHouse("slice");
    let previous = compileFull(start.head);
    let edits = 0;
    for (const step of walk(start, 17, 16)) {
      const next = compileIncremental(previous, step.history.head, step.patch);
      const whole = compile(step.history.head);
      expect(canonicalText(next.building.physicalStructure)).toBe(canonicalText(whole.physicalStructure));
      if (canonicalText(previous.building.physicalStructure) !== canonicalText(next.building.physicalStructure)) expect(next.changed.has("members/building")).toBe(true);
      previous = next;
      edits++;
    }
    expect(edits).toBeGreaterThan(5);
  });
  it("a reader sees one physical product including the source of every assumed member", () => {
    const b = compile(loadHouse("slice").head);
    const joists = b.physicalStructure.members.filter(m => m.kind === "joist");
    expect(joists.length).toBeGreaterThan(0);
    expect(joists.every(m => m.assumed.some(a => a.code === "direction.shortest-clear-span"))).toBe(true);
    const custom = resolvePhysicalStructure(b, { spacing: 6000 });
    expect(custom.members.filter(m => m.kind === "joist").length).toBeLessThan(joists.length);
    const defaults: PhysicalMember[] = b.physicalStructure.members;
    expect(defaults.length).toBeGreaterThan(custom.members.length);
  });
});

it("supports the living-room header on jack studs with full-height kings outside it", () => {
  const b = compile(loadHouse("slice").head);
  const wall = b.walls.find(w => w.wall === "g_ext_0")!;
  const opening = wall.openings.find(o => o.id === "o_g_living_win1")!;
  const members = b.physicalStructure.members;
  const belongs = (m: PhysicalMember) => m.source.includes(`openings/${opening.id}`);
  const header = members.find(m => m.kind === "header" && belongs(m))!;
  const jacks = members.filter(m => m.kind === "jack-stud" && belongs(m));
  const kings = members.filter(m => m.kind === "king-stud" && belongs(m));
  expect(jacks.filter(m => m.a.x < opening.a.x)).not.toHaveLength(0);
  expect(jacks.filter(m => m.a.x > opening.b.x)).not.toHaveLength(0);
  expect(kings).toHaveLength(2);
  for (const jack of jacks) {
    expect(jack.b.z).toBe(opening.head);
    expect(jack.a.x + jack.width / 2 <= opening.a.x || jack.a.x - jack.width / 2 >= opening.b.x).toBe(true);
  }
  for (const king of kings) {
    expect(king.b.z).toBe(wall.z1 - king.width * 2);
    expect(king.a.x + king.width / 2 <= header.a.x || king.a.x - king.width / 2 >= header.b.x).toBe(true);
  }
  expect(header.bearings?.a?.kind).toBe("seat");
  expect(header.bearings?.b?.kind).toBe("seat");
  expect(header.assumed.some(r => r.code === "bearing.short")).toBe(false);
});

describe("jack studs on a wall at an angle", () => {
  const AT = "2026-11-12T09:00:00.000Z";
  const mm = (n: number) => Math.round(n * 10);
  /** A box of 8 by 5 m turned through `deg`, with a hip roof on its walls and a 1.5 m window `fromMm` along its first wall. */
  const box = (deg: number, fromMm: number) => {
    let h = createHistory(emptyDoc("angled"));
    const run = (id: string, ops: unknown[]) => {
      const r = commit(h, { id, at: AT, author: { person: "t" }, ops } as never);
      if (!r.ok) throw new Error(`${id}: ${JSON.stringify(r.reasons.slice(0, 3))}`);
      h = r.history;
    };
    run("s", [
      { op: "datum.add", id: "d0", name: "F", elevation: mm(0) }, { op: "datum.add", id: "d1", name: "T", elevation: mm(2700) },
      { op: "storey.add", id: "s0", name: "G", floor: "d0", top: "d1" }, { op: "wallType.add", id: "wx", name: "X", thickness: mm(200) },
    ]);
    const t = (deg * Math.PI) / 180;
    const pts = ([[0, 0], [8000, 0], [8000, 5000], [0, 5000]] as const).map(([x, y]) => ({ x: mm(x * Math.cos(t) - y * Math.sin(t)), y: mm(x * Math.sin(t) + y * Math.cos(t)) }));
    run("ring", pts.map((p, i) => ({ op: "wall.add", id: `w${i}`, storey: "s0", a: i === 0 ? { at: p, as: "p0" } : { node: `p${i}` }, b: i === 3 ? { node: "p0" } : { at: pts[i + 1], as: `p${i + 1}` }, type: "wx" })));
    run("win", [{ op: "opening.add", id: "win", wall: "w0", kind: "window", style: "casement", from: mm(fromMm), to: mm(fromMm + 1500), sill: mm(900), head: mm(2100) }]);
    run("roof", [{ op: "roof.set", id: "roof", storey: "s0", form: "hip", pitch: 500, overhang: mm(450) }]);
    return compile(h.head);
  };
  const jacks = (b: ReturnType<typeof compile>, side: number) => b.physicalStructure.members.filter(m => m.kind === "jack-stud" && m.id.includes(`/win/${side}/`)).length;
  const seats = (b: ReturnType<typeof compile>) => b.physicalStructure.members.find(m => m.kind === "header")!.headerSeats!;

  it("a window 180 mm from the end of a wall at 5 degrees keeps the four jack studs it has on a square wall", () => {
    const square = box(0, 180), turned = box(5, 180);
    expect([jacks(square, 0), jacks(square, 1)]).toEqual([4, 4]);
    expect([jacks(turned, 0), jacks(turned, 1)]).toEqual([4, 4]);
    // the seat is the one the square wall gets, give or take the tenth the turned points are rounded to
    expect(seats(square).a - seats(turned).a).toBeLessThanOrEqual(1);
  });

  /** Two windows on the first wall of the box turned through `deg`, `gapMm` of wall between them; the second has an LVL header asking 180 mm of bearing at each end (Sol's review of #228). */
  const pair = (deg: number, gapMm: number) => {
    let h = createHistory(emptyDoc("pair"));
    const run = (id: string, ops: unknown[]) => {
      const r = commit(h, { id, at: AT, author: { person: "t" }, ops } as never);
      if (!r.ok) throw new Error(`${id}: ${JSON.stringify(r.reasons.slice(0, 3))}`);
      h = r.history;
    };
    run("s", [
      { op: "datum.add", id: "d0", name: "F", elevation: mm(0) }, { op: "datum.add", id: "d1", name: "T", elevation: mm(2700) },
      { op: "storey.add", id: "s0", name: "G", floor: "d0", top: "d1" }, { op: "wallType.add", id: "wx", name: "X", thickness: mm(200) },
    ]);
    const t = (deg * Math.PI) / 180;
    const pts = ([[0, 0], [8000, 0], [8000, 5000], [0, 5000]] as const).map(([x, y]) => ({ x: mm(x * Math.cos(t) - y * Math.sin(t)), y: mm(x * Math.sin(t) + y * Math.cos(t)) }));
    run("ring", pts.map((p, i) => ({ op: "wall.add", id: `w${i}`, storey: "s0", a: i === 0 ? { at: p, as: "p0" } : { node: `p${i}` }, b: i === 3 ? { node: "p0" } : { at: pts[i + 1], as: `p${i + 1}` }, type: "wx" })));
    run("win", [
      { op: "opening.add", id: "win1", wall: "w0", kind: "window", style: "casement", from: mm(100), to: mm(425), sill: mm(900), head: mm(2100) },
      { op: "opening.add", id: "win2", wall: "w0", kind: "window", style: "casement", from: mm(425 + gapMm), to: mm(425 + gapMm + 1500), sill: mm(900), head: mm(2100) },
    ]);
    run("lintel", [{ op: "opening.setLintel", id: "win2", lintel: { material: "lvl", depth: mm(240), bearing: mm(180) } }]);
    run("roof", [{ op: "roof.set", id: "roof", storey: "s0", form: "hip", pitch: 500, overhang: mm(450) }]);
    const b = compile(h.head);
    return b.physicalStructure.members.find(m => m.kind === "header" && m.headerSeats?.required === mm(180))!;
  };

  it("never proves a seat the wall beside the opening is too short for, at an angle or square", () => {
    for (const deg of [0, 3]) {
      const short = pair(deg, 179.9);
      expect(Math.min(short.headerSeats!.a, short.headerSeats!.b), `179.9 mm at ${deg} degrees`).toBeLessThan(mm(180));
      expect(short.assumed.some(r => r.code === "bearing.short"), `179.9 mm at ${deg} degrees`).toBe(true);
      const exact = pair(deg, 180);
      expect(exact.assumed.some(r => r.code === "bearing.short"), `180 mm at ${deg} degrees`).toBe(false);
    }
  });

  it("lays as many jack studs at any angle as on the square wall", () => {
    for (const from of [135, 180, 225]) {
      const square = box(0, from);
      for (const deg of [5, 17, 29, 41, 53, 79, 85]) {
        const turned = box(deg, from);
        expect([jacks(turned, 0), jacks(turned, 1)], `${from} mm at ${deg} degrees`).toEqual([jacks(square, 0), jacks(square, 1)]);
      }
    }
  });
});

it("connects a ground-floor post continuously to its assigned pad through a pier", () => {
  const b = compile(structureHouse().head);
  const post = b.physicalStructure.members.find(m => m.id === "post/p_living")!;
  const pad = b.physicalStructure.members.find(m => m.id === "foundation/pad/p_living")!;
  const pier = b.physicalStructure.members.find(m => m.id === "foundation/pier/p_living")!;
  expect(pier.b).toEqual(post.a);
  expect(pier.a.z).toBe(pad.a.z + pad.depth / 2);
  expect(pier.a.x).toBe((pad.a.x + pad.b.x) / 2);
  expect(pier.width).toBeGreaterThan(post.width);
  expect(post.bearings?.a?.member).toBe(pier.id);
  expect(pier.bearings?.a?.member).toBe(pad.id);
});

it("ends flush-beam joists at both faces and specifies hanger bearing", () => {
  const b = compile(structureHouse().head);
  const beam = b.beams.find(v => v.beam === "b_cross")!;
  const span = b.structure.spans.find(s => s.kind === "floor" && s.storey === beam.storey)!;
  const room = b.rooms.find(r => r.id === span.region)!;
  const plate = b.floors.find(f => f.storey === "s_upper")!;
  const ring = [{ x: 0, y: 0 }, { x: 60000, y: 0 }, { x: 60000, y: 34000 }, { x: 0, y: 34000 }];
  const { members } = resolvePhysicalStructure({
    ...b, walls: [], beams: [beam], roofs: [],
    rooms: [{ ...room, ring, holes: [] }],
    floors: [{ ...plate, outer: ring, holes: [] }],
    structure: { ...b.structure, lintels: [], spans: [{ ...span, axis: "x" }] },
  });
  const joists = members.filter(m => m.kind === "joist");
  const near = beam.a.x - beam.width / 2, far = beam.a.x + beam.width / 2;
  expect(joists.some(m => m.b.x === near && m.bearings?.b?.kind === "hanger" && m.bearings.b.member === beam.id)).toBe(true);
  expect(joists.some(m => m.a.x === far && m.bearings?.a?.kind === "hanger" && m.bearings.a.member === beam.id)).toBe(true);
  expect(joists.every(m => m.b.x <= near || m.a.x >= far)).toBe(true);
});

function hipWithStair() {
  const history = loadHouse("slice");
  const roof = history.head.roofs.roof_main!;
  const result = commit(history, {
    id: "roof-hip", at: "2026-11-17T12:00:00Z", author: { person: "t" },
    ops: [{ op: "roof.set", id: roof.id, storey: roof.storey, form: "hip", pitch: roof.pitch, overhang: roof.overhang }],
  } as never);
  if (!result.ok) throw new Error(JSON.stringify(result.reasons));
  return compile(result.history.head);
}

it("frames a native hip and hangs cut joists from doubled stairwell framing", () => {
  const b = hipWithStair();
  expect(b.roofs.some(r => r.form === "hip" && r.planes.length >= 3)).toBe(true);
  expect(b.floors.some(f => f.openings.some(o => o.kind === "stairwell"))).toBe(true);
  const members = b.physicalStructure.members;
  const hips = members.filter(m => m.kind === "hip-rafter");
  const headers = members.filter(m => m.kind === "stair-header");
  const trimmers = members.filter(m => m.kind === "stair-trimmer");
  expect(hips.length).toBeGreaterThanOrEqual(4);
  expect(headers).toHaveLength(3);
  expect(trimmers).toHaveLength(3);
  for (const member of [...hips, ...headers, ...trimmers]) expect(member.plies).toBe(2);
  for (const header of headers) {
    for (const side of ["a", "b"] as const) {
      expect(header.bearings?.[side]?.kind).toBe("hanger");
      expect(trimmers.some(t => t.id === header.bearings?.[side]?.member)).toBe(true);
    }
  }
  const hung = members.filter(m => m.kind === "joist" &&
    Object.values(m.bearings ?? {}).some(end => end.kind === "hanger" && headers.some(h => h.id === end.member)));
  expect(hung.length).toBeGreaterThan(0);
  expect(members.some(m => m.kind === "rafter" && hips.some(h => Object.values(m.bearings ?? {}).some(end => end.member === h.id)))).toBe(true);
});

it("sizes from the solved span and carries the 8 m bay overrun to its members", () => {
  const b = compile(loadHouse("slice").head);
  const span = b.structure.spans.find(s => s.kind === "floor")!;
  const solve = (length: number) => resolvePhysicalStructure({
    ...b,
    structure: { ...b.structure, spans: [{ ...span, span: length, limit: 45000,
      overrun: Math.max(0, length - 45000), ok: length <= 45000, section: spanSection(length, 45000) }] },
  }).members.find(m => m.kind === "joist")!;
  const short = solve(30000), long = solve(80000);
  expect(long.depth).toBeGreaterThan(short.depth);
  expect(short.assumed.some(r => r.code === "span.overrun")).toBe(false);
  expect(long.assumed.find(r => r.code === "span.overrun")?.reason).toContain("8000 mm span exceeds the solve limit of 4500 mm");
});

it("frames the valley seams of a courtyard hip roof and connects jack rafters", () => {
  const history = loadHouse("courtyard");
  const result = commit(history, {
    id: "courtyard-hip", at: "2026-11-17T12:00:00Z", author: { person: "t" },
    ops: [{ op: "roof.set", id: "roof_main", storey: "s_ground", form: "hip", pitch: 500, overhang: 4500 }],
  } as never);
  if (!result.ok) throw new Error(JSON.stringify(result.reasons));
  const b = compile(result.history.head);
  expect(b.roofs[0]!.planes.length).toBeGreaterThanOrEqual(8);
  const valleys = b.physicalStructure.members.filter(m => m.kind === "valley-rafter");
  expect(valleys.length).toBeGreaterThanOrEqual(4);
  for (const valley of valleys) expect(b.physicalStructure.members.some(m => m.kind === "rafter" &&
    Object.values(m.bearings ?? {}).some(end => end.member === valley.id))).toBe(true);
});
