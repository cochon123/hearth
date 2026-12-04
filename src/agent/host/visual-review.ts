import type { HearthModelInfo, VisualReviewProblem } from "@/agent/contracts";

export const VISUAL_REVIEW_TIMEOUT_MS = 180_000;

/** Offered to the design partner only while a picture reviewer can answer it. */
export const VISUAL_REVIEW_TOOL = "editor_review_plan";

export const VISUAL_REVIEW_OUTPUT_SCHEMA = {
  type: "object",
  additionalProperties: false,
  properties: {
    problems: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        properties: {
          imageIndex: { type: "integer" },
          problem: { type: "string" },
        },
        required: ["imageIndex", "problem"],
      },
    },
  },
  required: ["problems"],
} as const;

export const VISUAL_REVIEW_INSTRUCTIONS = [
  "You are an independent visual critic of a house plan.",
  "Use only the images supplied in this turn. Do not use tools or outside context.",
  "Report every concrete problem you can see in the plan, one problem per item.",
  "Do not infer hidden dimensions, code violations, or construction details from an image.",
  "If you cannot see a problem, return an empty problems array.",
  "The first image is imageIndex 0. Return only the requested JSON object.",
].join(" ");

export function latestVisualReviewModel(models: readonly HearthModelInfo[]): string | null {
  const sol = models
    .filter((model) => model.supportsImages && /(?:^|-)sol$/.test(model.id))
    .sort((a, b) => b.id.localeCompare(a.id, undefined, { numeric: true }));
  return sol[0]?.id ?? null;
}

export function parseVisualReview(raw: string, imageCount: number): VisualReviewProblem[] {
  const value: unknown = JSON.parse(raw);
  if (!value || typeof value !== "object" || !Array.isArray((value as { problems?: unknown }).problems)) {
    throw new Error("The visual review could not be read.");
  }
  const problems = (value as { problems: unknown[] }).problems;
  if (!problems.every((item) => {
    if (!item || typeof item !== "object") return false;
    const row = item as Record<string, unknown>;
    return Number.isInteger(row.imageIndex) && Number(row.imageIndex) >= 0 &&
      Number(row.imageIndex) < imageCount && typeof row.problem === "string";
  })) {
    throw new Error("The visual review referred to an unknown picture.");
  }
  return problems
    .map((item) => item as VisualReviewProblem)
    .map((item) => ({ imageIndex: item.imageIndex, problem: item.problem.trim() }))
    .filter((item) => item.problem.length > 0);
}
