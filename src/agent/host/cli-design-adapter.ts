import fs from "node:fs";
import { providerEnv } from "./provider-env";
import path from "node:path";
import type { AgentEvent, AgentSettings, ThreadId, TurnId, UserInputPart } from "@/agent/contracts";
import { spawnArgv, killProcessTree } from "@/cli/spawn-cli";
import { attachedFileText, wrapHouseContext } from "@/agent/prompt";
import { acpTextItemId } from "./acp-design-adapter";
import { mcpBridgeServer } from "./mcp-bridge";
import { resolvePartnerBinary } from "./studio-providers";

function writePartnerMcpConfig(input: {
  scratch: string;
  mcpUrl: string;
  token: string;
}): string {
  const server = mcpBridgeServer(input.scratch, input.mcpUrl, input.token);
  const mcpConfigPath = path.join(input.scratch, "hearth-mcp.json");
  // (it holds the grant for the turn: only this user reads it, whatever the folder's own mode, and a file that is already there is set to it too)
  fs.writeFileSync(mcpConfigPath, `${JSON.stringify({ mcpServers: { hearth: server } }, null, 2)}\n`, { encoding: "utf8", mode: 0o600 });
  fs.chmodSync(mcpConfigPath, 0o600);
  return mcpConfigPath;
}

function textFromParts(houseContext: string, parts: UserInputPart[]): string {
  const chunks: string[] = [];
  const context = wrapHouseContext(houseContext);
  if (context) chunks.push(context);
  for (const part of parts) {
    if (part.type === "text") chunks.push(part.text);
    else if (part.type === "mention") chunks.push(`@${part.label}`);
    else if (part.type === "file") chunks.push(attachedFileText(part));
    else chunks.push("(an image is attached — describe what you see in the house)");
  }
  return chunks.join("\n\n");
}

/** Claude's streaming input protocol supports image blocks without exposing them as chat timeline items. */
export function claudeStreamInput(prompt: string, parts: UserInputPart[]): string {
  const content = [
    { type: "text", text: prompt },
    ...parts.flatMap((part) => part.type === "image" ? [{
      type: "image",
      source: {
        type: "base64",
        media_type: part.mime,
        data: part.dataUrl.slice(part.dataUrl.indexOf(",") + 1),
      },
    }] : []),
  ];
  return `${JSON.stringify({
    type: "user",
    message: { role: "user", content },
    parent_tool_use_id: null,
  })}\n`;
}

export function cliDesignArgs(
  input: { mcpConfigPath: string; resumeId?: string; model?: string; effort?: string },
): string[] {
  const args = [
    "-p",
    "--output-format",
    "stream-json",
    "--verbose",
    // Stream thinking and text as they happen; a long silent think otherwise trips the first-response cutoff.
    "--include-partial-messages",
    "--mcp-config",
    input.mcpConfigPath,
    "--strict-mcp-config",
    "--input-format", "stream-json",
    "--tools", "",
    "--allowedTools", "mcp__hearth__*",
  ];
  if (input.model && input.model !== "claude" && input.model !== "default") args.push("--model", input.model);
  if (input.effort) args.push("--effort", input.effort);
  if (input.resumeId) args.push("--resume", input.resumeId);
  return args;
}

function extractDelta(obj: Record<string, unknown>): string {
  if (typeof obj.delta === "string") return obj.delta;
  const delta = obj.delta as Record<string, unknown> | undefined;
  if (delta && typeof delta.text === "string") return delta.text;
  if (typeof obj.result === "string") return obj.result;
  const message = obj.message as Record<string, unknown> | undefined;
  const content = message?.content;
  if (Array.isArray(content)) {
    return content
      .map((item) => {
        const row = item as Record<string, unknown>;
        return typeof row.text === "string" ? row.text : "";
      })
      .join("");
  }
  return "";
}

function isToolUseBlock(block: Record<string, unknown>): boolean {
  return typeof block.type === "string" && block.type.endsWith("tool_use");
}

function messageUsesTool(obj: Record<string, unknown>): boolean {
  const content = (obj.message as Record<string, unknown> | undefined)?.content;
  return Array.isArray(content) && content.some((item) => isToolUseBlock(item as Record<string, unknown>));
}

/** First http(s) URL in text. Never returns other schemes. */
export function firstOpenableHttpUrl(text: string): string | undefined {
  const match = String(text ?? "").match(/https?:\/\/[^\s<>"']+/i);
  if (!match?.[0]) return undefined;
  try {
    const parsed = new URL(match[0].replace(/[.,);]+$/g, ""));
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return undefined;
    return parsed.href;
  } catch {
    return undefined;
  }
}

export function spawnPartnerLogin(onPending: (authUrl?: string) => void): void {
  const bin = resolvePartnerBinary("claude");
  if (!bin) {
    onPending();
    return;
  }
  const child = spawnArgv(bin, ["auth", "login"], {
    stdio: ["ignore", "pipe", "pipe"],
    env: providerEnv(),
  });
  const chunks: Buffer[] = [];
  const onData = (c: Buffer) => {
    chunks.push(c);
    const url = firstOpenableHttpUrl(Buffer.concat(chunks).toString("utf8"));
    if (url) onPending(url);
  };
  child.stdout?.on("data", onData);
  child.stderr?.on("data", onData);
  setTimeout(() => {
    if (chunks.length === 0) onPending();
  }, 2500);
}

/** A running Claude pass. `steer` hands it a message it reads at its next step; false once it has finished. */
export interface CliDesignTurn {
  stop: () => void;
  steer: (parts: UserInputPart[]) => boolean;
}

export function spawnCliDesignTurn(input: {
  scratch: string;
  mcpUrl: string;
  token: string;
  threadId: ThreadId;
  turnId: TurnId;
  houseContext: string;
  parts: UserInputPart[];
  settings: AgentSettings;
  resumeId?: string;
  developerInstructions?: string;
  /** A later pass on the same turn (steering) names its messages apart from the first. */
  itemScope?: string;
  startedAt?: number;
  onEvent: (event: AgentEvent) => void;
  onSessionId?: (id: string) => void;
}): CliDesignTurn {
  const bin = resolvePartnerBinary("claude");
  if (!bin) {
    input.onEvent({
      type: "error",
      threadId: input.threadId,
      turnId: input.turnId,
      message: "Claude is not on this computer.",
      willRetry: false,
    });
    input.onEvent({
      type: "turn.completed",
      threadId: input.threadId,
      turnId: input.turnId,
      status: "failed",
      durationMs: 0,
    });
    return { stop: () => undefined, steer: () => false };
  }
  const mcpConfigPath = writePartnerMcpConfig({
    scratch: input.scratch,
    mcpUrl: input.mcpUrl,
    token: input.token,
  });
  const prompt = [input.developerInstructions, textFromParts(input.houseContext, input.parts)].filter(Boolean).join("\n\n");
  const args = cliDesignArgs({ mcpConfigPath, resumeId: input.resumeId, model: input.settings.model, effort: input.settings.effort });
  const startedAt = input.startedAt ?? Date.now();
  const items = input.itemScope ?? input.turnId;
  const child = spawnArgv(bin, args, {
    cwd: input.scratch,
    env: providerEnv(),
    stdio: ["pipe", "pipe", "pipe"],
  });
  let buffer = "";
  let sawText = false;
  // One message per stretch of text between tool uses, like the ACP adapter.
  let part = 0;
  let partText = "";
  let interrupted = false;
  let finished = false;
  let stderr = "";
  let resultError: string | undefined;
  // Open until Claude's answer is in, so steering can reach the running pass.
  let inputOpen = true;
  const closeInput = () => {
    if (!inputOpen) return;
    inputOpen = false;
    child.stdin?.end();
  };
  let streamed = false;
  let reasoning: string | undefined;
  const reasoningId = `reasoning_${items}`;
  const startReasoning = () => {
    if (reasoning !== undefined) return;
    reasoning = "";
    input.onEvent({
      type: "item.started",
      threadId: input.threadId,
      turnId: input.turnId,
      atMs: Date.now(),
      item: { type: "reasoning", id: reasoningId, summary: [], content: [] },
    });
  };
  const emitReasoning = (delta: string) => {
    startReasoning();
    if (!delta) return;
    reasoning += delta;
    input.onEvent({
      type: "item.delta",
      threadId: input.threadId,
      turnId: input.turnId,
      itemId: reasoningId,
      stream: "reasoning",
      delta,
    });
  };
  const onStreamEvent = (event: Record<string, unknown>) => {
    const block = (event.content_block ?? {}) as Record<string, unknown>;
    const delta = (event.delta ?? {}) as Record<string, unknown>;
    if (event.type === "content_block_start" && block.type === "thinking") startReasoning();
    else if (event.type === "content_block_start" && isToolUseBlock(block)) sealText();
    // A new text block in the same stretch (after thinking) is a new paragraph, not more of the last sentence.
    else if (event.type === "content_block_start" && block.type === "text" && partText.trim()) emitText("\n\n");
    else if (event.type === "content_block_delta" && delta.type === "thinking_delta") emitReasoning(typeof delta.thinking === "string" ? delta.thinking : "");
    else if (event.type === "content_block_delta" && delta.type === "text_delta" && typeof delta.text === "string") emitText(delta.text);
  };
  const emitText = (delta: string) => {
    if (!delta) return;
    sawText = true;
    const itemId = acpTextItemId(items, part);
    if (!partText) {
      input.onEvent({
        type: "item.started",
        threadId: input.threadId,
        turnId: input.turnId,
        atMs: Date.now(),
        item: { type: "agentMessage", id: itemId, text: "" },
      });
    }
    input.onEvent({
      type: "item.delta",
      threadId: input.threadId,
      turnId: input.turnId,
      itemId,
      stream: "text",
      delta,
    });
    partText += delta;
  };
  /** Close the current stretch as its own message when the work starts, so
   *  narration and work alternate instead of piling into one block of text. */
  const sealText = () => {
    if (!partText.trim()) return;
    input.onEvent({
      type: "item.completed",
      threadId: input.threadId,
      turnId: input.turnId,
      atMs: Date.now(),
      item: { type: "agentMessage", id: acpTextItemId(items, part), text: partText },
    });
    part += 1;
    partText = "";
  };
  const onLine = (line: string) => {
    const trimmed = line.trim();
    if (!trimmed.startsWith("{")) return;
    try {
      const obj = JSON.parse(trimmed) as Record<string, unknown>;
      const session = obj.session_id ?? obj.sessionId;
      if (typeof session === "string" && session) input.onSessionId?.(session);
      const type = String(obj.type ?? "");
      if (type === "stream_event") {
        streamed = true;
        onStreamEvent((obj.event ?? {}) as Record<string, unknown>);
        return;
      }
      // Once partial chunks stream, whole assistant messages would repeat the same text.
      if (type.includes("delta") || (type === "assistant" && !streamed) || type === "content_block_delta") {
        emitText(extractDelta(obj));
      }
      if (type === "assistant" && !streamed && messageUsesTool(obj)) sealText();
      if (type === "result") {
        if (obj.is_error) resultError = typeof obj.result === "string" ? obj.result : "That design pass did not finish.";
        else {
          resultError = undefined;
          if (!sawText && typeof obj.result === "string") emitText(obj.result);
        }
        // A steering message that came in too late for this answer is already queued and still runs.
        sealText();
        closeInput();
      }
    } catch {
      /* ignore non-json */
    }
  };
  child.stdout?.on("data", (chunk: Buffer) => {
    buffer += chunk.toString("utf8");
    const lines = buffer.split("\n");
    buffer = lines.pop() ?? "";
    for (const line of lines) onLine(line);
  });
  child.stderr?.on("data", (chunk: Buffer) => { stderr = (stderr + chunk.toString("utf8")).slice(-4000); });
  const finish = (code: number | null) => {
    if (finished) return;
    finished = true;
    inputOpen = false;
    if (buffer.trim()) onLine(buffer);
    if (reasoning !== undefined) {
      input.onEvent({
        type: "item.completed",
        threadId: input.threadId,
        turnId: input.turnId,
        atMs: Date.now(),
        item: { type: "reasoning", id: reasoningId, summary: [], content: reasoning ? [reasoning] : [] },
      });
    }
    if (partText) {
      input.onEvent({
        type: "item.completed",
        threadId: input.threadId,
        turnId: input.turnId,
        atMs: Date.now(),
        item: { type: "agentMessage", id: acpTextItemId(items, part), text: partText },
      });
    }
    input.onEvent({
      type: "turn.completed",
      threadId: input.threadId,
      turnId: input.turnId,
      status: interrupted ? "interrupted" : code === 0 && !resultError ? "completed" : "failed",
      durationMs: Date.now() - startedAt,
      error: interrupted || (code === 0 && !resultError) ? undefined : { message: resultError || stderr.trim() || "That design pass did not finish." },
    });
  };
  child.on("close", finish);
  child.on("error", (error) => { stderr = error.message; finish(1); });
  if (child.stdin) {
    child.stdin.on("error", () => undefined);
    child.stdin.write(claudeStreamInput(prompt, input.parts));
  } else inputOpen = false;
  return {
    stop: () => { interrupted = true; killProcessTree(child); finish(null); },
    steer: (parts) => {
      if (!inputOpen || !child.stdin?.writable) return false;
      sealText();
      child.stdin.write(claudeStreamInput(textFromParts("", parts), parts));
      return true;
    },
  };
}
