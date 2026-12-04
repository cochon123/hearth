import { rememberSource } from "@hearth/checks";
import { runAllValidation } from "@/core/registry";
import { collectQuantities } from "@/core/quantities";
import { ANALYSIS_SYSTEMS } from "@/systems/analysis-registry";
import type { AnalysisRequest, AnalysisResponse } from "./studio-analysis";

const workerScope = self as unknown as {
  onmessage: ((event: MessageEvent<AnalysisRequest>) => void) | null;
  postMessage(message: AnalysisResponse): void;
};

workerScope.onmessage = ({ data }) => {
  try {
    // Check the exact revision the editor holds: its document came with the shape.
    if (data.source) rememberSource(data.model, data.source);
    workerScope.postMessage({
      id: data.id,
      value: {
        issues: runAllValidation(data.model, ANALYSIS_SYSTEMS),
        quantities: collectQuantities(data.model),
      },
    });
  } catch (error) {
    workerScope.postMessage({
      id: data.id,
      error: error instanceof Error ? error.message : "The plan check could not finish.",
    });
  }
};
