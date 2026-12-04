/**
 * The ink of a drawing on a dark page.
 */
import { describe, expect, it } from "vitest";
import { compile, inkFor, planBody, planDrawing } from "./index";
import { loadHouse } from "./houses";

describe("the ink on a dark page", () => {
  const dark = inkFor("dark", "#09090b");
  it("is the colours as drawn in the light theme", () => {
    const light = inkFor("light");
    for (const c of ["#111111", "#ffffff", "#e4ecf0", "#ff0000", "none"]) expect(light(c)).toBe(c);
  });
  it("turns the pen and the poché to light, the paper to the page, the tints to dark tints, and leaves what it does not know", () => {
    expect(dark("#ffffff")).toBe("#09090b");
    expect(dark("#111111")).toBe("#eeeeee");
    expect(dark("#262626")).toBe("#d9d9d9");
    expect(dark("#E4ECF0")).toBe("#25323b");
    expect(dark("#ff0000")).toBe("#ff0000");
    expect(dark("none")).toBe("none");
    // a grey it has no entry for is turned round
    expect(dark("#101010")).toBe("#efefef");
  });
  it("keeps the order of the greys it knows: the heaviest mass stays the lightest ink, and the muted text the dimmer", () => {
    const l = (c: string) => parseInt(dark(c).slice(1, 3), 16);
    expect(l("#111111")).toBeGreaterThan(l("#5f5f5f"));
    expect(l("#262626")).toBeGreaterThan(l("#a8a8a8"));
  });
  it("is what planBody writes in the dark theme, and an ink given overrides it", () => {
    const b = compile(loadHouse("slice").head);
    const d = planDrawing(b, b.storeys[0]!.id, { ratio: 50 });
    const out = planBody(d, { theme: "dark", paper: "#09090b" }).join("");
    expect(out).not.toMatch(/(fill|stroke)="#ffffff"/);
    expect(out).toContain('fill="#09090b"');
    expect(planBody(d, { theme: "dark", ink: () => "#123456" }).join("")).not.toContain("#eeeeee");
    expect(planBody(d).join("")).toBe(planBody(d, { theme: "light" }).join(""));
  });
});
