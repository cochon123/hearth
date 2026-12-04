import { Color, MultiplyBlending } from "three";
import { expect, it } from "vitest";
import { structureMaterial, xrayPaint } from "./paint";

it("keeps structural tints independent of the app theme", () => {
  const light = xrayPaint("light");
  const dark = xrayPaint("dark");
  for (const key of ["bearing", "footing", "steel", "timber", "lvl", "postTimber", "postSteel"] as const) expect(light[key]).toBe(dark[key]);
});

it("attenuates lit surfaces at any exposure without adding radiance or bypassing furniture depth", () => {
  for (const color of ["#b98050", "#6b91a8", "#be955f"]) {
    const material = structureMaterial(color, 0.72);
    expect(material.blending).toBe(MultiplyBlending);
    expect(material.premultipliedAlpha).toBe(true);
    expect(material.transparent).toBe(true);
    expect(material.depthTest).toBe(true);
    expect(material.depthWrite).toBe(false);
    expect(material.fog).toBe(false);
    expect(material.toneMapped).toBe(false);
    // Premultiplied multiply: dst × (tint × alpha + 1 − alpha), before bloom and exposure.
    const tint = new Color(color).toArray();
    for (const radiance of [0.001, 0.1, 1, 8]) for (const channel of tint) {
      const result = radiance * (channel * material.opacity + 1 - material.opacity);
      expect(result).toBeGreaterThanOrEqual(0);
      expect(result).toBeLessThanOrEqual(radiance);
    }
    material.dispose();
  }
});

it("shows footing tints through the terrain at their resolved height", () => {
  const material = structureMaterial(xrayPaint("light").footing, .72, true);
  expect(material.depthTest).toBe(false);
  expect(material.depthWrite).toBe(false);
  material.dispose();
});
