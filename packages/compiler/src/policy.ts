/**
 * The numbers the compiler needs that the document does not hold yet (assemblies are not in the model: a wall type has one thickness, a floor has no type).
 * One file, one number each, tenths of a millimetre. A compile records the policy it ran under, so a reader can tell a change of policy from a change of house.
 * When the model grows floor and roof assemblies these move there and are read, not chosen here.
 */
export interface Policy {
  /** The thickness of every floor slab, under the finished floor. (Today's studio says 80 mm, the walkthrough 200 to 250, the drawings 200.) */
  slab: number;
  /** The least clear height under a floor above a stair: the stairwell opens where the flight is higher than the floor above less this. */
  stairHeadroom: number;
  /** The tallest riser a stair is planned with. */
  maxRiser: number;
  /** The going the planner aims for, and the least it will squeeze to. */
  comfortGoing: number;
  minGoing: number;
  /** The width of a flight when the room is wide, and the width the stair keeps clear of the walls round it. */
  flightWidth: number;
  stairInset: number;
  /** The gap between the two flights of a turn. */
  turnGap: number;
  /** A corner whose point would lie further than this many half-thicknesses from the corner is cut off square. */
  mitreLimit: number;
}

export const DEFAULT_POLICY: Policy = {
  slab: 2000,
  stairHeadroom: 21000,
  maxRiser: 1900,
  comfortGoing: 2800,
  minGoing: 2550,
  flightWidth: 10000,
  stairInset: 500,
  turnGap: 1000,
  mitreLimit: 4,
};
