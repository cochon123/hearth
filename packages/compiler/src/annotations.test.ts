/**
 * The annotation engine, and what the plan writes with it (dimensions, tags, room names) and furnishes it with (furniture and fixture symbols).
 */
import { describe, expect, it } from "vitest";
import { commit } from "@hearth/model";
import { compile, planDrawing, type Prim } from "./index";
import { Occupancy, layout, PRIORITY, boxesOverlap, type Box, type Request } from "./annotate";
import { textWidth } from "./font";
import { loadHouse, SLICE_HOUSES } from "./houses";
import { furnishedHouse, structureHouse } from "./testing";
import { realHouses } from "../scripts/real-houses";
import { memberTags, openingTags } from "./tags";

const req = (id: string, priority: number, ...boxes: Box[][]): Request<string> => ({ id, kind: "test", priority, text: id, options: function* () { for (const b of boxes) yield { boxes: b, value: id }; } });
const box = (x: number, y: number, w = 4, h = 2): Box => ({ x, y, w, h });

describe("the annotation engine", () => {
  it("takes the requests by priority, then in the order given; each gets its first option that is free of what is on the page", () => {
    const occ = new Occupancy();
    // a late-priority request asks for the very place the early one wants: the early one has it
    const r = layout(occ, [req("room", PRIORITY.room, [box(0, 0)], [box(10, 0)]), req("dim", PRIORITY.dimension, [box(0, 0)])]);
    expect(r.placed.map((p) => p.request.id)).toEqual(["dim", "room"]);
    expect(r.placed.find((p) => p.request.id === "dim")!.rank).toBe(0);
    // the room name took its second place
    expect(r.placed.find((p) => p.request.id === "room")!.rank).toBe(1);
    expect(r.unplaced).toEqual([]);
  });

  it("says what could not be placed, and draws nothing over what is there", () => {
    const occ = new Occupancy();
    occ.add(box(0, 0, 50, 50));
    const r = layout(occ, [req("name", PRIORITY.room, [box(5, 5)], [box(20, 20)]), req("tag", PRIORITY.opening, [box(60, 60)])]);
    expect(r.placed.map((p) => p.request.id)).toEqual(["tag"]);
    expect(r.unplaced).toEqual([{ id: "name", kind: "test", text: "name", reason: "could not place", tried: 2 }]);
  });

  it("keeps the boxes it placed: a second request that wants the same place does not get it", () => {
    const occ = new Occupancy();
    const r = layout(occ, [req("a", 1, [box(0, 0)]), req("b", 1, [box(1, 1)])]);
    expect(r.placed.map((p) => p.request.id)).toEqual(["a"]);
    expect(r.unplaced.map((u) => u.id)).toEqual(["b"]);
    expect(occ.boxes).toHaveLength(1);
  });

  it("measures lettering in the metrics of the printed face: a text's width is the sum of the letters", () => {
    // Helvetica: 'i' is 222, 'W' is 944 (thousandths of an em)
    expect(textWidth("i", 10)).toBeCloseTo(2.22, 6);
    expect(textWidth("W", 10)).toBeCloseTo(9.44, 6);
    expect(textWidth("Wi", 10)).toBeCloseTo(11.66, 6);
    expect(textWidth("W", 10, true)).toBeGreaterThan(textWidth("i", 10, true));
  });
});

/** The box a drawn primitive of writing takes on the page, paper millimetres, or null. */
function boxOf(p: Prim, K: number): Box | null {
  if (p.t === "text") {
    const w = textWidth(p.text, p.size, p.bold), h = p.size * 0.8;
    const [bw, bh] = p.rotate ? [h, w] : [w, h];
    return { x: p.at.x / K - bw / 2, y: p.at.y / K - bh / 2, w: bw, h: bh };
  }
  if (p.t === "circle") return { x: (p.c.x - p.r) / K, y: (p.c.y - p.r) / K, w: (2 * p.r) / K, h: (2 * p.r) / K };
  if (p.t === "area" && p.role === "window-tag") {
    const xs = p.ring.map((q) => q.x / K), ys = p.ring.map((q) => q.y / K);
    return { x: Math.min(...xs), y: Math.min(...ys), w: Math.max(...xs) - Math.min(...xs), h: Math.max(...ys) - Math.min(...ys) };
  }
  return null;
}

const WRITING = new Set(["dim-figure", "door-tag", "window-tag", "room-name", "room-area", "room-size", "room-stair", "beam-tag", "post-tag"]);

describe("the plan's writing", () => {
  const houses = [...SLICE_HOUSES.map((n) => ({ label: n as string, doc: loadHouse(n).head })), { label: "furnished", doc: furnishedHouse().head }, { label: "structure", doc: structureHouse().head }, ...realHouses().map((h) => ({ label: h.label, doc: h.doc }))];
  it("on every storey of every house, no two pieces of writing lie over each other, and none lies over a piece of furniture or a fixture", () => {
    let checked = 0, pieces = 0;
    for (const { label, doc } of houses) {
      const b = compile(doc);
      for (const s of b.storeys) {
        const d = planDrawing(b, s.id, { ratio: 50 });
        const K = d.ratio * 10;
        const writing = d.prims.filter((p) => WRITING.has(p.role)).map((p) => ({ p, b: boxOf(p, K) })).filter((x): x is { p: Prim; b: Box } => x.b !== null);
        pieces += writing.length;
        for (let i = 0; i < writing.length; i++) {
          for (let j = i + 1; j < writing.length; j++) {
            // the lines of one label (name, area, size) are laid under each other by the label itself
            if (writing[i]!.p.source && writing[i]!.p.source === writing[j]!.p.source && writing[i]!.p.role.startsWith("room-") && writing[j]!.p.role.startsWith("room-")) continue;
            // a door tag's number is on its circle
            if (writing[i]!.p.source && writing[i]!.p.source === writing[j]!.p.source && /tag/.test(writing[i]!.p.role)) continue;
            expect(boxesOverlap(writing[i]!.b, writing[j]!.b, 0), `${label} ${s.id}: ${writing[i]!.p.role} ${(writing[i]!.p as { text?: string }).text ?? ""} over ${writing[j]!.p.role} ${(writing[j]!.p as { text?: string }).text ?? ""}`).toBe(false);
          }
        }
        // writing that is a room's name stays off furniture and fixtures
        for (const w of writing.filter((x) => x.p.role.startsWith("room-"))) {
          for (const f of [...b.furniture, ...b.fixtures].filter((x) => x.storey === s.id && x.kind !== "rug")) {
            const xs = f.ring.map((q) => q.x / K), ys = f.ring.map((q) => q.y / K);
            expect(boxesOverlap(w.b, { x: Math.min(...xs), y: Math.min(...ys), w: Math.max(...xs) - Math.min(...xs), h: Math.max(...ys) - Math.min(...ys) }, 0), `${label} ${s.id}: ${w.p.role} over ${f.id}`).toBe(false);
          }
        }
        checked++;
      }
    }
    expect(checked).toBeGreaterThan(30);
    expect(pieces).toBeGreaterThan(300);
  }, 120_000);

  it("every door and window has its tag, and every room its name, or the plan says it could not place it", () => {
    for (const { label, doc } of houses) {
      const b = compile(doc);
      const tags = openingTags(b);
      for (const s of b.storeys) {
        const d = planDrawing(b, s.id);
        const openings = b.walls.filter((w) => w.storey === s.id).flatMap((w) => w.openings);
        const placed = d.prims.filter((p) => p.role === "door-tag" || p.role === "window-tag").length;
        const missing = d.unplaced.filter((u) => u.kind === "door-tag" || u.kind === "window-tag").length;
        expect(placed + missing, `${label} ${s.id}: tags`).toBe(openings.filter((o) => tags.has(o.id)).length);
        const rooms = b.rooms.filter((r) => r.storey === s.id && r.part === "own").length;
        const named = new Set(d.prims.filter((p) => p.role === "room-name").map((p) => p.source));
        const lost = d.unplaced.filter((u) => u.kind === "room-name").length;
        expect(named.size + lost, `${label} ${s.id}: room names`).toBe(rooms);
      }
    }
  }, 120_000);

  it("the slice house: its doors are 101 to 103, its windows lettered by size, its dimensions are the faces' (9 200 by 7 200 over the walls), and the stair says its risers and treads", () => {
    const b = compile(loadHouse("slice").head);
    const tags = openingTags(b);
    const ground = b.walls.filter((w) => w.storey === "s_ground").flatMap((w) => w.openings).filter((o) => o.kind === "door").map((o) => tags.get(o.id)).sort();
    expect(ground).toEqual(["101", "102", "103"]);
    const upper = b.walls.filter((w) => w.storey === "s_upper").flatMap((w) => w.openings).filter((o) => o.kind === "door").map((o) => tags.get(o.id)!);
    expect(upper.every((t) => t.startsWith("2"))).toBe(true);
    const d = planDrawing(b, "s_ground");
    const texts = d.prims.filter((p) => p.t === "text").map((p) => (p as { text: string }).text);
    for (const figure of ["9200", "7200", "6100", "3100"]) expect(texts, figure).toContain(figure);
    expect(texts).toContain("15 R @ 180 / 13 T @ 255 + landing");
    expect(texts).toContain("LIVING ROOM");
    expect(texts).toContain("39.8 m²");
    expect(d.unplaced).toEqual([]);
  });

  it("a window's type is its size and its sill over its own floor: the same window on two floors has the same letter, and the walls round a courtyard bear like the outside", () => {
    const b = compile(loadHouse("slice").head);
    const tags = openingTags(b);
    // 1 400 x 1 200 at 900 mm on both floors
    expect(tags.get("o_g_living_win1")).toBe("A");
    expect(tags.get("o_u_bed_win1")).toBe("A");
    expect(tags.get("o_u_bed_win2")).toBe("A");
    expect(new Set([tags.get("o_g_stair_win"), tags.get("o_u_stair_win")]).size).toBe(1);
    const c = compile(loadHouse("courtyard").head);
    const round = c.walls.filter((w) => w.wall.startsWith("cy_")).map((w) => w.wall);
    expect(round).toHaveLength(4);
    for (const w of round) expect(c.bearing, w).toContain(w);
  });

  it("a beam is tagged along its axis (`B1 89x300 LVL`), a post beside it (`P1`), numbered from the lowest storey and from the top of the plan, as today's structure marks are", () => {
    const b = compile(structureHouse().head);
    const d = planDrawing(b, "s_ground");
    const text = (role: string) => d.prims.filter((p) => p.role === role).map((p) => (p as { text: string }).text).sort();
    // b_living runs along y = 3.5 m, b_cross from there to the north wall (its middle is higher up the plan): the cross beam is B1
    expect(text("beam-tag")).toEqual(["B1 89x300 LVL", "B2 89x300 LVL"]);
    expect(text("post-tag")).toEqual(["P1"]);
    expect(d.unplaced.filter((u) => u.kind === "beam-tag" || u.kind === "post-tag")).toEqual([]);
    expect([...memberTags(b)].map(([id, tag]) => `${id}=${tag}`).sort()).toEqual(["beam/b_cross=B1", "beam/b_living=B2", "post/p_living=P1"]);
    // the beam's axis is a bold chain line
    expect(d.prims.filter((p) => p.role === "beam-axis").every((p) => p.weight >= 0.25)).toBe(true);
  });

  it("a stair says its risers and treads in a block of its own, a room with a hole in it gives no size, and any other rectangle gives its size", () => {
    const b = compile(loadHouse("slice").head);
    const d = planDrawing(b, "s_ground");
    expect(d.prims.filter((p) => p.role === "room-stair").map((p) => (p as { text: string }).text)).toEqual(["15 R @ 180 / 13 T @ 255 + landing"]);
    const stairName = d.prims.find((p) => p.role === "room-name" && (p as { text: string }).text === "STAIR")!;
    expect(stairName).toBeDefined();
    const c = planDrawing(compile(loadHouse("courtyard").head), "s_ground");
    // the living room round the courtyard is no rectangle: its area and no size
    const lines = c.prims.filter((p) => p.source === "spaces/c02.space.1").map((p) => (p as { text: string }).text);
    expect(lines).toContain("98.8 m²");
    expect(lines.some((x) => / x .* m$/.test(x))).toBe(false);
  });

  it("a room that has no floor left for its name is reported, and its name is not drawn over its furniture", () => {
    const h = loadHouse("slice");
    // a wardrobe as big as the entry (2.85 by 2.65 m)
    const r = commit(h, { id: "fill", at: "2026-11-13T09:00:00.000Z", author: { person: "t" }, ops: [{ op: "furnishing.add", id: "f_fill", storey: "s_ground", kind: "wardrobe", at: { x: 75000, y: 56000 }, width: 28000, depth: 26000, height: 2000, elevation: 0 }] } as never);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const b = compile(r.history.head);
    const d = planDrawing(b, "s_ground");
    const entry = b.labels.find((l) => l.name === "Entry")!;
    expect(d.unplaced.map((u) => u.id)).toContain(`room-name/${entry.space}`);
    expect(d.unplaced.find((u) => u.id === `room-name/${entry.space}`)).toMatchObject({ kind: "room-name", text: "ENTRY", reason: "could not place" });
    expect(d.prims.some((p) => p.role === "room-name" && p.source === `spaces/${entry.space}`)).toBe(false);
    // the other rooms are named
    expect(d.prims.filter((p) => p.role === "room-name").map((p) => (p as { text: string }).text)).toContain("LIVING ROOM");
  });

  it("annotations can be left out, and the drawing is then the drafting layer without the writing", () => {
    const b = compile(loadHouse("slice").head);
    const d = planDrawing(b, "s_ground", { annotations: false });
    expect(d.prims.some((p) => WRITING.has(p.role))).toBe(false);
    expect(d.unplaced).toEqual([]);
    expect(d.prims.some((p) => p.role === "door-swing")).toBe(true);
  });
});

describe("furniture and fixture symbols", () => {
  const b = compile(furnishedHouse().head);
  const ground = planDrawing(b, "s_ground", { annotations: false });
  const upper = planDrawing(b, "s_upper", { annotations: false });

  it("each piece on the storey has its outline at its true size, in the drafting layer, under the walls", () => {
    const outlines = (d: typeof ground) => d.prims.filter((p) => p.role === "furniture");
    expect(outlines(ground).map((p) => p.source).sort()).toEqual(["furnishings/f_cabinet", "furnishings/f_range", "furnishings/f_rug", "furnishings/f_sofa", "furnishings/f_table"]);
    expect(outlines(upper).map((p) => p.source)).toEqual(["furnishings/f_bed"]);
    // the sofa's outline is its rounded box: its extent is its width and depth
    const sofa = outlines(ground).find((p) => p.source === "furnishings/f_sofa")!;
    const pts = (sofa as Extract<Prim, { t: "line" }>).pts;
    expect([Math.max(...pts.map((q) => q.x)) - Math.min(...pts.map((q) => q.x)), Math.max(...pts.map((q) => q.y)) - Math.min(...pts.map((q) => q.y))]).toEqual([21000, 9500]);
    expect(sofa.layer).toBe("convention");
    // under the walls: drawn before the first cut
    const first = ground.prims.findIndex((p) => p.layer === "cut");
    expect(ground.prims.findIndex((p) => p.role === "furniture")).toBeLessThan(first);
  });

  it("what hangs over the cut is dashed (the wall cabinet, 1.5 m up), and a rug is a dashed outline lying under the rest", () => {
    const dashed = (id: string) => (ground.prims.find((p) => p.role === "furniture" && p.source === `furnishings/${id}`) as Extract<Prim, { t: "line" }>).dash;
    expect(dashed("f_cabinet")).toBeDefined();
    expect(dashed("f_rug")).toBeDefined();
    expect(dashed("f_sofa")).toBeUndefined();
  });

  it("the dining table has its chairs, the range its four rings, the bed its pillows", () => {
    const parts = (d: typeof ground, id: string) => d.prims.filter((p) => (p.role === "furniture" || p.role === "furniture-detail") && p.source === `furnishings/${id}`).length;
    expect(parts(ground, "f_table")).toBe(1 + 4);
    expect(parts(ground, "f_range")).toBe(1 + 4);
    expect(parts(upper, "f_bed")).toBe(1 + 2 + 1);
  });

  it("plumbing fixtures are filled outlines with their details, and the three of the slice are on the storey they stand on", () => {
    const fixtures = [...ground.prims, ...upper.prims].filter((p) => p.role === "fixture");
    expect(fixtures.map((p) => p.source).sort()).toEqual(["fixtures/fx_basin", "fixtures/fx_toilet", "fixtures/fx_tub"]);
    for (const f of fixtures) expect((f as Extract<Prim, { t: "area" }>).fill).toBe("#ffffff");
  });

  it("symbols can be left out; with the drafting layer off there are none", () => {
    expect(planDrawing(b, "s_ground", { symbols: false }).prims.some((p) => p.role === "furniture")).toBe(false);
    expect(planDrawing(b, "s_ground", { conventions: false }).prims.some((p) => p.role === "furniture")).toBe(false);
  });
});
