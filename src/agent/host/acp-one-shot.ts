/**
 * A one-shot on one of the ACP agents (Grok Build, the older Cursor, OpenCode, Antigravity): a new session of the person's own program with no house tools, one message, one answer, and the program ended. What a conversation's
 * title and the picture reviewer are made with (step 6, 2b-5), as `claude-review.ts` does for Claude.
 *
 * ACP has no way to forbid a program its own tools, so "no tools" is as far as the program lets it be: it is given no house tools, every permission it asks for is refused (nobody is asked), a program that has a
 * mode that only reads (`ask`, or `plan`) is put in it, it is run in an empty folder, and it is told to answer with the JSON the caller asked for and nothing else. It never takes more than `timeoutMs`.
 */
import fs from "node:fs";
import type { UserInputPart } from "@/agent/contracts";
import { AcpDesignSession, type AcpProvider } from "./acp-design-adapter";

/** The last JSON object in a program's answer, as text, or null where there is none: a program that was told to answer with JSON only may put words before it. */
export function jsonObjectIn(text: string): string | null {
  let found: string | null = null;
  let from = 0;
  for (;;) {
    const start = text.indexOf("{", from);
    if (start < 0) break;
    let depth = 0;
    let inString = false;
    let escaped = false;
    let end = -1;
    for (let at = start; at < text.length; at += 1) {
      const char = text[at]!;
      if (inString) {
        if (escaped) escaped = false;
        else if (char === "\\") escaped = true;
        else if (char === '"') inString = false;
      } else if (char === '"') inString = true;
      else if (char === "{") depth += 1;
      else if (char === "}") {
        depth -= 1;
        if (depth === 0) {
          end = at;
          break;
        }
      }
    }
    if (end < 0) break;
    const candidate = text.slice(start, end + 1);
    try {
      const value: unknown = JSON.parse(candidate);
      if (value && typeof value === "object" && !Array.isArray(value)) {
        found = candidate;
        from = end + 1;
        continue;
      }
    } catch {
      /* not JSON: look inside it */
    }
    from = start + 1;
  }
  return found;
}

/** What a one-shot's program is told: the caller's instructions, and the shape of the answer. */
export function oneShotInstructions(systemPrompt: string, schema: unknown): string {
  return [
    systemPrompt,
    "Do not use any tools. Reply with one JSON object that matches this JSON schema, and nothing else:",
    JSON.stringify(schema),
  ].join("\n\n");
}

/** The plan pictures as the message of a review: each with its number, as the other reviewers are given them. */
export function reviewParts(images: readonly string[]): UserInputPart[] {
  return images.flatMap((url, index): UserInputPart[] => {
    const comma = url.indexOf(",");
    const media = /^data:(image\/[\w.+-]+);base64$/.exec(url.slice(0, comma))?.[1];
    const mime = media === "image/png" || media === "image/webp" || media === "image/gif" ? media : "image/jpeg";
    const data = url.slice(comma + 1);
    return [
      { type: "text", text: `Image ${index + 1}` },
      { type: "image", dataUrl: url, name: `Image ${index + 1}`, mime, bytes: Math.floor((data.length * 3) / 4) },
    ];
  });
}

/**
 * Run the person's own program once, with no house tools, on a message, and give back its answer as JSON text. Never more than `timeoutMs`; the program is ended when it is over. Where the program says nothing
 * that is JSON, it did not finish.
 */
export function runAcpOneShot(input: {
  provider: AcpProvider;
  /** An empty folder of the host's own to run the program in. */
  scratch: string;
  systemPrompt: string;
  schema: unknown;
  content: UserInputPart[];
  timeoutMs: number;
  /** What the one who asked is told when it fails (it is not shown to the person as it is). */
  words?: { start: string; late: string; unfinished: string };
}): Promise<string> {
  const words = input.words ?? { start: "The independent review could not start.", late: "The independent review took too long.", unfinished: "The independent review did not finish." };
  fs.mkdirSync(input.scratch, { recursive: true });
  return new Promise((resolve, reject) => {
    const texts: string[] = [];
    let settled = false;
    const finish = (value: string | Error) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      session.stop();
      if (value instanceof Error) reject(value);
      else resolve(value);
    };
    const session = new AcpDesignSession({
      provider: input.provider,
      threadId: "one-shot",
      scratch: input.scratch,
      readOnly: true,
      onModels: () => undefined,
      onEvent: (event) => {
        if (event.type === "item.completed" && event.item.type === "agentMessage" && event.item.text) texts.push(event.item.text);
        if (event.type !== "turn.completed") return;
        if (event.status !== "completed") return finish(new Error(event.status === "interrupted" ? words.late : words.unfinished));
        finish(jsonObjectIn(texts.at(-1) ?? "") ?? jsonObjectIn(texts.join("\n")) ?? new Error(words.unfinished));
      },
    });
    const timer = setTimeout(() => finish(new Error(words.late)), input.timeoutMs);
    session
      .start()
      .then(() => session.prompt("one_shot", { model: "default", effort: "" }, input.content, "", oneShotInstructions(input.systemPrompt, input.schema)))
      .catch(() => finish(new Error(words.start)));
  });
}
