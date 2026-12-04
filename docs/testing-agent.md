# Testing the Hearth agent harness

## Unit and e2e (no ChatGPT quota)

```bash
pnpm test
pnpm typecheck
pnpm lint
```

The fake Codex app-server (`scripts/fake-codex-app-server.mjs`) is used by `src/agent/e2e.test.ts` and host tests. It speaks the same JSON-RPC as `codex app-server --listen stdio://`.

## The real-app check (whole studio, no quota)

`tools/real-app-check/` drives the browser studio and the desktop shell headless on a scripted fake provider: open, edit, undo, rename, duplicate, reload, switch, an AI turn with edits and conflicts in the middle of it, an old house. See its README.

## Rehearsal (UI without tokens)

```bash
pnpm dev
# open http://127.0.0.1:4711/?rehearsal=luna-add-bedroom
```

`pnpm dev` starts the studio and the local daemon together. For separate processes, run `pnpm hearth serve` for the design and house services and `pnpm dev:ui` for the studio. The pairing link lets a browser bring over the houses it saved locally.

Practice is also available in a standalone browser. It plays the bundled bedroom recording locally, using the browser’s house service, and the changes can be undone.

To replay a different recording through the host, use `HEARTH_AGENT_REHEARSAL=src/agent/fixtures/luna-add-bedroom.jsonl pnpm dev`.

Fixtures live in `src/agent/fixtures/`. The `luna-add-bedroom.jsonl` file is a synthesized recording; it does not require a live model.

## Live Luna (manual)

Needs a logged-in ChatGPT account and an open usage window. The host follows the account choice in the studio: the machine account uses `~/.codex` by default, while the Hearth account uses `~/.hearth/codex-home` (the desktop uses its own data directory). `HEARTH_CODEX_HOME` overrides that choice for testing.

```bash
node scripts/agent-probe-codex-tools.mjs gpt-5.6-luna low
HEARTH_LIVE_CODEX=1 HEARTH_AGENT_RECORD=1 node scripts/agent-smoke-luna.mjs
```

If the turn returns `usageLimitExceeded`, that is not a product failure — keep rehearsal fixtures.

With recording enabled, the host writes JSONL recordings to `~/.hearth/recordings/` (or `$HEARTH_STATE_DIR/recordings/`), rather than overwriting the fixtures.

Never paste pairing tokens into docs. The serve command prints a pairing link for the local session only.

## Large-house UI performance

```bash
pnpm perf:workload --house /path/to/house.json --label ui --out .hearth-perf/ui.json
```

This opens a temporary desktop profile and uses a copy of the house. It exercises the real message input, streaming conversation, camera movement, and house edits, including typing while an AI pass is changing the house. The input is enabled locally for this rehearsal; no message is sent and no model quota is used. The synthetic conversation occupies the normal conversation pane and follows its size.

Compare runs on the same house and graphics adapter. Input timings measure the keyboard/editor handler itself; frame timings also include scheduling, canvas work, and GPU presentation. Check both, along with edit durations and the final validation settle time.

Keep full-house analysis and recovery serialization in their workers. Editor checks share the agent analysis cache and discard superseded revisions. Live canvas updates from an AI pass adapt to rendering cost and pause briefly for typing, while the house model continues to accept edits immediately; the person's own edits paint without deferral. Exports, the cost, and the AI's house summary never treat a running plan check as a clear one. Recovery snapshots store each shared element once so a large house with its undo history fits session storage. An acknowledged house action waits up to 1.5 s for its snapshot, a snapshot that exceeds storage capacity retries without older undo/redo steps while preserving the current house and the pass's rollback point. If that also fails, the last durable snapshot is kept and saving reports the failure. A page exit retries unfinished snapshots.
