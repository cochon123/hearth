import { describe, expect, it } from "vitest";
import { getCommandCatalog } from "./catalog";

describe("command catalog", () => {
  it("includes architecture commands from the registry", () => {
    const catalog = getCommandCatalog();
    const types = catalog.commands.map((c) => c.type);
    expect(types).toContain("architecture.addWall");
    expect(types).toContain("architecture.addRoom");
    expect(types).toContain("structure.addBeam");
    expect(types).toContain("element.remove");
    const electrical = catalog.systems.find((s) => s.id === "electrical");
    expect(electrical?.described).toBe(true);
  });
});
