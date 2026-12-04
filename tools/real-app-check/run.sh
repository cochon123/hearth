#!/usr/bin/env bash
# The real-app check: the browser studio (dev server + agent daemon on a fake Codex app-server) driven by headless Chrome on the GPU.
# One script starts everything it uses and stops it again; run it whole under hearth-heavy:
#
#   ~/.local/bin/hearth-heavy bash tools/real-app-check/run.sh [--mode simple|architect] <step>...
#
# The steps and the mode are read by tools/real-app-check/args.mjs, here and in the driver alike: an unknown option or step, no step at all, or a mode a step contradicts stops the run before
# anything starts. `tools/real-app-check/matrix.sh` runs every step in each mode the step 6 plan asks for.
#
# Needs no quota: the agent host runs `scripts/fake-codex-app-server.mjs`, put in front of PATH as `codex`, and the scenarios are scripted by the driver.
# Own profile, own state directory, own ports (above 5200): nothing of the owner's is touched. The old house of step 3 is copied from the owner's library (read-only).
set -u
ROOT=$(cd "$(dirname "$0")/../.." && pwd)
RUN_VARS=$(node "$ROOT/tools/real-app-check/args.mjs" "$@") || exit 2
eval "$RUN_VARS"
echo "[run] steps: $RAC_STEPS; mode: $RAC_MODE (a step that forces a mode keeps its own)"
WORK=${RAC_WORK:-$(mktemp -d /tmp/real-app-check.XXXXXX)}
PORT=${RAC_PORT:-5310}
DPORT=$((PORT + 1))
CPORT=$((PORT + 2))
mkdir -p "$WORK/home/.local/bin" "$WORK/state" "$WORK/codex-home" "$WORK/chrome" "$WORK/shots"

# A `codex` that is the fake app-server (and says it is signed in), and every other partner the studio could pick is made inert: nothing here may reach a real provider.
cat > "$WORK/home/.local/bin/codex" <<EOF
#!/bin/sh
if [ "\$1" = "login" ] && [ "\$2" = "status" ]; then echo "Logged in using ChatGPT"; exit 0; fi
exec node "$ROOT/scripts/fake-codex-app-server.mjs" "\$@"
EOF
chmod +x "$WORK/home/.local/bin/codex"
for partner in claude opencode grok antigravity-acp cursor-agent gemini; do
  printf '#!/bin/sh\necho "not available in the real-app check" >&2\nexit 1\n' > "$WORK/home/.local/bin/$partner"
  chmod +x "$WORK/home/.local/bin/$partner"
done
# `claude` step: the person's own Claude is the fake one (`scripts/fake-claude.mjs`, test-only, never shipped), signed in, answering what the driver writes to its scenario file
if [[ " $RAC_FAKES " == *" claude "* ]]; then
  printf '#!/bin/sh\nexec node "%s/scripts/fake-claude.mjs" "$@"\n' "$ROOT" > "$WORK/home/.local/bin/claude"
  chmod +x "$WORK/home/.local/bin/claude"
  echo '{}' > "$WORK/claude-scenario.json"
  export HEARTH_FAKE_CLAUDE="$WORK/claude-scenario.json"
fi
# `grok` step: the person's own Grok Build is the fake ACP agent (`scripts/fake-acp.mjs`, test-only, never shipped), signed in, answering what the driver writes to its scenario file
if [[ " $RAC_FAKES " == *" grok "* ]]; then
  printf '#!/bin/sh\nexec node "%s/scripts/fake-acp.mjs" "$@"\n' "$ROOT" > "$WORK/home/.local/bin/grok"
  chmod +x "$WORK/home/.local/bin/grok"
  echo '{}' > "$WORK/grok-scenario.json"
  export HEARTH_FAKE_ACP="$WORK/grok-scenario.json"
fi
# the account policy of this run: ChatGPT (the fake), in a state directory of its own
echo '{"mode":"hearth","provider":"codex"}' > "$WORK/state/codex-policy.json"

# The studio finds a partner in the home folder's `.local/bin` before it looks at PATH, so the dev server and the agent daemon get a home folder of this run's own: the only partners in it are the shims.
export PATH="$WORK/home/.local/bin:$PATH"
export HEARTH_STATE_DIR="$WORK/state"
export HEARTH_CODEX_HOME="$WORK/codex-home"
export HEARTH_FAKE_SCENARIO="$WORK/scenario.json"
export HEARTH_FAKE_RELOAD=1
echo '{}' > "$WORK/scenario.json"

DEV_PID=""
QA_PID=""
CHROME_PID=""
cleanup() {
  [ -n "$CHROME_PID" ] && kill "$CHROME_PID" 2>/dev/null
  # the desktop shell relaunches itself once (its graphics setup), so its first process is not the one to stop: stop what holds this run's user-data folder
  pkill -f "[u]ser-data-dir=$WORK/userdata" 2>/dev/null
  pkill -f "[u]ser-data-dir=$WORK/chrome" 2>/dev/null
  [ -n "$QA_PID" ] && kill -TERM "$QA_PID" 2>/dev/null
  [ -n "$DEV_PID" ] && kill -TERM "$DEV_PID" 2>/dev/null
  sleep 1
  # the dev server's children are in their own process groups; dev.mjs ends them on SIGTERM
  [ -n "$DEV_PID" ] && kill -KILL "$DEV_PID" 2>/dev/null
  echo "[run] stopped; work dir $WORK"
}
trap cleanup EXIT INT TERM

cd "$ROOT"
PAIR=""
if [ "$RAC_DEV" = 1 ]; then
  # The browser studio: Vite's dev server and the agent daemon (the desktop shell brings its own).
  HOME="$WORK/home" HEARTH_STUDIO_PORT=$PORT HEARTH_DAEMON_PORT=$DPORT HEARTH_DAEMON_PERSIST=0 node scripts/dev.mjs > "$WORK/dev.log" 2>&1 &
  DEV_PID=$!

  echo "[run] waiting for the pairing link"
  for _ in $(seq 1 120); do
    grep -q "pair=" "$WORK/dev.log" 2>/dev/null && break
    sleep 1
  done
  PAIR=$(grep -o "pair=[A-Za-z0-9_-]*" "$WORK/dev.log" | head -1)
  if [ -z "$PAIR" ]; then echo "[run] no pairing link"; tail -20 "$WORK/dev.log"; exit 2; fi

fi

if [ "$RAC_QA" = 1 ]; then
  # The browser on its own: a built studio (with its test handles) served with no Hearth beside it, so the browser's own helper keeps the houses.
  echo "[run] building the studio with its test handles, for the browser on its own"
  NODE_ENV=development node_modules/.bin/vite build --outDir dist/studio-qa --emptyOutDir > "$WORK/vite-build.log" 2>&1 || { echo "[run] the studio build failed"; tail -20 "$WORK/vite-build.log"; exit 2; }
  mkdir -p "$WORK/qa-state"
  HOME="$WORK/home" HEARTH_STATE_DIR="$WORK/qa-state" HEARTH_STUDIO_PORT=$((PORT + 3)) node_modules/.bin/tsx --tsconfig tsconfig.json tools/real-app-check/serve-qa.mts "$ROOT/dist/studio-qa" $((PORT + 3)) > "$WORK/qa.log" 2>&1 &
  QA_PID=$!
  for _ in $(seq 1 30); do curl -s "http://127.0.0.1:$((PORT + 3))/" > /dev/null && break; sleep 1; done
fi

if [ "$RAC_DESKTOP" = 1 ]; then
  # The desktop shell (Electron, built by `pnpm desktop:main`), headless, serving the built studio itself and on the same fake provider: the way an installed app runs, with no dev server.
  # The studio is built with its test handles (a development build, in a folder of its own): a release build has none.
  echo "[run] building the studio with its test handles"
  NODE_ENV=development node_modules/.bin/vite build --outDir dist/studio-qa --emptyOutDir > "$WORK/vite-build.log" 2>&1 || { echo "[run] the studio build failed"; tail -20 "$WORK/vite-build.log"; exit 2; }
  mkdir -p "$WORK/userdata"
  ELECTRON_ENABLE_LOGGING=1 HOME="$WORK/home" HEARTH_STUDIO_DIST="$ROOT/dist/studio-qa" HEARTH_STUDIO_PORT=$PORT CODEX_HOME="$WORK/codex-home" \
    "$ROOT/node_modules/.bin/electron" . --no-sandbox --ozone-platform=headless --disable-gpu \
    --remote-debugging-port=$CPORT --remote-allow-origins='*' --user-data-dir="$WORK/userdata" \
    > "$WORK/electron.log" 2>&1 &
  CHROME_PID=$!
  for _ in $(seq 1 60); do
    curl -s "http://127.0.0.1:$CPORT/json/version" > /dev/null && break
    kill -0 "$CHROME_PID" 2>/dev/null || { echo "[run] the desktop shell stopped"; tail -20 "$WORK/electron.log"; break; }
    sleep 1
  done
else
  google-chrome --headless=new --remote-debugging-port=$CPORT --user-data-dir="$WORK/chrome" \
    --ignore-gpu-blocklist --enable-gpu --use-angle=gl --window-size=1280,800 --no-first-run --no-default-browser-check \
    about:blank > "$WORK/chrome.log" 2>&1 &
  CHROME_PID=$!
  for _ in $(seq 1 30); do
    curl -s "http://127.0.0.1:$CPORT/json/version" > /dev/null && break
    sleep 1
  done
fi
export RAC_WORK="$WORK" RAC_PORT="$PORT" RAC_CDP="$CPORT" RAC_PAIR="$PAIR" RAC_USERDATA="$WORK/userdata"
node tools/real-app-check/driver.mjs "$@"
CODE=$?
echo "[run] driver exited $CODE"
exit $CODE
