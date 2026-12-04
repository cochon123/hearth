import { constructionReadiness, type Readiness } from "@/core/readiness";
import { runAllValidation } from "@/core/registry";
import type { HouseModel } from "@/core/model/types";
import { ANALYSIS_SYSTEMS } from "./analysis-registry";

/** Readiness from a fresh run of every check, for deliveries made outside the studio. */
export function houseReadiness(model: HouseModel): Readiness {
  try {
    return constructionReadiness(model, runAllValidation(model, ANALYSIS_SYSTEMS));
  } catch {
    // A delivery never claims a house is clear when the checks did not run.
    const readiness = constructionReadiness(model, []);
    return {
      clear: false,
      needsAttention: true,
      reasons: [
        { code: "unchecked", kind: "problem", title: "The design checks could not run", detail: "Nothing on these sheets has been checked." },
        ...readiness.reasons,
      ],
      ...(readiness.reviews ? { reviews: readiness.reviews } : {}),
    };
  }
}
