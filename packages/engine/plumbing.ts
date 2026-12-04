/** Public measured-plumbing entry point: the pipe-network algorithms on plain facts, and the catalogue numbers they and their checks use. No house loader, renderer, or checks. */
export * from "./src/systems/plumbing/analysis";
export { specFor, trapArmLimitMm, minDrainSlopePercent, minDiameterForDfu, minBuildingDrainDiameter, minStackDiameter, minSupplyDiameter, MAX_DRAIN_SLOPE_PERCENT, HOT_WATER_MAX_LENGTH_MM, drainDiameterForFixture } from "./src/systems/plumbing/catalog";
