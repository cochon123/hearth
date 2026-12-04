/**
 * What is written and what is furnished on a plan, put together: the symbols of furniture and fixtures (drawn first, under the walls), then the page is taken stock of (what is on it is
 * what the writing keeps off), then the annotation engine places, in two rounds, the dimension figures and the tags of openings, and the room names. What cannot be placed is returned
 * as `unplaced`.
 *
 * The order in the drawing is today's: furniture, fixtures, then the walls and openings, the stair, the dimensions, the tags, the names. The rounds of the engine are by priority
 * (annotate.ts): a door's swing is taken only after the tags are placed, as a tag may stand in the swing and a name may not.
 */
import { PRIORITY, Occupancy, around, layout, type Box, type Request, type Unplaced } from "./annotate";
import { dimensions, type Figure } from "./dimensions";
import { textWidth } from "./font";
import type { Cut } from "./cut";
import { openingRequests, swingBox, type OpeningTag } from "./opening-tags";
import { sectionDirs, type SectionLine } from "./sectionline";
import { roomRequests, type RoomLabel } from "./labels-plan";
import type { Prim } from "./plan";
import type { Units } from "./units";
import { chairs, fixtureGlyphs, furnitureGlyphs, symbolExtent } from "./symbols";
import { memberTags, openingTags } from "./tags";
import { locate } from "./geom";
import type { Pt, ResolvedBuilding, StairProduct } from "./types";

const INK = { black: "#111111", muted: "#5f5f5f", furniture: "#8c8c8c", fixture: "#3a3a3a", white: "#ffffff" } as const;

/** The symbols of a storey's furniture and fixtures: at the very back of the drawing, so that the walls are drawn over what stands against them. */
export function symbolPrims(cut: Cut): Prim[] {
  const out: Prim[] = [];
  for (const f of cut.furniture) {
    for (const g of furnitureGlyphs(f, f.side)) {
      out.push({ t: "line", layer: "convention", role: g.part === "outline" ? "furniture" : "furniture-detail", source: `furnishings/${f.furniture}`, pts: g.pts, closed: g.closed, weight: 0.1, stroke: INK.furniture, ...(g.dash ? { dash: g.dash } : {}) });
    }
  }
  for (const f of cut.fixtures) {
    for (const g of fixtureGlyphs(f)) {
      if (g.part === "outline") out.push({ t: "area", layer: "convention", role: "fixture", source: `fixtures/${f.fixture}`, ring: g.pts, holes: [], fill: INK.white, stroke: INK.fixture, weight: 0.18 });
      else out.push({ t: "line", layer: "convention", role: "fixture-detail", source: `fixtures/${f.fixture}`, pts: g.pts, closed: g.closed, weight: 0.13, stroke: INK.fixture });
    }
  }
  return out;
}

/** A tag at a member: `B1 89x300 LVL` along a beam, `P1` beside a post. */
interface MemberTag {
  at: { x: number; y: number };
  text: string;
  role: "beam-tag" | "post-tag";
  /** Degrees, for a tag that runs along a beam. */
  rotate?: number;
}

const TAG = 2.5;

/** The tags of the beams and posts of a storey: along each beam on the side that is free, beside each post. */
function memberRequests(b: ResolvedBuilding, cut: Cut, ratio: number): Request<MemberTag>[] {
  const K = ratio * 10;
  const tags = memberTags(b);
  const out: Request<MemberTag>[] = [];
  for (const m of b.beams.filter((x) => x.storey === cut.storey)) {
    const text = `${tags.get(m.id)} ${Math.round(m.width / 10)}x${Math.round(m.depth / 10)} ${m.material.toUpperCase()}`;
    const a = { x: m.a.x / K, y: m.a.y / K }, c = { x: m.b.x / K, y: m.b.y / K };
    const len = Math.hypot(c.x - a.x, c.y - a.y);
    const tw = textWidth(text, TAG);
    out.push({
      id: `beam-tag/${m.beam}`,
      kind: "beam-tag",
      priority: PRIORITY.structure,
      text,
      pad: 0.2,
      options: function* () {
        // a beam too short for its tag has no place for it
        if (len < tw + 1.5) return;
        const ux = (c.x - a.x) / len, uy = (c.y - a.y) / len;
        let deg = (Math.atan2(uy, ux) * 180) / Math.PI;
        if (deg > 90) deg -= 180;
        if (deg <= -90) deg += 180;
        const mid = { x: (a.x + c.x) / 2, y: (a.y + c.y) / 2 };
        for (const side of [1, -1]) {
          for (const shift of [0, 0.3, -0.3]) {
            const at = { x: mid.x - uy * side * (TAG * 0.9) + ux * len * shift, y: mid.y + ux * side * (TAG * 0.9) + uy * len * shift };
            const rad = (deg * Math.PI) / 180;
            const hw = (Math.abs(Math.cos(rad)) * tw + Math.abs(Math.sin(rad)) * TAG) / 2, hh = (Math.abs(Math.sin(rad)) * tw + Math.abs(Math.cos(rad)) * TAG) / 2;
            yield { boxes: [{ x: at.x - hw, y: at.y - hh, w: 2 * hw, h: 2 * hh }], value: { at, text, role: "beam-tag" as const, ...(deg !== 0 ? { rotate: deg } : {}) } };
          }
        }
      },
    });
  }
  for (const p of cut.posts) {
    const tag = tags.get(p.id);
    if (!tag) continue;
    const ring = around(p.ring.map((q) => ({ x: q.x / K, y: q.y / K })));
    const tw = textWidth(tag, TAG, true);
    out.push({
      id: `post-tag/${p.id}`,
      kind: "post-tag",
      priority: PRIORITY.structure,
      text: tag,
      pad: 0.2,
      options: function* () {
        const gap = 0.6, h = TAG;
        const cands = [
          { x: ring.x + ring.w + gap, y: ring.y + ring.h / 2 - h / 2 },
          { x: ring.x - gap - tw, y: ring.y + ring.h / 2 - h / 2 },
          { x: ring.x + ring.w / 2 - tw / 2, y: ring.y - gap - h },
          { x: ring.x + ring.w / 2 - tw / 2, y: ring.y + ring.h + gap },
        ];
        for (const c of cands) yield { boxes: [{ x: c.x, y: c.y, w: tw, h }], value: { at: { x: c.x + tw / 2, y: c.y + h / 2 }, text: tag, role: "post-tag" as const } };
      },
    });
  }
  return out;
}

export interface Annotated {
  prims: Prim[];
  unplaced: Unplaced[];
  /** How many figures, tags and names were placed. */
  placed: number;
}

const FIGURE = 2.5;

/** The placed things as primitives (tenths of a millimetre from paper millimetres by `K`). */
function figurePrims(f: Figure, K: number): Prim[] {
  const at = { x: Math.round(f.at.x * K), y: Math.round(f.at.y * K) };
  const pad = 0.4;
  const b = f.box;
  const knock: Pt[] = [{ x: b.x - pad, y: b.y - pad }, { x: b.x + b.w + pad, y: b.y - pad }, { x: b.x + b.w + pad, y: b.y + b.h + pad }, { x: b.x - pad, y: b.y + b.h + pad }].map((p) => ({ x: Math.round(p.x * K), y: Math.round(p.y * K) }));
  return [
    { t: "area", layer: "convention", role: "dim-knockout", ring: knock, holes: [], fill: INK.white, stroke: "none", weight: 0 },
    { t: "text", layer: "convention", role: "dim-figure", at, text: f.text, size: FIGURE, anchor: "middle", weight: 0, stroke: INK.black, ...(f.vertical ? { rotate: -90 } : {}) },
  ];
}

function tagPrims(t: OpeningTag, K: number): Prim[] {
  const at = { x: Math.round(t.at.x * K), y: Math.round(t.at.y * K) };
  const r = Math.round(t.r * K);
  if (t.kind === "door") {
    return [
      { t: "circle", layer: "convention", role: "door-tag", source: `openings/${t.opening}`, c: at, r, fill: INK.white, weight: 0.18, stroke: INK.black },
      { t: "text", layer: "convention", role: "door-tag-text", source: `openings/${t.opening}`, at, text: t.tag, size: t.tag.length > 3 ? 2 : 2.4, anchor: "middle", weight: 0, stroke: INK.black },
    ];
  }
  const hex: Pt[] = [];
  for (let i = 0; i < 6; i++) hex.push({ x: Math.round(at.x + Math.cos((Math.PI / 3) * i) * r), y: Math.round(at.y + Math.sin((Math.PI / 3) * i) * r) });
  return [
    { t: "area", layer: "convention", role: "window-tag", source: `openings/${t.opening}`, ring: hex, holes: [], fill: INK.white, stroke: INK.black, weight: 0.18 },
    { t: "text", layer: "convention", role: "window-tag-text", source: `openings/${t.opening}`, at, text: t.tag, size: 2.3, anchor: "middle", bold: true, weight: 0, stroke: INK.black },
  ];
}

function memberPrims(t: MemberTag, K: number): Prim[] {
  const at = { x: Math.round(t.at.x * K), y: Math.round(t.at.y * K) };
  return [{ t: "text", layer: "convention", role: t.role, at, text: t.text, size: TAG, anchor: "middle", ...(t.role === "post-tag" ? { bold: true } : {}), ...(t.rotate ? { rotate: t.rotate } : {}), weight: 0, stroke: INK.black }];
}

/** A section line on the plan: the chain line between its ends, and at each end a circle with its letter and a wedge towards the side the section looks at. */
export function sectionMarks(s: SectionLine, K: number): Prim[] {
  const { f } = sectionDirs(s);
  const r = 3.5;
  const out: Prim[] = [{ t: "line", layer: "convention", role: "section-line", source: `sections/${s.id}`, pts: [s.a, s.b], weight: 0.25, dash: [6, 1, 1, 1], stroke: INK.black }];
  for (const e of [s.a, s.b]) {
    const tip = { x: Math.round(e.x + f.x * r * 1.8 * K), y: Math.round(e.y + f.y * r * 1.8 * K) };
    const side = (k: number) => ({ x: Math.round(e.x + -f.y * k * r * K), y: Math.round(e.y + f.x * k * r * K) });
    out.push({ t: "area", layer: "convention", role: "section-wedge", source: `sections/${s.id}`, ring: [side(1), tip, side(-1)], holes: [], fill: INK.black, stroke: INK.black, weight: 0.18 });
    out.push({ t: "circle", layer: "convention", role: "section-marker", source: `sections/${s.id}`, c: e, r: Math.round(r * K), fill: INK.white, weight: 0.35, stroke: INK.black });
    out.push({ t: "text", layer: "convention", role: "section-id", source: `sections/${s.id}`, at: e, text: s.id, size: 3.4, anchor: "middle", bold: true, weight: 0, stroke: INK.black });
  }
  return out;
}

function labelPrims(l: RoomLabel, K: number): Prim[] {
  const out: Prim[] = [];
  const lineH = l.size * 1.2;
  const subH = FIGURE * 1.25;
  const total = l.lines.length * lineH + l.under.length * subH;
  let y = l.centre.y - total / 2;
  const P = (x: number, yy: number) => ({ x: Math.round(x * K), y: Math.round(yy * K) });
  for (const line of l.lines) {
    out.push({ t: "text", layer: "convention", role: l.bold ? "room-name" : "room-stair", source: `spaces/${l.space}`, at: P(l.centre.x, y + lineH / 2), text: line, size: l.size, anchor: "middle", ...(l.bold ? { bold: true } : {}), weight: 0, stroke: l.bold ? INK.black : INK.muted });
    y += lineH;
  }
  for (const u of l.under) {
    out.push({ t: "text", layer: "convention", role: u.role, source: `spaces/${l.space}`, at: P(l.centre.x, y + subH / 2), text: u.text, size: FIGURE, anchor: "middle", weight: 0, stroke: INK.muted });
    y += subH;
  }
  return out;
}

/**
 * The room names of a storey, in what floor is left of `occ` (what the drawing has taken): a leaf's swing keeps them off, and so does a beam overhead (its tag stood beside it). Used by the plan,
 * and by the drawings that screen the plan and write only the rooms (the foundation plan): with `detail` off a room is its name and nothing under it.
 */
export function writeRooms(b: ResolvedBuilding, cut: Cut, drawn: readonly Prim[], occ: Occupancy, ratio: number, units: Units, detail = true): Annotated {
  const K = ratio * 10;
  const paper = (p: Pt) => ({ x: p.x / K, y: p.y / K });
  const out: Prim[] = [];
  let placed = 0;
  for (const p of drawn) if (p.t === "line" && (p.role === "beam-above" || p.role === "beam-axis")) occ.add(around(p.pts.map(paper)));
  for (const o of cut.openings) {
    const box = swingBox(o, ratio);
    if (box) occ.add(box);
  }
  const names = new Map(cut.labels.map((l) => [l.space, l.name]));
  const stairOf = (room: { ring: readonly Pt[] }): StairProduct | undefined =>
    b.stairs.find((s) => (s.lowerStorey === cut.storey || s.upperStorey === cut.storey) && locate({ x: s.rect.reduce((n, p) => n + p.x, 0) / s.rect.length, y: s.rect.reduce((n, p) => n + p.y, 0) / s.rect.length }, room.ring) !== "outside");
  const laid = layout<RoomLabel>(occ, roomRequests(cut.rooms, names, ratio, stairOf as never, units, detail));
  for (const p of laid.placed) {
    placed++;
    out.push(...labelPrims(p.option.value, K));
  }
  return { prims: out, unplaced: laid.unplaced, placed };
}

/** What a wall, a post or a stair already takes of the page: the boxes the writing keeps clear of. Slanted walls take none (their box would take half the room). */
export function walledOccupancy(b: ResolvedBuilding, cut: Cut, ratio: number): Occupancy {
  const K = ratio * 10;
  const paper = (p: Pt) => ({ x: p.x / K, y: p.y / K });
  const occ = new Occupancy();
  for (const w of b.walls) {
    if (w.storey !== cut.storey) continue;
    const [a, c] = w.axis;
    const dx = c.x - a.x, dy = c.y - a.y;
    if (Math.abs(dx) > 1 && Math.abs(dy) > 1 && Math.min(Math.abs(dx), Math.abs(dy)) / Math.max(Math.abs(dx), Math.abs(dy)) > 0.05) continue;
    for (const p of w.pieces) if (p.z0 <= cut.z && cut.z < p.z1) occ.add(around(p.ring.map(paper)));
  }
  return occ;
}

/**
 * The writing of a storey's plan: dimensions, tags and room names, placed clear of `drawn` (the primitives of the drawing so far) and of the symbols. `ratio` is the drawing's.
 */
export function annotate(b: ResolvedBuilding, cut: Cut, drawn: readonly Prim[], ratio: number, sections: readonly SectionLine[] = [], units: Units = "metric", plain = false): Annotated {
  const K = ratio * 10;
  const out: Prim[] = [];
  const occ = new Occupancy();
  const paper = (p: Pt) => ({ x: p.x / K, y: p.y / K });

  // 1. what is on the page already
  for (const f of [...cut.furniture, ...cut.fixtures]) {
    const ext = symbolExtent(f);
    if (ext) occ.add(around(ext.map(paper)));
  }
  void chairs;
  for (const s of cut.stairs) {
    for (const f of s.flights) occ.add(around(f.ring.map(paper)));
    for (const l of s.landings) occ.add(around(l.ring.map(paper)));
  }
  for (const w of b.walls) {
    if (w.storey !== cut.storey) continue;
    const [a, c] = w.axis;
    const dx = c.x - a.x, dy = c.y - a.y;
    // a wall that runs along an axis takes its box; a slanted wall's box would take half the room
    if (Math.abs(dx) > 1 && Math.abs(dy) > 1 && Math.min(Math.abs(dx), Math.abs(dy)) / Math.max(Math.abs(dx), Math.abs(dy)) > 0.05) continue;
    for (const p of w.pieces) if (p.z0 <= cut.z && cut.z < p.z1) occ.add(around(p.ring.map(paper)));
  }
  for (const p of cut.posts) occ.add(around(p.ring.map(paper)));
  for (const p of drawn) {
    if (p.t === "arrow") occ.add(around([paper(p.from), paper(p.to)]));
    else if (p.t === "text" && (p.role === "stair-word")) occ.add({ x: p.at.x / K - 3, y: p.at.y / K - 1.5, w: 6, h: 3 });
  }
  // the section lines: marked at both ends, and what they take on the page kept clear of the writing
  for (const s of sections) {
    out.push(...sectionMarks(s, K));
    for (const e of [s.a, s.b]) occ.add({ x: e.x / K - 5, y: e.y / K - 5, w: 10, h: 10 });
  }
  const dims = dimensions(b, cut.storey, cut.rooms, ratio, units, plain);
  for (const f of dims.fixed) occ.add(f);
  out.push(...dims.prims);

  // 2. the figures of the dimensions and the tags of the openings
  const tags = openingTags(b);
  const thickness = new Map(b.walls.map((w) => [w.wall, w.thickness]));
  const first = layout<Figure | OpeningTag | MemberTag>(occ, [...memberRequests(b, cut, ratio), ...dims.requests, ...(plain ? [] : openingRequests(cut.openings, tags, thickness, cut.rooms, ratio))] as never);
  let placed = 0;
  for (const p of first.placed) {
    placed++;
    const v = p.option.value;
    if ("vertical" in v) out.push(...figurePrims(v, K));
    else if ("role" in v) out.push(...memberPrims(v, K));
    else out.push(...tagPrims(v, K));
  }

  // 3. the room names, in what floor is left
  const second = writeRooms(b, cut, drawn, occ, ratio, units, !plain);
  placed += second.placed;
  void PRIORITY;
  void textWidth;
  out.push(...second.prims);
  return { prims: out, unplaced: [...first.unplaced, ...second.unplaced], placed };
}

export type { Box };
