import { describe, expect, it } from "vitest";
import { getSystem, SYSTEM_MODULES } from "@/systems/registry";
import { owningSystemId } from "@/editor/inspectors/registry";
import { ArchitectureInspector } from "@/systems/architecture/inspector";
import { PlumbingInspector } from "@/systems/plumbing/inspector";
import type { HouseElement } from "@/core/model/elements";

describe("inspector registry", () => {
  it("gives every system that draws elements its own inspector form", () => {
    const drawing = SYSTEM_MODULES.filter((sys) => sys.elementKinds.length > 0);
    expect(drawing.flatMap((sys) => sys.elementKinds).length).toBeGreaterThan(10);
    expect(drawing.filter((sys) => !sys.Inspector).map((sys) => sys.id)).toEqual([]);
  });

  it("routes to the owning system, not the active one", () => {
    const fixture = {
      id: "f1",
      kind: "plumbing.fixture",
      systemId: "plumbing",
      levelId: "lvl",
    } as HouseElement;
    expect(owningSystemId(fixture, "architecture")).toBe("plumbing");
    expect(getSystem(owningSystemId(fixture, "architecture"))?.Inspector).toBe(PlumbingInspector);

    const wall = {
      id: "w1",
      kind: "wall",
      systemId: "architecture",
      levelId: "lvl",
    } as HouseElement;
    expect(owningSystemId(wall, "plumbing")).toBe("architecture");
    expect(getSystem(owningSystemId(wall, "plumbing"))?.Inspector).toBe(ArchitectureInspector);
  });
});
