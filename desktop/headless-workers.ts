/** The Node host uses synchronous analysis and recovery; only the browser studio owns workers. */
export function createAnalysisWorker(): Worker {
  throw new Error("Browser analysis workers are unavailable in the desktop host.");
}

export function createRecoveryWorker(): Worker {
  throw new Error("Browser recovery workers are unavailable in the desktop host.");
}
