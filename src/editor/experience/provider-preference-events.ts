import { STUDIO_PROVIDER_IDS, type StudioProviderPreference } from "@/agent/providers";

const EVENT_NAME = "hearth:design-provider-preference-changed";
const PENDING_PREFERENCE_KEY = "hearth.agent.pending-provider-preference.v1";

function isPreference(value: unknown): value is StudioProviderPreference {
  return value === "auto" || (typeof value === "string" && (STUDIO_PROVIDER_IDS as readonly string[]).includes(value));
}

export function notifyDesignProviderPreferenceChanged(provider: string): void {
  if (typeof window === "undefined") return;
  const preference = isPreference(provider) ? provider : "auto";
  try {
    window.localStorage.setItem(PENDING_PREFERENCE_KEY, preference);
  } catch {
    /* preference still applies for this session */
  }
  window.dispatchEvent(new CustomEvent(EVENT_NAME, { detail: { provider: preference } }));
}

export function loadPendingDesignProviderPreference(): StudioProviderPreference | null {
  if (typeof window === "undefined") return null;
  try {
    const stored = window.localStorage.getItem(PENDING_PREFERENCE_KEY);
    return isPreference(stored) ? stored : null;
  } catch {
    return null;
  }
}

export function clearPendingDesignProviderPreference(): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.removeItem(PENDING_PREFERENCE_KEY);
  } catch {
    /* ignore */
  }
}

export function subscribeDesignProviderPreferenceChanged(
  listener: (provider: StudioProviderPreference) => void,
): () => void {
  if (typeof window === "undefined") return () => {};
  const handle = (event: Event) => {
    const provider = (event as CustomEvent<{ provider?: unknown }>).detail?.provider;
    if (isPreference(provider)) listener(provider);
  };
  window.addEventListener(EVENT_NAME, handle);
  return () => window.removeEventListener(EVENT_NAME, handle);
}
