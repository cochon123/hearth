import { ensureChecks } from "@/editor/checks-loader";
import { createAnalysisWorker } from "@/editor/browser-workers";
import { checkSourceOf } from "@/editor/live-session";
import type { CheckSource } from "@hearth/checks";
import type { HouseModel } from "@/core/model/types";
import { runAllValidation } from "@/core/registry";
import type { Issue } from "@/core/validation/types";
import { collectQuantities, type QuantityLine } from "@/core/quantities";
import { ANALYSIS_SYSTEMS } from "@/systems/analysis-registry";

export interface DerivedAnalysis {
  issues: Issue[];
  quantities: QuantityLine[];
}

export type AnalysisRequest = {
  id: number;
  model: HouseModel;
  /** The document this revision was derived from, so it can be checked without importing it again. */
  source: CheckSource | null;
};
export type AnalysisResponse = { id: number; value: DerivedAnalysis } | { id: number; error: string };

interface PendingRequest {
  resolve: (value: DerivedAnalysis) => void;
  reject: (error: Error) => void;
}

/** Runs the editor's findings and takeoff away from its input and paint loop. */
export class StudioAnalysis {
  private worker: Worker | null = null;
  private nextId = 0;
  private pending = new Map<number, PendingRequest>();
  private derivedByModel = new WeakMap<HouseModel, Promise<DerivedAnalysis>>();

  /** One snapshot and worker request for the editor's findings and takeoff. */
  derive(model: HouseModel): Promise<DerivedAnalysis> {
    const cached = this.derivedByModel.get(model);
    if (cached) return cached;
    const result = this.request(model).catch((error) => {
      this.derivedByModel.delete(model);
      throw error;
    });
    this.derivedByModel.set(model, result);
    return result;
  }

  private request(model: HouseModel): Promise<DerivedAnalysis> {
    if (typeof Worker === "undefined") {
      // The browser and desktop use the worker path. This fallback is for
      // non-browser hosts such as unit tests.
      return ensureChecks().then(() => ({
        issues: runAllValidation(model, ANALYSIS_SYSTEMS),
        quantities: collectQuantities(model),
      }));
    }
    // A failed worker is retried on the next request; it never moves analysis
    // back onto the renderer thread just because the previous worker crashed.
    let worker: Worker;
    try {
      worker = this.ensureWorker();
    } catch (error) {
      // Do not silently send heavy analysis back onto the renderer thread.
      return Promise.reject(error instanceof Error ? error : new Error("The plan check worker could not start."));
    }
    const id = ++this.nextId;
    return new Promise<DerivedAnalysis>((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      try {
        worker.postMessage({ id, model, source: checkSourceOf(model) } satisfies AnalysisRequest);
      } catch (error) {
        this.pending.delete(id);
        reject(error instanceof Error ? error : new Error("The plan check could not start."));
      }
    });
  }

  private ensureWorker(): Worker {
    if (this.worker) return this.worker;
    // The project's local Next/Turbopack guide confirms Worker entry points
    // are bundled from `new Worker()` expressions; keep it as a fixed URL.
    const worker = createAnalysisWorker();
    worker.onmessage = (event: MessageEvent<AnalysisResponse>) => {
      const reply = event.data;
      const pending = this.pending.get(reply.id);
      if (!pending) return;
      this.pending.delete(reply.id);
      if ("error" in reply) pending.reject(new Error(reply.error));
      else pending.resolve(reply.value);
    };
    const fail = () => {
      this.worker?.terminate();
      this.worker = null;
      for (const pending of this.pending.values()) {
        pending.reject(new Error("The plan check could not finish."));
      }
      this.pending.clear();
    };
    worker.onerror = fail;
    worker.onmessageerror = fail;
    this.worker = worker;
    return worker;
  }
}

export const studioAnalysis = new StudioAnalysis();
