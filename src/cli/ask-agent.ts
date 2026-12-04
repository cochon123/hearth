import { HeadlessExecutor } from "@/agent/executor/headless-executor";
import { STUDIO_TOOL_CATALOG } from "@/agent/tools/registry";
import { remoteSendHouse } from "@/delivery/send";
import { HearthAgentHost } from "@/agent/host/agent-host";
import { buildDeveloperInstructions, buildHouseContext } from "@/agent/prompt";
import type { AgentEvent } from "@/agent/contracts";
import type { HouseModel } from "@/core/model/types";
import { newThreadId, newTurnId } from "@/agent/ids";
import { HEARTH_DEFAULT_CODEX_MODEL } from "@/agent/default-model";

interface AgentAskResult {
  model: HouseModel;
  events: AgentEvent[];
  changeCount: number;
}

export async function runAgentAsk(input: {
  house: HouseModel;
  prompt: string;
  model?: string;
  effort?: string;
  timeoutMs?: number;
  rehearsalFile?: string;
  codexBin?: string;
}): Promise<AgentAskResult> {
  // The host offers the studio's full catalogue, so this run resolves the same actions.
  const executor = new HeadlessExecutor({ model: structuredClone(input.house), tools: STUDIO_TOOL_CATALOG, sendOut: remoteSendHouse });
  const events: AgentEvent[] = [];
  const host = new HearthAgentHost({
    rehearsalFile: input.rehearsalFile,
    codexBin: input.codexBin,
    onEvent: (event) => events.push(event),
  });
  const orig = host.onEvent.bind(host);
  host.onEvent = (event) => {
    orig(event);
    if (event.type === "tool.call") {
      void executor.run(event.tool, event.args).then((result) => {
        void host.handle({ type: "tool.result", callId: event.callId, result });
      });
    }
  };

  await host.start();
  const threadId = newThreadId();
  const turnId = newTurnId();
  const settings = {
    model: input.model ?? HEARTH_DEFAULT_CODEX_MODEL,
    effort: input.effort ?? "medium",
  };
  try {
    await host.handle({
      type: "thread.start",
      threadId,
      settings,
      developerInstructions: buildDeveloperInstructions({ visualReview: false }),
    });
    executor.beginTurn(input.prompt.slice(0, 80) || "Hearth");
    await host.handle({
      type: "turn.start",
      threadId,
      turnId,
      input: [{ type: "text", text: input.prompt }],
      houseContext: buildHouseContext(executor.model, {
        levelId: executor.model.levels[0]?.id,
        systemId: "architecture",
      }),
      settings,
    });
    await waitForTurn(events, turnId, input.timeoutMs ?? 120_000);
    executor.endTurn();
    return {
      model: executor.model,
      events,
      changeCount: Object.keys(executor.model.elements).length - Object.keys(input.house.elements).length,
    };
  } finally {
    await host.stop();
  }
}

function waitForTurn(events: AgentEvent[], turnId: string, timeoutMs: number): Promise<void> {
  const started = Date.now();
  return new Promise((resolve, reject) => {
    const tick = () => {
      const done = events.some((event) => event.type === "turn.completed" && event.turnId === turnId);
      if (done) {
        resolve();
        return;
      }
      if (Date.now() - started > timeoutMs) {
        reject(new Error("Hearth stopped waiting for a reply."));
        return;
      }
      setTimeout(tick, 50);
    };
    tick();
  });
}
