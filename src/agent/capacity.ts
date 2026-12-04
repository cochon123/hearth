import type { HearthModelInfo } from "@/agent/contracts";

const TERRA_MODEL_ID = "gpt-5.6-terra";
const TERRA_DISPLAY_NAME = "Terra";

export function isCapacityError(message: string, code?: string): boolean {
  const blob = `${code ?? ""} ${message}`.toLowerCase().replace(/[_-]/g, "");
  return (
    blob.includes("serveroverloaded") ||
    blob.includes("atcapacity") ||
    blob.includes("try a different model")
  );
}

/** Prefer Terra when the current option is busy; otherwise the next visible one. */
export function capacitySwitchTarget(
  models: ReadonlyArray<HearthModelInfo>,
  current: string,
): { id: string; displayName: string } | undefined {
  const visible = models.filter((model) => !model.hidden);
  const terra =
    visible.find((model) => model.id === TERRA_MODEL_ID) ??
    (current === TERRA_MODEL_ID
      ? undefined
      : { id: TERRA_MODEL_ID, displayName: TERRA_DISPLAY_NAME });
  if (terra && terra.id !== current) {
    return { id: terra.id, displayName: terra.displayName || TERRA_DISPLAY_NAME };
  }
  const next = visible.find((model) => model.id !== current);
  return next ? { id: next.id, displayName: next.displayName } : undefined;
}
