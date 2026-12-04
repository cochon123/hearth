import fs from "node:fs";
import { providerEnv } from "./provider-env";
import { killProcessTree, spawnArgv } from "@/cli/spawn-cli";
import { VISUAL_REVIEW_INSTRUCTIONS, VISUAL_REVIEW_OUTPUT_SCHEMA } from "./visual-review";

/** A one-off Claude with no tools, no settings, no saved session and no house data: the picture review, and a conversation's title. */
export function claudeOneShotArgs(input: { systemPrompt: string; schema: unknown }): string[] {
  return [
    "-p",
    "--input-format", "stream-json",
    "--output-format", "stream-json",
    "--verbose",
    "--tools", "",
    "--strict-mcp-config",
    "--setting-sources", "",
    "--no-session-persistence",
    "--disable-slash-commands",
    "--system-prompt", input.systemPrompt,
    "--json-schema", JSON.stringify(input.schema),
  ];
}

/** The picture-only reviewer's arguments. */
export function claudeReviewArgs(): string[] {
  return claudeOneShotArgs({ systemPrompt: VISUAL_REVIEW_INSTRUCTIONS, schema: VISUAL_REVIEW_OUTPUT_SCHEMA });
}

/** A one-shot's message: blocks of text and pictures, as the stream-json input protocol takes them. */
export function claudeOneShotInput(content: readonly unknown[]): string {
  return `${JSON.stringify({ type: "user", message: { role: "user", content }, parent_tool_use_id: null })}\n`;
}

export function claudeReviewInput(images: readonly string[]): string {
  const content = images.flatMap((url, index) => {
    const comma = url.indexOf(",");
    const mediaType = /^data:(image\/[\w.+-]+);base64$/.exec(url.slice(0, comma))?.[1] ?? "image/jpeg";
    return [
      { type: "text", text: `Image ${index + 1}` },
      { type: "image", source: { type: "base64", media_type: mediaType, data: url.slice(comma + 1) } },
    ];
  });
  return claudeOneShotInput(content);
}

/** The final result line carries the structured answer; anything else is progress. */
export function claudeReviewAnswer(line: string): string | Error | null {
  const trimmed = line.trim();
  if (!trimmed.startsWith("{")) return null;
  let value: Record<string, unknown>;
  try {
    value = JSON.parse(trimmed) as Record<string, unknown>;
  } catch {
    return null;
  }
  if (value.type !== "result") return null;
  if (value.is_error === true || value.subtype !== "success") return new Error("The independent review did not finish.");
  if (value.structured_output && typeof value.structured_output === "object") return JSON.stringify(value.structured_output);
  return typeof value.result === "string" ? value.result : new Error("The independent review did not finish.");
}

/** Run the person's own `claude` once, with no tools, on a message, and give back its structured answer (or its text). Never more than `timeoutMs`; the program is killed when it is over. */
export function runClaudeOneShot(input: {
  bin: string;
  cwd: string;
  systemPrompt: string;
  schema: unknown;
  /** The message, as blocks. */
  content: readonly unknown[];
  timeoutMs: number;
  /** What the person is told when it fails (it is not shown to them as it is: it is for the one who asked). */
  words?: { start: string; late: string; unfinished: string };
}): Promise<string> {
  const words = input.words ?? { start: "The independent review could not start.", late: "The independent review took too long.", unfinished: "The independent review did not finish." };
  fs.mkdirSync(input.cwd, { recursive: true });
  return new Promise((resolve, reject) => {
    const child = spawnArgv(input.bin, claudeOneShotArgs({ systemPrompt: input.systemPrompt, schema: input.schema }), {
      cwd: input.cwd,
      env: providerEnv(),
      stdio: ["pipe", "pipe", "ignore"],
    });
    let settled = false;
    let buffer = "";
    const finish = (value: string | Error) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      killProcessTree(child);
      if (value instanceof Error) reject(value);
      else resolve(value);
    };
    const timer = setTimeout(() => finish(new Error(words.late)), input.timeoutMs);
    child.stdout?.setEncoding("utf8");
    child.stdout?.on("data", (chunk: string) => {
      buffer += chunk;
      let newline = buffer.indexOf("\n");
      while (newline >= 0) {
        const answer = claudeReviewAnswer(buffer.slice(0, newline));
        buffer = buffer.slice(newline + 1);
        if (answer !== null) {
          finish(answer);
          return;
        }
        newline = buffer.indexOf("\n");
      }
    });
    child.once("error", () => finish(new Error(words.start)));
    child.once("close", () => {
      const answer = claudeReviewAnswer(buffer);
      finish(answer ?? new Error(words.unfinished));
    });
    child.stdin?.on("error", () => undefined);
    child.stdin?.end(claudeOneShotInput(input.content));
  });
}

export function runClaudeVisualReview(input: {
  bin: string;
  cwd: string;
  images: readonly string[];
  timeoutMs: number;
}): Promise<string> {
  const content = (JSON.parse(claudeReviewInput(input.images)) as { message: { content: unknown[] } }).message.content;
  return runClaudeOneShot({ bin: input.bin, cwd: input.cwd, systemPrompt: VISUAL_REVIEW_INSTRUCTIONS, schema: VISUAL_REVIEW_OUTPUT_SCHEMA, content, timeoutMs: input.timeoutMs });
}
