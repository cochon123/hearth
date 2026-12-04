import type { LucideIcon } from "lucide-react";
import type { ReactNode } from "react";
import type { Command } from "@/core/commands/types";
import type { Point2 } from "@/core/geometry/points";
import type { HouseElement } from "@/core/model/elements";
import type { HouseModel } from "@/core/model/types";
import type { Issue } from "@/core/validation/types";
import type { SystemDomain } from "@/systems/domain";

export type { CommandDescriptor } from "@/systems/domain";

export interface Viewport {
  /** Screen-space translation (pixels) applied after world scale. */
  panX: number;
  panY: number;
  /** Pixels per millimetre. */
  scale: number;
}

export interface ToolDraft {
  toolId: string;
  points: Point2[];
  meta?: Record<string, unknown>;
}

export interface CanvasPointerEvent {
  world: Point2;
  snapped: Point2;
  screen: Point2;
  original: PointerEvent;
  shiftKey: boolean;
  altKey: boolean;
  metaKey: boolean;
}

export interface EditorApi {
  model: HouseModel;
  /** The findings of the house on screen, as the plan check last reported them. */
  issues: readonly Issue[];
  dispatch: (command: Command, label?: string) => void;
  selection: string[];
  select: (ids: string[], options?: { additive?: boolean }) => void;
  activeLevelId: string;
  activeSystemId: string;
  activeToolId: string;
  snapMm: number;
  draft: ToolDraft | null;
  setDraft: (draft: ToolDraft | null) => void;
  hoverId: string | null;
  setHover: (id: string | null) => void;
  snapPoint: (p: Point2) => Point2;
  setTool: (toolId: string) => void;
  setSystem: (systemId: string) => void;
  setLevel: (levelId: string) => void;
  dispatchBatch: (commands: Command[], label?: string) => void;
  /** Expand the issues strip so findings are visible. */
  expandIssues?: () => void;
}

export interface RenderContext {
  model: HouseModel;
  levelId: string;
  activeSystemId: string;
  isActive: boolean;
  selection: ReadonlySet<string>;
  hoveredId: string | null;
  viewport: Viewport;
  snapMm: number;
  pixelsPerMm: number;
  draft: ToolDraft | null;
  /** View-only. Hidden elements are omitted from paint and picking. */
  hiddenElementIds?: ReadonlySet<string>;
  /** Live agent emphasis. Optional; layers that omit it paint as before. */
  agentHighlights?: ReadonlyMap<string, "added" | "changed" | "pulse" | "attention" | "select">;
  /** When false, skip room name labels. Used while Hearth is drawing. */
  showLabels?: boolean;
}

export interface EditorTool {
  id: string;
  label: string;
  shortcut?: string;
  icon: LucideIcon;
  cursor?: string;
  onPointerDown?: (event: CanvasPointerEvent, api: EditorApi) => void;
  onPointerMove?: (event: CanvasPointerEvent, api: EditorApi) => void;
  onPointerUp?: (event: CanvasPointerEvent, api: EditorApi) => void;
  onKeyDown?: (event: KeyboardEvent, api: EditorApi) => void;
}

export interface IntentRunContext {
  api: EditorApi;
  close: () => void;
}

export interface IntentDefinition {
  id: string;
  label: string;
  keywords?: string[];
  shortcut?: string;
  group?: string;
  run: (ctx: IntentRunContext) => void;
}

/** Optional 3D override. If omitted, the studio uses the generic convention renderer. */
export interface Render3DContext {
  model: HouseModel;
  levelId: string;
  levelElevationMm: number;
  isActive: boolean;
  selection: ReadonlySet<string>;
  hiddenElementIds?: ReadonlySet<string>;
  agentHighlights?: ReadonlyMap<string, "added" | "changed" | "pulse" | "attention" | "select">;
  opacity?: number;
  onSelect?: (id: string) => void;
  onHover?: (id: string | null) => void;
}

/**
 * The screen half of a building system: how the studio draws, picks and
 * edits it. The domain half (`SystemDomain`) lives in the engine package.
 */
export interface SystemScreen {
  icon: LucideIcon;
  /** Rail order, lower first. Architecture = 10, structure = 20, … */
  order: number;
  tools: EditorTool[];
  /** The layer a system draws on the plan itself, for what the compiler has no products for (the finishes); the rest of the plan is the compiler's. */
  renderLayer?: (ctx: RenderContext) => ReactNode;
  Inspector: React.FC<{ element: HouseElement }>;
  /** Shown in the inspector when this system is active and nothing is selected. */
  EmptyState?: React.FC;
  Palette?: React.FC;
  intents?: IntentDefinition[];
  /** When set, used instead of the generic 3D convention for this system. */
  render3D?: (ctx: Render3DContext) => ReactNode;
}

/**
 * A whole system as the studio sees it: the engine's domain half plus its
 * screen half. To add a system, add its domain to `ENGINE_SYSTEMS` in the
 * engine package, then its screen to `src/systems/registry.ts`.
 */
export interface SystemModule extends SystemDomain, SystemScreen {}
