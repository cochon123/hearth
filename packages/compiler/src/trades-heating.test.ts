/**
 * The heating and air layer of a plan: equipment, registers, thermostats and ducts from the building's fittings and lines, with a role.
 */
import { describe, expect, it } from "vitest";
import { compile, planBody, planDrawing, type Prim } from "./index";
import { realHouses } from "../scripts/real-houses";

const houses = realHouses().map((h) => [h.label, compile(h.doc)] as const).filter(([, b]) => b.fittings.some((f) => f.system === "hvac"));
const roles = (prims: readonly Prim[], r: string) => prims.filter((p) => p.role === r);

describe("the heating and air layer of a plan has a role", () => {
  const [label, b] = houses.find(([, x]) => x.lines.some((l) => l.system === "hvac") && x.fittings.some((f) => f.system === "hvac" && f.kind.startsWith("supply"))) ?? houses[0]!;
  const hv = b.fittings.filter((f) => f.system === "hvac");
  const storey = hv[0]!.storey;
  const draw = (heating?: "active" | "ghost" | "off") => planDrawing(b, storey, { ratio: 50, ...(heating ? { trades: { heating } } : {}) });
  const here = hv.filter((f) => f.storey === storey);
  const kinds = (f: (x: (typeof here)[number]) => boolean) => here.filter(f).length;

  it("there is a house with heating", () => {
    expect(houses.length).toBeGreaterThan(0);
  });

  it(`${label}: active draws each register hatched, each piece of equipment with a fan and its tag, each thermostat, and each duct as two lines with an arrow`, () => {
    const d = draw("active");
    expect(roles(d.prims, "register").length).toBe(kinds((f) => f.kind.startsWith("supply-") || f.kind.startsWith("return-")));
    if (kinds((f) => f.kind.startsWith("supply-")) > 0) expect(roles(d.prims, "register-hatch").length).toBeGreaterThan(0);
    expect(roles(d.prims, "thermostat").length).toBe(kinds((f) => f.kind === "thermostat"));
    const equip = kinds((f) => !f.kind.startsWith("supply-") && !f.kind.startsWith("return-") && f.kind !== "thermostat");
    expect(roles(d.prims, "equipment").filter((p) => p.t === "area").length).toBe(equip);
    expect(roles(d.prims, "equipment-fan").length).toBe(equip * 5);
    expect(roles(d.prims, "equipment-tag").length).toBeLessThanOrEqual(equip);
    const ducts = b.lines.filter((l) => l.system === "hvac" && l.storey === storey);
    const stretches = ducts.reduce((n, l) => n + l.path.length - 1, 0);
    expect(roles(d.prims, "duct-flow")).toHaveLength(stretches);
    expect(roles(d.prims, "duct").filter((p) => p.t === "line")).toHaveLength(stretches * 2);
    const ink = (k: string) => (k === "return" ? "#7aa090" : "#5eb8c8");
    for (const l of ducts) for (const p of d.prims.filter((x) => x.role === "duct" && x.source === `lines/${l.line}` && x.t === "line")) expect(p.stroke).toBe(ink(l.kind));
  });

  it("a register's hatch lies inside its outline: supply on the diagonal, return across", () => {
    const d = draw("active");
    const reg = here.find((f) => f.kind.startsWith("supply-"));
    if (!reg) return;
    const outline = d.prims.find((p) => p.role === "register" && p.source === `fittings/${reg.fitting}`) as Extract<Prim, { t: "line" }>;
    const xs = outline.pts.map((p) => p.x), ys = outline.pts.map((p) => p.y);
    const hatches = d.prims.filter((p) => p.role === "register-hatch" && p.source === `fittings/${reg.fitting}`) as Extract<Prim, { t: "line" }>[];
    expect(hatches.length).toBeGreaterThan(0);
    for (const h of hatches) for (const q of h.pts) {
      expect(q.x).toBeGreaterThanOrEqual(Math.min(...xs) - 2);
      expect(q.x).toBeLessThanOrEqual(Math.max(...xs) + 2);
      expect(q.y).toBeGreaterThanOrEqual(Math.min(...ys) - 2);
      expect(q.y).toBeLessThanOrEqual(Math.max(...ys) + 2);
    }
  });

  it("ghost draws the same faint without the tags; off draws none; the plan without trades draws none", () => {
    const g = draw("ghost"), a = draw("active");
    const marks = (d: typeof g) => d.prims.filter((p) => ["duct", "duct-flow", "register", "register-hatch", "equipment", "equipment-fan", "thermostat"].includes(p.role));
    expect(marks(g).length).toBe(marks(a).length);
    for (const p of marks(g)) expect(p.opacity).toBe(0.4);
    expect(roles(g.prims, "equipment-tag")).toHaveLength(0);
    expect(planBody(g).join("")).toContain('opacity="0.4"');
    expect(marks(draw("off"))).toHaveLength(0);
    expect(marks(draw())).toHaveLength(0);
  });

  it("is over the walls and under the writing", () => {
    const d = draw("active");
    const first = d.prims.findIndex((p) => p.role === "duct" || p.role === "register" || p.role === "equipment");
    expect(d.prims.findIndex((p) => p.role.startsWith("cut"))).toBeLessThan(first);
    const name = d.prims.findIndex((p) => p.role === "room-name");
    if (name >= 0) expect(first).toBeLessThan(name);
  });
});
