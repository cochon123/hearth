import { describe, expect, it } from "vitest";
import { ToolGrants, TOOL_GRANT_TTL_MS } from "./tool-grants";
import { providerEnv } from "./provider-env";

describe("grants for the house tools", () => {
  it("are found by their token, are not the token itself, and are refused when unknown or empty", () => {
    const grants = new ToolGrants();
    const token = grants.issue({ threadId: "th_1", turnId: "tu_1", houseId: "house_a" });
    expect(token).toMatch(/^hmcp_/);
    expect(grants.resolve(token)).toMatchObject({ threadId: "th_1", turnId: "tu_1", houseId: "house_a" });
    expect(grants.resolve(token + "x")).toBeNull();
    expect(grants.resolve("")).toBeNull();
    expect(grants.resolve(undefined)).toBeNull();
    expect(grants.resolve("daemon-token")).toBeNull();
    // only a digest is kept: the token is not among what is held
    expect(JSON.stringify([...(grants as unknown as { held: Map<string, unknown> }).held.entries()])).not.toContain(token);
  });

  it("end with their turn, and not before; another turn's grants are left alone", () => {
    const grants = new ToolGrants();
    const one = grants.issue({ threadId: "th_1", turnId: "tu_1" });
    const two = grants.issue({ threadId: "th_1", turnId: "tu_2" });
    const convo = grants.issue({ threadId: "th_1" });
    grants.endTurn("tu_1");
    expect(grants.resolve(one)).toBeNull();
    expect(grants.resolve(two)).not.toBeNull();
    expect(grants.resolve(convo)).not.toBeNull();
  });

  it("end with their conversation, and with the host", () => {
    const grants = new ToolGrants();
    const a = grants.issue({ threadId: "th_1", turnId: "tu_1" });
    const b = grants.issue({ threadId: "th_2", turnId: "tu_2" });
    grants.endThread("th_1");
    expect(grants.resolve(a)).toBeNull();
    expect(grants.resolve(b)).not.toBeNull();
    grants.stop();
    expect(grants.resolve(b)).toBeNull();
    expect(grants.size).toBe(0);
  });

  it("a turn's grant expires after a while whatever happens, and the sweep forgets it", () => {
    let now = 1_000;
    const grants = new ToolGrants({ now: () => now });
    const token = grants.issue({ threadId: "th_1", turnId: "tu_1" });
    now += TOOL_GRANT_TTL_MS - 1;
    expect(grants.resolve(token)).not.toBeNull();
    now += 2;
    expect(grants.resolve(token)).toBeNull();
    grants.issue({ threadId: "th_2", turnId: "tu_2" });
    expect(grants.size).toBe(1);
  });

  it("a conversation's grant has no fixed lifetime: it lives as long as its session, however long the app has been open, and ends only when the session does", () => {
    let now = 1_000;
    const grants = new ToolGrants({ now: () => now });
    const convo = grants.issue({ threadId: "th_1" });
    const perTurn = grants.issue({ threadId: "th_1", turnId: "tu_1" });
    // a day and a half later
    now += 36 * 60 * 60 * 1000;
    expect(grants.resolve(convo)).not.toBeNull();
    expect(grants.resolve(perTurn)).toBeNull();
    // a sweep (another grant being made) does not take it either
    grants.issue({ threadId: "th_2" });
    expect(grants.resolve(convo)).not.toBeNull();
    now += 7 * 24 * 60 * 60 * 1000;
    expect(grants.resolve(convo)).not.toBeNull();
    grants.endThread("th_1");
    expect(grants.resolve(convo)).toBeNull();
  });

  it("bind a conversation's grant to the first house it is used on, and to no other", () => {
    const grants = new ToolGrants();
    const token = grants.issue({ threadId: "th_1" });
    const first = grants.resolve(token)!;
    expect(first.houseId).toBeNull();
    expect(first.bindHouse("house_a")).toBe(true);
    const again = grants.resolve(token)!;
    expect(again.houseId).toBe("house_a");
    expect(again.bindHouse("house_a")).toBe(true);
    expect(again.bindHouse("house_b")).toBe(false);
  });
});

describe("the environment a design partner's program is started with", () => {
  it("has nothing of the daemon's token, however it got into the process, and keeps what the program needs", () => {
    const base = { PATH: "/bin", HOME: "/home/x", HEARTH_DAEMON_TOKEN: "secret", HEARTH_MCP_TOKEN: "also", ANTHROPIC_API_KEY: "kept" };
    const env = providerEnv({ CODEX_HOME: "/c" }, base);
    expect(env.HEARTH_DAEMON_TOKEN).toBeUndefined();
    expect(env.HEARTH_MCP_TOKEN).toBeUndefined();
    expect(env).toMatchObject({ PATH: "/bin", HOME: "/home/x", CODEX_HOME: "/c", ANTHROPIC_API_KEY: "kept" });
    // a grant the host puts in on purpose (the bridge's own environment) is the one thing allowed
    expect(providerEnv({ HEARTH_MCP_TOKEN: "hmcp_x" }, base).HEARTH_MCP_TOKEN).toBe("hmcp_x");
    expect(base.HEARTH_DAEMON_TOKEN).toBe("secret");
  });
});
