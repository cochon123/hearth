import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import type { AgentEvent } from "@/agent/contracts";
import { claudeStreamInput, cliDesignArgs, spawnCliDesignTurn } from "./cli-design-adapter";

describe("Claude streamed prompt input", () => {
  it("passes hidden reference images as image blocks in the provider message", () => {
    const image = { type: "image" as const, dataUrl: "data:image/webp;base64,AQID", name: "site.webp", mime: "image/webp" as const, bytes: 3 };
    const [line] = claudeStreamInput("Review the design", [image]).trim().split("\n");
    const frame = JSON.parse(line!) as {
      type: string;
      message: { role: string; content: { type: string; text?: string; source?: { type: string; media_type: string; data: string } }[] };
    };

    expect(frame.type).toBe("user");
    expect(frame.message.content).toEqual([
      { type: "text", text: "Review the design" },
      { type: "image", source: { type: "base64", media_type: "image/webp", data: "AQID" } },
    ]);
    expect(cliDesignArgs({ mcpConfigPath: "/tmp/hearth-mcp.json" })).toContain("stream-json");
  });
});

describe("Claude design turn stream", () => {
  it("surfaces thinking as soon as it starts and never repeats streamed text", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "hearth-claude-stream-"));
    const bin = path.join(dir, "claude");
    const lines = [
      { type: "system", subtype: "init", session_id: "s1" },
      { type: "stream_event", event: { type: "content_block_start", index: 0, content_block: { type: "thinking", thinking: "" } } },
      { type: "stream_event", event: { type: "content_block_delta", index: 0, delta: { type: "thinking_delta", thinking: "" } } },
      { type: "assistant", message: { content: [{ type: "thinking", thinking: "" }] } },
      { type: "stream_event", event: { type: "content_block_start", index: 1, content_block: { type: "text", text: "" } } },
      { type: "stream_event", event: { type: "content_block_delta", index: 1, delta: { type: "text_delta", text: "Two " } } },
      { type: "stream_event", event: { type: "content_block_delta", index: 1, delta: { type: "text_delta", text: "storeys." } } },
      { type: "assistant", message: { content: [{ type: "text", text: "Two storeys." }] } },
      { type: "result", subtype: "success", is_error: false, result: "Two storeys." },
    ];
    fs.writeFileSync(bin, `#!/usr/bin/env node\nprocess.stdin.resume();\nprocess.stdin.once("data", () => { for (const line of ${JSON.stringify(lines)}) process.stdout.write(JSON.stringify(line) + "\\n"); });\n`);
    fs.chmodSync(bin, 0o755);
    const previous = process.env.HEARTH_CLAUDE_BIN;
    process.env.HEARTH_CLAUDE_BIN = bin;
    try {
      const events: AgentEvent[] = [];
      await new Promise<void>((resolve) => {
        spawnCliDesignTurn({
          scratch: dir, mcpUrl: "http://127.0.0.1:1/mcp", token: "t",
          threadId: "th_1", turnId: "tu_1", houseContext: "", parts: [{ type: "text", text: "two storeys" }],
          settings: { model: "claude-opus-5-5", effort: "high" },
          onEvent: (event) => { events.push(event); if (event.type === "turn.completed") resolve(); },
        });
      });
      expect(events[0]).toMatchObject({ type: "item.started", item: { type: "reasoning" } });
      const text = events.flatMap((event) => event.type === "item.delta" && event.stream === "text" ? [event.delta] : []).join("");
      expect(text).toBe("Two storeys.");
      expect(events.at(-1)).toMatchObject({ type: "turn.completed", status: "completed" });
    } finally {
      if (previous === undefined) delete process.env.HEARTH_CLAUDE_BIN;
      else process.env.HEARTH_CLAUDE_BIN = previous;
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it("starts a new message after each use of the house tools", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "hearth-claude-parts-"));
    const bin = path.join(dir, "claude");
    const text = (index: number, value: string) => [
      { type: "stream_event", event: { type: "content_block_start", index, content_block: { type: "text", text: "" } } },
      { type: "stream_event", event: { type: "content_block_delta", index, delta: { type: "text_delta", text: value } } },
    ];
    const tool = (index: number) => (
      { type: "stream_event", event: { type: "content_block_start", index, content_block: { type: "tool_use", id: `t${index}`, name: "mcp__hearth__house_apply", input: {} } } }
    );
    const lines = [
      { type: "system", subtype: "init", session_id: "s1" },
      ...text(0, "I'll draw the ground floor."),
      tool(1),
      ...text(0, "Walls are in. Now the doors."),
      tool(1),
      ...text(0, "Done."),
      { type: "stream_event", event: { type: "content_block_start", index: 1, content_block: { type: "thinking", thinking: "" } } },
      ...text(2, "Here is the plan."),
      { type: "result", subtype: "success", is_error: false, result: "Here is the plan." },
    ];
    fs.writeFileSync(bin, `#!/usr/bin/env node\nprocess.stdin.resume();\nprocess.stdin.once("data", () => { for (const line of ${JSON.stringify(lines)}) process.stdout.write(JSON.stringify(line) + "\\n"); });\n`);
    fs.chmodSync(bin, 0o755);
    const previous = process.env.HEARTH_CLAUDE_BIN;
    process.env.HEARTH_CLAUDE_BIN = bin;
    try {
      const events: AgentEvent[] = [];
      await new Promise<void>((resolve) => {
        spawnCliDesignTurn({
          scratch: dir, mcpUrl: "http://127.0.0.1:1/mcp", token: "t",
          threadId: "th_1", turnId: "tu_1", houseContext: "", parts: [{ type: "text", text: "a house" }],
          settings: { model: "claude-opus-5-5", effort: "high" },
          onEvent: (event) => { events.push(event); if (event.type === "turn.completed") resolve(); },
        });
      });
      const messages = events.flatMap((event) =>
        event.type === "item.completed" && event.item.type === "agentMessage" ? [event.item] : []);
      expect(messages.map((message) => message.text)).toEqual([
        "I'll draw the ground floor.",
        "Walls are in. Now the doors.",
        "Done.\n\nHere is the plan.",
      ]);
      expect(new Set(messages.map((message) => message.id)).size).toBe(3);
    } finally {
      if (previous === undefined) delete process.env.HEARTH_CLAUDE_BIN;
      else process.env.HEARTH_CLAUDE_BIN = previous;
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it("hands a steering message to the running pass and closes the input once Claude answers", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "hearth-claude-steer-"));
    const bin = path.join(dir, "claude");
    const received = path.join(dir, "received.jsonl");
    const first = [
      { type: "system", subtype: "init", session_id: "s1" },
      { type: "stream_event", event: { type: "content_block_start", index: 0, content_block: { type: "text", text: "" } } },
      { type: "stream_event", event: { type: "content_block_delta", index: 0, delta: { type: "text_delta", text: "Drawing every room." } } },
      { type: "stream_event", event: { type: "content_block_start", index: 1, content_block: { type: "tool_use", id: "t1", name: "mcp__hearth__house_apply", input: {} } } },
    ];
    const afterSteer = [
      { type: "stream_event", event: { type: "content_block_start", index: 0, content_block: { type: "text", text: "" } } },
      { type: "stream_event", event: { type: "content_block_delta", index: 0, delta: { type: "text_delta", text: "Porch added." } } },
      { type: "result", subtype: "success", is_error: false, result: "Porch added." },
    ];
    // Like Claude: reads each message as it arrives, and exits when its input closes.
    fs.writeFileSync(bin, `#!/usr/bin/env node
const fs = require("node:fs");
let seen = 0;
require("node:readline").createInterface({ input: process.stdin }).on("line", (line) => {
  fs.appendFileSync(${JSON.stringify(received)}, line + "\\n");
  seen += 1;
  for (const out of seen === 1 ? ${JSON.stringify(first)} : ${JSON.stringify(afterSteer)}) process.stdout.write(JSON.stringify(out) + "\\n");
});
`);
    fs.chmodSync(bin, 0o755);
    const previous = process.env.HEARTH_CLAUDE_BIN;
    process.env.HEARTH_CLAUDE_BIN = bin;
    try {
      const events: AgentEvent[] = [];
      let turn: ReturnType<typeof spawnCliDesignTurn> | undefined;
      const done = new Promise<void>((resolve) => {
        turn = spawnCliDesignTurn({
          scratch: dir, mcpUrl: "http://127.0.0.1:1/mcp", token: "t",
          threadId: "th_1", turnId: "tu_1", houseContext: "", parts: [{ type: "text", text: "a house" }],
          settings: { model: "claude-opus-5-5", effort: "high" },
          onEvent: (event) => { events.push(event); if (event.type === "turn.completed") resolve(); },
        });
      });
      await expect.poll(() => events.some((event) => event.type === "item.completed" && event.item.type === "agentMessage")).toBe(true);
      expect(turn!.steer([{ type: "text", text: "Add a porch" }])).toBe(true);
      await done;

      const lines = fs.readFileSync(received, "utf8").trim().split("\n").map((line) => JSON.parse(line) as { message: { content: { text?: string }[] } });
      expect(lines).toHaveLength(2);
      expect(lines[1]!.message.content[0]!.text).toBe("Add a porch");
      const messages = events.flatMap((event) => event.type === "item.completed" && event.item.type === "agentMessage" ? [event.item.text] : []);
      expect(messages).toEqual(["Drawing every room.", "Porch added."]);
      expect(events.filter((event) => event.type === "turn.completed")).toEqual([expect.objectContaining({ status: "completed" })]);
      expect(turn!.steer([{ type: "text", text: "Too late" }])).toBe(false);
    } finally {
      if (previous === undefined) delete process.env.HEARTH_CLAUDE_BIN;
      else process.env.HEARTH_CLAUDE_BIN = previous;
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});
