import type {
  AgentItem,
  HearthModelInfo,
  ThreadId,
  TurnId,
  TurnStatus,
} from "@/agent/contracts";
import { resolveTool } from "@/agent/tools/registry";

export { isCapacityError } from "@/agent/capacity";

export function mapAuthMethod(raw: string | null | undefined): "chatgpt" | "api-key" | "none" {
  if (!raw) return "none";
  if (raw === "chatgpt" || raw === "chatgptAuthTokens") return "chatgpt";
  if (raw === "apikey" || raw === "headers") return "api-key";
  return "none";
}

/**
 * Plain name of the ChatGPT plan behind a sign-in (`account/read` planType),
 * so "connected" can say which plan. Undefined when the plan is not known.
 */
export function chatgptPlanName(planType: string | null | undefined): string | undefined {
  switch (planType) {
    case "free":
      return "Free";
    case "go":
      return "Go";
    case "plus":
      return "Plus";
    case "pro":
    case "prolite":
    case "promax":
      return "Pro";
    case "team":
      return "Team";
    case "business":
    case "self_serve_business_prolite":
    case "self_serve_business_usage_based":
      return "Business";
    case "enterprise":
    case "ent26":
    case "enterprise_cbp_automation":
    case "enterprise_cbp_usage_based":
      return "Enterprise";
    case "edu":
    case "edu_plus":
    case "edu_pro":
      return "Edu";
    default:
      return undefined;
  }
}

export const SIGN_IN_MESSAGE =
  "ChatGPT isn’t signed in, so this design couldn’t start. Connect ChatGPT and try again.";

/** Pull a stable code from Codex `code` or `codexErrorInfo` (string or tagged object). */
export function codexErrorCode(error: unknown): string | undefined {
  if (!error || typeof error !== "object") return undefined;
  const row = error as Record<string, unknown>;
  if (typeof row.code === "string" && row.code.trim()) return row.code.trim();
  const info = row.codexErrorInfo ?? row.codex_error_info;
  if (typeof info === "string" && info.trim()) return info.trim();
  if (info && typeof info === "object") {
    const inner = (info as { code?: unknown }).code;
    if (typeof inner === "string" && inner.trim()) return inner.trim();
    const key = Object.keys(info)[0];
    if (key) return key;
  }
  return undefined;
}

/** Map Codex/OpenAI auth failures to studio copy. Never leak URLs or header jargon. */
export function presentCodexError(message: string, code?: string): string {
  const blob = `${code ?? ""} ${message}`.toLowerCase();
  if (
    blob.includes("unauthorized") ||
    blob.includes("401") ||
    blob.includes("missing bearer") ||
    blob.includes("basic authentication") ||
    /api\.openai\.com/.test(blob)
  ) {
    return SIGN_IN_MESSAGE;
  }
  const stripped = message.replace(/https?:\/\/[^\s<>"']+/gi, "").replace(/\s+/g, " ").trim();
  return stripped || "Something went wrong.";
}

export function authFromLoginCompleted(params: unknown): {
  authenticated: boolean;
  authMethod: "chatgpt" | "api-key" | "none";
} {
  const success = (params as { success?: boolean } | null)?.success;
  if (success === false) {
    return { authenticated: false, authMethod: "none" };
  }
  return { authenticated: true, authMethod: "chatgpt" };
}

export function mapModels(raw: unknown): HearthModelInfo[] {
  const data = Array.isArray((raw as { data?: unknown })?.data)
    ? ((raw as { data: unknown[] }).data)
    : Array.isArray(raw)
      ? raw
      : [];
  const models: HearthModelInfo[] = [];
  for (const row of data) {
    if (!row || typeof row !== "object") continue;
    const m = row as Record<string, unknown>;
    const id = String(m.id ?? m.model ?? "");
    if (!id) continue;
    const hidden = Boolean(m.hidden);
    const efforts = Array.isArray(m.supportedReasoningEfforts)
      ? m.supportedReasoningEfforts.map((e) => {
          if (typeof e === "string") return e;
          if (e && typeof e === "object" && "reasoningEffort" in e) {
            return String((e as { reasoningEffort: unknown }).reasoningEffort);
          }
          return "";
        }).filter(Boolean)
      : ["low", "medium", "high"];
    const modalities = Array.isArray(m.inputModalities) ? m.inputModalities.map(String) : ["text"];
    models.push({
      id,
      displayName: String(m.displayName ?? id),
      description: String(m.description ?? ""),
      efforts,
      defaultEffort: String(m.defaultReasoningEffort ?? "medium"),
      supportsImages: modalities.includes("image"),
      isDefault: Boolean(m.isDefault),
      hidden,
    });
  }
  return models.filter((m) => !m.hidden);
}

function toolStatus(raw: unknown, success?: unknown): Extract<AgentItem, { type: "toolCall" }>["status"] {
  if (success === false) return "failed";
  const s = String(raw ?? "");
  if (s === "failed" || s === "error") return "failed";
  if (s === "completed" || s === "done") return "done";
  return "running";
}

export function threadItemToAgentItem(item: Record<string, unknown>, atMs = Date.now()): AgentItem {
  const type = String(item.type ?? "other");
  const id = String(item.id ?? "");
  if (type === "userMessage") {
    const content = Array.isArray(item.content) ? item.content : [];
    const parts = content.map((c) => {
      const row = c as Record<string, unknown>;
      if (row.type === "image") {
        return {
          type: "image" as const,
          dataUrl: String(row.url ?? ""),
          name: "image",
          mime: "image/png" as const,
          bytes: 0,
        };
      }
      return { type: "text" as const, text: String(row.text ?? "") };
    });
    return { type: "userMessage", id, parts };
  }
  if (type === "agentMessage") {
    return {
      type: "agentMessage",
      id,
      text: String(item.text ?? ""),
      phase: item.phase ? String(item.phase) : undefined,
    };
  }
  if (type === "reasoning") {
    return {
      type: "reasoning",
      id,
      summary: Array.isArray(item.summary) ? item.summary.map(String) : [],
      content: Array.isArray(item.content) ? item.content.map(String) : [],
    };
  }
  if (type === "plan") {
    return { type: "plan", id, text: String(item.text ?? "") };
  }
  if (type === "dynamicToolCall" || type === "mcpToolCall") {
    const namespace = item.namespace != null ? String(item.namespace) : type === "mcpToolCall" ? String(item.server ?? "") : "";
    const tool = String(item.tool ?? item.name ?? "");
    const def = resolveTool(namespace, tool);
    const status = toolStatus(item.status, item.success);
    return {
      type: "toolCall",
      id,
      callId: String(item.callId ?? id),
      tool: def?.name ?? (namespace ? `${namespace}_${tool}` : tool),
      args: item.arguments,
      status,
      startedAtMs: atMs,
      completedAtMs: status === "running" ? undefined : atMs,
    };
  }
  if (type === "commandExecution") {
    return { type: "other", id, providerType: "commandExecution" };
  }
  return { type: "other", id, providerType: type };
}

export function mapTurnStatus(raw: unknown): TurnStatus {
  const s = String(raw ?? "");
  if (s === "interrupted") return "interrupted";
  if (s === "failed") return "failed";
  if (s === "inProgress" || s === "in_progress") return "inProgress";
  return "completed";
}

export function parsePlanSteps(text: string): { step: string; status: "pending" | "inProgress" | "completed" }[] {
  return text
    .split(/\n+/)
    .map((line) => line.replace(/^\s*[-*]\s*/, "").trim())
    .filter(Boolean)
    .map((step) => {
      const completed = /^\[[xX]\]/.test(step);
      const inProgress = /^\[[-]\]/.test(step) || /in progress/i.test(step);
      const label = step.replace(/^\[[^\]]*\]\s*/, "");
      return {
        step: label,
        status: completed ? ("completed" as const) : inProgress ? ("inProgress" as const) : ("pending" as const),
      };
    });
}

export interface IdMaps {
  threadByCodex: Map<string, ThreadId>;
  turnByCodex: Map<string, TurnId>;
  codexThreadByClient: Map<ThreadId, string>;
  codexTurnByClient: Map<TurnId, string>;
}

export function rememberThread(maps: IdMaps, client: ThreadId, codex: string): void {
  maps.threadByCodex.set(codex, client);
  maps.codexThreadByClient.set(client, codex);
}

export function rememberTurn(maps: IdMaps, client: TurnId, codex: string): void {
  maps.turnByCodex.set(codex, client);
  maps.codexTurnByClient.set(client, codex);
}
