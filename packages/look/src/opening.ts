/**
 * What a window or a door is dressed in, in millimetres and colours: the frame round the glass,
 * the glazing bars, the casing round the opening, the sill, the frame of a door. One set of
 * numbers for every renderer, so the walkthrough, the 3D view and the building's own scene draw
 * the same windows and doors.
 */
export const OPENING = {
  /** The width of the frame round a window's glass. */
  windowFrameMm: 70,
  /** The width of a glazing bar, one for about every `barEveryMm` of width, and a transom across a window taller than `transomAboveMm`. */
  barMm: 34,
  barEveryMm: 700,
  transomAboveMm: 1000,
  /** The casing round a window: the head's height, the width of each side, how much wider than the opening the head is, and how far it stands out of each face of the wall. */
  casingHeadMm: 90,
  casingSideMm: 80,
  casingHeadExtraMm: 150,
  casingProudMm: 15,
  /** The sill: its thickness, how much wider than the opening it is, how far it stands out of each face, and how far its top is under the window. */
  sillMm: 50,
  sillExtraMm: 160,
  sillProudMm: 50,
  sillBelowMm: 5,
  /** The frame of a door: head and jambs. */
  doorFrameMm: 70,
  /**
   * The leaf of a door: its thickness, how far it stands open (radians: about 70 degrees), how much shorter than the opening it is (a share of the frame) and, of the opening's width, how
   * much of it a single leaf, each of a double door's two and a sliding leaf take (less a share of the frame for a single one), and how far a sliding leaf is slid. A sliding leaf is glazed
   * in a frame `sliderStileMm` wide.
   */
  leafThickMm: 42,
  leafOpenRad: 1.22,
  leafShortOfFrame: 0.6,
  singleShortOfFrame: 0.35,
  doubleLeafShare: 0.46,
  slidingLeafShare: 0.92,
  slidingShift: 0.42,
  sliderStileMm: 60,
  /** The lever handle: its length along the leaf, its depth, how far it stands out of each face, how far from the free edge, and its height above the floor. */
  handleMm: 120,
  handleDepthMm: 22,
  handleProudMm: 25,
  handleFromEdgeMm: 90,
  handleHeightMm: 1000,
  color: { frame: "#d8cfc4", sill: "#cfc4b6", doorFrame: "#3f342c", leaf: "#8a6a4e", handle: "#c9ccd0" },
} as const;
