export type FixtureType = "toilet" | "lavatory" | "kitchen-sink" | "shower" | "bathtub" | "dishwasher" | "washing-machine" | "water-heater" | "hose-bib" | "utility-sink" | "floor-drain" | "water-service" | "sewer-connection";

/** Physical defaults shared by system presentation and BIM conversion. */
export interface FixturePhysicalSpec {
  label: string;
  widthMm: number;
  depthMm: number;
  heightMm: number;
}

export const FIXTURE_PHYSICAL_DATA: Record<FixtureType, FixturePhysicalSpec> = {
  toilet: { label: "Toilet", widthMm: 380, depthMm: 700, heightMm: 400 },
  lavatory: { label: "Lavatory", widthMm: 500, depthMm: 450, heightMm: 850 },
  "kitchen-sink": { label: "Kitchen sink", widthMm: 800, depthMm: 550, heightMm: 900 },
  shower: { label: "Shower", widthMm: 900, depthMm: 900, heightMm: 2100 },
  bathtub: { label: "Bathtub", widthMm: 1700, depthMm: 760, heightMm: 600 },
  dishwasher: { label: "Dishwasher", widthMm: 600, depthMm: 600, heightMm: 850 },
  "washing-machine": { label: "Washing machine", widthMm: 600, depthMm: 650, heightMm: 850 },
  "water-heater": { label: "Water heater", widthMm: 500, depthMm: 500, heightMm: 1400 },
  "hose-bib": { label: "Hose bib", widthMm: 80, depthMm: 140, heightMm: 400 },
  "utility-sink": { label: "Utility sink", widthMm: 600, depthMm: 500, heightMm: 900 },
  "floor-drain": { label: "Floor drain", widthMm: 150, depthMm: 150, heightMm: 80 },
  "water-service": { label: "Water service", widthMm: 300, depthMm: 200, heightMm: 600 },
  "sewer-connection": { label: "Sewer connection", widthMm: 200, depthMm: 200, heightMm: 100 },
};

export function specFor(type: FixtureType) { return FIXTURE_PHYSICAL_DATA[type]; }
