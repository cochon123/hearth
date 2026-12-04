import type { AgentCommand, AgentEvent } from "@hearth/ai-loop";
/**
 * What the studio and the house service say to each other. The same messages cross every transport (a WebSocket to the desktop app or the daemon, a message port to the in-browser worker),
 * so the studio does not know which host it talks to. Plain data only: everything here survives JSON and structured clone.
 */
import type { HouseMove, IncomingHouse, MoveReceipt } from "./house-handoff";
import type { Entry } from "@hearth/model";
import type { TurnStepLog } from "@hearth/model/turn";
import type { HouseModel } from "@/core/model/types";
import type { ToolResult } from "@/agent/tools/result";
import type { Issue } from "@/core/validation/types";

/**
 * 3: the service owns completion and a browser can move its houses. It still asks a window for what needs a screen (`ask`), and knows a window by an id it keeps for its life (`window`). A window and a service that do not speak the same number tell the person, in
 * words, to reload the page (the window is older) or to restart Hearth (the service is), instead of failing without a word.
 */
export const SERVICE_PROTOCOL = 5;

/** Where the service runs: the desktop app's main process, the local daemon, or a worker in the browser. */
export type HostKind = "desktop" | "daemon" | "browser";

export interface HouseSummary {
  id: string;
  name: string;
  updatedAtMs: number;
  bytes: number;
  move?: HouseMove;
}

/** How a house came to be, for the library (`new` for a blank or sample house, `import` for one brought in). */
export type HouseOrigin = "scratch" | "sample" | "imported" | "migrated";

export interface HouseFile {
  /** The history text the studio's model writes: a header line (`id`, `createdAt`, `tip`, `copyRev`) and the history file. */
  text: string;
  /** The place the history is at: the digest of its last entry, or of its genesis before any entry. */
  tip: string;
  seq: number;
  move?: HouseMove;
}

export type HostCapabilities = {
  /** The service runs the AI's turns itself (a turn is a branch it holds, and the AI's tools run on it): see `TurnRequests`. */
  turns: boolean;
  /** Rolling snapshots of a house (files hosts). */
  snapshots: boolean;
  /** The host keeps the old-format copy of a house, for what outside the studio reads it (files hosts): a window sends it. */
  copies: boolean;
};

export interface HelloReply {
  protocol: number;
  host: HostKind;
  capabilities: HostCapabilities;
}

export type AppendReply =
  | { ok: true; tip: string; seq: number }
  /** The service holds entries this window has not seen (another window went on first): here they are, after `base`; the window rebases its own. */
  | { ok: false; reason: "behind"; tip: string; seq: number; entries: Entry[] }
  /** `base` is not a place on the service's history for this house at all (a different house under that id, or one made again): open it afresh. */
  | { ok: false; reason: "unrelated"; tip: string }
  | { ok: false; reason: "unknown-house" }
  | { ok: false; reason: "invalid"; message: string }
  | { ok: false; reason: "moving" | "moved"; message: string; move: HouseMove };

/** What a turn that stopped at the merge was about: a fixed code, and the ids of the person's house it concerns. */
export interface TurnStopInfo { code: string; ids: string[] }

/** A turn the service holds: where its branch began and the steps it has made, so a window can build the same branch. `alive` is false for a turn an earlier run left open (the AI that was working on it is gone; its branch stays, unmerged, `stop` says so). */
export interface TurnInfo {
  turn: string;
  /** The house the turn works on. */
  id: string;
  label: string;
  baseSeq: number;
  baseRevision: string;
  log: TurnStepLog[];
  stop: TurnStopInfo | null;
  alive: boolean;
  /** The AI finished: the turn waits on its house for a window to merge it. The service never merges a turn by itself. */
  ready: boolean;
  phase?: "running" | "checking" | "following-up" | "ready";
  carried?: string[];
  /** The window that began the turn is connected, so it gets the first chance to land ready work. */
  attended: boolean;
}

export type TurnOpenReply =
  | { ok: true; baseSeq: number; baseRevision: string }
  | { ok: false; reason: "unknown-house" | "already-open" | "unavailable" | "house-busy"; message: string };

/** What the end-of-pass check of a turn found (`gate.ts`). */
export type TurnCheckReply =
  | {
      ok: true;
      checked: boolean;
      introduced: number;
      blocking: number;
      note: string | null;
      continueRepair: boolean;
      /** A small safe repair was made on the branch for the blocking findings the turn introduced, and the house was checked again. */
      repaired: boolean;
      /** What the house had before the request: kept with the request's follow-ups. */
      baseline: Array<{ key: string; severity: string; blocking: boolean }>;
      /** The findings the request introduced: what a follow-up turn is told. */
      issues: Issue[];
      /** The merge would stop (the person changed what the turn touched): nothing was checked, and the window repairs the stop as it always has. */
      stop?: TurnStopInfo;
    }
  | { ok: false; reason: "unknown-turn" };

export type TurnMergeReply =
  | { ok: true; seqs: number[]; tip: string; seq: number }
  | { ok: false; reason: "unknown-turn" | "checking" }
  /** The turn was merged already (another window did it first): its work is on the house, at these places. */
  | { ok: false; reason: "already-merged"; seqs: number[] }
  | { ok: false; reason: "stopped"; stop: TurnStopInfo };

/**
 * A turn of the AI is a branch of the house's history that the service holds (`@hearth/model/turn`). It is opened on a house and the local host runs the AI's tools on it,
 * and it ends in the main line (`turnMerge`) or in nothing (`turnDiscard`). Where the host that runs the AI is the service's own, it ends the turn when the AI does (see `HouseToolRunner` in the loop).
 */
export type TurnRequests = {
  /** Begin turn `turn` on a house: a branch from the head of the house as the service holds it now. The house is the one the turn was stamped with, and every tool of the turn runs on it. */
  turnOpen: { req: { turn: string; id: string; label?: string; wholeHouse?: boolean; offlinePractice?: boolean; /** The id of the window that begins it (see `screenOffer`). */ window?: string }; res: TurnOpenReply };
  /** The turns the service holds, of one house or of all of them (what a window that was reloaded, or opened late, builds its view of the work from). */
  turnList: { req: { id?: string }; res: TurnInfo[] };
  /** Merge the turn onto the house as it is now: nothing is partly merged, and a stop says what it was about and keeps the branch. */
  turnMerge: { req: { turn: string }; res: TurnMergeReply };
  /** Throw the branch away. True where there was one. */
  turnDiscard: { req: { turn: string }; res: boolean };
  /** Take a merged turn back (`back` true), or put it back. Refused, whole, where the person changed the same part since. */
  turnRevert: { req: { id?: string; turn: string; back: boolean }; res: { ok: true; tip: string; seq: number } | { ok: false; reason: "unknown-turn" | "refused"; message: string } };
};

/**
 * A window that can look at the house (take pictures of it, move its view, show the walkthrough) says so, and which house is on its screen: the service asks such a window for the actions of a turn that
 * need a screen (`AskMessage`), and no window that has not said so. `offer: false` takes it back (the window can no longer answer).
 */
export type ScreenRequests = {
  /** `window`: the id this window keeps for its life (kept per tab, so it survives a reload): the service knows it again as the window that began a turn. */
  screenOffer: { req: { offer: boolean; on: string | null; window?: string }; res: true };
};

export type HouseRequests = TurnRequests & ScreenRequests & {
  "practice.connect": { req: Record<string, never>; res: true };
  "practice.disconnect": { req: Record<string, never>; res: true };
  "practice.send": { req: { command: AgentCommand }; res: true };
  hello: { req: Record<string, never>; res: HelloReply };
  list: { req: Record<string, never>; res: HouseSummary[] };
  /** The house's history file, or null where there is no such house. */
  open: { req: { id: string }; res: HouseFile | null };
  /** The old-format copy of a house that was kept before houses had histories (the library folder's `house.json`); null where the house has a history, or none is there. The window imports it. */
  legacy: { req: { id: string }; res: HouseModel | null };
  /** Give such a house the history the window made of its copy (the copy itself is not touched). Refused where the house already has a history. */
  adopt: { req: { id: string; text: string }; res: HouseFile };
  /** Start (or stop) hearing what other windows do to a house. */
  watch: { req: { id: string }; res: true };
  unwatch: { req: { id: string }; res: true };
  /** Add a house with the history text the studio made for it, and its old-format copy. The id is the studio's. */
  create: { req: { id: string; name: string; text: string; copy: HouseModel; origin: HouseOrigin }; res: HouseSummary };
  /** Entries the window made on top of `base` (the tip it last knew the service to be at). */
  append: { req: { id: string; base: string; entries: Entry[] }; res: AppendReply };
  /** The old-format copy of a house, derived by the studio from the history at revision `rev` (kept for what outside the studio still reads it). */
  copy: { req: { id: string; rev: string; model: HouseModel }; res: true };
  duplicate: { req: { id: string; newId: string; name: string; fromBrowserArchive?: boolean }; res: HouseSummary | null };
  remove: { req: { id: string }; res: true };
  /** Everything held in memory is written out (the host is stopping, or a test wants to read the files). */
  flush: { req: Record<string, never>; res: true };
  moveFreeze: { req: { id: string; key: string }; res: HouseFile };
  moveThaw: { req: { id: string; key: string }; res: true };
  moveRetire: { req: { id: string; receipt: MoveReceipt; daemon?: string }; res: true };
  movePublished: { req: { id: string; receipt: MoveReceipt; destination: string }; res: true };
  movePrepare: { req: IncomingHouse; res: MoveReceipt };
  moveConfirm: { req: MoveReceipt; res: boolean };
  movePublish: { req: MoveReceipt; res: { id: string } };
};

export type HouseOp = keyof HouseRequests;

export type HouseEvent =
  | { type: "practice.event"; event: AgentEvent }
  /** Another window added these entries to a house this window watches. */
  | { type: "entries"; id: string; entries: Entry[]; tip: string; seq: number }
  /** The house was replaced under everyone (a snapshot was restored, or its file changed): read it again. */
  | { type: "reset"; id: string }
  | { type: "removed"; id: string }
  | { type: "house.moveNotice"; message: string }
  | { type: "house.move"; id: string; move?: HouseMove }
  /** What is kept for this house is not what the windows were told: it was written by another service meanwhile, or the service started again from an older file. Compare, and send again what is missing. */
  | { type: "resync"; id: string; destination?: string }
  /** The service could not write this house (a full disk, no room in the browser's storage): what is changed from now on is held in memory, and not kept. `message` is fit to show. */
  | { type: "unkept"; id: string; message: string }
  /** The house is being written again after `unkept`. */
  | { type: "kept"; id: string }
  /** The library changed (a house was added, renamed, copied or removed). */
  | { type: "library" }
  /** A turn began on this house: its branch is the service's, and what it does is told in `turn.step`. */
  | { type: "turn.opened"; id: string; turn: string; label: string; baseSeq: number; baseRevision: string }
  /** The branch of `from` is `to`'s now. */
  | { type: "turn.handed"; id: string; from: string; to: string; rebased?: { baseSeq: number; baseRevision: string; log: TurnStepLog[] } }
  /** The turn's AI did one more step on its branch: the step as it was logged (the commands, the ids it made), so a window can apply it to its own copy of the branch. `steps` is how many it has done. */
  | { type: "turn.step"; id: string; turn: string; step: TurnStepLog; steps: number }
  /** The AI finished: the turn waits on its house to be merged by a window that holds the house (`attended`: the window that began it is connected, and does it). */
  | { type: "turn.ready"; id: string; turn: string; attended: boolean }
  /** An action of the turn was given up (the AI was told it was not done): the branch is back at `steps` steps, and a window that applied more of them takes them off. */
  | { type: "turn.rewound"; id: string; turn: string; steps: number }
  /** The turn is over. `merged`: its work is on the house (`seqs`, the places its entries took, and what arrives as `entries`); `discarded`: nothing of it is; `stopped`: the merge did not go through (`stop`), and the branch stays until it is repaired or discarded. `reverted`: a merged turn was taken back (`back`) or put back. */
  | { type: "turn.ended"; id: string; turn: string; how: "merged" | "discarded" | "stopped" | "reverted"; seqs?: number[]; stop?: TurnStopInfo; back?: boolean };

export interface RequestMessage<K extends HouseOp = HouseOp> {
  kind: "request";
  id: number;
  op: K;
  args: HouseRequests[K]["req"];
}

export type ReplyMessage =
  | { kind: "reply"; id: number; ok: true; value: unknown }
  | { kind: "reply"; id: number; ok: false; message: string };

export interface EventMessage {
  kind: "event";
  event: HouseEvent;
}

/** The service asks a window to do an action of a turn that needs a screen. Exactly one window is asked at a time, and only that window's answer is taken. */
export interface AskMessage {
  kind: "ask";
  id: number;
  turn: string;
  /** The house the turn works on. */
  house: string;
  tool: string;
  args: unknown;
}

export type AnswerMessage =
  | { kind: "answer"; id: number; ok: true; value: ToolResult }
  | { kind: "answer"; id: number; ok: false; message: string };

/** The service no longer wants the answer to this ask (it took too long, or the AI was told it did not happen). */
export interface CancelMessage {
  kind: "cancel";
  id: number;
}

export type ServiceMessage = RequestMessage | ReplyMessage | EventMessage | AskMessage | AnswerMessage | CancelMessage;
