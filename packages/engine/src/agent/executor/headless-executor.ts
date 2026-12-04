import { createReduce } from "@/core/commands/reducer";
import { mergeCommandHandlers, runAllValidation } from "@/core/registry";
import { collectQuantities } from "@/core/quantities";
import type { Command } from "@/core/commands/types";
import type { HouseModel } from "@/core/model/types";
import { houseUnits } from "@/core/model/settings";
import type { SendOutResult, SendPlatform } from "@/core/bim/presentation";
import { ANALYSIS_SYSTEMS } from "@/systems/analysis-registry";
import { diffModels } from "@/ai/diff";
import type { ToolResult } from "@/agent/tools/result";
import { describeArgsError, emptyIdArgument, resolveNamedIds } from "@/agent/tools/schema";
import { ENGINE_TOOL_CATALOG, type ToolCatalog } from "@/agent/tools/tool-catalog";
import type { DynamicToolSpec, ToolContext, ToolExecutor } from "@/agent/tools/types";
import { resolvePoseTarget, type ThreeCameraPose, type ViewScreenshot } from "@/agent/tools/capture";
import { focusTargetFromResult } from "./focus-from-result";
import { isBringUpToDateTool, trackNoOpApplyFeedback } from "./no-op-feedback";

const reduce = createReduce(mergeCommandHandlers(ANALYSIS_SYSTEMS));

interface HeadlessExecutorOptions {
  model: HouseModel;
  levelId?: string;
  systemId?: string;
  selection?: string[];
  /**
   * The actions on offer. Default: the screen-free engine catalogue. That catalogue has no tools for the automatic decorations of a room: they read the walkthrough's own
   * scene, which the engine cannot import. Every place where an AI works through this executor (the studio's turns, `src/cli/ask-agent.ts`) gives the studio's catalogue;
   * what runs on the default is the demo script and the bench's replay of recorded answers, where no AI is asked anything.
   */
  tools?: ToolCatalog;
  /** Prepares the house for another building program. Left out: that action reports it is unavailable. */
  sendOut?: (model: HouseModel, platform: SendPlatform) => Promise<SendOutResult>;
}

export class HeadlessExecutor implements ToolExecutor {
  model: HouseModel;
  levelId: string;
  systemId: string;
  selected: string[];
  view: "plan" | "three" | "split" | "explore" = "plan";
  showAllLevels = true;
  highlights: { id: string; kind: "pulse" | "attention" }[] = [];
  focus: { ids?: string[]; levelId?: string; all?: boolean } | null = null;
  history: { before: HouseModel; after: HouseModel; label: string }[] = [];
  /** Identity of the current design pass; what must outlive one action is kept under it. */
  scope: object = {};
  private turnBefore: HouseModel | null = null;
  private turnLabel = "";
  private readonly tools: ToolCatalog;
  private readonly sendOut?: HeadlessExecutorOptions["sendOut"];

  constructor(options: HeadlessExecutorOptions) {
    this.model = options.model;
    this.levelId = options.levelId ?? options.model.levels[0]?.id ?? "";
    this.systemId = options.systemId ?? "architecture";
    this.selected = [...(options.selection ?? [])];
    this.tools = options.tools ?? ENGINE_TOOL_CATALOG;
    this.sendOut = options.sendOut;
  }

  beginTurn(label: string): void {
    this.scope = {};
    this.turnBefore = this.model;
    this.turnLabel = label;
  }

  endTurn(): void {
    if (!this.turnBefore) return;
    this.history.push({ before: this.turnBefore, after: this.model, label: this.turnLabel });
    this.turnBefore = null;
  }

  revertLastTurn(): void {
    const last = this.history.pop();
    if (last) this.model = last.before;
  }

  context(): ToolContext {
    return {
      scope: this.scope,
      getModel: () => this.model,
      activeLevelId: () => this.levelId,
      activeSystemId: () => this.systemId,
      selection: () => this.selected,
      apply: (commands: Command[], label: string) => {
        const before = this.model;
        let next = this.model;
        for (const command of commands) next = reduce(next, command);
        const diff = diffModels(before, next);
        this.model = next;
        void label;
        return {
          addedIds: diff.addedIds,
          changedIds: diff.modifiedIds,
          removedIds: diff.removedIds,
        };
      },
      validate: () => runAllValidation(this.model, ANALYSIS_SYSTEMS),
      quantities: () => collectQuantities(this.model),
      select: (ids) => {
        this.selected = [...ids];
      },
      supportsCapture: () => false,
      captureView: async (): Promise<ViewScreenshot | null> => null,
      placeThreeCamera: (pose: ThreeCameraPose) => {
        // No camera without a studio; keep the target so follow-ups agree.
        const target = resolvePoseTarget(pose);
        if (target.targetIds?.length) this.focus = { ids: target.targetIds };
        else if (target.levelId) this.focus = { levelId: target.levelId };
        else this.focus = { all: true };
      },
      highlight: (ids, kind) => {
        this.highlights = ids.map((id) => ({ id, kind }));
      },
      focus: (target) => {
        this.focus = Array.isArray(target) ? { ids: target } : target;
      },
      setLevel: (id) => {
        this.levelId = id;
        this.showAllLevels = false;
      },
      setView: (v) => {
        this.view = v;
      },
      setSystem: (id) => {
        this.systemId = id;
      },
      setShowAllLevels: (value) => {
        this.showAllLevels = value;
      },
      units: () => houseUnits(this.model.settings),
      ...(this.sendOut ? { sendOut: (platform: SendPlatform) => this.sendOut!(this.model, platform) } : {}),
    };
  }

  specs(): DynamicToolSpec[] {
    return this.tools.toDynamicToolSpecs();
  }

  async run(tool: string, args: unknown): Promise<ToolResult> {
    const def = this.tools.resolveTool(undefined, tool) ?? this.tools.resolveTool(tool.split("_")[0], tool);
    if (!def) return { ok: false, text: "That action is not available." };
    const emptyId = emptyIdArgument(args);
    if (emptyId) return { ok: false, text: emptyId };
    const view = this.tools.lens(this.context());
    const parsed = def.schema.safeParse(resolveNamedIds(view.getModel(), args) ?? {});
    if (!parsed.success) {
      return { ok: false, text: describeArgsError(parsed.error) };
    }
    const tracked = trackNoOpApplyFeedback(view, { upToDate: isBringUpToDateTool(def.name) });
    const result = tracked.finish(await def.run(tracked.context, parsed.data));
    const focus = focusTargetFromResult(result, this.selected);
    if (focus) this.context().focus(focus);
    return result;
  }
}
