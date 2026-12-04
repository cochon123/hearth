import type { ExploreLight } from "../contracts";

/**
 * Which lamps the small pool of point lights should follow.
 * The nearest ones win. Ties keep the earlier lamp so the choice does not flicker.
 */
export function assignLightPool(
  lights: readonly Pick<ExploreLight, "position">[],
  camera: readonly [number, number, number],
  maxLights: number,
  eligible?: (index: number) => boolean,
): number[] {
  if (maxLights <= 0 || lights.length === 0) return [];
  const ranked = lights.map((light, index) => {
    const dx = light.position[0] - camera[0];
    const dy = light.position[1] - camera[1];
    const dz = light.position[2] - camera[2];
    return { index, distance: dx * dx + dy * dy + dz * dz };
  });
  const active = eligible ? ranked.filter((light) => eligible(light.index)) : ranked;
  active.sort((a, b) => a.distance - b.distance || a.index - b.index);
  const count = Math.min(maxLights, active.length);
  const chosen: number[] = [];
  for (let i = 0; i < count; i += 1) chosen.push(active[i]!.index);
  return chosen;
}
