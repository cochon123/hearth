import "@/editor/studio-ready.fixtures";
import { vi } from "vitest";
import type { HouseService } from "./house-service";

export async function runTestAction(svc: HouseService, input: { turn: string; tool: string; args: unknown; callId?: string }, signal = new AbortController().signal) {
  const { turn, tool, args, callId } = input;
  const result = svc.houseTools.run({ type: "tool.call", threadId: "th_test", turnId: turn, tool, args, itemId: callId ?? "item", callId: callId ?? crypto.randomUUID() }, signal);
  return await result ?? { ok: false, text: "That design pass is no longer available." };
}

export async function waitForReady(svc: HouseService, turn: string) {
  await vi.waitFor(() => {
    if (!svc.turns?.list().some((entry) => entry.turn === turn && entry.ready)) throw new Error("The design is not ready yet.");
  });
}

export async function completeTestTurn(svc: HouseService, turn: string) {
  svc.houseTools.ended(turn, "completed");
  await waitForReady(svc, turn);
}
