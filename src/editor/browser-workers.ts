/** Fixed entry points let Next bundle browser workers for both desktop and web. */
export function createAnalysisWorker(): Worker {
  return new Worker(new URL("../agent/executor/studio-analysis.worker.ts", import.meta.url), { type: "module" });
}
