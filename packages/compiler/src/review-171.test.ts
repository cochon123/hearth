/** Regression tests from the review of #171. */
import { describe, expect, it } from "vitest";
import { checkStructure } from "@hearth/checks";
import { compileFull } from "./compile";
import { loadDoc } from "./testing";

describe("review of the structure port", () => {
  it("sees a post that stands through a storey it is not filed under as the support of the post above it", () => {
    const doc = structuredClone(loadDoc("slice"));
    doc.datums.d_third_top = { id: "d_third_top", name: "Third floor top", elevation: 81000 } as never;
    doc.storeys.s_third = { id: "s_third", name: "Third", floor: "d_plate", top: "d_third_top" } as never;
    const at = { x: 30000, y: 35000 };
    doc.posts.continuous = { id: "continuous", storey: "s_ground", to: "d_plate", at, size: 2000, material: "timber" } as never;
    doc.posts.upper = { id: "upper", storey: "s_third", to: "d_third_top", at, size: 2000, material: "timber" } as never;
    const building = compileFull(doc).building;
    const lower = building.posts.find((p) => p.post === "continuous")!;
    const upper = building.posts.find((p) => p.post === "upper")!;
    expect(lower.at).toEqual(upper.at);
    expect(lower.z1).toBe(upper.z0);
    // the post below it, through the storey between, holds it up
    expect(checkStructure(building).map((i) => i.id)).not.toContain("struct.loadpath.post.upper");
    expect(building.structure.loadPaths.find((l) => l.element === "upper")).toMatchObject({ supported: true, unsupported: 0 });
    expect(building.structure.posts.find((p) => p.post === "upper")?.support).toMatchObject({ kind: "post", id: "continuous" });
    // and with the post below moved away from it, the upper one is unsupported again
    const apart = structuredClone(doc);
    apart.posts.continuous!.at = { x: 50000, y: 15000 } as never;
    expect(checkStructure(compileFull(apart).building).map((i) => i.id)).toContain("struct.loadpath.post.upper");
  });
});
