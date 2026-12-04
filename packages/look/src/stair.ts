/**
 * What a stair is fitted with, in millimetres and colours: a handrail along each side of a flight at hand height, slim and clear of the wall where the side is against one, and with
 * balusters standing on the treads where the side is open. One set of numbers for every renderer. (The rail's height is the one the engine's stair rules use, `STAIR_RAIL_HEIGHT_MM`.)
 */
export const STAIR = {
  /** Above the line of the nosings. */
  railHeightMm: 900,
  /** A handrail against a wall: its section, and how far in from the edge of the flight. */
  wallRailMm: 45,
  wallRailInsetMm: 90,
  /** A handrail on an open side: its section, and how far in from the edge. */
  guardRailMm: 70,
  guardRailInsetMm: 40,
  /** The balusters under it: their section, and about how far apart. */
  balusterMm: 24,
  balusterEveryMm: 120,
  /** How far outside the edge of a flight a wall must stand for the side to count as against it. */
  wallReachMm: 150,
  color: { rail: "#433225", baluster: "#2e2a28" },
} as const;
