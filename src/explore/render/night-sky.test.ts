import { describe, expect, it } from "vitest";
import { buildStarField, moonDirection, nightFade, SKY_RADIUS } from "./night-sky";
import { skyFromTime } from "./sun";

const DEG = Math.PI / 180;

describe("star field", () => {
  it("is identical for the same seed and differs for another seed", () => {
    const a = buildStarField(400, 7);
    const b = buildStarField(400, 7);
    const c = buildStarField(400, 8);
    expect(Array.from(a.position)).toEqual(Array.from(b.position));
    expect(Array.from(a.brightness)).toEqual(Array.from(b.brightness));
    expect(Array.from(c.position)).not.toEqual(Array.from(a.position));
  });

  it("places the requested number of stars on the sky dome, all above the horizon", () => {
    const count = 800;
    const field = buildStarField(count);
    expect(field.position).toHaveLength(count * 3);
    expect(field.tint).toHaveLength(count * 3);
    expect(field.brightness).toHaveLength(count);
    expect(field.size).toHaveLength(count);
    for (let i = 0; i < count; i += 1) {
      const x = field.position[i * 3]!;
      const y = field.position[i * 3 + 1]!;
      const z = field.position[i * 3 + 2]!;
      expect(Math.hypot(x, y, z)).toBeCloseTo(SKY_RADIUS, 3);
      expect(y).toBeGreaterThanOrEqual(0);
    }
  });

  it("keeps brightness within 0.3 to 2.5 with most stars faint and a few above bloom", () => {
    const field = buildStarField(3000);
    const values = Array.from(field.brightness).sort((p, q) => p - q);
    expect(values[0]!).toBeGreaterThanOrEqual(0.3);
    expect(values[values.length - 1]!).toBeLessThanOrEqual(2.5);
    expect(values[Math.floor(values.length / 2)]!).toBeLessThan(1);
    expect(values.filter((v) => v > 2).length).toBeGreaterThan(0);
  });

  it("keeps sizes and tints in their small ranges", () => {
    const field = buildStarField(500);
    for (let i = 0; i < 500; i += 1) {
      expect(field.size[i]!).toBeGreaterThanOrEqual(1);
      expect(field.size[i]!).toBeLessThanOrEqual(3);
      for (let k = 0; k < 3; k += 1) {
        expect(field.tint[i * 3 + k]!).toBeGreaterThanOrEqual(0);
        expect(field.tint[i * 3 + k]!).toBeLessThanOrEqual(1);
      }
    }
  });
});

describe("nightFade", () => {
  it("is fully on in deep night and fully off in daylight", () => {
    expect(nightFade(0)).toBe(1);
    expect(nightFade(0.02)).toBe(1);
    expect(nightFade(0.25)).toBe(0);
    expect(nightFade(1)).toBe(0);
  });

  it("is half on near the midpoint and never rises as daylight grows", () => {
    expect(nightFade(0.135)).toBeCloseTo(0.5, 6);
    let previous = 1;
    for (let d = 0; d <= 1; d += 0.01) {
      const value = nightFade(d);
      expect(value).toBeLessThanOrEqual(previous + 1e-12);
      previous = value;
    }
  });
});

describe("moonDirection", () => {
  it("is a unit vector 35 degrees above the horizon", () => {
    for (const north of [0, 37, 180, 290]) {
      const [x, y, z] = moonDirection(north);
      expect(Math.hypot(x, y, z)).toBeCloseTo(1, 10);
      expect(y).toBeCloseTo(Math.sin(35 * DEG), 10);
    }
  });

  it("sits south-east of the house when north is up the plan", () => {
    const [x, , z] = moonDirection(0);
    expect(x).toBeGreaterThan(0);
    expect(z).toBeGreaterThan(0);
  });

  it("turns with the site north and keeps its height", () => {
    const [x0, y0, z0] = moonDirection(0);
    const [x90, y90, z90] = moonDirection(90);
    expect(y90).toBeCloseTo(y0, 10);
    expect(Math.hypot(x90, z90)).toBeCloseTo(Math.hypot(x0, z0), 10);
    expect(Math.hypot(x90 - x0, z90 - z0)).toBeGreaterThan(0.1);
  });
});

describe("night at the house", () => {
  it("has stars and moon at 21:00 and 23:00, and none at noon", () => {
    expect(nightFade(skyFromTime(21, 0).daylight)).toBe(1);
    expect(nightFade(skyFromTime(23, 0).daylight)).toBe(1);
    expect(nightFade(skyFromTime(12, 0).daylight)).toBe(0);
  });

  it("fades in through the evening between 19:30 and 20:30", () => {
    expect(nightFade(skyFromTime(19.5, 0).daylight)).toBe(0);
    const mid = nightFade(skyFromTime(20, 0).daylight);
    expect(mid).toBeGreaterThan(0);
    expect(mid).toBeLessThan(1);
    expect(nightFade(skyFromTime(20.5, 0).daylight)).toBe(1);
  });
});
