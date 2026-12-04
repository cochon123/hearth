#!/usr/bin/env bash
# The step 6 run matrix (docs/rebuild/step6-layouts.md, slice S0): every step of the real-app check in each mode the plan asks for, one run.sh at a time, each under hearth-heavy (so each gets
# its own memory cap and its own 45 minutes), on ports of its own. A line of the summary per run; the logs and reports stay in the work folders it names.
#
#   bash tools/real-app-check/matrix.sh             every run
#   bash tools/real-app-check/matrix.sh desktop     only the runs whose arguments match a pattern (grep -E)
#   RAC_PORT=9431 bash tools/real-app-check/matrix.sh   every run on that one port (they go one after another)
#
# The desktop runs need the desktop shell built first (`pnpm desktop:main`). The steps that force a mode (plan, three, walk and views in Architect; phone in Simple) run once, in it.
# With RAC_PORT unset, each run takes its own port from 5730. With RAC_PORT set, every run uses it, so two matrices on one machine do not share a port.
set -u
ROOT=$(cd "$(dirname "$0")/../.." && pwd)
HEAVY=${HEARTH_HEAVY:-$HOME/.local/bin/hearth-heavy}
PATTERN=${1:-.}
RUNS=(
  "--mode simple browser ai houses"
  "--mode architect browser ai houses"
  "--mode simple inventory edits"
  "--mode architect inventory edits"
  "plan three walk views"
  "phone"
  "--mode simple old practice journal claude grok"
  "--mode simple desktop"
  "--mode architect desktop"
)
status=0
summary=()
i=0
for run in "${RUNS[@]}"; do
  i=$((i + 1))
  printf '%s\n' "$run" | grep -Eq -- "$PATTERN" || continue
  mkdir -p "$ROOT/work/real-app-matrix"
  work=$(mktemp -d "$ROOT/work/real-app-matrix/run.XXXXXX")
  echo "[matrix] $run  (work $work)"
  # shellcheck disable=SC2086
  port=${RAC_PORT:-$((5730 + 10 * i))}
  RAC_WORK="$work" RAC_PORT="$port" "$HEAVY" bash "$ROOT/tools/real-app-check/run.sh" $run > "$work/run.log" 2>&1
  code=$?
  line=$(grep -E 'checks passed' "$work/run.log" | tail -1 | sed 's/^\[check\] //')
  failed=$(grep -E '^\[check\] FAIL' "$work/run.log" | sed 's/^\[check\] FAIL /    FAIL /' | cut -c1-220)
  summary+=("$( [ $code -eq 0 ] && echo PASS || echo FAIL ) $run: ${line:-no report} (exit $code; $work)")
  [ -n "$failed" ] && summary+=("$failed")
  [ $code -eq 0 ] || status=1
done
echo
echo "[matrix] summary"
printf '%s\n' "${summary[@]}"
[ ${#summary[@]} -gt 0 ] || { echo "[matrix] no run matches $PATTERN"; exit 2; }
exit $status
