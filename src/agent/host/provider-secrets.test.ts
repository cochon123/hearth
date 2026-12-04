// Nothing of the daemon's token reaches a design partner's program: not in its environment, not in its arguments, not in the tool configuration it is given.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { AgentEvent } from "@/agent/contracts";
import { mcpBridgeServer } from "./mcp-bridge";
import { spawnCliDesignTurn } from "./cli-design-adapter";

const DAEMON_TOKEN = "daemon-secret-do-not-leak";

describe("what a design partner's program is given", () => {
  let dir: string;
  const saved: Record<string, string | undefined> = {};
  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "hearth-secrets-"));
    for (const key of ["HEARTH_DAEMON_TOKEN", "HEARTH_CLAUDE_BIN"]) saved[key] = process.env[key];
    process.env.HEARTH_DAEMON_TOKEN = DAEMON_TOKEN;
  });
  afterEach(() => {
    for (const [key, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it("the tool bridge's configuration holds the grant it was given, under its own name, and not the daemon's token", () => {
    const server = mcpBridgeServer(dir, "http://127.0.0.1:1/mcp", "hmcp_grant");
    expect(server.env).toMatchObject({ HEARTH_MCP_URL: "http://127.0.0.1:1/mcp", HEARTH_MCP_TOKEN: "hmcp_grant" });
    expect(JSON.stringify(server)).not.toContain(DAEMON_TOKEN);
    expect(Object.keys(server.env)).not.toContain("HEARTH_DAEMON_TOKEN");
    const source = fs.readFileSync(server.args[0]!, "utf8");
    expect(source).toContain("HEARTH_MCP_TOKEN");
    expect(source).not.toContain("HEARTH_DAEMON_TOKEN");
  });

  it("the program Claude is run as is started without the daemon's token in its environment, its arguments or the files it is given", async () => {
    const bin = path.join(dir, "claude");
    const dump = path.join(dir, "seen.json");
    fs.writeFileSync(bin, `#!/usr/bin/env node
const fs = require("node:fs");
fs.writeFileSync(${JSON.stringify(dump)}, JSON.stringify({ env: process.env, argv: process.argv.slice(2) }));
process.stdin.resume();
process.stdin.once("data", () => { process.stdout.write(JSON.stringify({ type: "result", subtype: "success", is_error: false, result: "ok" }) + "\\n"); process.exit(0); });
`);
    fs.chmodSync(bin, 0o755);
    process.env.HEARTH_CLAUDE_BIN = bin;
    const events: AgentEvent[] = [];
    await new Promise<void>((resolve) => {
      spawnCliDesignTurn({
        scratch: dir, mcpUrl: "http://127.0.0.1:1/mcp", token: "hmcp_grant",
        threadId: "th_1", turnId: "tu_1", houseContext: "", parts: [{ type: "text", text: "hello" }],
        settings: { model: "claude", effort: "low" }, developerInstructions: "",
        onSessionId: () => undefined,
        onEvent: (event) => { events.push(event); if (event.type === "turn.completed") resolve(); },
      });
    });
    const seen = JSON.parse(fs.readFileSync(dump, "utf8")) as { env: Record<string, string>; argv: string[] };
    expect(seen.env.HEARTH_DAEMON_TOKEN).toBeUndefined();
    expect(JSON.stringify(seen)).not.toContain(DAEMON_TOKEN);
    // the configuration the program reads its tools from names the grant, not the daemon's token
    const config = fs.readFileSync(path.join(dir, "hearth-mcp.json"), "utf8");
    expect(config).toContain("hmcp_grant");
    expect(config).not.toContain(DAEMON_TOKEN);
  });

  /** A program that says whether it was given the daemon's token, in a file of its own, whatever it is asked. */
  function recorder(name: string, answer: string): string {
    const bin = path.join(dir, name);
    const seen = path.join(dir, `${name}.seen.json`);
    fs.writeFileSync(bin, `#!/usr/bin/env node
const fs = require("node:fs");
const seen = fs.existsSync(${JSON.stringify(seen)}) ? JSON.parse(fs.readFileSync(${JSON.stringify(seen)}, "utf8")) : [];
seen.push({ args: process.argv.slice(2), daemonToken: process.env.HEARTH_DAEMON_TOKEN ?? null, mcpToken: process.env.HEARTH_MCP_TOKEN ?? null });
fs.writeFileSync(${JSON.stringify(seen)}, JSON.stringify(seen));
process.stdout.write(${JSON.stringify(answer)});
`);
    fs.chmodSync(bin, 0o755);
    return seen;
  }

  it("the version check of Claude does not get the daemon's token", async () => {
    const { probeClaudeVersion } = await import("./studio-providers");
    const bin = path.join(dir, "claude");
    const seen = recorder("claude", "2.1.329 (Claude Code)\n");
    process.env.HEARTH_MCP_TOKEN = "also-secret";
    expect(probeClaudeVersion(bin)).toBe("2.1.329");
    const calls = JSON.parse(fs.readFileSync(seen, "utf8")) as { args: string[]; daemonToken: string | null; mcpToken: string | null }[];
    expect(calls).toEqual([expect.objectContaining({ args: ["--version"], daemonToken: null, mcpToken: null })]);
    delete process.env.HEARTH_MCP_TOKEN;
  });

  it("the sign-in checks of Claude, ChatGPT and the others do not get the daemon's token", async () => {
    const { detectStudioPartners } = await import("./studio-providers");
    const keys = ["HEARTH_CODEX_BIN", "HEARTH_CLAUDE_BIN", "HEARTH_GROK_BIN", "HEARTH_CURSOR_BIN", "XAI_API_KEY"] as const;
    const saved2 = Object.fromEntries(keys.map((key) => [key, process.env[key]]));
    delete process.env.XAI_API_KEY; // (a key is a sign-in of its own, and Grok Build would not be asked)
    const codexSeen = recorder("codex", "Logged in using ChatGPT\n");
    const claudeSeen = recorder("claude", JSON.stringify({ loggedIn: true }));
    const grokSeen = recorder("grok", "You are logged in with grok.com.\n");
    const cursorSeen = recorder("cursor-agent", "User Email  a@b.c\n");
    process.env.HEARTH_CODEX_BIN = path.join(dir, "codex");
    process.env.HEARTH_CLAUDE_BIN = path.join(dir, "claude");
    process.env.HEARTH_CURSOR_BIN = path.join(dir, "cursor-agent");
    const checked = (seen: string) => {
      expect(fs.existsSync(seen), seen).toBe(true);
      const calls = JSON.parse(fs.readFileSync(seen, "utf8")) as { daemonToken: string | null }[];
      expect(calls.length).toBeGreaterThan(0);
      for (const call of calls) expect(call.daemonToken).toBeNull();
    };
    try {
      process.env.HEARTH_GROK_BIN = path.join(dir, "grok");
      await detectStudioPartners(dir);
      for (const seen of [codexSeen, claudeSeen, grokSeen, cursorSeen]) checked(seen);
    } finally {
      for (const key of keys) {
        if (saved2[key] === undefined) delete process.env[key];
        else process.env[key] = saved2[key];
      }
    }
  });

  it("no program of a design partner is started from the whole of Hearth's environment: every spawn goes through providerEnv", () => {
    // (the desktop's ChatGPT login builds its own environment, in desktop/chatgpt.ts)
    const sources = ["desktop/main.ts", "desktop/chatgpt.ts", "src/agent/host/studio-providers.ts", "src/agent/host/cli-design-adapter.ts", "src/agent/host/acp-design-adapter.ts", "src/agent/host/codex-adapter.ts", "src/agent/host/claude-review.ts", "src/desktop/codex.ts"];
    for (const source of sources) {
      const text = fs.readFileSync(path.join(process.cwd(), source), "utf8");
      expect(text, `${source} passes the whole process environment to a program`).not.toMatch(/env:\s*process\.env\b|\.\.\.process\.env\b/);
    }
    const chatgpt = fs.readFileSync(path.join(process.cwd(), "desktop/chatgpt.ts"), "utf8");
    expect(chatgpt).toMatch(/env\(\): NodeJS\.ProcessEnv \{[^}]*providerEnv\(/);
    // and the sign-in is started with that environment, not with the process's own
    expect(chatgpt).toMatch(/launchLogin\(bin, \{[^}]*env: this\.env\(\)/);
  });
});
