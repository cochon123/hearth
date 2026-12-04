/** Shared structural algorithms on measured facts. No house loader, renderer, or checks. */
export { analyzeStructure, postSupportBelow, structureFloorSpans, structureRoofSpans, structureRoofEdgeSupport, structureStairOpenings, structureLateralBracing, storeysAboveCtx, structureLoadPath, LOAD_PATH_TOLERANCE_MM, LOAD_PATH_SAMPLE_SPACING_MM, MIN_SOLID_FRACTION, MIN_BRACE_PANEL_MM, type LoadPathMeasure, type StructureContext, type StructureAnalysis, type StructureWall, type StructureRoom, type StructureRoof, type StructureOpening, type RegionSpan } from "./framing";
export { beamSupportGaps } from "./beam-support";
export { minBeamDepthMm, minPostSizeMm, absoluteMaxBeamSpanMm, MIN_BEAM_WIDTH_MM, MAX_OPENING_EDGE_MM, MAX_ROOF_OVERHANG_MM, MAX_CEILING_JOIST_SPAN_MM } from "./sizing";
export { LINTEL_MIN_BEARING_MM, LINTEL_REQUIRED_OVER_MM, minLintelDepthMm } from "./lintel";
export { minStripWidthMm, padSideMm } from "./foundation";
