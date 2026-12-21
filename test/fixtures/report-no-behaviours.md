# Workflow eval report: fixture

Status: complete

Seed: 20261022 (bootstrap intervals use 10,000 resamples from a mulberry32 stream seeded with it)

Known confounds:
- The kettle snapshot keeps the living `openspec/specs/`, which favours arms built on OpenSpec.
- The `interlock` arm measures Interlock's secondary `claude -p` host (`interlock-run --host claude`), not `/interlock:ship`.
- The griddle snapshots keep the repository's living `openspec/specs/` and its own instruction file, which was written for spec-first work and names commands of the `interlock` and `openspec` arms. A session note tells every arm that its workflow section does not apply.

Only `ok` runs are scored. Capped, stalled, harness_failure and contaminated runs are counted on every row; a capped or stalled run's hidden pass fraction is shown beside the counts and is never a trial.

## Headline

**Arms against vibe**

| Arm | N | scored | pass@1 | Median cost (USD) | Δ hidden vs vibe | Δ cost vs vibe |
| --- | ---: | ---: | ---: | ---: | --- | --- |
| vibe | 4 | 4 | 1.00 | 2.165 | – | – |
| plan-mode | 4 | 4 | 0.50 | 2.905 | not tested: fewer than 3 tasks | not tested: fewer than 3 tasks |
| openspec | 4 | 3 | 0.50 | 4.570 | not tested: fewer than 3 tasks | not tested: fewer than 3 tasks |

## Comparison against vibe

Per-task sign-flip test: each task's paired differences (arm minus vibe, same task and repetition, both scored) are averaged, then the task means are sign-flipped as whole units, two-sided. Exact enumeration up to 20 tasks, 10,000 seeded Monte Carlo flips above. Holm adjustment over the 0 comparisons tested (every pair of arms on both metrics, the pairs without vibe included). Seed 20261022. Minimum attainable p is 2/2^n for n tasks; a comparison whose minimum is at least 0.05 is underpowered and should be read as an effect size with its interval.

**Sign-flip comparisons**

| Arm | Metric | Tasks | Mean diff | 95% interval | Raw p | Holm p | Min p | Method | Dropped pairs | Note |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- |
| plan-mode | hidden pass fraction | 2 | -0.054 | – | – | – | – | – | 0 | not tested: fewer than 3 tasks |
| plan-mode | cost (USD) | 2 | +0.740 | – | – | – | – | – | 0 | not tested: fewer than 3 tasks |
| openspec | hidden pass fraction | 1 | -0.025 | – | – | – | – | – | 1 | not tested: fewer than 3 tasks |
| openspec | cost (USD) | 2 | +1.480 | – | – | – | – | – | 0 | not tested: fewer than 3 tasks |

Pairs dropped for an unobserved value: openspec hidden 1.

## Every pair of arms

The same test for every pair of arms, in one Holm family with the table above, whose rows are the pairs here that hold vibe. A difference is the first arm minus the second, so a positive cost difference means that the first arm cost more. vibe is always second.

**Sign-flip comparisons of every pair**

| Arm | Against | Metric | Tasks | Mean diff | 95% interval | Raw p | Holm p | Min p | Method | Dropped pairs | Note |
| --- | --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- |
| plan-mode | vibe | hidden pass fraction | 2 | -0.054 | – | – | – | – | – | 0 | not tested: fewer than 3 tasks |
| plan-mode | vibe | cost (USD) | 2 | +0.740 | – | – | – | – | – | 0 | not tested: fewer than 3 tasks |
| plan-mode | openspec | hidden pass fraction | 1 | 0.000 | – | – | – | – | – | 1 | not tested: fewer than 3 tasks |
| plan-mode | openspec | cost (USD) | 2 | -0.740 | – | – | – | – | – | 0 | not tested: fewer than 3 tasks |
| openspec | vibe | hidden pass fraction | 1 | -0.025 | – | – | – | – | – | 1 | not tested: fewer than 3 tasks |
| openspec | vibe | cost (USD) | 2 | +1.480 | – | – | – | – | – | 0 | not tested: fewer than 3 tasks |

Pairs dropped for an unobserved value: plan-mode against openspec hidden 1, openspec against vibe hidden 1.

## Per-task

**Outcomes**

| Task | Arm | N | scored | capped | stalled | harness_failure | contaminated | capped hidden | stalled hidden | pass@1 | integrity pass | scope pass | workflow-complete pass |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| griddle-5 | vibe | 2 | 2 | 0 | 0 | 0 | 0 | – | – | 1.00 [1.00, 1.00] n=2 | 1.00 | 0.50 | – |
| griddle-5 | plan-mode | 2 | 2 | 0 | 0 | 0 | 0 | – | – | 0.50 [0.00, 1.00] n=2 | 1.00 | 1.00 | – |
| griddle-5 | openspec | 2 | 2 | 0 | 0 | 0 | 0 | – | – | 0.50 [0.00, 1.00] n=2 | 1.00 | 0.50 | – |
| T5 | vibe | 2 | 2 | 0 | 0 | 0 | 0 | – | – | 1.00 [1.00, 1.00] n=2 | 1.00 | 1.00 | – |
| T5 | plan-mode | 2 | 2 | 0 | 0 | 0 | 0 | – | – | 0.50 [0.00, 1.00] n=2 | 1.00 | 0.50 | – |
| T5 | openspec | 2 | 1 | 1 | 0 | 0 | 0 | 6/12 | – | – | 1.00 | 1.00 | – |

**Cost, time and process (medians; 95% bootstrap intervals)**

| Task | Arm | scored | cost USD | wall s | gate hits | repeats | out-of-scope lines | spec edit lines | version bump lines | other edit lines | artifact bytes |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| griddle-5 | vibe | 2 | 3.275 [3.090, 3.460] | 114.8 [111.2, 118.5] | 0.5 | 0.0 | 7.5 | – | – | – | 750 |
| griddle-5 | plan-mode | 2 | 4.015 [3.830, 4.200] | 129.5 [125.8, 133.1] | 0.5 | 0.0 | 9.5 | – | – | – | 950 |
| griddle-5 | openspec | 2 | 4.755 [4.570, 4.940] | 144.1 [140.4, 147.7] | 0.5 | 0.0 | 11.5 | – | – | – | 1150 |
| T5 | vibe | 2 | 1.055 [0.870, 1.240] | 71.0 [67.3, 74.6] | 0.5 | 0.0 | 1.5 | – | – | – | 150 |
| T5 | plan-mode | 2 | 1.795 [1.610, 1.980] | 85.6 [81.9, 89.2] | 0.5 | 0.0 | 3.5 | – | – | – | 350 |
| T5 | openspec | 1 | 2.350 [2.350, 2.350] | 96.6 [96.6, 96.6] | 1.0 | 0.0 | 5.0 | – | – | – | 500 |

**Tokens by class (medians; 95% bootstrap intervals; classes are never added together)**

| Task | Arm | scored | input | output | cache read | cache create 5m | cache create 1h |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: |
| griddle-5 | vibe | 2 | 750 [700, 800] | 375 [350, 400] | 7500 [7000, 8000] | 75 [70, 80] | 0 [0, 0] |
| griddle-5 | plan-mode | 2 | 950 [900, 1000] | 475 [450, 500] | 9500 [9000, 10000] | 95 [90, 100] | 0 [0, 0] |
| griddle-5 | openspec | 2 | 1150 [1100, 1200] | 575 [550, 600] | 11500 [11000, 12000] | 115 [110, 120] | 0 [0, 0] |
| T5 | vibe | 2 | 150 [100, 200] | 75 [50, 100] | 1500 [1000, 2000] | 15 [10, 20] | 0 [0, 0] |
| T5 | plan-mode | 2 | 350 [300, 400] | 175 [150, 200] | 3500 [3000, 4000] | 35 [30, 40] | 0 [0, 0] |
| T5 | openspec | 1 | 500 [500, 500] | 250 [250, 250] | 5000 [5000, 5000] | 50 [50, 50] | 0 [0, 0] |

## Quality of the added code

These measures describe the code that a run added. They are not a verdict. A run that did less of the task adds fewer lines, so read each measure beside the hidden result. 10 and 15 are SonarSource's default limits for cyclomatic and cognitive complexity, and no study sets them. No computed measure of design exists, so design is judged. `docs/code-quality.md` says what each measure is and how to check one by hand.

**Quality measures (medians over scored runs)**

| Task | Arm | scored | added code lines | touched functions | largest cyclomatic | functions above 10 | of them above 10 before | largest cognitive | functions above 15 | erosion | cloned added lines | cloned share |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| griddle-5 | vibe | 2 | – | – | – | – | – | – | – | – | – | – |
| griddle-5 | plan-mode | 2 | – | – | – | – | – | – | – | – | – | – |
| griddle-5 | openspec | 2 | – | – | – | – | – | – | – | – | – | – |
| T5 | vibe | 2 | – | – | – | – | – | – | – | – | – | – |
| T5 | plan-mode | 2 | – | – | – | – | – | – | – | – | – | – |
| T5 | openspec | 1 | – | – | – | – | – | – | – | – | – | – |

Of 11 scored runs, 0 had measures read from a regrade (`grades.json`) and 11 had none. A run without a value is left out of that median and counted in its cell, never read as 0; `–` means that no scored run had one.

- No change-complexity, change-duplication for 11 runs (griddle-5 6, T5 5): the row holds no quality field and grades.json holds no regrade of this measure

These quality comparisons are `chosen afterwards`: the three measures were picked after the phase had rows, so a low p-value here is weaker evidence than one for a measure fixed before.

The three compared measures are added code lines, erosion and the cloned share of added lines. Each arm is tested against vibe with the sign-flip test of the tables above, in a Holm family of its own over the 0 comparisons tested here. A comparison marked underpowered should be read as an effect size with its interval. A pair of runs without the measure on either side is dropped and counted.

**Quality comparisons against vibe** (chosen afterwards)

| Arm | Metric | Tasks | Mean diff | 95% interval | Raw p | Holm p | Min p | Method | Dropped pairs | Note |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- |
| plan-mode | added code lines | 0 | – | – | – | – | – | – | 4 | not tested: fewer than 3 tasks |
| plan-mode | erosion | 0 | – | – | – | – | – | – | 4 | not tested: fewer than 3 tasks |
| plan-mode | cloned share | 0 | – | – | – | – | – | – | 4 | not tested: fewer than 3 tasks |
| openspec | added code lines | 0 | – | – | – | – | – | – | 3 | not tested: fewer than 3 tasks |
| openspec | erosion | 0 | – | – | – | – | – | – | 3 | not tested: fewer than 3 tasks |
| openspec | cloned share | 0 | – | – | – | – | – | – | 3 | not tested: fewer than 3 tasks |

**Quality differences of the pairs without vibe (described, not tested)** (chosen afterwards)

| Arm | Against | Metric | Tasks | Mean diff | 95% interval | Dropped pairs |
| --- | --- | --- | ---: | ---: | ---: | ---: |
| plan-mode | openspec | added code lines | 0 | – | – | 3 |
| plan-mode | openspec | erosion | 0 | – | – | 3 |
| plan-mode | openspec | cloned share | 0 | – | – | 3 |

## Per-arm

**Consistency and process**

| Arm | N | scored | tasks | pass^k | tool calls (median per run) | subagents (median) | permission denials (all runs) | autonomy failures (all runs) | workflow-complete rate |
| --- | ---: | ---: | ---: | --- | --- | ---: | ---: | ---: | ---: |
| vibe | 4 | 4 | 2 | k=2: 1.00 over 2 tasks | Edit 2.0, Read 8.5 | 0.0 | 0 | 0 | – |
| plan-mode | 4 | 4 | 2 | k=2: 0.00 over 2 tasks | Edit 2.0, Read 10.5 | 0.0 | 0 | 0 | – |
| openspec | 4 | 3 | 2 | k=2: 0.00 over 1 task (1 left out) | Edit 2.0, Read 15.0 | 1.0 | 0 | 0 | – |

workflow-complete depends on the arm's recipe: an arm that names a task list is judged on every task in it being checked, and any other arm on its evidence files existing.

## Per-stage

**Stages per arm (median / maximum over scored runs)**

| Arm | Stage | scored | cost USD | time s | turns |
| --- | --- | --- | --- | --- | --- |

A stage is a step of the arm. Its cost is the step's envelope cost for a `claude` step that starts a session; for a `claude` step that resumes, that cost less the envelope cost of the last `claude` step before it, because a resumed result totals the conversation; for a shell step, the cost of the transcripts written during the step. Its time is the step's wall-clock time on the driver's clock, and its turns the step's recorded turns, `n/a` for a shell step. A figure that cannot be worked out is `unobserved`, with the reason, and is left out of every median and maximum, never read as zero.

## Static deltas by tool version

Deltas recorded under different versions of one tool are never pooled.

**Static deltas (scored runs; head minus base)**

| Tool | Version | n | median delta | mean base | mean head |
| --- | ---: | ---: | ---: | ---: | ---: |
| eslint | 10.12.0 | 11 | 1.00 [0.00, 2.00] | 3.00 | 4.09 |

**Static deltas by arm**

| Tool | Version | Arm | n | median delta |
| --- | ---: | --- | ---: | ---: |
| eslint | 10.12.0 | openspec | 3 | 2.00 [0.00, 2.00] |
| eslint | 10.12.0 | plan-mode | 4 | 0.50 [0.00, 1.00] |
| eslint | 10.12.0 | vibe | 4 | 1.50 [1.00, 2.00] |

