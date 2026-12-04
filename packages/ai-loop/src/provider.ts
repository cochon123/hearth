/**
 * The AI programs Hearth can drive. `codex` keeps its historic unqualified model ids (see `src/agent/providers.ts`). The order is the order of preference where nothing else decides.
 * `grok` is Grok Build (the `grok` program, which Cursor became on 2026-11-30); `cursor` is the older `cursor-agent`, kept for people who have only that and for the conversations made with it.
 */
export const PROVIDER_IDS = ["codex", "claude", "grok", "cursor", "opencode", "antigravity"] as const;
export type ProviderId = (typeof PROVIDER_IDS)[number];

export function isProviderId(value: unknown): value is ProviderId {
  return typeof value === "string" && (PROVIDER_IDS as readonly string[]).includes(value);
}

/** What the window shows of one provider: whether it is on this computer, signed in, and usable. */
export interface ProviderInfo {
  id: ProviderId;
  label: string;
  installed: boolean;
  authenticated: boolean;
  status: "ready" | "setup" | "unavailable" | "loading";
  message?: string;
}
