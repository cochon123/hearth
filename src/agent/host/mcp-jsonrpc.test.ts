import { describe, expect, it } from "vitest";
import { handleMcpJsonRpc, normalizeMcpToolName } from "./mcp-jsonrpc";
import { cliDesignArgs } from "./cli-design-adapter";
import { STUDIO_PARTNER_META, type StudioPartnerStatus } from "./studio-providers";
import { resolvePreferredStudioProvider } from "@/agent/providers";

describe("mcp json-rpc", () => {
  it("lists house tools and runs a call through the runner", async () => {
    const listed = (await handleMcpJsonRpc({ jsonrpc: "2.0", id: 1, method: "tools/list" }, async () => ({
      ok: true,
      text: "unused",
    }))) as { result: { tools: { name: string }[] } };
    expect(listed.result.tools.some((tool) => tool.name.startsWith("house_"))).toBe(true);
    expect(listed.result.tools.some((tool) => tool.name === "editor_review_plan")).toBe(false);
    const withReviewer = (await handleMcpJsonRpc({ jsonrpc: "2.0", id: 4, method: "tools/list" }, async () => ({
      ok: true,
      text: "unused",
    }), { visualReview: true })) as { result: { tools: { name: string }[] } };
    expect(withReviewer.result.tools.some((tool) => tool.name === "editor_review_plan")).toBe(true);

    const called = (await handleMcpJsonRpc(
      { jsonrpc: "2.0", id: 2, method: "tools/call", params: { name: "mcp__hearth__house_validate", arguments: {} } },
      async (name, args) => {
        expect(name).toBe("house_validate");
        expect(args).toEqual({});
        return { ok: true, text: "ok" };
      },
    )) as { result: { content: { text: string }[]; isError: boolean } };
    expect(called.result.isError).toBe(false);
    expect(called.result.content[0]?.text).toContain("ok");
  });

  it("hands the AI the pictures it took to look at, after the text", async () => {
    const shot = (image: string, seenByAgent: boolean) => ({ kind: "screenshot", image, mime: "image/jpeg", name: "Kitchen", view: "explore", width: 900, height: 600, label: "Kitchen", seenByAgent });
    const called = (await handleMcpJsonRpc(
      { jsonrpc: "2.0", id: 5, method: "tools/call", params: { name: "explore_take_pictures", arguments: {} } },
      async () => ({ ok: true, text: "Took 2 pictures", data: { screenshots: [shot("data:image/jpeg;base64,AAA", true), shot("data:image/jpeg;base64,BBB", false), shot("data:image/jpeg;base64,CCC", true)] } }),
    )) as { result: { content: { type: string; text?: string; data?: string; mimeType?: string }[] } };
    const [text, ...images] = called.result.content;
    expect(text?.type).toBe("text");
    expect(text?.text).not.toContain("AAA");
    expect(images).toEqual([
      { type: "image", data: "AAA", mimeType: "image/jpeg" },
      { type: "image", data: "CCC", mimeType: "image/jpeg" },
    ]);
  });

  it("strips MCP prefixes from tool names", () => {
    expect(normalizeMcpToolName("mcp__hearth__editor_select")).toBe("editor_select");
  });

  it("keeps picture bytes out of model-facing tool output", async () => {
    const image = `data:image/jpeg;base64,${"b".repeat(5000)}`;
    const called = (await handleMcpJsonRpc(
      { jsonrpc: "2.0", id: 3, method: "tools/call", params: { name: "editor_capture_plan", arguments: {} } },
      async () => ({
        ok: true,
        text: "Saved a picture of the plan.",
        data: {
          screenshot: {
            kind: "screenshot",
            image,
            mime: "image/jpeg",
            name: "Plan picture",
            view: "plan",
            width: 800,
            height: 600,
            label: "Plan picture",
          },
        },
      }),
    )) as { result: { content: { text: string }[]; isError: boolean } };
    const text = called.result.content[0]?.text ?? "";
    expect(text).toContain("Saved a picture of the plan.");
    expect(text).toContain("[picture kept in chat]");
    expect(text.includes(image)).toBe(false);
    expect(text.length).toBeLessThan(1000);
  });
});

describe("cli design args", () => {
  it("passes Claude an MCP config and keeps the request off the command line", () => {
    const args = cliDesignArgs({ mcpConfigPath: "/tmp/hearth-mcp.json" });
    expect(args).toContain("--mcp-config");
    expect(args).toContain("/tmp/hearth-mcp.json");
  });
});

describe("studio partner auto-pick", () => {
  it("uses ACP for Cursor, matching T3 Code", () => {
    expect(STUDIO_PARTNER_META.cursor.designPath).toBe("acp");
    expect(STUDIO_PARTNER_META.claude.designPath).toBe("cli-mcp");
  });

  it("prefers Claude, then ChatGPT, then Cursor among signed-in design partners", () => {
    const partners: StudioPartnerStatus[] = [
      { id: "claude", label: "Claude", bin: "claude", installed: true, authenticated: true, designPath: "cli-mcp" },
      { id: "codex", label: "ChatGPT", bin: "codex", installed: true, authenticated: true, designPath: "codex-app-server" },
      { id: "cursor", label: "Cursor", bin: "cursor-agent", installed: true, authenticated: true, designPath: "acp" },
    ];
    expect(resolvePreferredStudioProvider(partners)).toBe("claude");
    expect(resolvePreferredStudioProvider(partners.slice(1))).toBe("codex");
  });

  it("prefers an installed partner over an unconnected bundled Codex install", () => {
    const partners: StudioPartnerStatus[] = [
      { id: "codex", label: "ChatGPT", bin: "codex", installed: true, authenticated: false, designPath: "codex-app-server" },
      { id: "cursor", label: "Cursor", bin: "cursor-agent", installed: true, authenticated: false, designPath: "acp" },
    ];
    expect(resolvePreferredStudioProvider(partners)).toBe("cursor");
  });
});
