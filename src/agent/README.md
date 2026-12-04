# Agent harness

Hearth talks to Codex through `codex app-server` (JSON-RPC over stdio). The studio never
asks the model for a JSON proposal. Codex calls Hearth tools; the renderer runs them
the moment they arrive and the canvas shows the change.

```
studio renderer  ←WebSocket /agent→  Hearth host  ←stdio JSON-RPC→  codex app-server
       │                                  │
    └── executes house/editor tools    └── machine ~/.codex by default (ChatGPT login; Hearth never writes config.toml there); optional isolated Hearth ChatGPT
```

Browser and desktop use the same renderer and the same wire protocol
(`packages/ai-loop`: `src/agent/contracts.ts` re-exports it). The host runs turns through the AI loop
(`TurnSupervisor` in `packages/ai-loop`: one turn at a time per conversation and house, stop, the journal of every
turn event in order); each AI is an adapter behind it (`src/agent/host/codex-adapter.ts` for Codex). Desktop embeds the host in Electron main and hands
`{ url, token }` through preload. The browser pairs with `pnpm hearth serve`
(`http://127.0.0.1:4711/?pair=<token>`).

Default model: `gpt-6-luna`. Tools live in `packages/engine/src/agent/tools/` (walkthrough tools in `src/agent/tools/`). The host is
Node-only under `src/agent/host/`. Chat UI is under `src/editor/chat/`.

See `ARCHITECTURE.md` (Agent harness).
