import type { UserInputPart } from "@/agent/contracts";

type ImagePart = Extract<UserInputPart, { type: "image" }>;

/** Longest a send waits for the picture of the view before going without it. */
export const VIEW_CAPTURE_BUDGET_MS = 100;

/** Hearth gets a picture of the view only while the person is walking through the house and has not switched it off. */
export function shouldCaptureView(viewMode: string, includeView: boolean): boolean {
  return viewMode === "explore" && includeView;
}

/** Size of the picture behind a `data:` URL, from its base64 text. */
export function bytesOfDataUrl(dataUrl: string): number {
  const comma = dataUrl.indexOf(",");
  const base64 = comma === -1 ? "" : dataUrl.slice(comma + 1);
  const padding = base64.endsWith("==") ? 2 : base64.endsWith("=") ? 1 : 0;
  return Math.max(0, Math.floor((base64.length * 3) / 4) - padding);
}

/**
 * The picture of what the person sees, as a message part. Null when nothing is
 * drawn or the capture is slow: sending never waits more than the budget.
 */
export async function captureViewPart(
  capture: (maxEdge: number) => Promise<string | null>,
  budgetMs: number = VIEW_CAPTURE_BUDGET_MS,
): Promise<ImagePart | null> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<null>((resolve) => {
    timer = setTimeout(() => resolve(null), budgetMs);
  });
  try {
    const dataUrl = await Promise.race([capture(1024), late]);
    if (!dataUrl || !dataUrl.startsWith("data:image/jpeg")) return null;
    return { type: "image", name: "Your view", mime: "image/jpeg", dataUrl, bytes: bytesOfDataUrl(dataUrl) };
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}
