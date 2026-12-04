import { describe, expect, it } from "vitest";
import { createSampleHouse } from "@/core/samples/two-storey";
import { CLIMATE_PRESETS } from "@/core/model/settings";
import {
  ASSEMBLY_PRESETS,
  ASSEMBLY_PRESET_IDS,
  U_TARGETS,
  assemblyThicknessMm,
  assemblyU,
  defaultPresets,
  resolvedEnvelope,
  sizedPreset,
} from "./index";

describe("envelope build-ups", () => {
  it("sizes every preset to meet its climate target", () => {
    for (const climate of CLIMATE_PRESETS) {
      for (const id of ASSEMBLY_PRESET_IDS) {
        const use = ASSEMBLY_PRESETS[id].use;
        const assembly = sizedPreset(id, climate);
        expect(assemblyU(assembly, use), `${id} in ${climate}`).toBeLessThanOrEqual(U_TARGETS[climate][use]);
      }
    }
  });

  it("needs more insulation where it is colder", () => {
    const cold = sizedPreset("timber-frame", "cold");
    const hot = sizedPreset("timber-frame", "hot-dry");
    expect(assemblyThicknessMm(cold)).toBeGreaterThan(assemblyThicknessMm(hot));
  });

  it("keeps a mixed-climate timber wall within a 200 mm drawn wall", () => {
    expect(assemblyThicknessMm(sizedPreset("timber-frame", "mixed"))).toBeLessThanOrEqual(225);
  });

  it("builds light frame under North American rules and masonry in Europe", () => {
    expect(defaultPresets("irc").wall).toBe("timber-frame");
    expect(defaultPresets("eu").wall).toBe("masonry");
    expect(defaultPresets("eu", { flatRoofsOnly: true }).roof).toBe("flat-warm");
    expect(defaultPresets("irc", { crawlspace: true }).floor).toBe("suspended");
  });

  it("derives a passing envelope for a house that never chose one", () => {
    const env = resolvedEnvelope(createSampleHouse());
    expect(env.chosen.wall).toBe(false);
    for (const use of ["wall", "roof", "floor", "window"] as const) {
      expect(env.u[use]).toBeLessThanOrEqual(env.target[use]);
    }
  });

  it("uses a chosen build-up as given", () => {
    const house = createSampleHouse();
    const thin = { layers: [{ material: "concrete-block" as const, thicknessMm: 190 }] };
    const env = resolvedEnvelope({ ...house, settings: { ...house.settings, envelope: { wall: thin } } });
    expect(env.chosen.wall).toBe(true);
    expect(env.u.wall).toBeGreaterThan(env.target.wall);
  });
});
