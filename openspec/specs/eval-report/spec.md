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
- median gate hits, repeats and out-of-scope lines, the last also split into spec edits, version bumps and other edits;
- the pass rates of integrity, pass-to-pass, each conventions check and workflow-complete;
- median artifact bytes;
- the counts of runs that were scored, `capped`, `stalled`, `harness_failure` and `contaminated`.

The split SHALL be read from the run's row, where the driver copies it from the scope criterion. A row that does not record the split SHALL leave it out of the three medians, never count it as zero.

#### Scenario: A pass that broke integrity is visible
- **WHEN** a scored run passes every hidden test and fails integrity
- **THEN** the run counts toward pass@1, and the same row's integrity pass rate shows the failure

#### Scenario: Out-of-scope lines are split by kind
- **WHEN** an arm's three scored runs on a task record 30, 0 and 12 out-of-scope lines of spec edits and none of the other two kinds
- **THEN** the row shows a median of 12 for spec edits and 0 for version bumps and for other edits

#### Scenario: A row without the split is not a zero
- **WHEN** the phase's rows were written before the split was recorded
- **THEN** the three split columns show no value, and the total column is what it was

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

The report SHALL show, for each comparison, the mean difference, the raw p-value, and the Holm-adjusted p-value across every pair of arms and metric tested in the report, the pairs without `vibe` included. A pair whose cost is `unobserved` on either side SHALL be dropped from the cost test. Every dropped pair SHALL be counted. A comparison with fewer than three tasks holding a valid pair SHALL print `not tested` with that reason. Every test SHALL print its minimum attainable p-value, 2/2^n for n tasks. A comparison whose minimum attainable p-value is at least 0.05 SHALL be labelled `underpowered`, with its effect size and interval shown as the result.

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
- **WHEN** a phase holds `vibe` and three other arms, each pair tested on two metrics
- **THEN** each comparison shows its raw p-value and its Holm-adjusted p-value over the twelve tests of the six pairs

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
Every report header SHALL state three known confounds:
- the kettle snapshot keeps the living `openspec/specs/`, which favours arms built on OpenSpec;
- the `interlock` arm measures Interlock's secondary `claude -p` host (`interlock-run --host claude`), not `/interlock:ship`;
- the griddle snapshots keep the repository's living `openspec/specs/` and its own instruction file, which was written for spec-first work and names commands of the `interlock` and `openspec` arms. A session note tells every arm that its workflow section does not apply.

#### Scenario: Confounds are printed
- **WHEN** any report is rendered
- **THEN** its header contains all three statements

### Requirement: The report says what workflow-complete covers
Under the table that shows the workflow-complete rate per arm, the report SHALL say that the criterion depends on the arm's recipe: an arm that names a task list is judged on every task being checked, and any other arm on its evidence files existing. The text SHALL be the same for every phase that has the table, so that the same ledger and seed still give a byte-identical report. A smoke report has no such table and SHALL NOT hold the text.

#### Scenario: A reader sees that the column is not one measure
- **WHEN** the report renders a phase that is not a smoke phase and lists `openspec` and `plan-mode`
- **THEN** the line under the per-arm table states both rules

### Requirement: Every pair of arms is compared
For every pair of arms in a phase that is not a smoke phase, the report SHALL run the paired test used against `vibe` on both metrics and show the same figures. All pairs and both metrics form one Holm family, and the table against `vibe` shows its rows that hold `vibe`. The report SHALL count, per pair, the run pairs dropped from the cost test for a missing cost, and with judge data show each pair's judged record per dimension.

#### Scenario: Four arms give twelve tests
- **WHEN** a phase holds `vibe`, `plan-mode`, `openspec` and `interlock`, with valid pairs in nine tasks
- **THEN** the table holds six pairs on two metrics, every adjusted p-value is over those twelve tests, and the smallest adjusted p-value a pair can reach is 0.047

#### Scenario: A pair without vibe is compared
- **WHEN** that phase is rendered
- **THEN** the table holds a row for `interlock` against `openspec` with its mean difference, interval, raw p-value, adjusted p-value and minimum attainable p-value

#### Scenario: The table against vibe shows the same numbers
- **WHEN** the row for `plan-mode` in the table against `vibe` is compared with the pair `plan-mode` and `vibe` in the table of every pair
- **THEN** the mean difference and both p-values are the same

#### Scenario: Dropped cost pairs are counted per pair of arms
- **WHEN** two scored `interlock` runs have an `unobserved` cost
- **THEN** each pair that holds `interlock` drops two run pairs from its cost test and says so, its hidden test still uses them, and a pair without `interlock` shows none dropped

#### Scenario: A phase of two arms keeps its numbers
- **WHEN** a phase holds only `vibe` and `plan-mode`
- **THEN** the family is two tests, and the table against `vibe` shows what it showed before this change

#### Scenario: The judged record covers pairs without vibe
- **WHEN** judge data holds pairwise results for `openspec` and `interlock` runs of the same task and repetition
- **THEN** the report shows wins, ties and losses for that pair of arms in each dimension, and a win is one for `interlock`, which the pair names first

#### Scenario: A smoke phase has no table of pairs
- **WHEN** the report renders `three-way-smoke`
- **THEN** it holds no table of pairs and no sign-flip test

### Requirement: A pair of arms has one order
A pair of arms SHALL be written in one order everywhere in the report: `vibe` is always second, and any other two arms stand in the report's own arm order. A difference is the first arm's value minus the second's, and wins and losses are the first arm's.

#### Scenario: A pair is written in one order
- **WHEN** the six pairs of a phase that holds `vibe`, `plan-mode`, `openspec` and `interlock` are shown
- **THEN** they read `interlock` against `vibe`, `plan-mode` and `openspec`; `plan-mode` against `vibe` and `openspec`; and `openspec` against `vibe`
- **AND** a positive cost difference in the row for `interlock` against `openspec` means that `interlock` cost more

### Requirement: Per-stage table
For each arm and stage, the report SHALL show the number of scored runs counted and the median and the maximum of the stage's cost, wall-clock time and turns. A stage is a step of the arm, named by the stage name on the step's record in the row, or `step <n>` when the record holds none. Under the table the report SHALL say how a stage's cost is worked out, in the same words for every phase.

#### Scenario: Medians and maxima per arm and stage
- **WHEN** an arm has three scored runs and one `capped` run
- **THEN** each of its stage rows counts three runs and shows the median and the maximum over those three

#### Scenario: A row without stage names
- **WHEN** a phase's rows were written before stages were named
- **THEN** its stages are shown as `step 1`, `step 2` and so on

#### Scenario: The same ledger still gives the same report
- **WHEN** the report runs twice on the same ledger and seed
- **THEN** the two outputs are byte-identical, the table of pairs, the per-stage table and its note included

### Requirement: A smoke report lists stages per run
In place of medians, a smoke report SHALL show the cost, time and turns of each stage of each run. It SHALL do so for every run that has a step record, whatever its status, with the status shown, because a run that hit a cap is the one that says the cap is too small.

#### Scenario: A smoke report lists stages per run
- **WHEN** the report renders `three-way-smoke`
- **THEN** it shows one row per run and stage with that stage's cost, time and turns, so that a cap can be sized from it

#### Scenario: A smoke report keeps a capped run
- **WHEN** one `interlock` run of `three-way-smoke` was `capped` in its `ship` step
- **THEN** the report shows that run's stages up to and including `ship`, marked `capped`

### Requirement: Stage cost
A stage's cost SHALL be the step's envelope cost for a `claude` step that starts a session. For one that resumes, it SHALL be that cost less the envelope cost of the step whose session it resumes, which is the last `claude` step before it, because a resumed result totals the conversation. For a shell step, it SHALL be the cost of the transcripts written during the step. A cost that cannot be worked out SHALL be `unobserved` with the reason, never zero.

#### Scenario: A resumed step's cost is the difference
- **WHEN** a `plan-mode` row's `plan` step records an envelope cost of 0.30 and its resumed `implement` step records 0.75
- **THEN** the stages cost 0.30 and 0.45

#### Scenario: A new session is not a difference
- **WHEN** an `openspec` row's steps record 0.40, a resumed 1.00, and 2.10 in a new session
- **THEN** `explore`, `propose` and `apply` cost 0.40, 0.60 and 2.10

#### Scenario: A shell stage takes its cost from the transcripts
- **WHEN** an `interlock` row's shell step records a transcript cost of 6.20
- **THEN** `ship` costs 6.20

#### Scenario: A missing envelope cost is not zero
- **WHEN** a row's first step records no envelope cost and its second step resumes it
- **THEN** both stages show `unobserved` cost, each with its reason

#### Scenario: A shell step between does not change what is subtracted
- **WHEN** an arm's steps are a `claude` step that records 0.50, a shell step that records 3.00, and a `claude` step that resumes the first and records 0.80
- **THEN** the stages cost 0.50, 3.00 and 0.30

#### Scenario: A resumed envelope below the one it resumes is unobserved
- **WHEN** a resumed step records an envelope cost lower than that of the step whose session it resumes
- **THEN** that stage's cost is `unobserved`, and the reason gives both figures

### Requirement: Stage time and turns
A stage's time SHALL be the step's wall-clock time. The driver SHALL record it on every step's record by its own clock, from the step's first spawn to its last exit. A stage's turns SHALL be the step's recorded turns, and `n/a` for a shell step. A figure the row does not hold SHALL be `unobserved` with the reason, never zero.

#### Scenario: A shell stage has a time and no turns
- **WHEN** an `interlock` row's shell step records a wall-clock time of 31 minutes
- **THEN** `ship` takes 31 minutes and shows `n/a` turns

#### Scenario: The driver records every step's wall clock
- **WHEN** a run of any arm ends
- **THEN** each step record of its row, a shell step's included, holds the time from the step's first spawn to its last exit

#### Scenario: A row written before the wall clock was recorded
- **WHEN** a row's step records hold no wall-clock time
- **THEN** those stages show `unobserved` time with that reason, and their costs are still worked out

### Requirement: Behaviours in the report
For each task and arm whose rows record behaviours, the report SHALL show a table with the number of scored runs, the mean number of behaviours met out of those declared, the same for each kind, and how many scored runs left each id unmet. A phase whose rows record none SHALL have no such table.

#### Scenario: Stated and implied are side by side
- **WHEN** two scored runs of an arm on T11 meet 10 and 8 of 11 behaviours, and 6 of 6 stated ones each
- **THEN** the arm's row shows 9.0 of 11 in all, 6.0 of 6 `stated` and 3.0 of 5 `implied`

#### Scenario: A behaviour that every arm misses stands out
- **WHEN** no scored run of any arm meets `B7` of a task
- **THEN** the table shows, for each arm, that all its scored runs left `B7` unmet

#### Scenario: An old phase reports as before
- **WHEN** the report of `three-way` is written before and after this change from the same ledger
- **THEN** the two files are byte-identical

### Requirement: Correctness counts behaviours where they are declared
Where this report uses a run's hidden pass fraction, it SHALL use the share of declared behaviours met for a row that records behaviours, and the share of hidden tests passed for any other row. Pass@1 stays the all-or-nothing result of the hidden tests. The report SHALL say which tasks are counted by behaviour.

#### Scenario: A behaviour with many tests weighs as much as one with few
- **WHEN** a run fails all six tests of one behaviour and meets the other nine, which have one test each
- **THEN** its hidden pass fraction is 0.9, not 9 of 15

#### Scenario: Every hidden column shows behaviours for such a row
- **WHEN** a smoke report holds a run of T11 that met 7 of 11 behaviours, and a capped run of T11
- **THEN** the `Hidden` column shows `7/11 behaviours` for the first, the capped run's hidden result is given in behaviours too, and the `## Behaviours` section follows `## Runs`

#### Scenario: The comparison says what it counted
- **WHEN** a phase holds T11, which declares behaviours, and `griddle-5`, which does not
- **THEN** the report says that T11 is counted by behaviour and `griddle-5` by test

### Requirement: A task is counted on one basis
A row that records no behaviours, of a task another row of which records them, SHALL have an `unobserved` hidden pass fraction, with the reason, rather than its share of tests passed, so that no mean of one task mixes the two bases.

#### Scenario: A row without a tally is not counted by test beside rows with one
- **WHEN** one run of T11 records 5 of 11 behaviours met and another run of T11 records no valid tally and 4 of 4 hidden tests passed
- **THEN** the second run's hidden fraction is `unobserved`, with the reason, and the arm's mean for T11 is 5 of 11

### Requirement: Open-task phases are shipped
The harness SHALL ship `open-tasks-pilot` and `open-tasks`, each with one repetition, every cap set, and the model, effort, CLI pin and permission mode of `three-way`. The pilot SHALL list `vibe` alone on the four open tasks, with `smoke: true`. The comparison SHALL list the four arms of `three-way` on the four open tasks and `griddle-5`, the task that keeps a detailed contract.

#### Scenario: The pilot is four runs
- **WHEN** `phases/open-tasks-pilot.json` is read
- **THEN** it validates with every cap positive, its matrix holds four runs, its ceiling is 120 USD, and a report of it is labelled `smoke`

#### Scenario: The comparison is twenty runs
- **WHEN** `phases/open-tasks.json` is read
- **THEN** it validates, its matrix of four arms and five tasks holds twenty runs, and its per-step caps, gate limit and ceiling equal those of `three-way`

#### Scenario: The published phases are left alone
- **WHEN** `phases/three-way.json` and `phases/three-way-smoke.json` are read after this change
- **THEN** they are as they were, and neither lists an open task

### Requirement: Packs phases are shipped
The harness SHALL ship `packs-smoke` and `packs` for the pack arms `spec-kit`, `superpowers` and `mattpocock`, on the model, effort, CLI pin and permission mode of `three-way`, each with one repetition and every cap set. `packs-smoke` SHALL list one or more pack arms and no other arm, on T1 and `griddle-1`, with `smoke: true`. `packs` SHALL list `vibe` and one or more of the pack arms that `packs-smoke` lists, on the tasks of `three-way`. As shipped, both list all three pack arms.

#### Scenario: The smoke phase is one run per arm and task
- **WHEN** `phases/packs-smoke.json` is read
- **THEN** it validates with every cap positive, its arms are pack arms, its matrix holds two runs for each arm, and a report of it is labelled `smoke`

#### Scenario: The comparison phase has its own control
- **WHEN** `phases/packs.json` is read
- **THEN** it validates with every cap positive, it lists `vibe`, every other arm it lists is in `packs-smoke`, and its matrix holds four runs for each arm, `vibe` included

#### Scenario: The caps are set
- **WHEN** the caps of both files are read
- **THEN** `packs-smoke` has a step budget of 30 USD, 400 turns, 90 minutes, a gate limit of 3 and a ceiling of 240 USD, and `packs` has 100 USD, 2000 turns, 120 minutes, a gate limit of 3 and a ceiling of 600 USD

#### Scenario: The runs get the limits that three-way gave
- **WHEN** `packs` is compared with `three-way`
- **THEN** their tasks, per-step caps, gate limit, model, effort, CLI pin and permission mode are equal

#### Scenario: One set of probe verdicts serves both phases
- **WHEN** the per-step caps and the gate limit of `packs-smoke` are compared with those of `packs`
- **THEN** none is above, so a readiness verdict recorded under `packs-smoke` is not refused by `packs` on account of its limits

#### Scenario: Taking an arm out leaves the phases valid
- **WHEN** `superpowers` is removed from both packs phase files
- **THEN** both still validate and meet every scenario of this requirement, with four runs in `packs-smoke` and twelve in `packs`

#### Scenario: The published phase is left alone
- **WHEN** `phases/three-way.json` and `phases/three-way-smoke.json` are read after this change
- **THEN** they are as they were, and no pack arm is in either

### Requirement: Three-way phases as shipped
The harness SHALL ship two phase files on the model and CLI pin of the other shipped phases, each with one repetition, effort `high` and every cap set. `three-way-smoke` SHALL list `vibe`, `plan-mode` and `openspec` on T1 and `griddle-1`, with `smoke: true`. `three-way` SHALL list `vibe`, `plan-mode`, `openspec` and `interlock` on T5, T8, `griddle-5` and `griddle-6`. The driver SHALL refuse either phase while a cap is null.

#### Scenario: The smoke phase is six runs
- **WHEN** `phases/three-way-smoke.json` is read
- **THEN** it validates with every cap positive, its matrix holds six runs, and a report of it is labelled `smoke`

#### Scenario: The comparison phase is sixteen runs
- **WHEN** `phases/three-way.json` is read
- **THEN** its matrix of four arms, four tasks and one repetition holds sixteen runs, and its caps are a step budget of 100 USD, 2000 turns, 120 minutes and a ceiling of 600 USD

#### Scenario: The comparison phase is refused until its caps are set
- **WHEN** `node bin/run.mjs three-way` runs on a copy of the phase whose four caps are null
- **THEN** the driver refuses the phase before any model call, names each null cap, and writes no ledger row

#### Scenario: The smoke caps do not undercut the probes
- **WHEN** the per-step caps of `three-way-smoke` are compared with those of `openspec-smoke`
- **THEN** they are equal, so a readiness verdict recorded under one phase is not refused by the other on account of its limits
