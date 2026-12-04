export const ASK_ABOUT_FINDINGS_EVENT = "hearth:ask-findings";

export function askAboutFindings(prompt: string): void {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new CustomEvent(ASK_ABOUT_FINDINGS_EVENT, { detail: { prompt } }));
}
