"use client";

import { renderPlanLayerPictures, type PlanLayerPicture } from "@/editor/capture/review-pictures";
import type { ToolResult, VisualReviewProblem } from "@/agent/contracts";
import type { HouseModel } from "@/core/model/types";
import { newTurnId } from "@/agent/ids";
import type { AgentClient } from "./agent-client";

const REVIEW_WAIT_MS = 195_000;

function requestVisualReview(
  client: AgentClient,
  pictures: PlanLayerPicture[],
): Promise<VisualReviewProblem[]> {
  const requestId = newTurnId();
  return new Promise((resolve, reject) => {
    const finish = (result: VisualReviewProblem[] | Error) => {
      clearTimeout(timer);
      off();
      if (result instanceof Error) reject(result);
      else resolve(result);
    };
    const off = client.onEvent((event) => {
      if (event.type !== "visual.review.completed" || event.requestId !== requestId) return;
      finish(event.error ? new Error(event.error) : event.problems);
    });
    const timer = window.setTimeout(() => finish(new Error("The independent review took too long.")), REVIEW_WAIT_MS);
    if (!client.send({ type: "visual.review", requestId, images: pictures.map((picture) => picture.image) })) {
      finish(new Error("The independent review could not reach Hearth."));
    }
  });
}

/** Pictures only go out; the critic never sees the house data or the designer's reasoning. */
export async function reviewPlanLayer(
  client: AgentClient,
  model: HouseModel,
  systemId: string,
): Promise<ToolResult> {
  try {
    const pictures = await renderPlanLayerPictures(model, systemId);
    if (pictures.length === 0) return { ok: false, text: "There is nothing on that layer to review yet." };
    const problems = await requestVisualReview(client, pictures);
    return {
      ok: true,
      text: problems.length
        ? `The independent review found these visible concerns:\n${problems.map((problem) => `- ${pictures[problem.imageIndex]!.label}: ${problem.problem}`).join("\n")}`
        : "The independent review found no clear visible problems in this layer.",
    };
  } catch (error) {
    return { ok: false, text: error instanceof Error ? error.message : "The independent review did not finish." };
  }
}
