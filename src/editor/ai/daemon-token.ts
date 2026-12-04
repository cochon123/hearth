import { PAIR_QUERY_PARAM } from "@/agent/client/constants";

const STORAGE_KEY = "hearth.daemon.token.v1";
const CHANGE_EVENT = "hearth-daemon-token";

export function loadDaemonToken(): string {
  if (typeof window === "undefined") return "";
  try {
    return window.sessionStorage.getItem(STORAGE_KEY)?.trim() ?? "";
  } catch {
    return "";
  }
}

/**
 * Reads `?pair=` from the current URL, stores it for this tab, and strips it
 * from the address bar so the session code is not left in history or share URLs.
 * Returns the captured value, or the already-stored session code if the query is absent.
 */
export function capturePairingTokenFromUrl(
  location: Pick<Location, "href"> | undefined = typeof window === "undefined" ? undefined : window.location,
  history: Pick<History, "replaceState" | "state"> | undefined = typeof window === "undefined"
    ? undefined
    : window.history,
): string {
  if (!location) return loadDaemonToken();
  let url: URL;
  try {
    url = new URL(location.href);
  } catch {
    return loadDaemonToken();
  }
  const pair = url.searchParams.get(PAIR_QUERY_PARAM)?.trim() ?? "";
  if (!pair) return loadDaemonToken();
  saveDaemonToken(pair);
  url.searchParams.delete(PAIR_QUERY_PARAM);
  const next = `${url.pathname}${url.search}${url.hash}`;
  try {
    history?.replaceState(history.state, "", next);
  } catch {
    /* private mode / file URLs */
  }
  return pair;
}

export function saveDaemonToken(token: string): void {
  if (typeof window === "undefined") return;
  const trimmed = token.trim();
  try {
    if (trimmed) window.sessionStorage.setItem(STORAGE_KEY, trimmed);
    else window.sessionStorage.removeItem(STORAGE_KEY);
  } catch {
    /* private mode */
  }
  window.dispatchEvent(new Event(CHANGE_EVENT));
}

export function daemonAuthHeaders(token = loadDaemonToken()): Record<string, string> {
  if (!token) return {};
  return { Authorization: `Bearer ${token}` };
}
