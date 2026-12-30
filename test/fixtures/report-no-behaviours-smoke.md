# Workflow eval report: fixture

Status: smoke. 2 runs per cell, with no headline table and no significance tests.

A smoke phase is excluded from any cross-phase trend.

Seed: 20261022 (bootstrap intervals use 10,000 resamples from a mulberry32 stream seeded with it)

Known confounds:
- The kettle snapshot keeps the living `openspec/specs/`, which favours arms built on OpenSpec.
- The `interlock` arm measures Interlock's secondary `claude -p` host (`interlock-run --host claude`), not `/interlock:ship`.
- The griddle snapshots keep the repository's living `openspec/specs/` and its own instruction file, which was written for spec-first work and names commands of the `interlock` and `openspec` arms. A session note tells every arm that its workflow section does not apply.

Only `ok` runs are scored. Capped, stalled, harness_failure and contaminated runs are counted on every row; a capped or stalled run's hidden pass fraction is shown beside the counts and is never a trial.

## Runs

**Per-run rows** (smoke)

| Run | Task | Arm | Rep | Status | Reason | Hidden | Cost (USD) | Wall (s) |
| --- | --- | --- | ---: | --- | --- | --- | ---: | ---: |
| T5-vibe-1 | T5 | vibe | 1 | ok |  | 12/12 | 0.870 | 67.3 |
| T5-vibe-2 | T5 | vibe | 2 | ok |  | 12/12 | 1.240 | 74.6 |
| T5-plan-mode-1 | T5 | plan-mode | 1 | ok |  | 10/12 | 1.610 | 81.9 |
| T5-plan-mode-2 | T5 | plan-mode | 2 | ok |  | 12/12 | 1.980 | 89.2 |
| T5-openspec-1 | T5 | openspec | 1 | ok |  | unobserved | 2.350 | 96.6 |
| T5-openspec-2 | T5 | openspec | 2 | capped | turn cap | 6/12 | 2.720 | 103.9 |
| griddle-5-vibe-1 | griddle-5 | vibe | 1 | ok |  | 40/40 | 3.090 | 111.2 |
| griddle-5-vibe-2 | griddle-5 | vibe | 2 | ok |  | 40/40 | 3.460 | 118.5 |
| griddle-5-plan-mode-1 | griddle-5 | plan-mode | 1 | ok |  | 38/40 | 3.830 | 125.8 |
| griddle-5-plan-mode-2 | griddle-5 | plan-mode | 2 | ok |  | 40/40 | 4.200 | 133.1 |
| griddle-5-openspec-1 | griddle-5 | openspec | 1 | ok |  | 40/40 | 4.570 | 140.4 |
| griddle-5-openspec-2 | griddle-5 | openspec | 2 | ok |  | 38/40 | 4.940 | 147.7 |

## Quality of the added code

These measures describe the code that a run added. They are not a verdict. A run that did less of the task adds fewer lines, so read each measure beside the hidden result. 10 and 15 are SonarSource's default limits for cyclomatic and cognitive complexity, and no study sets them. No computed measure of design exists, so design is judged. `docs/code-quality.md` says what each measure is and how to check one by hand.

**Quality measures (medians over scored runs)** (smoke)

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

A smoke phase has no quality comparison.

## Per-stage

No run has a step record.

A stage is a step of the arm. Its cost is the step's envelope cost for a `claude` step that starts a session; for a `claude` step that resumes, that cost less the envelope cost of the last `claude` step before it, because a resumed result totals the conversation; for a shell step, the cost of the transcripts written during the step. Its time is the step's wall-clock time on the driver's clock, and its turns the step's recorded turns, `n/a` for a shell step. A figure that cannot be worked out is `unobserved`, with the reason, and is left out of every median and maximum, never read as zero.

## Static deltas by tool version

Deltas recorded under different versions of one tool are never pooled.

**Static deltas (scored runs; head minus base)** (smoke)

| Tool | Version | n | median delta | mean base | mean head |
| --- | ---: | ---: | ---: | ---: | ---: |
| eslint | 10.12.0 | 11 | 1.00 [0.00, 2.00] | 3.00 | 4.09 |

**Static deltas by arm** (smoke)

| Tool | Version | Arm | n | median delta |
| --- | ---: | --- | ---: | ---: |
| eslint | 10.12.0 | openspec | 3 | 2.00 [0.00, 2.00] |
| eslint | 10.12.0 | plan-mode | 4 | 0.50 [0.00, 1.00] |
| eslint | 10.12.0 | vibe | 4 | 1.50 [1.00, 2.00] |

