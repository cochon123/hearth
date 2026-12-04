import type { HouseElement } from "../model/elements";

export const MAX_LAYOUT_OCCURRENCES = 20;
export const MAX_LAYOUT_ELEMENTS = 50_000;
export const MAX_LAYOUT_SOURCE_CHARS = 80_000;

export type LayoutSourceKind = "level" | "rooms" | "elements" | "selection";

export interface LayoutSourceInput {
  kind?: LayoutSourceKind;
  levelId?: string;
  roomIds?: string[];
  elementIds?: string[];
}

export interface LayoutBounds {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

export interface LayoutMember {
  id: string;
  kind: string;
  name?: string;
  levelId: string;
}

export interface LayoutLevelInfo {
  id: string;
  name: string;
  elevationMm: number;
  heightMm: number;
  order: number;
}

export interface ResolvedLayout {
  memberIds: string[];
  members: LayoutMember[];
  bounds: LayoutBounds;
  source: {
    kind: LayoutSourceKind;
    levelId?: string;
    roomIds?: string[];
    elementIds?: string[];
  };
}

export interface LayoutStackOpts {
  count: number;
  heightMm?: number;
}

export interface LayoutContext {
  members: LayoutMember[];
  levels: LayoutLevelInfo[];
  source: ResolvedLayout["source"];
  bounds: LayoutBounds;
  stack?: LayoutStackOpts;
  targetLevelIds?: string[];
  allowOccupied: boolean;
  get(id: string): HouseElement | undefined;
}

export interface OccurrenceCreate {
  placement: "above" | "below";
  heightMm?: number;
  name?: string;
}

export interface OccurrenceMirror {
  axis: "x" | "y";
  atMm?: number;
}

export interface Occurrence {
  index: number;
  levelId?: string;
  create?: OccurrenceCreate;
  dxMm?: number;
  dyMm?: number;
  rotationDeg?: number;
  mirror?: OccurrenceMirror;
}

export interface PlacementMember {
  sourceId: string;
  occIndex: number;
  skip?: boolean;
  patch?: Record<string, unknown>;
}

export interface Placement {
  occurrences: Occurrence[];
  members: PlacementMember[];
  allowOccupied?: boolean;
}

export interface LayoutFacts {
  setId: string;
  createdLevels: { id: string; name: string }[];
  targetLevelIds: string[];
  occurrenceCount: number;
  copied: number;
  skipped: number;
  notes: string[];
}
