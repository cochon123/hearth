/**
 * The concrete band at the foot of a house: a hand's breadth of foundation showing below the
 * floor, standing a finger proud of the wall. One set of numbers for every renderer, so the
 * walkthrough, the 3D view and the building's own scene all draw the same plinth.
 */

import type { FinishLookId } from "./finishes";

export const PLINTH = {
  /** How far it reaches down from the floor of the ground storey. */
  heightMm: 300,
  /** How far it stands out of the face of the wall. */
  proudMm: 18,
  /** What it is made of. */
  look: "concrete-raw" satisfies FinishLookId,
} as const;
