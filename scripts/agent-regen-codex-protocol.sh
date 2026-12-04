#!/usr/bin/env bash
# Optional: regenerate Codex app-server TypeScript bindings for local reference.
# The host talks untyped JSON-RPC and does not import this output.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
OUT="${1:-$ROOT/src/agent/host/codex-protocol}"
CODEX="${CODEX_BIN:-codex}"

if ! command -v "$CODEX" >/dev/null 2>&1; then
  echo "codex not found on PATH (override with CODEX_BIN=...)" >&2
  exit 1
fi

mkdir -p "$OUT"
"$CODEX" app-server generate-ts --out "$OUT"
echo "wrote $OUT"
