import { afterEach, describe, expect, it, vi } from "vitest";
import { collectQuantities } from "@/core/quantities";
import { runAllValidation } from "@/core/registry";
import { buildSampleHouse } from "@/systems/sample";
import { SYSTEM_MODULES } from "@/systems/registry";
import { StudioAnalysis } from "./studio-analysis";

class AnalysisWorker {
  static instances: AnalysisWorker[] = [];
  onmessage: ((event: MessageEvent) => void) | null = null;
  onerror: (() => void) | null = null;
  onmessageerror: (() => void) | null = null;
  postMessage = vi.fn();
  terminate = vi.fn();
  constructor() { AnalysisWorker.instances.push(this); }
  reply(value: unknown) { this.onmessage?.({ data: value } as MessageEvent); }
}

afterEach(() => {
  vi.unstubAllGlobals();
  AnalysisWorker.instances = [];
});

describe("shared studio analysis", () => {
  it("produces the same findings and quantities as the full interactive registry", async () => {
    const model = buildSampleHouse();
    const result = await new StudioAnalysis().derive(model);
    expect(result.issues).toEqual(runAllValidation(model, SYSTEM_MODULES));
    expect(result.quantities).toEqual(collectQuantities(model));
  });

  it("shares one worker snapshot for repeated reads of the same revision", async () => {
    vi.stubGlobal("Worker", AnalysisWorker);
    const analysis = new StudioAnalysis();
    const model = buildSampleHouse();
    const first = analysis.derive(model);
    expect(analysis.derive(model)).toBe(first);
    const worker = AnalysisWorker.instances[0]!;
    expect(worker.postMessage).toHaveBeenCalledTimes(1);
    const request = worker.postMessage.mock.calls[0]![0];
    const result = { issues: [], quantities: [] };
    worker.reply({ id: request.id, value: result });
    expect(await first).toBe(result);
  });

  it("restarts a failed worker without running analysis on the input thread", async () => {
    vi.stubGlobal("Worker", AnalysisWorker);
    const analysis = new StudioAnalysis();
    const model = buildSampleHouse();
    const first = analysis.derive(model);
    const rejected = expect(first).rejects.toThrow("could not finish");
    const failed = AnalysisWorker.instances[0]!;
    failed.onerror?.();
    await rejected;
    expect(failed.terminate).toHaveBeenCalledOnce();
    const retry = analysis.derive(model);
    const worker = AnalysisWorker.instances[1]!;
    worker.reply({ id: worker.postMessage.mock.calls[0]![0].id, value: { issues: [], quantities: [] } });
    expect(await retry).toEqual({ issues: [], quantities: [] });
  });

});
