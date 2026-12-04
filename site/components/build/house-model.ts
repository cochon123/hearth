/**
 * A small single-storey home, in metres, Y up. It follows the rules Hearth
 * checks: egress windows in both bedrooms, east glass for the morning, a vent
 * stack through the roof, sloped drains, a supported canopy beam.
 */

export const BASE = 0.3; // slab top
export const MAIN_H = 2.9;
export const WING_H = 3.2;
export const T = 0.25;
export const TI = 0.12;
export const PITCH = (38 * Math.PI) / 180;
export const TAN = Math.tan(PITCH);
export const EAVE_Y = BASE + MAIN_H;
export const RIDGE_Y = EAVE_Y + 3.5 * TAN;

export type Vec3 = [number, number, number];
export type Opening = { a: number; b: number; sill: number; h: number };
export type Wall = {
  axis: "x" | "z";
  at: number;
  from: number;
  to: number;
  h: number;
  t: number;
  openings: Opening[];
  interior?: boolean;
};

const e = T / 2;
const M = { x0: -5, x1: 3, z0: -3.5, z1: 3.5 };
const W = { x0: 3, x1: 8, z0: -2, z1: 3.5 };

export const CENTER: Vec3 = [1.4, 0, 0.4];

export const WALLS: Wall[] = [
  // Main house, south front: bedroom window, front door, kitchen window.
  {
    axis: "x", at: M.z1, from: M.x0 - e, to: M.x1 + e, h: MAIN_H, t: T,
    openings: [
      { a: -4.2, b: -2.6, sill: 0.9, h: 1.3 },
      { a: -0.6, b: 0.4, sill: 0, h: 2.2 },
      { a: 1.0, b: 2.3, sill: 1.0, h: 1.1 },
    ],
  },
  // North back: bedroom, bath, kitchen.
  {
    axis: "x", at: M.z0, from: M.x0 - e, to: M.x1 + e, h: MAIN_H, t: T,
    openings: [
      { a: -4.0, b: -2.6, sill: 0.9, h: 1.3 },
      { a: -0.3, b: 0.4, sill: 1.5, h: 0.6 },
      { a: 1.6, b: 2.6, sill: 1.0, h: 1.1 },
    ],
  },
  // West gable end.
  {
    axis: "z", at: M.x0, from: M.z0 + e, to: M.z1 - e, h: MAIN_H, t: T,
    openings: [
      { a: -2.7, b: -1.5, sill: 0.9, h: 1.3 },
      { a: 1.5, b: 2.7, sill: 0.9, h: 1.3 },
    ],
  },
  // East gable, opening wide into the living room.
  {
    axis: "z", at: M.x1, from: M.z0 + e, to: M.z1 - e, h: MAIN_H, t: T,
    openings: [{ a: -1.2, b: 2.8, sill: 0, h: 2.5 }],
  },
  // Living room: floor-to-ceiling south glass (kept under 75% of the wall).
  {
    axis: "x", at: W.z1, from: W.x0 + e, to: W.x1 + e, h: WING_H, t: T,
    openings: [{ a: 3.6, b: 7.3, sill: 0.15, h: 2.6 }],
  },
  // Living room east: the morning windows.
  {
    axis: "z", at: W.x1, from: W.z0 + e, to: W.z1 - e, h: WING_H, t: T,
    openings: [
      { a: -1.3, b: 0.3, sill: 0.5, h: 2.1 },
      { a: 0.9, b: 2.8, sill: 0.5, h: 2.1 },
    ],
  },
  // Living room north.
  {
    axis: "x", at: W.z0, from: W.x0 + e, to: W.x1 + e, h: WING_H, t: T,
    openings: [{ a: 4.6, b: 6.4, sill: 0.9, h: 1.3 }],
  },
  // Partitions.
  { axis: "z", at: -1.2, from: M.z0 + e, to: -0.9, h: MAIN_H, t: TI, openings: [], interior: true },
  { axis: "z", at: -1.2, from: 0, to: 1.6, h: MAIN_H, t: TI, openings: [], interior: true },
  { axis: "z", at: -1.2, from: 2.5, to: M.z1 - e, h: MAIN_H, t: TI, openings: [], interior: true },
  { axis: "x", at: 0, from: M.x0 + e, to: -1.2, h: MAIN_H, t: TI, openings: [], interior: true },
  { axis: "x", at: -1.3, from: -1.2, to: -0.2, h: MAIN_H, t: TI, openings: [], interior: true },
  { axis: "x", at: -1.3, from: 0.6, to: 1.0, h: MAIN_H, t: TI, openings: [], interior: true },
  { axis: "z", at: 1.0, from: M.z0 + e, to: -1.3, h: MAIN_H, t: TI, openings: [], interior: true },
];

export type Room = { name: string; area: string; at: Vec3; rect: [number, number, number, number]; tint: string };

export const ROOMS: Room[] = [
  { name: "Bedroom", area: "13.3 m²", at: [-3.1, 0, -1.75], rect: [-5, -1.2, -3.5, 0], tint: "#9FB09A" },
  { name: "Bedroom", area: "13.3 m²", at: [-3.1, 0, 1.75], rect: [-5, -1.2, 0, 3.5], tint: "#9FB09A" },
  { name: "Bath", area: "4.8 m²", at: [-0.1, 0, -2.4], rect: [-1.2, 1, -3.5, -1.3], tint: "#8DB2D6" },
  { name: "Kitchen", area: "24.6 m²", at: [0.9, 0, 1.1], rect: [-1.2, 3, -1.3, 3.5], tint: "#DE8559" },
  { name: "", area: "", at: [2, 0, -2.4], rect: [1, 3, -3.5, -1.3], tint: "#DE8559" },
  { name: "Living", area: "27.5 m²", at: [5.5, 0, 0.75], rect: [3, 8, -2, 3.5], tint: "#FFC36B" },
  { name: "Deck", area: "", at: [5.6, 0, 4.55], rect: [3, 8.35, 3.5, 5.6], tint: "#C98D52" },
];

export const DIMENSIONS: { label: string; at: Vec3 }[] = [
  { label: "13.00 m", at: [1.5, 0, 6.6] },
  { label: "7.00 m", at: [-6.6, 0, 0] },
];

/** Room names and overall sizes shown while the plan is drawn. */
export const PLAN_LABELS: { title: string; sub?: string; at: Vec3; kind: "room" | "dim" }[] = [
  ...ROOMS.filter((r) => r.name).map((r) => ({ title: r.name, sub: r.area || undefined, at: r.at, kind: "room" as const })),
  ...DIMENSIONS.map((d) => ({ title: d.label, at: d.at, kind: "dim" as const })),
];

export const TREES: { at: Vec3; r: number; h: number }[] = [
  { at: [-11, 0, -5.5], r: 1.5, h: 1.3 },
  { at: [-8.2, 0, -9.4], r: 1.1, h: 1.1 },
  { at: [12.8, 0, -4.4], r: 1.7, h: 1.4 },
  { at: [13.6, 0, -8.6], r: 1.2, h: 1.1 },
  { at: [-3.2, 0, -10.2], r: 1.3, h: 1.2 },
  { at: [6.4, 0, -8.6], r: 1.2, h: 1.1 },
  { at: [-13.4, 0, -1.2], r: 0.9, h: 0.9 },
]

/* ---- Systems ---------------------------------------------------------- */

export type Run = { points: Vec3[]; r: number };

const Y_CEIL = BASE + MAIN_H - 0.12;
const Y_ATTIC = EAVE_Y + 0.3;
const Y_WING = BASE + WING_H - 0.14;

export const PLUMBING: { color: string; runs: Run[] }[] = [
  {
    color: "#2F7FD0", // cold
    runs: [
      { r: 0.045, points: [[-0.2, -0.7, -8], [-0.2, -0.7, -3.25], [-0.2, 0.7, -3.25], [2.2, 0.7, -3.25], [2.2, 1.15, -3.25]] },
      { r: 0.04, points: [[-0.2, 0.7, -3.25], [-0.9, 0.7, -3.25], [-0.9, 0.7, -1.95]] },
      { r: 0.035, points: [[0.55, 0.7, -3.25], [0.55, 0.45, -3.25]] },
    ],
  },
  {
    color: "#E0533D", // hot
    runs: [
      { r: 0.04, points: [[-0.9, 1.75, -1.7], [-0.9, Y_CEIL, -1.7], [2.0, Y_CEIL, -1.7], [2.0, Y_CEIL, -3.15], [2.0, 1.15, -3.15]] },
      { r: 0.035, points: [[-0.9, Y_CEIL, -1.7], [-0.9, Y_CEIL, -3.15], [-0.7, Y_CEIL, -3.15], [-0.7, 1.05, -3.15]] },
      { r: 0.035, points: [[0.2, Y_CEIL, -1.7], [0.2, 2.2, -1.7]] },
    ],
  },
  {
    color: "#56646B", // waste and vent
    runs: [
      { r: 0.075, points: [[0.15, -0.9, -8], [0.15, -0.9, -3.15], [0.15, RIDGE_Y - 1.6, -3.15]] },
      { r: 0.05, points: [[2.0, 0.75, -3.05], [1.2, 0.62, -3.05], [0.15, 0.5, -3.05]] },
      { r: 0.05, points: [[0.45, 0.4, -1.85], [0.3, 0.36, -1.85], [0.3, 0.3, -3.05], [0.15, 0.28, -3.05]] },
    ],
  },
];

export const FIXTURES: { at: Vec3; size: Vec3; round?: boolean }[] = [
  { at: [0.55, BASE, -3.05], size: [0.4, 0.42, 0.62] }, // toilet
  { at: [-0.7, BASE, -3.2], size: [0.55, 0.85, 0.42] }, // basin
  { at: [0.4, BASE, -1.85], size: [0.9, 0.08, 0.9] }, // shower tray
  { at: [1.95, BASE, -3.05], size: [1.7, 0.9, 0.6] }, // kitchen run
  { at: [-0.9, BASE, -1.7], size: [0.5, 1.45, 0.5], round: true }, // water heater
];

const PANEL: Vec3 = [2.84, 1.6, -2.6];

export const ELECTRICAL: Run[] = [
  { r: 0.028, points: [PANEL, [2.84, Y_CEIL, -2.6], [2.84, Y_CEIL, -0.6], [-3.1, Y_CEIL, -0.6], [-3.1, Y_CEIL, -1.75]] },
  { r: 0.028, points: [[-3.1, Y_CEIL, -0.6], [-3.1, Y_CEIL, 1.75]] },
  { r: 0.028, points: [[-0.1, Y_CEIL, -0.6], [-0.1, Y_CEIL, -2.4]] },
  { r: 0.028, points: [[0.9, Y_CEIL, -0.6], [0.9, Y_CEIL, 1.2]] },
  { r: 0.028, points: [[2.84, Y_CEIL, -0.6], [3.5, Y_CEIL, -0.6], [3.5, Y_WING, -0.6], [5.5, Y_WING, -0.6], [5.5, Y_WING, 0.8]] },
  { r: 0.022, points: [[-3.1, Y_CEIL, -0.6], [-4.8, Y_CEIL, -0.6], [-4.8, 0.7, -0.6]] },
  { r: 0.022, points: [[5.5, Y_WING, -0.6], [7.8, Y_WING, -0.6], [7.8, 0.7, -0.6]] },
  { r: 0.022, points: [[0.9, Y_CEIL, 1.2], [0.9, Y_CEIL, 3.3], [1.6, Y_CEIL, 3.3], [1.6, 1.1, 3.3]] },
];

export const PANEL_AT = PANEL;
export const LIGHTS: Vec3[] = [
  [-3.1, Y_CEIL - 0.06, -1.75],
  [-3.1, Y_CEIL - 0.06, 1.75],
  [-0.1, Y_CEIL - 0.06, -2.4],
  [0.9, Y_CEIL - 0.06, 1.2],
  [5.5, Y_WING - 0.06, 0.8],
];

export const HVAC: Run[] = [
  { r: 0.15, points: [[1.8, 0.75, -4.35], [1.8, 0.75, -3.1], [1.8, Y_ATTIC, -3.1], [1.8, Y_ATTIC, 0.9], [-4.2, Y_ATTIC, 0.9]] },
  { r: 0.13, points: [[1.8, Y_ATTIC, 0.9], [3.2, Y_ATTIC, 0.9], [3.2, Y_WING - 0.05, 0.9], [7.0, Y_WING - 0.05, 0.9]] },
  { r: 0.1, points: [[-3.1, Y_ATTIC, 0.9], [-3.1, Y_ATTIC, -1.3], [-3.1, EAVE_Y + 0.02, -1.3]] },
  { r: 0.1, points: [[-3.1, Y_ATTIC, 0.9], [-3.1, Y_ATTIC, 2.2], [-3.1, EAVE_Y + 0.02, 2.2]] },
  { r: 0.1, points: [[0.3, Y_ATTIC, 0.9], [0.3, Y_ATTIC, 2.0], [0.3, EAVE_Y + 0.02, 2.0]] },
];

export const REGISTERS: Vec3[] = [
  [-3.1, EAVE_Y - 0.02, -1.3],
  [-3.1, EAVE_Y - 0.02, 2.2],
  [0.3, EAVE_Y - 0.02, 2.0],
  [4.6, Y_WING - 0.2, 0.9],
  [6.6, Y_WING - 0.2, 0.9],
];

export const OUTDOOR_UNIT: Vec3 = [1.8, 0, -4.75];
