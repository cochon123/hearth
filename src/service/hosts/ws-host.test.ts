/**
 * The house service on the daemon's socket, from a real client: the door is the agent's door (token, allowed origins, Host check), and a window whose connection drops reconnects, asks again for the
 * houses it watched, and says so.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { loadLive, renameLive } from "@hearth/model/live";
import { WebSocket } from "ws";
import { listenDaemon, waitForDaemon, type StartedDaemon } from "@/cli/serve";
import { ReconnectingLink } from "@/editor/house-link";
import { HouseClient, webSocketTransport } from "../client";
import { HouseService } from "../house-service";
import { houseText } from "../house-text";
import { MemoryStorage } from "../storage";
import { loadHouse } from "@hearth/compiler/testing";

const token = "house-test-token";
const origins = ["http://127.0.0.1:4711"];
const copy = { id: "house_ws", name: "x", elements: {}, levels: [] } as never;

describe("the house service on the daemon's socket", () => {
  let daemon: StartedDaemon | undefined;
  afterEach(async () => {
    await new Promise<void>((resolve) => { if (!daemon) return resolve(); daemon.server.close(() => resolve()); });
    daemon = undefined;
  });

  async function started() {
    const storage = new MemoryStorage();
    const houses = new HouseService({ storage, host: "daemon", saveDelayMs: 0 });
    daemon = await waitForDaemon(listenDaemon({ port: 0, token, origins, silent: true, persistSession: false, agent: false, houses }));
    return { houses, storage, url: `ws://127.0.0.1:${daemon.port}/house` };
  }

  const text = () => houseText({ id: "house_ws", createdAt: "2026-11-18T09:00:00.000Z" }, loadHouse("slice"));

  it("answers a client that has the token: a house made through the socket is kept and listed", async () => {
    const { url, storage } = await started();
    const client = new HouseClient(await webSocketTransport(`${url}?token=${token}`));
    expect((await client.hello()).host).toBe("daemon");
    await client.request("create", { id: "house_ws", name: "Socket house", text: text(), copy, origin: "scratch" });
    expect((await client.request("list", {})).map((h) => h.id)).toEqual(["house_ws"]);
    expect(storage.texts.has("house_ws")).toBe(true);
    client.close();
  });

  it("turns away a client with no token or a wrong one, and a page that is not an allowed origin", async () => {
    const { url } = await started();
    await expect(webSocketTransport(url, 1500)).rejects.toThrow();
    await expect(webSocketTransport(`${url}?token=wrong`, 1500)).rejects.toThrow();
    const evil = new WebSocket(`${url}?token=${token}`, { headers: { Origin: "http://evil.example" } });
    const outcome = await new Promise<string>((resolve) => {
      evil.on("open", () => resolve("open"));
      evil.on("error", () => resolve("refused"));
      evil.on("close", () => resolve("refused"));
    });
    expect(outcome).toBe("refused");
  });

  it("turns away a request whose Host is not the daemon's (a rebound page)", async () => {
    const { url } = await started();
    const rebound = new WebSocket(`${url}?token=${token}`, { headers: { Host: "evil.example" } });
    const outcome = await new Promise<string>((resolve) => {
      rebound.on("open", () => resolve("open"));
      rebound.on("error", () => resolve("refused"));
      rebound.on("close", () => resolve("refused"));
    });
    expect(outcome).toBe("refused");
  });

  it("reconnects when the connection drops, watches again, and says so", async () => {
    const { url, houses } = await started();
    const port = daemon!.port;
    const link = new ReconnectingLink(() => webSocketTransport(`${url}?token=${token}`, 500), 20);
    const states: boolean[] = [];
    link.onStatus((up) => states.push(up));
    await link.request("create", { id: "house_ws", name: "Socket house", text: text(), copy, origin: "scratch" });
    await link.watch("house_ws");

    // the daemon stops (its sockets close) and comes back on the same port, with the same houses
    await new Promise<void>((resolve) => { daemon!.server.close(() => resolve()); });
    await vi.waitFor(() => expect(states).toEqual([false]), { timeout: 3000 });
    daemon = await waitForDaemon(listenDaemon({ port, token, origins, silent: true, persistSession: false, agent: false, houses }));
    await vi.waitFor(() => expect(states).toEqual([false, true]), { timeout: 5000 });

    // it is watching again: another window's change reaches it
    const heard: string[] = [];
    link.onEvent((event) => heard.push(event.type));
    const other = new HouseClient(await webSocketTransport(`${url}?token=${token}`));
    const file = (await other.request("open", { id: "house_ws" }))!;
    const loaded = loadLive(file.text);
    if (!loaded.ok) throw new Error(loaded.reason);
    const renamed = renameLive(loaded.live, "Renamed on the other window", "2026-11-18T10:00:00.000Z");
    const reply = await other.request("append", { id: "house_ws", base: file.tip, entries: renamed.history.entries.slice(loaded.live.history.entries.length) });
    expect(reply.ok).toBe(true);
    await vi.waitFor(() => expect(heard).toContain("entries"), { timeout: 3000 });
    link.close();
    other.close();
  });
});
