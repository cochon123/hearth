/** Public measured-heating entry point: the room loads, the duct flow and the plant as algorithms on plain facts, and the catalogue numbers they use. No house loader, renderer, or checks. */
export * from "./src/systems/hvac/load-core";
export * from "./src/systems/hvac/flow-core";
export * from "./src/systems/hvac/plant-core";
export { WATTS_PER_CFM, LONG_RUN_MM, FLEX_BRANCH_LIMIT_MM, OVERSIZE_WARN, REGISTER_CFM_RATIO_INFO, THERMOSTAT_SUPPLY_CLEAR_MM } from "./src/systems/hvac/catalog";
export { HVAC_REGISTER_TYPES, HVAC_EQUIPMENT_TYPES } from "./src/systems/hvac/elements";

// What the house record says that the loads and the envelope are worked from: its climate and code, its envelope's assemblies and glazing, and which way is north.
export { houseBuildingCode, houseClimate } from "./src/core/model/settings";
export { siteNorthDeg } from "./src/core/site";
export { MATERIALS, U_TARGETS, assemblyU, defaultGlazing, defaultPresets, sizedPreset, windowU, type Assembly, type AssemblyUse, type GlazingType } from "./src/core/envelope";
