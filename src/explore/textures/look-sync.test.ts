import { describe, expect, it } from "vitest";
import { FINISH_LOOKS } from "@hearth/look";
import { FINISH_MATERIALS } from "@/systems/finishes/catalog";

/** The look package holds how each finish looks; the engine's catalogue holds the same numbers for validation and quantities. They must not drift. */
describe("the look package and the finish catalogue", () => {
  it("name the same finishes", () => {
    expect(Object.keys(FINISH_LOOKS).sort()).toEqual(Object.keys(FINISH_MATERIALS).sort());
  });

  it("agree on every finish's name, colour, tintability and module", () => {
    for (const [id, look] of Object.entries(FINISH_LOOKS)) {
      const material = FINISH_MATERIALS[id as keyof typeof FINISH_MATERIALS];
      expect({ id, label: look.label, color: look.defaultColor, tintable: look.tintable, module: "moduleMm" in look ? look.moduleMm : undefined })
        .toEqual({ id, label: material.label, color: material.defaultColor, tintable: material.tintable, module: material.moduleMm });
    }
  });
});
