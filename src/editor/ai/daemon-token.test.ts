import { describe, expect, it, vi } from "vitest";
import { capturePairingTokenFromUrl, daemonAuthHeaders, loadDaemonToken, saveDaemonToken } from "./daemon-token";

function memoryStorage() {
  const store = new Map<string, string>();
  return {
    getItem(key: string) {
      return store.has(key) ? store.get(key)! : null;
    },
    setItem(key: string, value: string) {
      store.set(key, value);
    },
    removeItem(key: string) {
      store.delete(key);
    },
  };
}

describe("daemon token", () => {
  // (`vi.stubGlobal` is put back after each test: a `window` left on the global is the next file's in a shared worker)
  it("stores the session code in sessionStorage, not localStorage", () => {
    const session = memoryStorage();
    const local = memoryStorage();
    const win = {
      sessionStorage: session,
      localStorage: local,
      dispatchEvent: () => true,
    };
    vi.stubGlobal("window", win);
    saveDaemonToken("pair-code");
    expect(loadDaemonToken()).toBe("pair-code");
    expect(session.getItem("hearth.daemon.token.v1")).toBe("pair-code");
    expect(local.getItem("hearth.daemon.token.v1")).toBeNull();
    expect(daemonAuthHeaders()).toEqual({ Authorization: "Bearer pair-code" });
  });

  it("stores ?pair= in this tab and strips it from the address", () => {
    const session = memoryStorage();
    const local = memoryStorage();
    const history = {
      state: null as unknown,
      replaceState: (_state: unknown, _title: string, url: string) => {
        href = `https://hearth.local${url}`;
      },
    };
    let href = "https://hearth.local/studio?pair=session-code&rehearsal=demo";
    const win = {
      sessionStorage: session,
      localStorage: local,
      dispatchEvent: () => true,
      location: {
        get href() {
          return href;
        },
      },
      history,
    };
    vi.stubGlobal("window", win);
    const captured = capturePairingTokenFromUrl(win.location, history);
    expect(captured).toBe("session-code");
    expect(loadDaemonToken()).toBe("session-code");
    expect(href).toBe("https://hearth.local/studio?rehearsal=demo");
    expect(href.includes("pair=")).toBe(false);
    expect(local.getItem("hearth.daemon.token.v1")).toBeNull();
  });
});
