import { NBC_AE_2023 } from "./documents";
import { record } from "./types";

/**
 * National Building Code – 2023 Alberta Edition, Part 9 (houses and small buildings). Every record here was read in the NRC PDF
 * (page numbers are the printed ones, "Division B 9-nn"); the words quoted are the code's.
 */

/** Room types of a Hearth house, as rows of Table 9.5.3.1. */
export type CeilingRow = "living" | "dining" | "kitchen" | "master-bedroom" | "other-bedroom" | "bathroom" | "passage" | "habitable-other";

export interface CeilingTable {
  /** Minimum ceiling height and clear height, every row but the unfinished basement. */
  minHeightMm: number;
  /** Minimum area over which that height must be provided, m². `null` is "the area of the space". */
  areaM2: Record<CeilingRow, number | null>;
  /** Unfinished basement, including a laundry area in it. */
  unfinishedBasementMm: number;
  /** Secondary suites (Sentences 2 and 3). */
  secondarySuiteCeilingMm: number;
  secondarySuiteClearMm: number;
}

export const NBC_CEILING = record<CeilingTable>({
  id: "nbc-ae-2023/9.5.3.1",
  document: NBC_AE_2023,
  clause: "9.5.3.1.(1) and (4), Table 9.5.3.1.",
  where: "Division B, printed page 9-11 (Table 9.5.3.1. \"Room Ceiling Heights\")",
  statement: "A room in a house has a ceiling at least 2.1 m high over at least a stated area, and that area touches the way in.",
  unit: "mm",
  conditions:
    "Residential occupancy. Minimum area over which 2.1 m must be provided, measured at floor level: living 10.0 m² or the whole space if smaller; dining 5.2 m²; kitchen 3.2 m²; master bedroom or bedroom space 4.9 m²; other bedroom or sleeping space 3.5 m²; bathroom, water-closet room or laundry above grade 2.2 m²; passage, hall or main entrance vestibule the whole area; other habitable rooms 2.2 m². Unfinished basement 2.0 m, clear under beams and where people would pass. Secondary suites 1.95 m (1.85 m clear under beams and ducting).",
  value: {
    minHeightMm: 2100,
    areaM2: { living: 10.0, dining: 5.2, kitchen: 3.2, "master-bedroom": 4.9, "other-bedroom": 3.5, bathroom: 2.2, passage: null, "habitable-other": 2.2 },
    unfinishedBasementMm: 2000,
    secondarySuiteCeilingMm: 1950,
    secondarySuiteClearMm: 1850,
  },
  status: "verified",
  evidence:
    "Read in the NRC PDF. 9.5.3.1.(1): \"…the ceiling heights and clear heights in rooms or spaces in residential occupancies shall conform to Table 9.5.3.1.\"; (4): \"Areas in rooms or spaces over which ceiling height and clear height are not less than the minimum specified in Table 9.5.3.1. … shall be contiguous with the entry or entries to those rooms or spaces.\" Table rows: Living room or space 2.1 / Lesser of area of the space or 10.0 m2; Dining 2.1 / 5.2 m2; Kitchen 2.1 / 3.2 m2; Master bedroom or bedroom space 2.1 / 4.9 m2; Other bedroom or sleeping space 2.1 / 3.5 m2; Unfinished basement including laundry area therein 2.0 / clear height under beams and in any location that would normally be used for passage; Bathroom, water-closet room or laundry area above grade 2.1 / 2.2 m2; Passage, hall or main entrance vestibule 2.1 / Area of the space; Habitable rooms and spaces not specifically mentioned above 2.1 / 2.2 m2. Note (1): area of the space is measured at floor level.",
  replaces: ["The engine's reading of this table as 2.3 m over 75 % of the area (its source comment on `validate.ts`): the printed table has no 2.3 m figure and no 75 % share."],
  assumptions: [
    "The model has no master bedroom. The largest bedroom of the house (a room called a bedroom, or with a bed in it; the lower id on a tie) is taken as the \"master bedroom or bedroom space\" row (4.9 m²) and every other bedroom as \"other bedroom or sleeping space\" (3.5 m²). Hearth's flat ceilings meet either area whenever the height is met, so the choice changes the area quoted, not the verdict.",
    "A bathroom, powder room or laundry is taken as the \"bathroom, water-closet room or laundry area above grade\" row; a hall or lobby as \"passage\"; a study, office or other room as \"habitable rooms not specifically mentioned\".",
    "Hearth ceilings are flat, so the height at the ceiling holds over the whole floor and the area condition is met whenever the height is.",
    "A garage, closet, pantry, stair and lift shaft are not rooms of this table.",
    "Clear height under beams and ducting is not measured: a room with a beam in it keeps a provisional result.",
  ],
});

export const NBC_SMOKE_ALARM_ROOM = record<{ perSleepingRoom: number }>({
  id: "nbc-ae-2023/9.10.19.3.(1)(b)(i)",
  document: NBC_AE_2023,
  clause: "9.10.19.3.(1)(b)(i)",
  where: "Division B, printed page 9-79",
  statement: "On a storey of a dwelling unit that has sleeping rooms, a smoke alarm in each sleeping room.",
  unit: "count",
  conditions: "Within a dwelling unit, on a storey containing sleeping rooms.",
  value: { perSleepingRoom: 1 },
  status: "verified",
  evidence:
    "Read in the NRC PDF. 9.10.19.3.(1): \"Within dwelling units, sufficient smoke alarms shall be installed so that a) there is at least one smoke alarm installed on each storey, including basements, and b) on any storey of a dwelling unit containing sleeping rooms, a smoke alarm is installed i) in each sleeping room, and ii) in a location between the sleeping rooms and the remainder of the storey, and if the sleeping rooms are served by a hallway, the smoke alarm shall be located in the hallway.\"",
  replaces: ["The engine's bedroom smoke-alarm check, which cites no clause."],
  assumptions: ["Only the alarm in each sleeping room is proved on this record. The alarm for the storey, and the one between the bedrooms and the rest of the storey, are the storey record's."],
});

export const NBC_SMOKE_ALARM_STOREY = record<{ perStorey: number }>({
  id: "nbc-ae-2023/9.10.19.3.(1)(a),(b)(ii)",
  document: NBC_AE_2023,
  clause: "9.10.19.3.(1)(a) and (b)(ii)",
  where: "Division B, printed page 9-79",
  statement: "At least one smoke alarm on each storey including basements, and on a storey with sleeping rooms one between the sleeping rooms and the rest of the storey (in the hallway that serves them).",
  unit: "count",
  conditions: "Within a dwelling unit.",
  value: { perStorey: 1 },
  status: "verified",
  evidence: "Read in the NRC PDF; the same Sentence as `nbc-ae-2023/9.10.19.3.(1)(b)(i)`, items a) and b)ii).",
  replaces: ["The engine's smoke-alarm check, which asks only for an alarm in each bedroom."],
  assumptions: [
    "At least one alarm on the storey is measured. Whether one stands in the hallway between the bedrooms and the rest of the storey is not: the model does not say which room is the hallway that serves the bedrooms, so that part is left as a question on every storey with sleeping rooms.",
  ],
});

export interface StairStep {
  maxMm: number;
  minMm: number;
}

export const NBC_STAIR_RISE = record<StairStep>({
  id: "nbc-ae-2023/9.8.4.1",
  document: NBC_AE_2023,
  clause: "9.8.4.1.(1), Table 9.8.4.1.",
  where: "Division B, printed page 9-23",
  statement: "Each step of a stair inside a house rises at most 200 mm and at least 125 mm.",
  unit: "mm",
  conditions: "Private stairs: interior and exterior stairs serving a single dwelling unit, a house with a secondary suite, or their garages. Public stairs: 180 / 125 mm.",
  value: { maxMm: 200, minMm: 125 },
  status: "verified",
  evidence: "Read in the NRC PDF. Table 9.8.4.1. \"Rise for Rectangular Treads, Tapered Treads and Winders\": Private (1) Max. 200, Min. 125; Public (2) Max. 180, Min. 125 (rise in mm, measured nosing to nosing).",
  replaces: ["The engine's 190 mm riser limit (`STAIR_MAX_RISER_MM`), a rule of thumb with no clause."],
  assumptions: ["A stair in a Hearth house is private."],
});

export const NBC_STAIR_RUN = record<StairStep>({
  id: "nbc-ae-2023/9.8.4.2",
  document: NBC_AE_2023,
  clause: "9.8.4.2.(1), Table 9.8.4.2.",
  where: "Division B, printed page 9-23",
  statement: "Each tread of a stair inside a house runs at least 255 mm and at most 355 mm.",
  unit: "mm",
  conditions: "Private stairs, rectangular treads. Public stairs: at least 280 mm, no maximum.",
  value: { maxMm: 355, minMm: 255 },
  status: "verified",
  evidence: "Read in the NRC PDF. Table 9.8.4.2. \"Run for Rectangular Treads\": Private (1) Max. 355, Min. 255; Public (2) No limit, Min. 280 (run in mm).",
  replaces: ["The engine's 250 mm going limit (`STAIR_MIN_GOING_MM`), a rule of thumb with no clause."],
  assumptions: ["A stair in a Hearth house is private, with rectangular treads."],
});

export const NBC_EGRESS_WINDOW = record<{ minAreaMm2: number; minDimensionMm: number; wellClearanceMm: number }>({
  id: "nbc-ae-2023/9.9.10.1",
  document: NBC_AE_2023,
  clause: "9.9.10.1.(1) to (3)",
  where: "Division B, printed page 9-43",
  statement: "Each bedroom has an outside window or exterior door that opens from inside without keys or tools, with an unobstructed opening of at least 0.35 m² and no dimension under 380 mm.",
  unit: "mm2",
  conditions: "Except where the suite is sprinklered. A window opening into a window well has 760 mm clear in front of it.",
  value: { minAreaMm2: 350000, minDimensionMm: 380, wellClearanceMm: 760 },
  status: "verified",
  evidence: "Read in the NRC PDF. 9.9.10.1.(1): \"Except where the suite is sprinklered, each bedroom or combination bedroom shall have at least one outside window or exterior door openable from the inside without the use of keys, tools or special knowledge and without the removal of sashes or hardware.\" (2): \"The window referred to in Sentence (1) shall a) provide an unobstructed opening of not less than 0.35 m2 in area with no dimension less than 380 mm, and b) maintain the required opening during an emergency without the need for additional support.\" (3): \"…a clearance of not less than 760 mm shall be provided in front of the window.\"",
  replaces: ["The engine's rescue-opening test (`validate.ts`: width 500, height 600, area, sill height 1 150 mm), which cites no clause. The Code states no sill height."],
  assumptions: [
    "The unobstructed opening of a window is not its glass size: it depends on how the sash opens, which the model does not say. A unit already smaller than 0.35 m², or with a side under 380 mm, cannot provide the opening, so it fails. A unit large enough is a question, not a proof.",
    "Sentence (1) allows an exterior door instead of a window. The model does not say whether that door opens from inside without a key, so a bedroom that relies on the door is a question.",
    "The article sets no sill height. Note A-9.9.10.1.(1), \"Window Height\" (printed page 9-538) recommends a sill no higher than 1.5 m; that is a recommendation, and the sill is reported, not judged.",
    "A window well is not a thing the model draws. Sentence (3) applies only where a window opens into a well. A bedroom on a storey below the one with the entry door cannot say whether its window opens into a well, so the 760 mm clearance stays a question. A bedroom on or above that storey has no well in the model, and the clearance is not applied. The entry is the storey with a front door a person uses. A garage door or a walk-out does not take that place by being wider. When more than one storey has such a door, which storey is the entry is a question. The lowest storey is not the entry merely for being first.",
    "The model does not say the suite is sprinklered, so the exception in Sentence (1) is not taken.",
  ],
});

export const NBC_STAIR_WIDTH = record<{ withinDwellingMm: number; publicOrExitStairMm: number }>({
  id: "nbc-ae-2023/9.8.2.1",
  document: NBC_AE_2023,
  clause: "9.8.2.1.(2) and (4)",
  where: "Division B, printed page 9-21",
  statement: "At least one stair between each floor level of a dwelling unit is at least 860 mm wide.",
  unit: "mm",
  conditions:
    "Within a dwelling unit: at least ONE stair between each pair of floor levels (and exterior stairs serving a single dwelling unit, except required exits) has a width of at least 860 mm; a second stair between the same floors is not held to it. Exit stairs serving a single dwelling unit: 860 mm. Public stairs and required exit stairs in residential buildings: 900 mm.",
  value: { withinDwellingMm: 860, publicOrExitStairMm: 900 },
  status: "verified",
  evidence:
    "Read in the NRC PDF. 9.8.2.1.(2): \"Exit stairs serving a single dwelling unit or a house with a secondary suite including their common spaces shall have a width of not less than 860 mm.\" (4): \"Except as provided in Article 9.8.4.7., at least one stair between each floor level within a dwelling unit, and exterior stairs serving a single dwelling unit except required exit stairs, shall have a width of not less than 860 mm.\" (1): public stairs and required exit stairs serving buildings of residential occupancy: not less than 900 mm.",
  replaces: ["The engine's own 860 mm (`STAIR_MIN_WIDTH_MM`), which was applied to every flight."],
  assumptions: [
    "The width measured is the planner's flight width, the narrower of the two flights of a turn.",
    "Two stair rooms that serve the same pair of floors (the lower and the upper room of one stacked stair, or a second stair) are one connection: it passes when the widest of them reaches 860 mm.",
  ],
});

export const NBC_STAIR_HEADROOM = record<{ withinDwellingMm: number; otherStairsMm: number }>({
  id: "nbc-ae-2023/9.8.2.2",
  document: NBC_AE_2023,
  clause: "9.8.2.2.(2) and (3)",
  where: "Division B, printed page 9-22",
  statement: "The clear height over a stair serving a single dwelling unit is at least 1 950 mm (2 050 mm in other stairs), measured over the clear width from the line along the nosings.",
  unit: "mm",
  conditions: "Stairs serving a single dwelling unit or a house with a secondary suite, including their common spaces: 1 950 mm; under beams and ducting in secondary suites 1 850 mm.",
  value: { withinDwellingMm: 1950, otherStairsMm: 2050 },
  status: "verified",
  evidence: "Read in the NRC PDF. 9.8.2.2.(1): \"The clear height over stairs shall be measured vertically, over the clear width of the stair, from a straight line tangent to the tread and landing nosings to the lowest point above.\" (2): \"Except as provided in Sentences (3) and (4) and Article 9.8.4.7., the clear height over stairs shall not be less than 2 050 mm.\" (3): \"Except as provided in Article 9.8.4.7., the clear height over stairs serving a single dwelling unit or a house with a secondary suite including their common spaces shall not be less than 1 950 mm.\" (4): \"The clear height over stairs that are located under beams and ducting in secondary suites shall not be less than 1 850 mm.\"",
  replaces: ["The engine's 2 300 mm stair headroom (`STAIR_HEADROOM_MM`), which cites no clause."],
  assumptions: [
    "A stair in a Hearth house serves a single dwelling, so the 1 950 mm of Sentence (3) applies, not the 2 050 mm of Sentence (2). Sentence (4)'s 1 850 mm is only for a secondary suite, which the model does not mark.",
    "The flight measured is the one the opening in the floor above is cut from: the lower stair room, planned the same way as that opening. It is reported once, on the room the flight leaves. The room it arrives in is the same flight, not a second one. A hall only typed as a stair is that flight when it sits over the lower room, and no flight when it does not.",
    "The clear height is the least vertical distance from the nosing line to the lowest point above, over the clear width of the stair: 100 mm inside each side of the flight, so a duct buried in the wall is not the clear width. A point past the opening is solid floor and is not part of the height. Where the well is open, the underside is the ceiling of the storey above. A beam or a duct counts when it is above the line or the line cuts through it; one whose top is within a riser of the line does not. An outside wall shorter than the storey, beside the room, may be a parapet rather than that ceiling: it is a question, and a beam or duct that is lower still is not. Sentence (4) names beams and ducting. The engine's 2 300 mm figure is not used.",
  ],
});

export const NBC_NATURAL_VENTILATION = record<{ bathroomM2: number; finishedRoomM2: number }>({
  id: "nbc-ae-2023/9.32.2.2",
  document: NBC_AE_2023,
  clause: "9.32.2.2.(1), Table 9.32.2.2.",
  where: "Division B, printed page 9-212; Table 9.32.2.2. forming part of Sentence 9.32.2.2.(1)",
  statement: "Where a dwelling is ventilated naturally, each bathroom or water-closet room has at least 0.09 m² of unobstructed openable area to the outdoors, and each dining room, living room, bedroom, kitchen and other finished room has at least 0.28 m².",
  unit: "m2",
  conditions: "Within a dwelling unit, and only where the non-heating-season ventilation is the natural kind in Article 9.32.2.2. Article 9.32.2.1 allows a mechanical system under Article 9.32.2.3 instead. The 4% and 2% rows are for buildings other than a dwelling unit.",
  value: { bathroomM2: 0.09, finishedRoomM2: 0.28 },
  status: "verified",
  evidence:
    "Read in the NRC PDF. 9.32.2.2.(1), printed page 9-211: \"The unobstructed openable ventilation area to the outdoors for rooms and spaces in residential buildings ventilated by natural means shall conform to Table 9.32.2.2.\" Table 9.32.2.2., printed page 9-212, within a dwelling unit: bathrooms or water-closet rooms, 0.09 m2; dining rooms, living rooms, bedrooms, kitchens, combined rooms, dens, recreation rooms and all other finished rooms, 0.28 m2 per room or combination of rooms.",
  replaces: ["There is no glass-to-floor percentage for a room in a dwelling in this edition. The engine's 8% of floor area is not this table."],
  assumptions: [
    "A room drawn on its own is one room, not a combination of rooms, so each finished room is held to 0.28 m² or 0.09 m² on its own. A hall or a lobby is part of a combination of rooms: the table gives 0.28 m² for the combination, not for the hall alone. It is not left out because the corridor row belongs to buildings other than a dwelling. The model does not say which rooms combine, so a hall or lobby is a question.",
    "The openable area depends on how the sash opens, which the model does not say. The glass size is an upper bound. A unit already smaller than the table, in a house with no mechanical ventilation equipment, cannot meet the table. A unit large enough, or a house that has fans or a ventilator, is a question: Article 9.32.2.1 allows the mechanical path, and that path is not measured here.",
    "Unfinished basement space (0.2% of the floor area) is not applied: the model does not say a room is unfinished.",
  ],
});

export const NBC_BATH_EXHAUST = record<{ minLs: number }>({
  id: "nbc-ae-2023/9.32.3.7",
  document: NBC_AE_2023,
  clause: "9.32.3.7.(4)",
  where: "Division B, printed page 9-218",
  statement: "A bathroom or water-closet room whose principal ventilation fan does not take its exhaust from that room has a supplemental exhaust fan of at least 25 L/s.",
  unit: "lps",
  conditions: "Sentence (4) applies where an exhaust air intake for the principal ventilation fan is not in that bathroom or water-closet room. The kitchen fan in Sentences (1) to (3) is a different requirement (50 L/s) and is not this record.",
  value: { minLs: 25 },
  status: "verified",
  evidence:
    "Read in the NRC PDF. 9.32.3.7.(4): \"Where an exhaust air intake for the principal ventilation fan is not located in a bathroom or water-closet room, a supplemental exhaust fan with a rated capacity not less than 25 L/s shall be installed in that bathroom or water-closet room.\"",
  replaces: ["The engine's bathroom exhaust check, which asks only that a fan exist and cites no capacity."],
  assumptions: [
    "The model does not say which fan is the principal ventilation fan. A fan installed in the room, of at least 25 L/s, meets Sentence (4) either way: if the principal intake is already in the room the supplemental fan is not required, and if it is not, this fan supplies the 25 L/s. Installed in that bathroom means the fan faces that room. When the fan records which side of its wall it is on, that side decides and the other room does not get it. When no side is recorded, it counts for the one bathroom whose outline it lies within half that room's own wall thickness of. A fan in the wall between two bathrooms, with no side recorded and within half a wall of both, exhausts only one of them: both rooms stay a question (which bathroom this fan exhausts) and neither is proven. A fan in another room does not count.",
    "A fan that is present but slower than 25 L/s, or no fan at all, stays a question, because the principal intake might be in the room.",
    "The fan's capacity is stored in cubic feet per minute. 25 L/s is the clause. One cubic foot is 28.316846592 litres, so the comparison is capacity × 28.316846592 ÷ 60.",
  ],
});

export const NBC_CO_ALARM = record<{ withinBedroom: true; outsideBedroomM: number }>({
  id: "nbc-ae-2023/9.32.3.9",
  document: NBC_AE_2023,
  clause: "9.32.3.9.(1), (4) and (6)",
  where: "Division B, printed pages 9-219 and 9-220",
  statement: "Where the building has a fuel-burning appliance or a storage garage, a carbon monoxide alarm is installed inside each bedroom, or outside each bedroom within 5 m of its door.",
  unit: "count",
  conditions: "Sentence (1): the article applies only to a building with a residential occupancy that also contains a fuel-burning appliance or a storage garage. Sentence (4): a fuel-burning appliance in the suite. Sentence (6): a suite that shares a wall or floor with a storage garage, or is adjacent to an attic or crawl space the garage is also adjacent to.",
  value: { withinBedroom: true, outsideBedroomM: 5 },
  status: "verified",
  evidence:
    "Read in the NRC PDF. 9.32.3.9.(1), printed page 9-219: \"This Article applies to every building that contains a residential occupancy and that also contains a) a fuel-burning appliance, or b) a storage garage.\" (4): \"Where a fuel-burning appliance is installed in a suite of residential occupancy, a CO alarm shall be installed a) inside each bedroom, or b) outside each bedroom, within 5 m of each bedroom door, measured following corridors and doorways.\" (6), printed page 9-220: the same placement for each suite that shares a wall or floor/ceiling assembly with a storage garage, or is adjacent to an attic or crawl space to which the storage garage is also adjacent.",
  replaces: ["The engine's rule of one carbon monoxide alarm somewhere on each floor, which cites no clause."],
  assumptions: [
    "The model does not say whether an appliance burns fuel. A storage garage is a room marked as a garage. With no garage and no known fuel-burning appliance, a floor that is missing an alarm in a bedroom is a question, not a failure.",
    "An alarm inside every bedroom on the floor meets Sentences (4) and (6) without measuring the corridor path. A floor with no bedroom is not asked for an alarm by those sentences.",
    "The path of 5 m is measured following corridors and doorways. The model has no such length, so an alarm that is not inside the bedroom does not prove the sentence.",
  ],
});

// ---- Energy efficiency (Section 9.36., prescriptive path) -----------------------------------------------------------------------

export type EnergyZone = "4" | "5" | "6" | "7A" | "7B" | "8";

export interface OpaqueRsiTable {
  /** Heating-degree-day categories (Celsius degree-days): lower bound inclusive, upper bound exclusive. */
  zones: Record<EnergyZone, [number, number]>;
  /** Minimum effective thermal resistance, (m²·K)/W, by assembly and zone. */
  withoutHeatRecovery: Record<"ceilingBelowAttic" | "cathedralOrFlatRoof" | "wall" | "floorOverUnheated", Record<EnergyZone, number>>;
  withHeatRecovery: Record<"ceilingBelowAttic" | "cathedralOrFlatRoof" | "wall" | "floorOverUnheated", Record<EnergyZone, number>>;
}

const Z = (a: number, b: number, c: number, d: number, e: number, f: number): Record<EnergyZone, number> => ({ "4": a, "5": b, "6": c, "7A": d, "7B": e, "8": f });

export const NBC_ENERGY_OPAQUE = record<OpaqueRsiTable>({
  id: "nbc-ae-2023/9.36.2.6",
  document: NBC_AE_2023,
  clause: "9.36.2.6.(1), Tables 9.36.2.6.-A and 9.36.2.6.-B",
  where: "Division B, printed page 9-243",
  statement: "Above-ground walls, ceilings, roofs and floors over unheated spaces have at least a stated effective thermal resistance for the heating-degree-day zone of the house (walls 3.08 in zone 7A without a heat-recovery ventilator, 2.97 with one).",
  unit: null,
  conditions: "Which row applies depends on the heating degree-days of the building location (Table C-2) and on whether the ventilation system has heat recovery. The zone bands are those printed with the tables.",
  value: {
    zones: { "4": [0, 3000], "5": [3000, 4000], "6": [4000, 5000], "7A": [5000, 6000], "7B": [6000, 7000], "8": [7000, Infinity] },
    withoutHeatRecovery: {
      ceilingBelowAttic: Z(6.91, 8.67, 8.67, 10.43, 10.43, 10.43),
      cathedralOrFlatRoof: Z(4.67, 4.67, 4.67, 5.02, 5.02, 5.02),
      wall: Z(2.78, 3.08, 3.08, 3.08, 3.85, 3.85),
      floorOverUnheated: Z(4.67, 4.67, 4.67, 5.02, 5.02, 5.02),
    },
    withHeatRecovery: {
      ceilingBelowAttic: Z(6.91, 6.91, 8.67, 8.67, 10.43, 10.43),
      cathedralOrFlatRoof: Z(4.67, 4.67, 4.67, 5.02, 5.02, 5.02),
      wall: Z(2.78, 2.97, 2.97, 2.97, 3.08, 3.08),
      floorOverUnheated: Z(4.67, 4.67, 4.67, 5.02, 5.02, 5.02),
    },
  },
  status: "verified",
  evidence: "Read in the NRC PDF. 9.36.2.6.(1): \"…the effective thermal resistance of above-ground opaque building assemblies or portions thereof shall be not less than that shown for the applicable heating-degree day category in a) Table 9.36.2.6.-A, where the ventilation system does not include heat-recovery equipment, or b) Table 9.36.2.6.-B, where the ventilation system includes heat-recovery equipment conforming to Article 9.36.3.9.\" Table 9.36.2.6.-A (RSI, (m2×K)/W; zones 4 / 5 / 6 / 7A / 7B / 8): ceilings below attics 6.91 / 8.67 / 8.67 / 10.43 / 10.43 / 10.43; cathedral ceilings and flat roofs 4.67 / 4.67 / 4.67 / 5.02 / 5.02 / 5.02; walls 2.78 / 3.08 / 3.08 / 3.08 / 3.85 / 3.85; floors over unheated spaces 4.67 / 4.67 / 4.67 / 5.02 / 5.02 / 5.02. Table 9.36.2.6.-B (with a heat-recovery ventilator): ceilings below attics 6.91 / 6.91 / 8.67 / 8.67 / 10.43 / 10.43; walls 2.78 / 2.97 / 2.97 / 2.97 / 3.08 / 3.08; roofs and floors as in -A. Zones: 4 under 3 000, 5 3 000 to 3 999, 6 4 000 to 4 999, 7A 5 000 to 5 999, 7B 6 000 to 6 999, 8 at least 7 000 degree-days. Table C-2 (Appendix C, printed page C-11): Calgary, degree-days below 18°C 5 000.",
  replaces: ["The engine's own U-value targets by climate preset (`core/envelope`), which cite no clause."],
  assumptions: [
    "Hearth's wall, roof and floor assemblies hold a U-value; its reciprocal is read as an effective thermal resistance without a correction for framing.",
    "The zone is the degree-day band of the town in Table C-2. A house with no town is a question and is not proven.",
    "A roof drawn as an attic is the ceiling-below-attic row. A flat roof, or a roof drawn as rafters, is the cathedral-or-flat row. Anything else stays a question.",
    "The floor row is for a floor over an unheated space. A floor over a crawl space is that row. A slab on the ground is not, so it stays a question.",
    "Heat recovery means an energy-recovery ventilator. Without one, Table 9.36.2.6.-A applies.",
  ],
});

export const NBC_ENERGY_FENESTRATION = record<{ maxU: Record<EnergyZone, number>; minEnergyRating: Record<EnergyZone, number> }>({
  id: "nbc-ae-2023/9.36.2.7",
  document: NBC_AE_2023,
  clause: "9.36.2.7.(1), Table 9.36.2.7.-A",
  where: "Division B, printed page 9-244",
  statement: "Windows and doors have an overall U-value no greater than 1.61 W/(m²·K) in zone 7A (or an Energy Rating of at least 25).",
  unit: "u-value",
  conditions: "Fenestration and doors, except skylights and glass block, for the heating-degree-day zone of the house.",
  value: { maxU: Z(1.84, 1.84, 1.61, 1.61, 1.44, 1.44), minEnergyRating: Z(21, 21, 25, 25, 29, 29) },
  status: "verified",
  evidence: "Read in the NRC PDF. Table 9.36.2.7.-A \"Required Thermal Characteristics of Fenestration and Doors\": Max. U-value W/(m2×K) 1.84 / 1.84 / 1.61 / 1.61 / 1.44 / 1.44 and Min. Energy Rating 21 / 21 / 25 / 25 / 29 / 29 for zones 4 / 5 / 6 / 7A / 7B / 8.",
  replaces: ["The engine's window U-value target by climate preset, which cites no clause."],
  assumptions: [
    "The zone is the degree-day band of the town in Table C-2. A house with no town is a question and is not proven.",
    "A window whose U-value is within the table meets that column. One above it may still pass by energy rating, which the model does not hold, so that window is a question.",
  ],
});

// ---- Guards (Subsection 9.8.8.) -------------------------------------------------------------------------------------------------

export interface GuardRule {
  /** A surface is guarded on each side not protected by a wall where the drop to the adjacent surface (within 1.2 m) is more than this, mm. */
  dropMm: number;
  /** A door in a residential building is protected where the floor on one side is more than this above the other side, mm. */
  doorDropMm: number;
  /** An openable window needs no protection where the bottom edge of its openable part is more than this above the floor, mm. */
  windowSillOverMm: number;
  /** An openable window needs no protection where the bottom edge of its openable part is less than this above the floor or ground on the other side, mm. */
  windowGroundUnderMm: number;
  /** A guard, or a mechanism that limits the clear opening to no more than this, mm. */
  limitedOpeningMm: number;
  /** A guard inside a dwelling is at least this high, mm. */
  dwellingGuardHeightMm: number;
  /** In a dwelling, glazing over a stair, ramp or landing that reaches less than this above the treads is guarded or non-openable and built for guard loads, mm. */
  glazingOverStairsMm: number;
}

export const NBC_GUARDS = record<GuardRule>({
  id: "nbc-ae-2023/9.8.8.1",
  document: NBC_AE_2023,
  clause: "9.8.8.1.(1), (3), (4), (5) and (7); 9.8.8.3.(2) and (4)",
  where: "Division B, printed pages 9-29 and 9-30",
  statement: "A surface with a drop of more than 600 mm beside it is guarded on each side not protected by a wall; a residential door over a drop of more than 600 mm, and an openable window that is not high or low enough to be exempt, is protected by a guard or by a mechanism that limits the opening to 100 mm; glazing over a stair that reaches below 900 mm above the treads is guarded or non-openable and built for guard loads, whatever the exemptions for windows.",
  unit: "mm",
  conditions: "Buildings of residential occupancy. Guards are not required at loading docks, floor pits in repair garages, or where access is for maintenance only. A window needs no protection where the bottom edge of its openable portion is more than 900 mm above the finished floor, or less than 1 800 mm above the floor or ground on the other side.",
  value: { dropMm: 600, doorDropMm: 600, windowSillOverMm: 900, windowGroundUnderMm: 1800, limitedOpeningMm: 100, dwellingGuardHeightMm: 900, glazingOverStairsMm: 900 },
  status: "verified",
  evidence:
    "Read in the NRC PDF. 9.8.8.1.(1), printed page 9-29: \"Except as provided in Sentence (2) and except at the leading edge at the top of a flight, every surface to which access is provided, including but not limited to flights of steps and ramps, exterior landings, porches, balconies, mezzanines, galleries and raised walkways, shall be protected by a guard on each side that is not protected by a wall for the length where the difference in elevation is more than 600 mm between the walking surface and the adjacent surface within 1.2 m.\" (3): \"Doors in buildings of residential occupancy, where the finished floor on one side of the door is more than 600 mm above the floor or other constructed surface or ground level on the other side of the door, shall be protected by a) a guard, or b) a mechanism capable of controlling the free swinging or sliding of the door so as to limit any clear unobstructed opening to not more than 100 mm.\" (4): \"Except as provided in Sentence (5), openable windows in buildings of residential occupancy shall be protected by a) a guard, or b) a mechanism that can only be released with the use of tools or special knowledge to control the free swinging or sliding operation of the openable part of the window so as to limit any clear unobstructed opening to not more than 100 mm measured either vertically or horizontally.\" (5): \"Windows need not be protected in accordance with Sentence (4), where the bottom edge of the openable portion of the window is located a) more than 900 mm above the finished floor, or b) less than 1 800 mm above the floor or ground on the other side of the window.\" (7): \"In dwelling units, glazing installed over stairs, ramps and landings that extends to less than 900 mm above the surface of the treads, ramp or landing shall be a) protected by guards, in accordance with this Subsection, or b) non-openable and designed to withstand the specified lateral loads for balcony guards as provided in Article 4.1.5.14.\" 9.8.8.3.(2), printed page 9-30: \"All guards within dwelling units or within houses with a secondary suite including their common spaces shall be not less than 900 mm high.\" (4): \"The height of guards for flights of steps shall be measured vertically from the top of the guard to a line drawn through the tread nosing served by the guard.\"",
  replaces: ["Nothing: the engine has no guard check."],
  assumptions: [
    "The model does not say whether a window opens. Every window on an outside wall is taken as openable, which can only ask for more protection, never less.",
    "The bottom edge of the openable part is not the sill: it is the sill or higher, and no higher than the top of the window. A window is exempt by (5)(a) only when its sill is already more than 900 mm up, and by (5)(b) only when even its top is less than 1 800 mm above the ground outside. Anything between is a question.",
    "The ground outside is taken at elevation zero. A sloping lot is not in the model.",
    "The model draws no guard and no opening limiter, so a window or door that needs one is a question that nothing in the house can answer yet.",
    "A stair whose two storeys differ by 600 mm or less has no drop of more than 600 mm anywhere on it, and needs no guard. A stair between storeys that differ by more is never proven protected: the walls round its room do not show that every exposed side of the flight, the landings and the stairwell edge is covered. A wall counts only if it is as high as the guard, measured above the tread nosings (9.8.8.3.(4)), has no opening in it, and leaves no stretch uncovered; and the flight is not the room, so its inside edge beside a walkway is not a wall at all. The model holds none of that, so the question stays open until a guard or a wall is drawn that does.",
    "Glazing over a stair: a window whose wall stands along a stair room's edge (within half the wall's thickness and 300 mm), at the storey that holds the room, is taken as glazing over the stair. The highest surface the stair reaches stands for the treads near the window, which can only ask for more protection. If its bottom edge is less than 900 mm above that surface, Sentence (7) applies and Sentence (5) does not: the window is a question, and a limiter that holds it open 100 mm does not answer it, because (7) asks for a guard, or glazing that does not open and is built for guard loads.",
    "A balcony, porch, deck or landing is not a thing the model draws, so no guard is asked for them. The height of a guard (9.8.8.3.) is not measured, because no guard is drawn.",
  ],
});

// ---- Bearing of beams (Article 9.23.8.1.) ---------------------------------------------------------------------------------------

export interface BeamBearingRule {
  /** The length of bearing at the end supports of a beam, mm. */
  generalMm: number;
  /** What the notes to the span tables for built-up wood beams (H, I, J) and glued-laminated beams (K) ask instead: 76, 89, 114 or 152 mm, by the number of plies, the supported length and the number of floors. */
  tableNotesMm: readonly number[];
}

export const NBC_BEAM_BEARING = record<BeamBearingRule>({
  id: "nbc-ae-2023/9.23.8.1",
  document: NBC_AE_2023,
  clause: "9.23.8.1.(1) and the notes to Span Tables 9.23.4.2.-H to 9.23.4.2.-K",
  where: "Division B, printed page 9-141 (9.23.8.1.); notes to Tables 9.23.4.2.-H, -I, -J and -K on printed pages 9-500, 9-502, 9-504 and 9-506",
  statement: "A beam has bearing at each end support not less than 89 mm long, except that the notes to the span tables for built-up wood and glued-laminated beams ask 76, 89, 114 or 152 mm, by how the beam is built and how much it supports.",
  unit: "mm",
  conditions: "Beams supporting floors (9.23.8. is \"Beams to Support Floors\"). Table 9.23.4.2.-H: floor beams supporting not more than one floor; -I: two floors; -J: three floors; -K: glued-laminated floor beams of 20f-E grade. Steel floor beams have Table 9.23.4.3., which states no bearing.",
  value: { generalMm: 89, tableNotesMm: [76, 89, 114, 152] },
  status: "verified",
  evidence:
    "Read in the NRC PDF. 9.23.8.1.(1), printed page 9-141: \"Beams shall have even and level bearing and the bearing at end supports shall be not less than 89 mm long, except as stated in the notes to Span Tables 9.23.4.2.-H to 9.23.4.2.-K.\" Notes to Table 9.23.4.2.-H, printed page 9-500: \"Spans are clear spans between supports. For total span, add two bearing lengths. 3-ply beams with supported lengths greater than 4.2 m require 114 mm bearing. All other beams require 76 mm bearing.\" Notes to Table 9.23.4.2.-I, printed page 9-502: \"3-ply beams require 114 mm bearing. 4-ply and 5-ply beams with supported lengths greater than 3 m require 114 mm bearing. All other beams require 76 mm bearing.\" Notes to Table 9.23.4.2.-J, printed page 9-504: \"3-ply beams with supported lengths greater than 4.2 m require 152 mm bearing. All other beams require 114 mm bearing.\" Notes to Table 9.23.4.2.-K, printed page 9-506: \"Provide a minimum bearing length of 89 mm. (Alternatively, the bearing length may be designed in accordance with Part 4.)\"",
  replaces: ["Nothing: the engine has no beam-bearing check."],
  assumptions: [
    "The bearing is the length of the beam's own axis, from its end, that lies inside the footprint of what it rests on: the thickness of a wall (half of it when the beam ends on the wall's centreline), or the size of a post. It is measured on the drawing, not assumed from the thickness of the wall.",
    "Contact comes first. A beam hangs from the top of its storey, so its underside is the storey's height less the beam's depth (the engine's own rule for headroom under a beam, `HEADROOM_UNDER_BEAM_MM`). A wall or post is a seat only where it reaches that height, within the 100 mm the engine allows a post (`POST_HEIGHT_TOLERANCE_MM`). One that stops short of it gives no bearing, and the end is a question.",
    "Another beam is never a seat the drawing can show: beams of one storey have the same top, so footprints that cross in plan do not show one resting on the other, nor how it is held (a seat, a hanger). An end that meets a beam is a question.",
    "Only the wall at the height of the beam's underside counts. Every door and every window whose sill is below that height cuts the wall: over it there is a header or nothing, and the drawing does not say which carries the beam, so the part of the end over an opening is not counted, and an end whose seat is cut by an opening is a question.",
    "A wall that runs along under the beam is continuous support, and is measured the same way as a wall that crosses it, at any angle.",
    "Beams are drawn in Hearth to the middle of what they rest on: the editor snaps to the centreline of a wall (`src/editor/canvas/snap-anchors.ts`), the automatic framing puts a beam end on the centreline of the wall it meets (`resolveEnd`, `packages/engine/src/systems/structure/auto.ts`), and the importer moves an end onto the support's centreline (`restBeam`, `packages/model/src/adapter/import.ts`). An end within 50 mm of the middle of its wall or post that bears under the minimum on the drawing, where the wall or post is wide enough to bear it in full, is therefore a question (how far does it bear?), not a failure. It fails only where it stops clearly short of the middle, or where even the full width of the support is under the minimum.",
    "A steel beam, and a beam of laminated veneer lumber, are held to the 89 mm of the Article: the notes belong to the tables for built-up wood and glued-laminated beams, and Table 9.23.4.3. for steel has none.",
    "A timber beam is not told apart as built-up or glued-laminated, and the model holds neither its plies nor the length it supports. Below 76 mm no note allows it, so it fails. From 152 mm it meets the largest of the notes. In between, which note applies decides, so it is a question.",
    "An end drawn beside a support, within the 400 mm (and half the wall's thickness) the engine accepts for a beam to rest on it, but not on it, does not say how far it rests: that is a question, not a failure and not a proof. An end farther than that from anything that carries load rests on nothing, and fails.",
    "Only the ends are measured, and only beams that carry a floor: the Article is 9.23.8., \"Beams to Support Floors\", and the notes belong to floor-beam tables. A beam with no storey above it carries a roof and is a question. The only roof provision found is for ridge beams: 9.23.4.2.(4), printed page 9-138, \"Spans for roof ridge beams shall conform to the spans in Span Table 9.23.4.2.-L\", whose note, printed page 9-507, says \"Provide minimum 76 mm bearing.\" The model does not say that a roof beam is a ridge beam, so it is not applied.",
    "Joists and rafters are not beams and are not measured: the model holds no joists and no rafters (9.23.9.1., 9.23.14.3.).",
  ],
});
