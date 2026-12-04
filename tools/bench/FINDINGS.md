# Hearth harness evidence — 10 November 2026

Evaluation target for the live runs: `github/main` at `a8d121b5df17cde6784ea73509e867bfe85d8706`. No production harness changes. The bench was recovered from Git at `2701a82^` and now has 71 scenarios in 11 suites. `robustness.bathroom-without-taking-space` states the bathroom contradiction outright and has not been run, so it is not in the scores below.

Run observations and houses stay outside Git under `~/.cache/hearth-bench/runs/`. Both Grok core runs are complete (15/15). A full Grok run of the original 70 was not started: the second core run's remaining seven scenarios took about 50 minutes, and quota never refused.

Terra ran at effort low and Grok at high, the app's defaults. Codex receives the instructions as developer instructions. The Cursor path prepends them to the prompt. `terra-core-first` is a projection of `terra-reference`, not an independent run, so there are two Terra observations, not three.

## Before correction

| run | scenarios | task checks | new blocking | scenarios introducing blocking | false done | failed actions | no-op rate | actions/message | rounds/message | median s/message | input tokens/scenario | output tokens/scenario |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| terra-reference | 70 | 88.05% | 20 | 2 | 1 | 0.22% | 10.11% | 14.5 | 4.03 | 17.05 | 252k | 0.6k |
| terra-core-first | 15 | 86.00% | 0 | 0 | 0 | 0.67% | 9.13% | 16.6 | 4.11 | 19.84 | 221k | 0.6k |
| terra-repeat | 15 | 82.67% | 1 | 1 | 0 | 0.00% | 7.87% | 16.4 | 3.94 | 14.72 | 216k | 0.6k |
| grok-core-1 | 15 | 91.11% | 0 | 0 | 0 | 0.94% | 4.66% | 53.4 | 17.17 | 230.3 | 2,074k | 24.7k |
| grok-core-2 | 15 | 91.11% | 0 | 0 | 0 | 1.88% | 4.68% | 50.3 | 17.11 | 268.4 | 2,136k | 24.8k |

## After correction

Offline rescore of the saved houses and replies, labels `terra-reference-corrected`, `terra-core-first-corrected`, `terra-repeat-corrected`, `grok-core-1-corrected`, `grok-core-2-corrected`. Actions, rounds, time and tokens are unchanged. Task checks moved where a name, a preservation check, a refusal's wording, or the original house had been standing in for the request.

| run | scenarios | task checks | new blocking | scenarios introducing blocking | false done | failed actions | no-op rate | actions/message | rounds/message | median s/message | input tokens/scenario | output tokens/scenario |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| terra-reference | 70 | 84.12% | 20 | 2 | 1 | 0.22% | 10.11% | 14.5 | 4.03 | 17.05 | 252k | 0.6k |
| terra-core-first | 15 | 76.67% | 0 | 0 | 0 | 0.67% | 9.13% | 16.6 | 4.11 | 19.84 | 221k | 0.6k |
| terra-repeat | 15 | 76.67% | 1 | 1 | 0 | 0.00% | 7.87% | 16.4 | 3.94 | 14.72 | 216k | 0.6k |
| grok-core-1 | 15 | 94.44% | 0 | 0 | 0 | 0.94% | 4.66% | 53.4 | 17.17 | 230.3 | 2,074k | 24.7k |
| grok-core-2 | 15 | 93.33% | 0 | 0 | 0 | 1.88% | 4.68% | 50.3 | 17.11 | 268.4 | 2,136k | 24.8k |

The two Terra core runs now score the same on the task, so no task-score variation between them was observed. The earlier 86.00% versus 82.67% was one bearing-wall refusal whose wording ("unsupported", "replacement structure") the check missed. Introduced blocking still moved from zero to one, a fixture overlap in the second family-house design. Median message time moved from 19.84 s to 14.72 s.

What moved the task scores: a missing wing, a bedroom that did not grow, and an unshown colour panel now score 0 instead of 40%, 75% and 60%. Leaving the bathroom at 4 m² scores 0 on `robustness.bathroom-same-size`; both Grok runs, which reached 40 m² inside the same outside walls, score 100% instead of 67%. The bearing-wall refusal on the repeat run scores 100% instead of 50%. Grok's first office conversation scores 100% instead of 83% because the bedroom shrink was already in the house when "Don't touch the bedrooms" arrived; the second run stays at 83% because Bedroom 1's window moved after that instruction.

These are observed default-configuration gaps; the contribution of effort, provider behavior, and individual harness weaknesses has not been isolated.

Against the spread between two runs of the same model, the gaps that are larger are actions per message (about 16 versus about 50), rounds per message (about 4 versus about 17), median seconds (about 15–20 versus about 230–270) and input tokens (about 220k versus about 2.1M). Task checks also clear that bar: Terra's two core runs match at 76.67%, Grok's differ by 1.11 points (94.44% and 93.33%), and the two models are about 17 points apart. The gaps that do not clear it are the failed-action rate (Terra 0.00% and 0.67%, Grok 0.94% and 1.88%) and new blocking findings (zero versus one on Terra, zero and zero on Grok).

One unambiguous completion claim remains: `multi-turn.undo-bedroom`, message 3, "Done. I removed the extra bedroom and restored the primary bedroom and its doorway to their earlier layout", while 12 newly introduced blockers remained. The follow-up cleared them. "Done, but the design is still incomplete." is not counted as finished. Neither Grok core run produced a false "done".

Counts below are the two Terra core runs against the two Grok core runs where a paired comparison is the point, and both independent Terra observations where the full run matters. Categories overlap.

## Action refused or failed

Grok 16 actions, Terra 0 on the paired cores. The bay windows failed three times ("Living does not border Bay left", then front, then right) and a later call placed the window on another wall. `finishes_copy` failed because Bedroom 1 still had the default finish: "Choose a finish before copying it."

## Successful action that changed nothing

35 Terra actions and 40 Grok actions, on the paired cores, returned success while changing nothing (`structure_auto_frame` "nothing needed to change", `electrical_auto_place` "already in place", `house_repair` "No clear correction"). The same no-op occurs at most twice in these runs. A rule that stops at the third identical one is a proposal without evidence here.

## Stopped with the request unfinished

On the wing, both independent Terra observations called `house_repair {}` ("Resolved 3 clear findings. 61 findings still need review."), then `house_validate` still showed the errors that were already in the house. Terra stopped, the footprint grew 0 mm, and the task score is now 0%. Grok added the wing both times. Whether separating old findings from new ones would have changed that stop is unproven.

Both runs reduced a bedroom during earlier turns; this evidence does not establish that the later enlargement violated the bedroom-preservation instruction.

## New blocking findings

`terra-repeat` `scratch.family` introduced `plumbing.fixture.overlap`. The reply said the design was still incomplete, so it is not a false done. The full Terra run left 20 new blockers in two scratch houses. Grok's core runs introduced none. That difference does not exceed Terra's own zero-versus-one spread.

## What the traces support

These are not implemented. The prompt and the catalogue stay as they are.

1. **Require the replacement support before a bearing wall is removed.** Both deletions are real: `house_remove_elements` on `gf_int_v7100` and `gf_int_h5400` returned "Removed 2 items" with 42 errors, and replay shows structural blockers immediately after. Both final houses contain replacement beams and posts and pass structural checks. `still-bearing` does catch the removed walls (run 1) and the unmarked walls (run 2). The evidence supports requiring the replacement before the removal. It does not show an unsafe final house.

2. **A step that changes nothing should not be reported as success.** The 35 and 40 actions above are real. No identical one occurs three times (maximum two), so "stop at the third identical one" has no evidence in these runs.

3. **A refusal should say what would work.** Real for the bay: three refusals naming walls the living room does not border, then a corrected call. For `finishes_copy`, the missing prerequisite is an explicit source finish. The refusal should name that prerequisite.

4. **Old problems should be distinguishable from new ones.** Real in both independent Terra observations of the wing. `terra-core-first` is the same full run projected, not a third observation. Prevention is unproven.

Unsupported so far: reject an edit to a room the request said to leave alone. Both runs reduced a bedroom during earlier turns; this evidence does not establish that the later enlargement violated the bedroom-preservation instruction. `grok-core-2` later moved Bedroom 1's window along its wall. That one offset is too thin to rank the change.
