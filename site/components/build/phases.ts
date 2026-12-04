/** Scroll progress windows for the build sequence (0 → 1 across the pinned section). */
export const PHASES = {
  plan: [0.02, 0.15],
  rooms: [0.07, 0.14],
  slab: [0.14, 0.2],
  planOut: [0.19, 0.25],
  walls: [0.18, 0.34],
  windows: [0.33, 0.45],
  roof: [0.45, 0.56],
  land: [0.5, 0.6],
  xrayIn: [0.59, 0.63],
  structure: [0.61, 0.69],
  plumbing: [0.65, 0.74],
  electrical: [0.69, 0.78],
  hvac: [0.73, 0.82],
  xrayOut: [0.83, 0.87],
  scan: [0.85, 0.93],
  dusk: [0.87, 0.99],
} as const satisfies Record<string, readonly [number, number]>;

export type Stage = {
  at: number;
  label: string;
  message: string;
};

/** What Hearth says while it works. Each line appears when scrolling passes `at`. */
export const STAGES: Stage[] = [
  { at: 0.02, label: "Plan", message: "Drawing the plan: two bedrooms, a bath, an open kitchen, and a living room that opens onto a deck." },
  { at: 0.17, label: "Walls", message: "Raising the walls. 2.9 m ceilings, 3.2 m in the living room so it feels open." },
  { at: 0.33, label: "Light", message: "Tall east windows in the living room, so it catches the morning sun." },
  { at: 0.45, label: "Roof", message: "A 38° gable with a standing-seam roof, and a chimney for the fireplace." },
  { at: 0.59, label: "Systems", message: "Now the parts you never see: beams, pipes, wiring and fresh air." },
  { at: 0.85, label: "Checked", message: "Checked against every rule. The plans are ready for construction." },
];

export const SYSTEM_KEYS = [
  { key: "structure", label: "Structure", color: "#C98D52" },
  { key: "plumbing", label: "Plumbing", color: "#2F7FD0" },
  { key: "electrical", label: "Electrical", color: "#EAA530" },
  { key: "hvac", label: "Heating & air", color: "#7F98A5" },
] as const;

export const CHECKS = [
  "Egress window in every bedroom",
  "Daylight in every room",
  "Drains sloped and vented",
  "Every beam supported",
  "Circuits within load",
  "Heating sized to the house",
];
