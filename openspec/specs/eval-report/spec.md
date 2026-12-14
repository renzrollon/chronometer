# eval-report Specification

## Purpose
Turns the run ledger and grades into tables and plots that say how sure each comparison is. Every number carries its sample size, and capped, stalled and excluded runs are counted rather than hidden.

## Requirements

### Requirement: Only ok runs are scored
A run SHALL count as scored only when its status is `ok`, as defined by the run status vocabulary. Only scored runs SHALL enter any of these:
- pass@1 and pass^k;
- every median and interval;
- every sign-flip pair;
- every judge pair;
- every plot point.

`capped`, `stalled`, `harness_failure` and `contaminated` runs SHALL be counted on every row. The hidden pass fraction of each capped or stalled run SHALL be shown beside those counts, never as a trial in a mean.

#### Scenario: Every row carries N and exclusions
- **WHEN** an arm on T1 has three runs, one of them `capped`
- **THEN** the row shows N=3, scored=2 and capped=1, pass@1 is computed over the two scored runs, and the capped run's hidden pass fraction is shown in the capped column

### Requirement: Per-task table
For each task and arm, the report SHALL show:
- pass@1 (the mean of scored runs' all-or-nothing hidden results) with its 95% bootstrap interval;
- median list-price cost, wall-clock and each token class, each with a 95% bootstrap interval;
- median gate hits, repeats and out-of-scope lines;
- the pass rates of integrity, pass-to-pass, each conventions check and workflow-complete;
- median artifact bytes;
- the counts of runs that were scored, `capped`, `stalled`, `harness_failure` and `contaminated`.

#### Scenario: A pass that broke integrity is visible
- **WHEN** a scored run passes every hidden test and fails integrity
- **THEN** the run counts toward pass@1, and the same row's integrity pass rate shows the failure

### Requirement: Per-arm table
For each arm, the report SHALL show:
- pass^k: the fraction of tasks in which all k scored runs passed every hidden test, over the tasks that have k scored runs, with the number of tasks left out;
- per-run medians of tool calls by tool name and of distinct subagents;
- total permission denials and autonomy-criterion failures;
- the workflow-complete rate.

#### Scenario: pass^k skips tasks without k scored runs
- **WHEN** k is 3 and one of an arm's four tasks has only two scored runs
- **THEN** pass^k is computed over the other three tasks, and the table says one task was left out

### Requirement: Static deltas by tool version
The report SHALL show static deltas in a table keyed by tool name and version. It SHALL never pool deltas recorded under different versions of the same tool.

#### Scenario: Two eslint versions stay apart
- **WHEN** a phase's static criteria record two different `eslint` version strings
- **THEN** the complexity deltas appear in two rows, one per version

### Requirement: Per-arm comparison against vibe
For each arm other than `vibe`, the report SHALL compare paired runs against `vibe` on hidden pass fraction and on cost. A pair is the same task and repetition index, with both sides scored. Slices of one commit are not independent pairs, so the test SHALL work per task:
1. average each task's paired differences;
2. apply a two-sided sign-flip test to the per-task means, flipping each task's sign as one unit.

The report SHALL show, for each comparison, the mean difference, the raw p-value, and the Holm-adjusted p-value across every arm and metric tested in the report. A pair whose cost is `unobserved` on either side SHALL be dropped from the cost test. Every dropped pair SHALL be counted. A comparison with fewer than three tasks holding a valid pair SHALL print `not tested` with that reason. Every test SHALL print its minimum attainable p-value, 2/2^n for n tasks. A comparison whose minimum attainable p-value is at least 0.05 SHALL be labelled `underpowered`, with its effect size and interval shown as the result.

#### Scenario: Exact test for small samples
- **WHEN** an arm has valid pairs in 12 tasks
- **THEN** the p-value comes from enumerating all 2^12 sign assignments of the task means

#### Scenario: Monte Carlo above the exact limit
- **WHEN** an arm has valid pairs in 30 tasks
- **THEN** the p-value comes from 10,000 seeded random sign assignments, and the seed is printed

#### Scenario: Too few tasks
- **WHEN** an arm has valid pairs in only one task
- **THEN** the comparison prints `not tested: fewer than 3 tasks`

#### Scenario: A four-task phase is underpowered
- **WHEN** an arm has valid pairs in 4 tasks
- **THEN** the comparison prints a minimum attainable p-value of 0.125 and the label `underpowered`

#### Scenario: Multiplicity is corrected
- **WHEN** six arms are each tested on two metrics
- **THEN** each comparison shows its raw p-value and its Holm-adjusted p-value over those twelve tests

### Requirement: Reproducible resampling
Bootstrap intervals SHALL use 10,000 resamples from a seeded pseudo-random generator, with the seed printed in the report. Given the same ledger and seed, the report SHALL produce byte-identical output.

#### Scenario: Same input, same report
- **WHEN** the report runs twice on the same `runs.jsonl` and grades with the same seed
- **THEN** the two outputs are byte-identical

### Requirement: Quality-versus-cost plot
For each task, the report SHALL write a standalone SVG plotting each scored run's judged absolute score against list-price cost, one point per run, colored by arm. Above the plot it SHALL list how many runs were omitted and why.

#### Scenario: No judge data
- **WHEN** no run in a task has a judged score
- **THEN** the plot shows the hidden pass fraction on the vertical axis instead, and its title says so

### Requirement: Partial and smoke phases stay out of trends
A phase marked `partial` SHALL be reported with that label. Phase `phase-0`, and any phase whose file sets `smoke: true`, is a smoke phase: it SHALL be labelled `smoke` and shown with no headline table and no sign-flip tests. Partial and smoke phases SHALL both be excluded from any cross-phase trend.

#### Scenario: Partial label
- **WHEN** the phase hit its ceiling
- **THEN** every table header for that phase reads `partial: ceiling reached after <n> of <m> runs`

#### Scenario: Phase 0 is a smoke run
- **WHEN** the report renders `phase-0`
- **THEN** its header reads `smoke`, and it shows per-run rows with no headline table and no sign-flip test

#### Scenario: A phase file marks itself as smoke
- **WHEN** `node bin/report.mjs` renders `openspec-smoke`, whose phase file sets `smoke: true`
- **THEN** its header reads `smoke`, and it shows per-run rows with no headline table and no sign-flip test

#### Scenario: A phase without the flag is not a smoke run
- **WHEN** the report renders a phase other than `phase-0` whose file does not set `smoke: true`
- **THEN** it is reported as before, with its headline table

### Requirement: Known confounds in the header
Every report header SHALL state two known confounds:
- the kettle snapshot keeps the living `openspec/specs/`, which favours arms built on OpenSpec;
- the `interlock` arm measures Interlock's secondary `claude -p` host (`interlock-run --host claude`), not `/interlock:ship`.

#### Scenario: Confounds are printed
- **WHEN** any report is rendered
- **THEN** its header contains both statements

### Requirement: The report says what workflow-complete covers
Under the table that shows the workflow-complete rate per arm, the report SHALL say that the criterion depends on the arm's recipe: an arm that names a task list is judged on every task being checked, and any other arm on its evidence files existing. The text SHALL be the same for every phase that has the table, so that the same ledger and seed still give a byte-identical report. A smoke report has no such table and SHALL NOT hold the text.

#### Scenario: A reader sees that the column is not one measure
- **WHEN** the report renders a phase that is not a smoke phase and lists `openspec` and `plan-mode`
- **THEN** the line under the per-arm table states both rules
