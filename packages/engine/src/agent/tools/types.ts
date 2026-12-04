import type { z } from "zod";
import type { ToolResult } from "@/agent/tools/result";
import type { Command } from "@/core/commands/types";
import type { HouseModel } from "@/core/model/types";
import type { QuantityLine } from "@/core/quantities";
import type { Issue } from "@/core/validation/types";
import type { SendPlatform } from "@/core/bim/types";
import type { SendOutResult } from "@/core/bim/presentation";
import type { ThreeCameraPose, ViewScreenshot } from "./capture";

export type { ToolResult };

/** Browser-safe mirror of Codex `DynamicToolFunctionSpec`. */
export interface DynamicToolFunctionSpec {
  type: "function";
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
  deferLoading?: boolean;
}

export interface DynamicToolNamespaceSpec {
  type: "namespace";
  name: string;
  description: string;
  tools: DynamicToolFunctionSpec[];
}

export type DynamicToolSpec = DynamicToolFunctionSpec | DynamicToolNamespaceSpec;

export interface ToolContext {
  /**
   * Identity of the working session (one design pass). State that must outlive one action, such as a private copy of
   * the house, is kept under it. Left out: such state is unavailable.
   */
  scope?: object;
  /** The house as it was when this design pass began, if the host kept it. Left out: where the first action found it. */
  passStart?(): HouseModel;
  getModel(): HouseModel;
  activeLevelId(): string; activeSystemId(): string; selection(): string[];
  /** Apply commands to the active target (live store or ghost). Returns reducer-minted ids. */
  apply(commands: Command[], label: string): { addedIds: string[]; changedIds: string[]; removedIds: string[] };
  validate(): Issue[] | Promise<Issue[]>;
  /** `null` defers the full check until the live edit batch settles. */
  validateAfterMutation?(): Issue[] | null | Promise<Issue[] | null>;
  quantities(): QuantityLine[] | Promise<QuantityLine[]>;
  select(ids: string[]): void; highlight(ids: string[], kind: "pulse" | "attention"): void;
  focus(ids: string[] | { levelId?: string; all?: boolean }): void;
  setLevel(id: string): void; setView(v: "plan" | "three" | "split" | "explore"): void; setSystem(id: string): void;
  setShowAllLevels(value: boolean): void;
  /** True while the person is looking around themselves: view moves are held back. Left out: never held. */
  viewHeld?(): boolean;
  /** False outside the studio (CLI, tests): pictures cannot be taken there. */
  supportsCapture(): boolean;
  /**
   * Why a picture cannot be taken, in words for the AI, where the studio can say more than "the studio is not open" (the house the pass works on is not the one on screen). Left out: the general words.
   */
  captureRefusal?(): string | null;
  /** Rasterize the plan SVG, the 3D canvas or the walkthrough. Null when nothing is on screen. */
  captureView(view: "plan" | "three" | "active" | "explore"): Promise<ViewScreenshot | null>;
  /**
   * Rasterize a view of a given house, not the one on screen. Used for pictures of a private copy.
   * Left out: nothing but the house on screen can be pictured.
   */
  captureModel?(model: HouseModel, view: "plan" | "three" | "active"): Promise<ViewScreenshot | null>;
  /** Which view the person has open. Left out: the plan. */
  activeView?(): "plan" | "three" | "split" | "explore";
  /** Wait until a view that was just moved has drawn, before a picture. Left out: no wait. */
  settleView?(view: "plan" | "three"): Promise<void>;
  /**
   * True while an AI pass is being drawn on screen: large placements then land
   * room by room so the person sees them arrive. Left out: one step.
   */
  drawsStepByStep?(): boolean;
  /** Resolves once the screen has painted, so a large placement can arrive piece by piece. Left out: no wait. */
  nextFrame?(): Promise<void>;
  /** Prepare the house for another building program. Left out: sending out is unavailable. */
  sendOut?(platform: SendPlatform): Promise<SendOutResult>;
  /** Ask the independent reviewer about one plan layer. */
  reviewVisual?(systemId: string): Promise<ToolResult>;
  /** Orbit the 3D camera around a target. No-op outside the studio. */
  placeThreeCamera(pose: ThreeCameraPose): void;
  units(): "metric" | "imperial";
}
export interface HearthToolDef<S extends z.ZodTypeAny = z.ZodTypeAny> {
  name: string;                 // snake_case, stable, prefixed by namespace: house_add_room
  namespace: "house" | "layout" | "editor" | "explore" | "architecture" | "finishes" | "furnishings" | "structure" | "plumbing" | "electrical" | "hvac";
  title: string;                // human label used in the timeline: "Add room"
  description: string;          // for the model
  schema: S;                    // zod; JSON schema via z.toJSONSchema (zod 4)
  mutates: boolean;
  // `HearthToolDef[]` widens S; tool bodies still read parsed fields.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  run(ctx: ToolContext, args: any): ToolResult | Promise<ToolResult>;
  /** Timeline copy: (args, result) → "Added Bedroom 2 · 12 m²" */
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  summarize(args: any, result?: ToolResult): string;
}
export interface ToolExecutor {
  run(tool: string, args: unknown, turnId?: string): Promise<ToolResult>;
  specs(): DynamicToolSpec[];
}
