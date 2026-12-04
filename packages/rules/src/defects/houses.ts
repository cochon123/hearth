import { createSampleHouse } from "@hearth/engine/src/core/samples";
import { buildDefaultHouse, buildSampleHouse } from "@hearth/engine/src/systems/sample";
import type { NamedHouse } from "./run";

/**
 * The engine's own sample houses. "willow" is two storeys with a stair, two bathrooms, three beams and posts;
 * "not-a-square" has stairs and a bathroom and two beams; "willow-shell" is the same plan with nothing but
 * walls, openings, rooms and structure, so services defects have nothing to break there and are counted as such.
 * Fixed timestamps keep two runs byte for byte equal.
 */
export function sampleHouses(): NamedHouse[] {
  const now = "2026-01-01T00:00:00.000Z";
  return [
    { id: "willow", house: buildSampleHouse(now) },
    { id: "not-a-square", house: buildDefaultHouse(now) },
    { id: "willow-shell", house: createSampleHouse(now) },
  ];
}
