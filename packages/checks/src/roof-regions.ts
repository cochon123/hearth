import type { ResolvedBuilding } from "@hearth/compiler";

export const roofOfRegion = (region: string): string => region.slice(0, region.lastIndexOf("/"));

/** A single region uses the roof's id. Split roofs keep an id for each measured region. */
export function roofRegionIds(building: ResolvedBuilding): ReadonlyMap<string, string> {
  const structure = building.structure;
  const regions = new Set([...structure.spans.filter((s) => s.kind === "roof").map((s) => s.region), ...structure.roofEdges.map((e) => e.roof)]);
  const counts = new Map<string, number>();
  for (const region of regions) {
    const roof = roofOfRegion(region);
    counts.set(roof, (counts.get(roof) ?? 0) + 1);
  }
  return new Map([...regions].map((region) => {
    const roof = roofOfRegion(region);
    return [region, counts.get(roof) === 1 ? roof : region];
  }));
}
