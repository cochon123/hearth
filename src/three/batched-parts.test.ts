import { describe, expect, it } from "vitest";
import { bakeKitParts, kitProxyItems, type KitElementInstance } from "./batched-parts";

function sofaLike(): KitElementInstance {
  return {
    id: "sofa",
    name: "Sofa",
    origin: [1, 0.5, 2],
    // 90° yaw: local +X maps to world -Z.
    yaw: Math.PI / 2,
    parts: [
      { kind: "box", size: [2000, 400, 900], pos: [0, 200, 0], color: "#6d5c4e" },
      { kind: "cyl", size: [100, 100, 800], pos: [500, 400, 0], color: "#8a9096", segments: 12 },
    ],
  };
}

describe("batched kit parts", () => {
  it("bakes boxes and cylinders into separate buckets with world transforms", () => {
    const buckets = bakeKitParts([sofaLike()]);
    expect(buckets.length).toBe(2);
    const box = buckets.find((b) => b.geometry === "box")!;
    const cyl = buckets.find((b) => b.geometry === "unitCyl")!;
    expect(box.items.length).toBe(1);
    expect(cyl.items.length).toBe(1);
    // Box centre rides the origin; yaw does not move a centred part.
    expect(box.items[0]!.position).toEqual([1, 0.5 + 0.2, 2]);
    expect(box.items[0]!.scale).toEqual([2, 0.4, 0.9]);
    // Local +X offset rotates to world -Z under a 90° yaw.
    const leg = cyl.items[0]!.position;
    expect(leg[0]).toBeCloseTo(1, 6);
    expect(leg[1]).toBeCloseTo(0.5 + 0.4, 6);
    expect(leg[2]).toBeCloseTo(2 - 0.5, 6);
    // Straight cylinder unit scale: diameter on X/Z, height on Y.
    expect(cyl.items[0]!.scale).toEqual([0.2, 0.8, 0.2]);
  });

  it("buckets tapered cylinders by profile", () => {
    const buckets = bakeKitParts([
      {
        id: "basin",
        name: "Basin",
        origin: [0, 0, 0],
        yaw: 0,
        parts: [{ kind: "cyl", size: [220, 180, 50], pos: [0, 25, 0], color: "#fff", segments: 14 }],
      },
    ]);
    expect(buckets.length).toBe(1);
    expect(buckets[0]!.geometry).toEqual({
      tapered: { radiusTopM: 0.22, radiusBottomM: 0.18, segments: 14 },
    });
    expect(buckets[0]!.items[0]!.scale).toEqual([1, 0.05, 1]);
  });

  it("derives an axis-aligned pick box covering every part", () => {
    const [proxy] = kitProxyItems([sofaLike()]);
    expect(proxy!.id).toBe("sofa");
    const [cx, cy, cz] = proxy!.position;
    const [sx, sy, sz] = proxy!.scale;
    // Yaw swaps the 2 m length onto Z.
    expect(sx).toBeCloseTo(0.9, 6);
    expect(sy).toBeCloseTo(0.8, 6);
    expect(sz).toBeCloseTo(2, 6);
    expect(cy).toBeCloseTo(0.5 + 0.4, 6);
    // Centre sits over the origin footprint.
    expect(cx).toBeCloseTo(1, 6);
    expect(cz).toBeCloseTo(2, 6);
  });
});
