/**
 * A roof over an upper storey never raises the walls of the storey below into that storey (review of #190): the b11 farmhouse has a porch roof drawn over the whole house, which springs from the
 * ground storey's plate and ran up through the upper storey, under its walls. Where a floor stands over a wall, the wall's gable and the crowns of its corners are zero.
 */
import { describe, expect, it } from "vitest";
import { compile } from "../src/index";
import { realHouses } from "../scripts/real-houses";
import { locateIn } from "./geom";

const farm = realHouses().find((h) => h.label === "bench:b11-farmhouse")!;
const houses = realHouses().filter((h) => ["bench:b11-farmhouse", "bench:b02-family", "bench:b03-ranch", "sample:default", "sample:sample"].includes(h.label));

describe("a gable is never under a storey above", () => {
  for (const h of houses) {
    it(`${h.label}: no crown stands inside the floor of the storey above it`, () => {
      const b = compile(h.doc);
      const above = new Map(b.storeys.map((s) => [s.id, b.storeys.find((o) => o.floor === s.top)?.id] as const));
      for (const c of b.crowns) {
        const up = above.get(c.storey);
        if (!up) continue;
        const at = { x: c.ring.reduce((n, p) => n + p.x, 0) / c.ring.length, y: c.ring.reduce((n, p) => n + p.y, 0) / c.ring.length };
        for (const p of b.floors.filter((f) => f.storey === up)) expect(locateIn(at, p.outer, p.holes), `${c.id} under ${p.id}`).toBe("outside");
      }
    });
  }

  it("bench:b11-farmhouse: the gable pieces that rose from 2.7 m to 5.2 m inside the upper storey are gone", () => {
    const b = compile(farm.doc);
    const lower = b.storeys.slice().sort((x, y) => x.floor - y.floor)[0]!;
    const tall = b.crowns.filter((c) => c.kind === "wall" && c.storey === lower.id && c.z1 - c.z0 > 10000);
    // (the pieces the review found: 12 on g_ext_e, g_ext_s and g_ext_w, each over 2.4 m high, standing under walls of the storey above)
    expect(tall.filter((c) => ["g_ext_e", "g_ext_s", "g_ext_w"].some((w) => c.of.startsWith(w)))).toEqual([]);
  });
});
