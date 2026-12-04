export { buildScene, updateScene, disposeScene, prepareScene, defaultLook, sceneStats, describeScene, type Scene, type SceneOptions, type SceneStats, type MeshData } from "./scene";
export { FAMILIES, DEFAULT_SIZES, railPart, type Family, type Part, type Role, type SceneSizes } from "./families";
export { DEFAULT_PALETTE, materialsOf, type Palette, type Paint } from "./palette";
export { stairBoards } from "./stair-mesh";
export { Geo, TENTH } from "./geo";
export { roofEdges, DRAINAGE, type RoofEdge } from "./drainage";

export { stairSurfaces, stairArrival, stairWellGuards, type StairSurface, type StairEdge } from "./stair-path";
export { readVisit, visitPoint, visitRing, visitBounds, visitContains, visitWallPieces, type VisitSource, type VisitBuilding, type VisitLevel, type VisitRoom, type VisitWall, type VisitOpening, type VisitBody } from "./visit";

export { type VisitThing, type ThingKind } from "./visit-things";
export * from "./xray";
export { readXrayServices, type XrayService } from "./xray-services";
export { visitHighlight, visitHitPoint } from "./visit-highlight";
export { buildSite, type SiteOptions } from "./site";
export { buildGroundTriangles, sampleGroundHeight } from "./site-support";
export { siteGrade, visitEntrance, visitLot, basementWindowWells } from "./site-facts";
export { propFacts, buildVisitProps, listVisitDressing } from "./props";
