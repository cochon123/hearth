/**
 * The numeric policy. One file owns every tolerance the model uses, and keeps apart the
 * three things the prototype mixed under names like EPS, SLACK, SNAP and GAP:
 *
 *  1. IDENTITY  - "these two things are the same thing". The model applies these itself,
 *                 inside a transaction, and says so in the result (an `effect`).
 *  2. VALIDITY  - "this is too small to exist". A transaction that makes one is rejected.
 *  3. DRAWING   - slack for whoever draws (a pointer, a script, the AI) before it hands the
 *                 model exact numbers. The model never applies these; they are exported so the
 *                 editor and the AI tools read the same ones.
 *
 * Engineering clearances (stair headroom, bearing lengths, pipe falls) are NOT here. They are
 * requirements and live in `packages/rules` as records with a source. The model stores facts.
 *
 * Stored unit: one TENTH of a millimetre, an integer. Predicates that decide topology (which
 * side of a line, do two segments cross, is a point inside a face) are computed on integers
 * and are exact. Tests against a tolerance may use floating point; they only decide
 * "close enough", never an order.
 */

/** Stored lengths are integer tenths of a millimetre. */
export const TENTHS_PER_MM = 10;

/**
 * Coordinates lie within +-MAX_COORD of the document origin (200 m). With this range, the cross
 * product of two difference vectors is at most 2 * (4e6)^2 = 3.2e13 and any sum of a few hundred
 * of them stays below 2^53 = 9e15, so every orientation test and every area is exact in a double.
 * The origin is the south-west corner of the lowest storey's footprint; the lot position is not
 * part of this document (it is a transform, held by the site).
 */
export const MAX_COORD = 2_000_000;

/** 1. Identity (tenths of a millimetre). */
export const IDENTITY = {
  /** Two corner points closer than this are one corner. A point given this close to a corner snaps to it. */
  samePoint: 5,
  /** A point this close to a wall's centreline, between its ends, splits that wall (a T-junction). */
  onWall: 5,
  /**
   * After a wall is removed, a corner with two walls left is dissolved (the two walls become one)
   * when the middle corner is no further than this from the line through the far ends.
   * It is as large as `onWall` so that a split made by `onWall` can be undone by the same slack.
   */
  collinearHeal: 5,
} as const;

/** 2. Validity (tenths of a millimetre unless named). */
export const VALIDITY = {
  /** The shortest wall. Shorter is a mistake, not a wall. */
  minWallLength: 1000,
  /** The narrowest opening. */
  minOpeningWidth: 3000,
  /** The deepest a header is, and the longest it bears on the wall at a side (two metres): beyond it is a mistake in a number, not a header. */
  maxLintelDimension: 20000,
  /**
   * A free wall end, or a corner, nearer than this to another corner or wall it is not joined to is a near miss: it looks
   * closed on screen and encloses nothing. Between `identity.samePoint` (it IS that corner) and this, it is refused.
   */
  nearMiss: 30,
  /** The thinnest wall assembly. */
  minWallThickness: 100,
  /** A face smaller than this is a sliver and cannot hold a space (`space.sliver`): 100 mm by 100 mm. Square tenths of a millimetre. */
  minFaceArea: 1_000 * 1_000,
  /** The storey must be at least this tall (floor datum to top datum). */
  minStoreyHeight: 20_000,
  /** A wall may be at most this many times as tall as its storey (a gable end). */
  maxWallHeightRatio: 2,
  /** The roof pitch limits, in permille of rise over run (1000 = 45 degrees). */
  maxPitchPermille: 3_000,
  /** The smallest and largest section of a post or beam, one side. */
  minMemberSize: 250,
  maxMemberSize: 30_000,
  /** The shortest beam. */
  minBeamLength: 1000,
  /**
   * A beam bears on a wall, post or beam when its end lies within this of the support's face (the support's own half width, and this slack). It is slack for the author who
   * dropped an end beside the wall it meant, not for engineering: how much of the support the beam really rests on is the ledger's.
   */
  bearingSlack: 1000,
  /** A post may stand this far outside the box round its storey's corners (a porch post stands beyond the walls); further is a slip. 6 m. */
  postMargin: 60_000,
} as const;

/** 3. Drawing slack (tenths of a millimetre). The model never applies these. */
export const DRAWING = {
  /** How near a pointer must be to a corner or wall to mean it. */
  snapPointer: 1_000,
  /** The grid a person's pointer snaps to, and a script rounds to. */
  grid: 500,
} as const;

/**
 * Rounding. Every number that is not already on the integer grid reaches it the same way:
 * to the nearest, halves away from zero. Intersections are computed exactly (BigInt rationals)
 * and rounded once, at the end.
 */
export const ROUNDING = "nearest-half-away-from-zero" as const;

/** The version of the pinned geometry libraries. None are used by the model; display solids are the compiler's. */
export const PINNED_LIBRARIES = {} as const;
