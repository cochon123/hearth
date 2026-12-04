import type { ToolResult } from "@/agent/contracts";
import { ensureLanguageTools, hearthTools, resolveTool } from "@/agent/tools/registry";
import { picturesForModel, toolResultTextForModel } from "@/agent/tools/capture";
import { toolJsonSchema } from "@/agent/tools/schema";
import { LANGUAGE_TOOL_NAMES, languageToolsOffered } from "@/agent/tools/language";
import { VISUAL_REVIEW_TOOL } from "./visual-review";

type McpToolRunner = (name: string, args: unknown) => Promise<ToolResult>;

interface JsonRpcRequest {
  jsonrpc?: string;
  id?: string | number | null;
  method?: string;
  params?: unknown;
}

function mcpTools(visualReview: boolean) {
  const language = languageToolsOffered();
  return hearthTools().filter((tool) => (visualReview || tool.name !== VISUAL_REVIEW_TOOL) && (language || !LANGUAGE_TOOL_NAMES.includes(tool.name))).map((tool) => ({
    name: tool.name,
    description: tool.description,
    inputSchema: toolJsonSchema(tool.schema),
  }));
}

export function normalizeMcpToolName(raw: string): string {
  const name = raw.trim();
  const stripped = name.replace(/^mcp__hearth__/, "").replace(/^hearth__/, "");
  return resolveTool(null, stripped)?.name ?? stripped;
}

export async function handleMcpJsonRpc(
  message: unknown,
  runTool: McpToolRunner,
  options: { visualReview?: boolean } = {},
): Promise<unknown | null> {
  const req = (message ?? {}) as JsonRpcRequest;
  if (!req.method) return null;
  if (req.id === undefined || req.id === null) return null;

  if (req.method === "initialize") {
    return {
      jsonrpc: "2.0",
      id: req.id,
      result: {
        protocolVersion: "2024-11-05",
        capabilities: { tools: { listChanged: false } },
        serverInfo: { name: "hearth", version: "0.1.0" },
      },
    };
  }
  if (req.method === "ping" || req.method === "notifications/initialized") {
    return { jsonrpc: "2.0", id: req.id, result: {} };
  }
  if (req.method === "tools/list") {
    if (languageToolsOffered()) await ensureLanguageTools();
    return { jsonrpc: "2.0", id: req.id, result: { tools: mcpTools(options.visualReview === true) } };
  }
  if (req.method === "tools/call") {
    const params = (req.params ?? {}) as { name?: string; arguments?: unknown };
    const name = normalizeMcpToolName(String(params.name ?? ""));
    try {
      const result = await runTool(name, params.arguments ?? {});
      return {
        jsonrpc: "2.0",
        id: req.id,
        result: {
          content: [
            { type: "text", text: toolResultTextForModel(result) },
            ...picturesForModel(result).map((url) => ({ type: "image", data: url.slice(url.indexOf(",") + 1), mimeType: url.slice(5, url.indexOf(";")) })),
          ],
          isError: !result.ok,
        },
      };
    } catch (err) {
      return {
        jsonrpc: "2.0",
        id: req.id,
        result: {
          content: [{ type: "text", text: err instanceof Error ? err.message : "That change could not run." }],
          isError: true,
        },
      };
    }
  }
  return {
    jsonrpc: "2.0",
    id: req.id,
    error: { code: -32601, message: `Unknown method ${req.method}` },
  };
}

/**
 * What to answer a request that is refused (not allowed, not ready, not readable): a JSON-RPC error carrying each request's own id, in plain words. A client that is answered without its id waits for its
 * answer until its own timeout; a refusal must reach it at once. Where the body cannot be read, the id is null.
 */
export function mcpRefusal(raw: string | undefined, words: string): unknown {
  const ids: Array<string | number | null> = [];
  try {
    for (const message of parseJsonRpcBody(raw ?? "")) {
      const id = (message as { id?: unknown } | null)?.id;
      if (typeof id === "string" || typeof id === "number") ids.push(id);
    }
  } catch {
    /* not readable: answered with no id */
  }
  const reply = (id: string | number | null) => ({ jsonrpc: "2.0", id, error: { code: -32000, message: words } });
  if (ids.length === 0) return reply(null);
  return ids.length === 1 ? reply(ids[0]!) : ids.map(reply);
}

export function parseJsonRpcBody(raw: string): unknown[] {
  const trimmed = raw.trim();
  if (!trimmed) return [];
  const parsed = JSON.parse(trimmed) as unknown;
  return Array.isArray(parsed) ? parsed : [parsed];
}
