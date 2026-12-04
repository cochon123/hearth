import { Draft } from "./document";
import { facesOf, facesFor, keepFaces, type StoreyFaces } from "./faces";
import { effect, reason, type Effect, type EffectCode, type Reason, type ReasonCode } from "./reasons";
import { ID_GRAMMAR, type Doc } from "./schema/shapes";
import type { Operation, Transaction } from "./schema/operations";
import type { StoreyId } from "./schema/shapes";

/** Raised by a handler to stop the transaction with its reasons. Caught by `applyTransaction`; never escapes. */
export class Reject extends Error {
  constructor(readonly reasons: Reason[]) {
    super(reasons.map((r) => r.code).join(","));
  }
}

/** What an operation handler works with. */
export class Ctx {
  readonly draft: Draft;
  readonly effects: Effect[] = [];
  /** Storeys whose walls or corners changed: faces are found again for these. */
  readonly dirty = new Set<StoreyId>();
  /** Choices the author made about which piece or space survives, keyed by storey. */
  readonly keepPieceAt = new Map<StoreyId, { x: number; y: number }[]>();
  readonly survivors = new Set<string>();
  /** Operations that name a space this transaction makes, applied once the spaces are there (v1.2). */
  readonly deferred: { op: number; operation: Operation }[] = [];
  private counts = new Map<string, number>();
  op = 0;

  constructor(readonly base: Doc, readonly tx: Transaction) {
    this.draft = new Draft(base);
  }

  get doc(): Doc {
    return this.draft.doc;
  }

  fail(code: ReasonCode, at: string | null, params: Reason["params"] = {}): never {
    throw new Reject([reason(code, this.op, at, params)]);
  }

  note(code: EffectCode, at: string | null, params: Effect["params"] = {}): void {
    this.effects.push(effect(code, this.op, at, params));
  }

  /** The next unnamed thing of a kind: `<tx id>.<kind>.<n>`. */
  fresh(kind: "node" | "wall" | "space"): string {
    const n = (this.counts.get(kind) ?? 0) + 1;
    this.counts.set(kind, n);
    const id = `${this.tx.id}.${kind}.${n}`;
    // A name that is not a legal id is refused here, before anything is stored, never discovered when the file is loaded.
    if (!ID_GRAMMAR.test(id)) this.fail("tx.id-grammar", id, { kind, length: id.length });
    if (this.taken(id)) this.fail("tx.id-in-use", id, { kind });
    return id;
  }

  private memo = new Map<StoreyId, StoreyFaces>();

  /**
   * The faces of a storey of the draft, found once. Only for after the operations have run: the walls and corners are done changing then
   * (the spaces still change, and they are not what faces are made of).
   */
  faces(storey: StoreyId): StoreyFaces {
    let f = this.memo.get(storey);
    if (!f) this.memo.set(storey, (f = facesOf(this.doc, storey)));
    return f;
  }

  /** The faces of a storey of the document this transaction started from, kept from the one before. */
  baseFaces(storey: StoreyId): StoreyFaces {
    return facesFor(this.base, storey);
  }

  /** The draft is the head now: what was found for it is what the next transaction starts from. */
  keepFaces(): void {
    keepFaces(this.doc, this.memo);
  }

  taken(id: string): boolean {
    const d = this.doc;
    return Boolean(d.nodes[id] || d.walls[id] || d.spaces[id] || d.retired[id]);
  }

}
