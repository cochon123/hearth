/** Public measured-services entry point: the architecture a trade reads as plain facts, the electrical analyses on them, and the catalogue numbers they use. No house loader, renderer, or checks. */
export * from "./src/systems/services/plan";
export * from "./src/systems/electrical/analysis";
export { HABITABLE_ROOM_TYPES, RECEPTACLE_TYPES, DEVICE_SPECS, MIN_WALL_SPACE_MM } from "./src/systems/electrical/catalog";
export { distanceToPolygonBoundary, pointInPolygon } from "./src/core/geometry/polygons";
export { distanceToSegment } from "./src/core/geometry/segments";

export { wallSurfaceForIn } from "./src/systems/placement-surfaces";
export { PANEL_MOUNT_HEIGHT_MM } from "./src/systems/electrical/catalog";

// The walk of a run through the walls, floors and ceilings of a storey, on plain facts.
export { ServiceSpace, inspectServiceRunIn, listPlaces, routeServiceIn, routeServiceThroughIn, riserPointIn, cavityNeighboursIn, cavityLevelsOf, cavityRunsOf, placeName, tradeContextIn, TRADE_PLANE, FRAMING_DEPTH_MM, type PlaceRef, type CavityLevel, type CavityRun, type CavityRunFact, type RouteOptions, type RouteScene, type RouteFlag, type RouteFlagKind, type RunOptions, type ServiceSpaceInput, type ServiceTrade, type SpaceMember, type SpaceRoom, type SpaceWall } from "./src/systems/services/index";
