const EQUIPMENT_FOOTPRINT_MM: Record<string, [number, number]> = {
  "air-handler": [800, 600],
  furnace: [700, 600],
  "heat-pump-outdoor": [900, 400],
  "mini-split-indoor": [900, 220],
  "mini-split-outdoor": [800, 350],
  erv: [700, 500],
  "exhaust-fan": [280, 280],
  "range-hood": [700, 350],
};

export function equipmentFootprintMm(type: string | undefined): [number, number] {
  if (type && type in EQUIPMENT_FOOTPRINT_MM) {
    return EQUIPMENT_FOOTPRINT_MM[type];
  }
  return [800, 600];
}
