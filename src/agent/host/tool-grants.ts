/**
 * What a design partner's program is given to reach Hearth's house tools: a grant, never the daemon's own token. A grant is for one conversation, and for the turn it was made for; the house is the one that
 * turn was stamped with. It is checked at every call, not only when it is read: it stops working the moment its turn is over, and a grant for another conversation, turn or house is refused.
 *
 * The daemon's token opens the whole of Hearth's local service (the agent's socket, the houses, the account). A program that is run for one request must not be able to use it for anything else, so it is never
 * put in a program's environment, its arguments or its configuration (`provider-env.ts` takes it out of the environment the programs are started with).
 *
 * A turn-scoped grant (Claude: a program is started for each turn) is valid for that turn, and expires after a while whatever happens (`TOOL_GRANT_TTL_MS`: longer than any turn is allowed to run). A
 * conversation-scoped grant (a program that keeps one session across turns, and is given its tool configuration once, when the session opens: the ACP agents) is valid for its conversation, and only while a
 * turn is running on it: whichever turn that is, and its house, at the moment of the call. It has **no fixed lifetime**: it lives exactly as long as the session it was given to, and ends when the host drops
 * that session (it stopped, its start failed, the conversation was deleted: `endThread`), or when the host stops. (A session left open all day must not lose its house tools at some hour.)
 */
import crypto from "node:crypto";

export interface ToolGrant {
  threadId: string;
  /** The turn it was made for, or null for a grant that holds for the conversation's running turn. */
  turnId: string | null;
  /** The house the turn was stamped with, where it was known when the grant was made (a conversation's grant is bound to the first house it is used on). */
  houseId: string | null;
  /** Bind a grant that has no house yet to this one, once; false where the grant is for another house. */
  bindHouse(houseId: string): boolean;
}

interface Held extends Omit<ToolGrant, "bindHouse"> {
  expiresAtMs: number;
}

/** How long a grant lasts, at the most: longer than any turn is allowed to run. */
export const TOOL_GRANT_TTL_MS = 6 * 60 * 60 * 1000;

const digest = (token: string): string => crypto.createHash("sha256").update(token).digest("hex");

export class ToolGrants {
  private readonly held = new Map<string, Held>();

  constructor(private readonly options: { now?: () => number; ttlMs?: number } = {}) {}

  private now(): number {
    return (this.options.now ?? Date.now)();
  }

  /** A new grant. The token is shown once, here: only its digest is kept. */
  issue(scope: { threadId: string; turnId?: string | null; houseId?: string | null }): string {
    this.sweep();
    const token = `hmcp_${crypto.randomBytes(32).toString("base64url")}`;
    this.held.set(digest(token), {
      threadId: scope.threadId,
      turnId: scope.turnId ?? null,
      houseId: scope.houseId ?? null,
      // (a conversation's grant lives as long as its session; a turn's has a ceiling)
      expiresAtMs: (scope.turnId ?? null) === null ? Number.POSITIVE_INFINITY : this.now() + (this.options.ttlMs ?? TOOL_GRANT_TTL_MS),
    });
    return token;
  }

  /** What a token is a grant for, or null where it is none, or is over. */
  resolve(token: string | undefined | null): ToolGrant | null {
    if (!token) return null;
    const key = digest(token);
    const grant = this.held.get(key);
    if (!grant) return null;
    if (grant.expiresAtMs <= this.now()) {
      this.held.delete(key);
      return null;
    }
    return {
      threadId: grant.threadId,
      turnId: grant.turnId,
      houseId: grant.houseId,
      bindHouse: (houseId) => {
        if (grant.houseId === null) grant.houseId = houseId;
        return grant.houseId === houseId;
      },
    };
  }

  /** The turn is over: every grant made for it ends. */
  endTurn(turnId: string): void {
    for (const [key, grant] of this.held) if (grant.turnId === turnId) this.held.delete(key);
  }

  /** The conversation is over: every grant of it ends. */
  endThread(threadId: string): void {
    for (const [key, grant] of this.held) if (grant.threadId === threadId) this.held.delete(key);
  }

  /** The host is stopping. */
  stop(): void {
    this.held.clear();
  }

  get size(): number {
    return this.held.size;
  }

  private sweep(): void {
    const now = this.now();
    for (const [key, grant] of this.held) if (grant.expiresAtMs <= now) this.held.delete(key);
  }
}
