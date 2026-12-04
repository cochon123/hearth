import { NPC_2020 } from "./documents";
import { record } from "./types";

/**
 * National Plumbing Code of Canada 2020, Division B (in force in Alberta from April 1, 2023). Every record here was read in the NRC PDF;
 * page numbers are the printed ones, "Division B 2-nn". Pipe sizes are NPS (nominal pipe size, inches); the millimetre column is the size
 * Hearth draws (32 = NPS 1¼, 38 = 1½, 50 = 2, 75 = 3, 100 = 4, 125 = 5, 150 = 6).
 */

export const NPS_TO_MM: Readonly<Record<string, number>> = { "1¼": 32, "1½": 38, "2": 50, "3": 75, "4": 100, "5": 125, "6": 150 };

// ---- Slope --------------------------------------------------------------------------------------------------------------------

export interface MinSlope {
  /** Pipes up to and including this size, mm. */
  upToMm: number;
  /** Least downward slope in the direction of flow, percent (1 in 50 = 2 %). */
  percent: number;
}

export const NPC_MIN_SLOPE = record<MinSlope>({
  id: "npc-2020/2.4.8.1",
  document: NPC_2020,
  clause: "2.4.8.1.(1)",
  where: "Division B, printed page 2-30",
  statement: "A drain of NPS 3 (75 mm) or less falls at least 1 in 50 (2 %) in the direction of flow.",
  unit: "percent",
  conditions: "Drainage pipes of NPS 3 or less, except building drains and sewers sized by Table 2.4.10.6.-C (Article 2.4.10.8.) and storm drains (Article 2.4.10.9.). Larger pipes: no least slope is stated in this Article.",
  value: { upToMm: 75, percent: 2 },
  status: "verified",
  evidence: "Read in the NRC PDF. 2.4.8.1.(1): \"Except as provided in Articles 2.4.10.8. and 2.4.10.9., drainage pipes that are NPS 3 or less shall have a downward slope in the direction of flow of at least 1 in 50.\"",
  replaces: ["IPC 704.1: 2 % for pipes under 75 mm and 1 % for 75 mm and larger. Canada's 2 % reaches 75 mm (NPS 3) too."],
  assumptions: [],
});

// ---- Loads and sizes ------------------------------------------------------------------------------------------------------------

export interface FixtureLoad {
  /** Hydraulic load, fixture units. */
  units: number;
  /** What the table row is and why this row was chosen for a Hearth fixture. */
  row: string;
  /** True when the row depends on a fact the Hearth model does not hold (a flow rate, a trap size), so the load is an assumption. */
  assumed: boolean;
}

export const NPC_FIXTURE_LOADS = record<Record<string, FixtureLoad>>({
  id: "npc-2020/2.4.9.3-table",
  document: NPC_2020,
  clause: "2.4.9.3.(1) and 2.4.10.2.(1), Table 2.4.9.3.",
  where: "Division B, printed pages 2-31 and 2-32",
  statement: "Each kind of fixture puts a stated number of fixture units on the pipes that drain it.",
  unit: "fixture-units",
  conditions: "Domestic fixtures. A water closet with a flush tank 4 FU (direct flush valve 6); domestic lavatory 1 FU on an NPS 1¼ trap, 1½ FU on an NPS 1½ trap; domestic sink 1½; bathtub 1½; domestic clothes washer 2; laundry tray 1½; shower 1½ FU under 9.5 L/min, 3 FU from 9.5 to 20 L/min, 6 FU above 20 L/min; floor drain 2 FU on an NPS 2 trap, 3 on NPS 3; a domestic dishwasher adds no load when connected to a domestic sink.",
  value: {
    toilet: { units: 4, row: "Water closet (a) with flush tank", assumed: false },
    lavatory: { units: 1.5, row: "Lavatory (c) domestic, 1½ FU with NPS 1½ trap", assumed: false },
    "kitchen-sink": { units: 1.5, row: "Sink (a) domestic", assumed: false },
    bathtub: { units: 1.5, row: "Bathtub (with or without shower)", assumed: false },
    shower: { units: 1.5, row: "Shower drain (a) under 9.5 L/min", assumed: true },
    "washing-machine": { units: 2, row: "Clothes washer (a) domestic", assumed: false },
    "utility-sink": { units: 1.5, row: "Laundry tray (a) single or double units", assumed: false },
    "floor-drain": { units: 2, row: "Floor drain, 2 FU with NPS 2 trap", assumed: true },
    dishwasher: { units: 0, row: "Dishwasher (a) domestic type, no load when connected to a domestic sink", assumed: false },
    "hose-bib": { units: 0, row: "Not a drained fixture", assumed: false },
    "water-heater": { units: 0, row: "Not a drained fixture", assumed: false },
  },
  status: "verified",
  evidence: "Read in the NRC PDF. Table 2.4.9.3. \"Minimum Permitted Size of Fixture Outlet Pipe and Hydraulic Loads for Fixtures\", rows: Water closet (a) with flush tank NPS 3, 4 fixture units, (b) with direct flush valve 6; Lavatory (c) domestic type … 1 with NPS 1¼ trap, 1½ with NPS 1½ trap; Sink (a) domestic and other small types … 1½; Bathtub (with or without shower) 1½; Clothes washer (a) domestic 2; Laundry tray (a) single or double units 1½; Shower drain (a) < 9.5 LPM 1½, (b) 9.5 to 20 LPM 3, (c) > 20 LPM 6; Floor drain 2 with NPS 2 trap, 3 with NPS 3 trap; Dishwasher (a) domestic type: no load when connected to garbage grinder or domestic sink.",
  replaces: ["The fixture-unit values in Hearth's plumbing catalogue (IPC drainage fixture units): a water closet is 3 there and 4 here."],
  assumptions: [
    "A Hearth toilet is a tank type, a lavatory has the NPS 1½ trap Hearth draws for it, a sink is a domestic sink.",
    "A shower is taken at under 9.5 L/min and a floor drain on an NPS 2 trap, because the model holds neither flow nor trap size: a load that includes either is an assumption, and its proof is provisional.",
  ],
});

export interface SizeRow {
  nps: string;
  mm: number;
  maxUnits: number;
}

export const NPC_BRANCH_LOAD = record<SizeRow[]>({
  id: "npc-2020/2.4.10.6-B",
  document: NPC_2020,
  clause: "2.4.10.6.(2), 2.4.10.7.(1), Table 2.4.10.6.-B",
  where: "Division B, printed page 2-35",
  statement: "A drain branch carries at most a stated number of fixture units for its size: NPS 1½ 3, NPS 2 6, NPS 3 27, NPS 4 180.",
  unit: "fixture-units",
  conditions: "Sanitary drainage branches. Also: pipes that serve a water closet are at least NPS 3 (2.4.9.2.(1)); a branch or building drain downstream of the third water-closet connection is at least NPS 4 (2.4.9.2.(2)).",
  value: [
    { nps: "1¼", mm: 32, maxUnits: 2 },
    { nps: "1½", mm: 38, maxUnits: 3 },
    { nps: "2", mm: 50, maxUnits: 6 },
    { nps: "3", mm: 75, maxUnits: 27 },
    { nps: "4", mm: 100, maxUnits: 180 },
    { nps: "5", mm: 125, maxUnits: 390 },
    { nps: "6", mm: 150, maxUnits: 700 },
  ],
  status: "verified",
  evidence: "Read in the NRC PDF. Table 2.4.10.6.-B \"Maximum Permitted Hydraulic Load Drained to a Branch\": NPS 1¼ 2; 1½ 3; 2 6; 3 27; 4 180; 5 390; 6 700 (8 1 600, 10 2 500, 12 3 900). 2.4.9.2. \"Serving Water Closets\": 1) Drainage pipes that serve a water closet shall be not less than NPS 3. 2) Branch and building drains downstream of the third water-closet fixture drain connection shall be not less than NPS 4.",
  replaces: ["IPC Table 710.1(2): 3 / 6 / 20 / 160 DFU for 1½ / 2 / 3 / 4 inch branches. Canada allows 27 and 180 for NPS 3 and 4."],
  assumptions: ["Every drain that is not a building drain is sized as a branch."],
});

export interface StackRow {
  nps: string;
  mm: number;
  maxUnits: number;
  maxUnitsFromAnyOneStorey: number;
}

export const NPC_STACK_LOAD = record<StackRow[]>({
  id: "npc-2020/2.4.10.6-A",
  document: NPC_2020,
  clause: "2.4.10.6.(1), Table 2.4.10.6.-A; and 2.4.9.2.(3)",
  where: "Division B, printed pages 2-34 (table) and 2-31 (2.4.9.2.)",
  statement: "A stack carries at most a stated number of fixture units for its size, and at most a stated number from any one storey; a stack that serves more than 6 water closets is at least NPS 4.",
  unit: "fixture-units",
  conditions: "Sanitary stacks without a horizontal offset of 1.5 m or more (an offset is held to Table 2.4.10.6.-B or -C instead; not measured here).",
  value: [
    { nps: "1¼", mm: 32, maxUnits: 2, maxUnitsFromAnyOneStorey: 2 },
    { nps: "1½", mm: 38, maxUnits: 8, maxUnitsFromAnyOneStorey: 2 },
    { nps: "2", mm: 50, maxUnits: 24, maxUnitsFromAnyOneStorey: 6 },
    { nps: "3", mm: 75, maxUnits: 102, maxUnitsFromAnyOneStorey: 18 },
    { nps: "4", mm: 100, maxUnits: 540, maxUnitsFromAnyOneStorey: 100 },
    { nps: "5", mm: 125, maxUnits: 1400, maxUnitsFromAnyOneStorey: 250 },
    { nps: "6", mm: 150, maxUnits: 2900, maxUnitsFromAnyOneStorey: 500 },
  ],
  status: "verified",
  evidence: "Read in the NRC PDF. Table 2.4.10.6.-A \"Maximum Permitted Hydraulic Load Drained to a Stack\": NPS 1¼ 2 / 2; 1½ 8 / 2; 2 24 / 6; 3 102 / 18; 4 540 / 100; 5 1 400 / 250; 6 2 900 / 500 (maximum fixture units, and maximum drained from any 1 storey). 2.4.9.2.(3): \"Stacks that serve more than 6 water closets shall be not less than NPS 4.\"",
  replaces: ["IPC Table 710.1(1) stack column (4 / 10 / 48 / 240 DFU for 1½ / 2 / 3 / 4 inch)."],
  assumptions: ["A stack's loads come from the fixtures whose waste reaches it; a stack drawn on several storeys is sized at the smallest diameter drawn on any of them."],
});

export interface BuildingDrainTable {
  /** Slope columns as ratios 1 in N. */
  slopes: number[];
  /** Per size, the load at each slope column; `null` is "n/a" (the size is not permitted at that slope). */
  rows: { nps: string; mm: number; maxUnits: (number | null)[] }[];
  /** Least size of a building drain or sewer connected to the public sewer downstream of the main cleanout, mm. */
  minBuildingDrainMm: number;
}

export const NPC_BUILDING_DRAIN = record<BuildingDrainTable>({
  id: "npc-2020/2.4.10.6-C",
  document: NPC_2020,
  clause: "2.4.10.8.(1), Table 2.4.10.6.-C; and 2.4.9.4.(1)",
  where: "Division B, printed pages 2-35 (table) and 2-32 (2.4.9.4.)",
  statement: "A building drain or sewer carries at most a stated number of fixture units for its size and its slope; the part connected to the public sewer is at least NPS 4.",
  unit: "fixture-units",
  conditions: "Sanitary building drains and building sewers. \"n/a\" means that size is not permitted at that slope.",
  value: {
    slopes: [400, 200, 133, 100, 50, 25],
    rows: [
      { nps: "3", mm: 75, maxUnits: [null, null, null, null, 27, 36] },
      { nps: "4", mm: 100, maxUnits: [null, null, null, 180, 240, 300] },
      { nps: "5", mm: 125, maxUnits: [null, null, 380, 390, 480, 670] },
      { nps: "6", mm: 150, maxUnits: [null, null, 600, 700, 840, 1300] },
    ],
    minBuildingDrainMm: 100,
  },
  status: "verified",
  evidence: "Read in the NRC PDF. Table 2.4.10.6.-C: NPS 3: n/a, n/a, n/a, n/a, 27, 36; NPS 4: n/a, n/a, n/a, 180, 240, 300; NPS 5: n/a, n/a, 380, 390, 480, 670; NPS 6: n/a, n/a, 600, 700, 840, 1 300 (slopes 1 in 400, 200, 133, 100, 50, 25). 2.4.9.4.(1): \"Building drains and building sewers connected to the public sewer system downstream of the main cleanout … shall be not less than NPS 4.\"",
  replaces: ["IPC Table 710.1(1) at a 2 % fall, the one column Hearth had."],
  assumptions: [
    "A drain that carries a stack's waste to the sewer is a building drain. The NPS 4 minimum of 2.4.9.4.(1) applies only where the house says its waste goes to the public sewer (the site's waste setting is \"sewer\"); until it does, a building drain is sized by the table alone, and where the waste goes waits in the site-services question.",
  ],
});

// ---- Venting --------------------------------------------------------------------------------------------------------------------

export interface TrapArmRule {
  /** Longest trap arm by the size of the trap served, with the least slope that goes with the length. */
  rows: { nps: string; mm: number; maxArmMm: number; minSlopeRatio: number }[];
  /** Total fall of the arm may not pass its inside diameter. */
  maxFallIsDiameter: true;
  /** Least developed length of the arm, in NPS of the fixture drain. */
  minArmInNps: 2;
}

export const NPC_TRAP_ARM = record<TrapArmRule>({
  id: "npc-2020/2.5.6.3",
  document: NPC_2020,
  clause: "2.5.6.3.(1) and (4), Table 2.5.6.3.",
  where: "Division B, printed page 2-41",
  statement: "A vent is within a stated trap-arm length of its trap (1.5 m for NPS 1¼, 1.8 m for 1½, 2.4 m for 2, 3.6 m for 3, 9.8 m for 4), and the arm falls no more than its own inside diameter.",
  unit: "mm",
  conditions: "Vent pipes that protect a fixture trap. The lengths hold at a least slope of 1 in 50 (NPS 1¼ to 3) or 1 in 100 (NPS 4). A water closet or other fixture that depends on siphonic action is also held to 1 m vertical and 3 m horizontal between the connections (2.5.6.3.(3)); not measured here.",
  value: {
    rows: [
      { nps: "1¼", mm: 32, maxArmMm: 1500, minSlopeRatio: 50 },
      { nps: "1½", mm: 38, maxArmMm: 1800, minSlopeRatio: 50 },
      { nps: "2", mm: 50, maxArmMm: 2400, minSlopeRatio: 50 },
      { nps: "3", mm: 75, maxArmMm: 3600, minSlopeRatio: 50 },
      { nps: "4", mm: 100, maxArmMm: 9800, minSlopeRatio: 100 },
    ],
    maxFallIsDiameter: true,
    minArmInNps: 2,
  },
  status: "verified",
  evidence: "Read in the NRC PDF. 2.5.6.3.(1): \"…vent pipes that protect a fixture trap shall be located so that a) the developed length of the trap arm is not less than twice the NPS of the fixture drain, b) the total fall of the trap arm is not greater than its inside diameter, and c) the trap arm does not have a cumulative change in direction of more than 135°.\" (4): \"The maximum length of every trap arm shall conform to Table 2.5.6.3.\" Table 2.5.6.3. \"Length of Trap Arm\": NPS 1¼ 1.5 m, 1/50; 1½ 1.8 m, 1/50; 2 2.4 m, 1/50; 3 3.6 m, 1/50; 4 9.8 m, 1/100.",
  replaces: ["IPC Table 909.1 (the same lengths to NPS 3; 4.9 m for 4 inch against 9.8 m here) and IPC 909.2 (fall not more than the diameter; here 2.5.6.3.(1)(b))."],
  assumptions: ["The trap arm is the developed length from the trap to the stack it drains into, or to the vent that serves it."],
});

// ---- Hot water ----------------------------------------------------------------------------------------------------------------

export const NPC_HOT_WATER_LENGTH = record<{ maxDevelopedMm: number }>({
  id: "npc-2020/2.6.1.1",
  document: NPC_2020,
  clause: "2.6.1.1.(2)",
  where: "Division B, printed page 2-47",
  statement: "A hot-water distribution system of more than 30 m developed length, or serving more than 4 storeys, keeps its temperature by recirculation or heat tracing.",
  unit: "mm",
  conditions: "Hot water distribution systems. Not a limit on how long the water takes to arrive: past 30 m the Code asks for recirculation or heat tracing, not a shorter pipe.",
  value: { maxDevelopedMm: 30000 },
  status: "verified",
  evidence: "Read in the NRC PDF. 2.6.1.1.(2): \"In a hot water distribution system of a developed length of more than 30 m or supplying more than 4 storeys, the water temperature shall be maintained by a) recirculation, or b) a self-regulating heat tracing system.\"",
  replaces: ["IPC 607.2 (hot water within 50 ft / 15 240 mm of the fixture, which the engine took as 15 200 mm). The NPC and the NBC(AE) have no such wait-length rule; the nearest Canadian rule is this one, and it is a different requirement."],
  assumptions: [
    "The longest pipe from the heater to a fixture stands for the developed length of the system.",
    "Hearth does not model recirculation or heat tracing: a fixture beyond 30 m fails rather than passes by them.",
  ],
});

// ---- Water pressure -----------------------------------------------------------------------------------------------------------

export const NPC_STATIC_PRESSURE = record<{ maxStaticKpa: number }>({
  id: "npc-2020/2.6.3.3",
  document: NPC_2020,
  clause: "2.6.3.3.(1)",
  where: "Division B, printed page 2-56",
  statement: "No fixture sees a static water pressure above 550 kPa: where it may, a pressure-reducing valve limits it to 550 kPa.",
  unit: null,
  conditions: "Static pressure at any fixture of a water distribution system. A non-potable water system and a rainwater harvesting system carry the same limit in their own Sentences: 2.7.1.1.(5), printed page 2-57, and 2.7.2.4.(5), printed page 2-58.",
  value: { maxStaticKpa: 550 },
  status: "verified",
  evidence: "Read in the NRC PDF. 2.6.3.3.(1): \"Where the static pressure at any fixture may exceed 550 kPa, a pressure-reducing valve shall be installed to limit the maximum static pressure at the fixture to 550 kPa.\"",
  replaces: ["Nothing: the engine has no static-pressure check."],
  assumptions: [
    "The static pressure of the street main (or of a well's pressure tank) is not in the house. Until the model holds it, every house with plumbing carries it as a question, and a pressure-reducing valve is not something the model draws either.",
  ],
});
