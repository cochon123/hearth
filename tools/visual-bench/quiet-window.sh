#!/usr/bin/env bash
# The final before/after frame-rate numbers, for a machine with nothing else running.
#
#   tools/visual-bench/quiet-window.sh /tmp/vb-final /path/to/checkout-of-main
#
# "before" is a checkout of main (the second argument), "after" is this checkout.
# Every run goes through hearth-heavy, one at a time, one GPU mode per run, and
# prints `uptime` first; the bench adds the load again at the start and end of each
# measurement and flags anything above 2. (A CPU-only run raises the load itself:
# SwiftShader draws on many threads. Alternating before and after, three times, is
# what keeps a slow drift in the machine out of the comparison.)
set -u
OUT=${1:?output directory}
BEFORE=${2:?checkout of main for the before numbers}
HERE=$(cd "$(dirname "$0")/../.." && pwd)
mkdir -p "$OUT"
run() { # label root gpu house extra...
  local label=$1 root=$2 gpu=$3 house=$4; shift 4
  echo "== $label  $(uptime)" | tee -a "$OUT/load.log"
  (cd "$HERE" && hearth-heavy node tools/visual-bench/bench.mjs --out "$OUT" --label "$label" --gpu "$gpu" --house "$house" --root "$root" "$@") > "$OUT/$label.log" 2>&1
  grep -h "load\|orbit serial\|walk [0-9]* rooms\|entry\|pause\|unbroken" "$OUT/$label.log" | tee -a "$OUT/load.log"
}
for gpu in nvidia intel; do
  for house in willow roosevelt; do
    frames=60; [ "$house" = roosevelt ] && frames=40
    run "before-$gpu-$house" "$BEFORE" "$gpu" "$house" --what orbit,walk --frames $frames
    run "after-$gpu-$house" "$HERE" "$gpu" "$house" --what orbit,walk --tiers 1 --frames $frames
  done
done
# Why the worst frames on the RTX: the first frame after a pause against an unbroken run.
run "pauses-nvidia-willow" "$HERE" nvidia willow --what walk --limit 1 --frames 2 --gaps 1 --decide 0
# CPU only: before and after alternate, three times each, on both houses.
for round in 1 2 3; do
  for house in willow roosevelt; do
    run "before-cpu-$house-$round" "$BEFORE" cpu "$house" --what orbit,walk --limit 8 --frames 14
    run "after-cpu-$house-$round" "$HERE" cpu "$house" --what orbit,walk --limit 8 --frames 14
  done
done
echo "done; results in $OUT (one .json and one .log per run, load.log with the load of each)"
