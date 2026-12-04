import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { agentCommandSchema, agentEventSchema } from "./contracts-schema";

const dir = path.join(import.meta.dirname, "fixtures");

describe("agent fixtures", () => {
  it("every jsonl event parses as AgentEvent", () => {
    const files = fs.readdirSync(dir).filter((f) => f.endsWith(".jsonl"));
    expect(files.length).toBeGreaterThan(0);
    for (const file of files) {
      const raw = fs.readFileSync(path.join(dir, file), "utf8");
      for (const line of raw.split("\n")) {
        if (!line.trim()) continue;
        const parsed = JSON.parse(line) as { event?: unknown };
        const event = parsed.event ?? parsed;
        const result = agentEventSchema.safeParse(event);
        expect(result.success, `${file}: ${result.success ? "" : result.error.message}`).toBe(true);
      }
    }
  });
});

describe("agent command schema", () => {
  it("preserves hidden continuation images while leaving visible turn input empty", () => {
    const image = { type: "image" as const, dataUrl: "data:image/png;base64,AA==", name: "site.png", mime: "image/png" as const, bytes: 1 };
    const parsed = agentCommandSchema.parse({
      type: "turn.start",
      threadId: "th_repair",
      turnId: "tu_repair",
      input: [],
      contextImages: [image],
      houseContext: "internal snapshot",
      settings: { model: "gpt-5.6-sol", effort: "medium" },
    });
    expect(parsed.type).toBe("turn.start");
    if (parsed.type !== "turn.start") return;
    expect(parsed.contextImages).toEqual([image]);
    expect(parsed.input).toEqual([]);
  });
});
