/**
 * The electrical fittings and cables as products of the building, and as a layer of the plan with a role.
 */
import { describe, expect, it } from "vitest";
import { compile, planBody, planDrawing, type Prim } from "./index";
import { realHouses } from "../scripts/real-houses";

const house = (label: string) => compile(realHouses().find((h) => h.label === label)!.doc);
const wired = ["sample:default", "bench:b02-family", "sample:services", "bench:b11-farmhouse", "sample:sample"].map((l) => [l, house(l)] as const).filter(([, b]) => b.fittings.some((f) => f.system === "electrical"));
const roles = (prims: readonly Prim[], r: string) => prims.filter((p) => p.role === r);

describe("fittings and lines are products of the building", () => {
  it("a house with wiring has fittings and cables on storeys of the building, with a catalogue kind, a place and a system", () => {
    expect(wired.length).toBeGreaterThan(0);
    for (const [label, b] of wired) {
      const storeys = new Set(b.storeys.map((s) => s.id));
      expect(b.fittings.length, label).toBeGreaterThan(0);
      for (const f of b.fittings) {
        expect(storeys.has(f.storey)).toBe(true);
        expect(["electrical", "hvac"]).toContain(f.system);
        expect(f.kind.length).toBeGreaterThan(0);
        expect(Number.isFinite(f.at.x) && Number.isFinite(f.at.y)).toBe(true);
      }
      for (const l of b.lines) {
        expect(storeys.has(l.storey)).toBe(true);
        expect(l.path.length).toBeGreaterThanOrEqual(2);
      }
    }
  });
  it("a building with no wiring has none", () => {
    const none = realHouses().map((h) => compile(h.doc)).find((x) => x.fittings.length === 0);
    expect(none).toBeDefined();
    expect(none!.lines).toEqual([]);
  });
});

describe("the electrical layer of a plan has a role", () => {
  const [label, b] = wired.find(([, x]) => x.lines.some((l) => l.system === "electrical") && x.fittings.some((f) => f.kind === "receptacle")) ?? wired[0]!;
  const storey = b.fittings.find((f) => f.system === "electrical" && f.kind === "receptacle")?.storey ?? b.fittings[0]!.storey;
  const draw = (electrical?: "active" | "ghost" | "off") => planDrawing(b, storey, { ratio: 50, ...(electrical ? { trades: { electrical } } : {}) });
  const here = b.fittings.filter((f) => f.system === "electrical" && f.storey === storey);

  it(`${label}: active draws a symbol for each fitting of the storey (an alarm pair as one) and each cable, in the trade's colour`, () => {
    const d = draw("active");
    const symbols = new Set(d.prims.filter((p) => (p.role === "device" || p.role === "panel") && p.source).map((p) => p.source));
    const pairs = Math.min(here.filter((f) => f.kind === "smoke-detector").length, here.filter((f) => f.kind === "co-detector").length);
    expect(symbols.size).toBe(here.length - pairs);
    const wires = d.prims.filter((p) => p.role === "wire" && p.t === "line") as Extract<Prim, { t: "line" }>[];
    expect(wires.length).toBeGreaterThanOrEqual(b.lines.filter((l) => l.system === "electrical" && l.storey === storey).length);
    for (const w of wires) expect(w.stroke).toBe("#e8c547");
    // receptacles are tagged in the active role only
    if (here.some((f) => ["gfci-receptacle", "usb-receptacle", "receptacle-20a"].includes(f.kind))) expect(roles(d.prims, "device-text").length).toBeGreaterThan(0);
  });

  it("an alarm and a CO alarm standing together are drawn as one symbol; a cable from a panel starts with a dashed home run", () => {
    const smoke = here.filter((f) => f.kind === "smoke-detector"), co = here.filter((f) => f.kind === "co-detector");
    if (smoke.length > 0 && co.length > 0) {
      const d = draw("active");
      const sd = d.prims.filter((p) => p.t === "text" && p.text === "SD" && p.source);
      expect(sd.length).toBeLessThanOrEqual(smoke.length);
    }
    const panels = new Set(here.filter((f) => f.kind === "panel").map((f) => f.fitting));
    const fromPanel = b.lines.find((l) => l.system === "electrical" && l.storey === storey && l.from && "fitting" in l.from && panels.has(l.from.fitting));
    if (fromPanel) expect(draw("active").prims.some((p) => p.role === "wire" && p.t === "line" && p.dash)).toBe(true);
  });

  it("ghost draws the same faint, without the tags; off draws none; and the plan without trades draws none", () => {
    const g = draw("ghost"), a = draw("active");
    const marks = (d: typeof g) => d.prims.filter((p) => p.role === "wire" || p.role === "device" || p.role === "panel");
    expect(marks(g).length).toBeGreaterThan(0);
    for (const p of marks(g)) expect(p.opacity).toBe(0.4);
    expect(roles(g.prims, "device-text").filter((p) => p.t === "text" && ["GFCI", "USB", "20", "50", "30"].includes((p as { text: string }).text))).toHaveLength(0);
    expect(marks(g).length).toBeLessThanOrEqual(marks(a).length);
    expect(planBody(g).join("")).toContain('opacity="0.4"');
    expect(draw("off").prims.some((p) => ["wire", "device", "panel"].includes(p.role))).toBe(false);
    expect(draw().prims.some((p) => ["wire", "device", "panel"].includes(p.role))).toBe(false);
  });

  it("is under the writing and over the walls", () => {
    const d = draw("active");
    const first = d.prims.findIndex((p) => p.role === "wire" || p.role === "device");
    expect(d.prims.findIndex((p) => p.role.startsWith("cut"))).toBeLessThan(first);
    const name = d.prims.findIndex((p) => p.role === "room-name");
    if (name >= 0) expect(first).toBeLessThan(name);
  });
});
