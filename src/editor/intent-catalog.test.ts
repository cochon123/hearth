import { describe, expect, it } from "vitest";
import { systemsSorted } from "@/systems/registry";
import { registeredIntents } from "./intent-catalog";

/** Systems that must publish at least one command-palette intent. */
const REQUIRED_INTENT_SYSTEMS = [
  "architecture",
  "furnishings",
  "structure",
  "plumbing",
  "electrical",
  "hvac",
  "build-sheet",
] as const;

describe("intent catalog", () => {
  it("aggregates intents from every registered system without throwing", () => {
    const systems = systemsSorted();

    for (const id of REQUIRED_INTENT_SYSTEMS) {
      const system = systems.find((s) => s.id === id);
      expect(system, `${id} should be registered`).toBeTruthy();
      expect(system!.intents?.length ?? 0, `${id} should publish intents`).toBeGreaterThan(0);
    }

    const intents = registeredIntents();
    expect(intents.length).toBeGreaterThan(10);

    const intentIds = intents.map((i) => i.id);
    expect(new Set(intentIds).size).toBe(intentIds.length);

    for (const intent of intents) {
      expect(intent.id.length).toBeGreaterThan(0);
      expect(intent.label.length).toBeGreaterThan(0);
      expect(typeof intent.run).toBe("function");
    }

    const haystack = intents
      .flatMap((i) => [i.label, ...(i.keywords ?? [])])
      .join(" ")
      .toLowerCase();
    expect(haystack).toContain("plumb");
    expect(haystack).toContain("register");
  });
});
