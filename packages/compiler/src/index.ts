export * from "./types";
export { compile, compileFull, compileIncremental, type CompileOptions, type Compiled } from "./compile";
// The drawing set (the sheet, elevations, sections, the trade, roof, foundation, framing and key plans, the schedules, DXF) is `@hearth/compiler/drawings`, not this barrel: the studio
// loads this whole barrel in its browser bundle and shows only the plan. Those drawings are deliverables, and stay out of the public repository (scripts/public-paths.mjs).
export { DEFAULT_POLICY, type Policy } from "./policy";
export { canonicalText, buildingDigest, productsOf, digestsByKey, changedKeys } from "./canonical";
export { cutStorey, type CutOptions, type Cut, type CutStairPart, type CutOpening, type CutPiece, type CutTread } from "./cut";
export { planBody, planDrawing, WEIGHTS, DEFAULT_HEIGHT, type PlanDrawing, type PlanOptions, type BodyOptions, type Prim, type Layer } from "./plan";
export { layout, Occupancy, PRIORITY, boxesOverlap, type Box, type Request, type Option, type Placed, type Unplaced } from "./annotate";
export { textWidth, wrapText } from "./font";
export { openingTags, memberTags, equipmentTags, typeLetter } from "./tags";
export { DIM_MARGIN, outsideFaces } from "./dimensions";
export { foundationOf, type FoundationFacts, type StripFact, type PadFact } from "./physical-foundation";
export { sectionDirs, type SectionLine } from "./sectionline";
export { electricalPrims } from "./trades-electrical";
export { heatingPrims } from "./trades-heating";
export { plumbingPrims, type TradeRole, type Trades } from "./trades";
export { inkFor, type Theme } from "./ink";
export { levelText, lengthText, areaText, rectangleSizeText, scaleText, type Units } from "./units";
export type { Drawing } from "./plan";

export { resolvePlumbing, emptyPlumbing, plumbingFacts, type PlumbingProduct, type PlumbingFact, type PipeAnchor, type DrainFact, type VentFact, type TrapFact, type PlumbingStackFact, type SupplyFact, type FeedFact, type HeaterFeedFact } from "./plumbing";
export { resolveStructure, structureFacts, type StructureProduct, type StructuralFact, type StructuralSpan, type StructuralBearing, type StructuralLintel, type StructuralBeam, type StructuralPost, type StructuralOpening, type StructuralRoofEdge, type StructuralBracing, type StructuralLoadPath, type StructuralStorey } from "./structure";

export { dirtyKeys } from "./invalidate";
export { seatMembers } from "./members";

export { resolveElectrical, emptyElectrical, type ElectricalProduct, type ElectricalFact, type CircuitFact, type SpacingFact, type CoverageFact } from "./electrical";
export { buildingPlan, wholeWallPlan } from "./services/plan";
export { resolveHvac, emptyHvac, type HvacProduct, type RoomLoadFact, type DuctFlowFact, type ZoneFact } from "./hvac";
export { resolveRoutes, emptyRoutes, buildingSpaces, ductDepth, ductWidth, pipeTrade, type RoutesProduct, type RunFact, type RunFlag } from "./services/routes";
export { resolveEnvelope } from "./envelope";
export { resolveFinishes, emptyFinishes, type FinishesProduct, type ChosenFinishFact, type FaceFact, type SurfaceFact } from "./finishes";

export { resolvePlacements, emptyPlacements, type Placement, type PlacementProduct } from "./services/placement";

export { resolvePhysicalStructure, emptyPhysicalStructure, memberIntervals, DEFAULT_MEMBERS, type PhysicalStructure, type PhysicalMember, type MemberKind, type MemberAssumption, type MemberPolicy } from "./physical-structure";
