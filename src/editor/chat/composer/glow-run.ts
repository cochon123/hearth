const glowRuns = new WeakMap<object, number>();
let lastGlowRun = 0;

/** A fresh number for each new pick, so the light around the message box runs once more. */
export function glowRunFor(request: object) {
  let run = glowRuns.get(request);
  if (run === undefined) glowRuns.set(request, (run = ++lastGlowRun));
  return run;
}
