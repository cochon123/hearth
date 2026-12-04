import { prefersReducedMotion } from "@/editor/experience/motion";

type ViewTransitionDocument = Document & {
  startViewTransition?: (update: () => void | Promise<void>) => {
    finished: Promise<void>;
  };
};

/**
 * Draft hero → docked composer + plan slide-in.
 * Uses the View Transitions API when present; otherwise the CSS grid transition
 * (`--panel-animation-duration`, 280 ms) is the fallback. Reduced motion skips both.
 */
export async function runDraftHeroTransition(
  update: () => void | Promise<void>,
): Promise<void> {
  if (typeof document === "undefined") {
    await update();
    return;
  }

  if (prefersReducedMotion()) {
    await update();
    return;
  }

  const transitionDocument = document as ViewTransitionDocument;
  if (typeof transitionDocument.startViewTransition !== "function") {
    await update();
    return;
  }

  let started = false;
  const runUpdate = async () => {
    if (started) return;
    started = true;
    await update();
  };

  try {
    const transition = transitionDocument.startViewTransition(runUpdate);
    try {
      await transition.finished;
    } catch {
      await runUpdate();
    }
  } catch {
    await runUpdate();
  }
}
