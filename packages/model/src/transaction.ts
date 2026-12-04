/**
 * A transaction is accepted whole or rejected whole, with reasons. It is a pure function of the document and the
 * transaction: time and ids arrive inside the transaction, nothing is read from the clock or from chance.
 */
import { check, sortReasons } from "./check";
import { Ctx, Reject } from "./context";
import type { Patch } from "./document";
import { lineageOf } from "./reconcile";
import { applyDeferred, HANDLERS } from "./ops";
import { reason, type Effect, type Reason } from "./reasons";
import { Transaction, type TransactionInput } from "./schema/operations";
import type { Doc, StoreyId } from "./schema/shapes";

export type Applied =
  | { ok: true; doc: Doc; patch: Patch; effects: Effect[]; tx: Transaction }
  | { ok: false; reasons: Reason[] };

export interface ApplyOptions {
  /**
   * Run the incremental check and the full check on every result, accepted or not, and throw if they disagree. For tests: it is how the
   * incremental check is proved to be the full check, on every document a random walk reaches.
   */
  crossCheck?: boolean;
}

const sameReasons = (a: readonly Reason[], b: readonly Reason[]): boolean => JSON.stringify(sortReasons(a)) === JSON.stringify(sortReasons(b));

export function applyTransaction(doc: Doc, input: TransactionInput | Transaction, options: ApplyOptions = {}): Applied {
  const parsed = Transaction.safeParse(input);
  if (!parsed.success) {
    return {
      ok: false,
      reasons: parsed.error.issues.slice(0, 20).map((i) => reason("tx.malformed", typeof i.path[1] === "number" && i.path[0] === "ops" ? i.path[1] : null, null, { path: i.path.join("."), why: i.code })),
    };
  }
  const tx = parsed.data;
  const ctx = new Ctx(doc, tx);
  try {
    tx.ops.forEach((operation, i) => {
      ctx.op = i;
      (HANDLERS[operation.op] as (c: Ctx, o: typeof operation) => void)(ctx, operation);
    });
    ctx.op = tx.ops.length;
    // What this transaction touched: the storeys whose walls or corners moved, and what it changed, for the incremental check.
    const scoped = (): { dirty: Set<StoreyId>; scope: { base: Doc; patch: Patch; baseFaces: (s: StoreyId) => ReturnType<Ctx["baseFaces"]> } } => {
      const patch = ctx.draft.patch();
      const dirty = new Set<StoreyId>(ctx.dirty);
      for (const ch of patch) {
        const e = (ch.after ?? ch.before) as { storey?: StoreyId } | null;
        if ((ch.c === "nodes" || ch.c === "walls") && e?.storey) dirty.add(e.storey);
      }
      return { dirty, scope: { base: ctx.base, patch, baseFaces: (s) => ctx.baseFaces(s) } };
    };
    const faces = (s: StoreyId) => ctx.faces(s);
    const everything = (): Set<StoreyId> => new Set(Object.keys(ctx.doc.storeys) as StoreyId[]);
    const run = (stage: "graph" | "rest"): Reason[] => {
      const { dirty, scope } = scoped();
      const incremental = check(ctx.doc, dirty, stage, { faces, scope });
      if (options.crossCheck) {
        const full = check(ctx.doc, everything(), stage, { faces });
        if (!sameReasons(incremental, full)) throw new Error(`the incremental check differs from the full check (${stage}): ${JSON.stringify({ incremental: sortReasons(incremental), full: sortReasons(full) })}`);
      }
      return incremental;
    };
    const broken = run("graph");
    if (broken.length > 0) return { ok: false, reasons: broken };
    // Faces of every storey the operations touched: each gets its space (see lineage.ts).
    lineageOf(ctx);
    // v1.2: what names a space this transaction has just made.
    if (ctx.deferred.length > 0) {
      applyDeferred(ctx);
      ctx.op = tx.ops.length;
      // They were written after the structural checks had run: those run again on what they set (a roof pitch past the limit is as refused named by a place as by an id).
      const late = run("graph");
      if (late.length > 0) return { ok: false, reasons: late };
    }
    ctx.op = tx.ops.length;
    const reasons = run("rest");
    if (reasons.length > 0) return { ok: false, reasons };
    ctx.keepFaces();
    return { ok: true, doc: ctx.doc, patch: ctx.draft.patch(), effects: ctx.effects, tx };
  } catch (e) {
    if (e instanceof Reject) return { ok: false, reasons: e.reasons };
    throw e;
  }
}
