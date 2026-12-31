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

`capped`, `stalled`, `harness_failure` and `contaminated` runs SHALL be counted on every row. The hidden pass fraction of each capped or stalled run SHALL be shown beside those counts, never as a trial in a mean. A phase graded by rules 2 differs in its comparisons of two arms and in its test-strength table, as "What the headline leaves out" says.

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

The split SHALL be read from the run's row, where the driver copies it from the scope criterion. A row that does not record the split SHALL leave it out of the three medians, never count it as zero. A measurement criterion (see `outcome-grading`) SHALL have no pass-rate column in any table.

#### Scenario: A pass that broke integrity is visible
- **WHEN** a scored run passes every hidden test and fails integrity
- **THEN** the run counts toward pass@1, and the same row's integrity pass rate shows the failure

#### Scenario: Out-of-scope lines are split by kind
- **WHEN** an arm's three scored runs on a task record 30, 0 and 12 out-of-scope lines of spec edits and none of the other two kinds
- **THEN** the row shows a median of 12 for spec edits and 0 for version bumps and for other edits

#### Scenario: A row without the split is not a zero
- **WHEN** the phase's rows were written before the split was recorded
- **THEN** the three split columns show no value, and the total column is what it was

#### Scenario: A measurement has no pass column
- **WHEN** every run of a phase records `artifacts`, `complexity`, `duplication` and `change-complexity` as taken
- **THEN** the per-task table holds no column `artifacts pass`, `complexity pass`, `duplication pass` or `change-complexity pass`, and the median artifact bytes are shown as before

### Requirement: Per-arm table
For each arm, the report SHALL show:
- pass^k: the fraction of tasks in which all k scored runs passed every hidden test, over the tasks that have k scored runs, with the number of tasks left out;
- per-run medians of tool calls by tool name and of distinct subagents. A row without `subagentsBasis` counted the heartbeats of slow tool calls as subagents, so its `Agent` calls stand in for the recorded figure;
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

The report SHALL show, for each comparison, the mean difference, the raw p-value, and the Holm-adjusted p-value across every pair of arms on these two metrics, the pairs without `vibe` included. The quality measures are tested in a family of their own and are in no adjustment here. A pair whose cost is `unobserved` on either side SHALL be dropped from the cost test. Every dropped pair SHALL be counted. A comparison with fewer than three tasks holding a valid pair SHALL print `not tested` with that reason. Every test SHALL print its minimum attainable p-value, 2/2^n for n tasks. A comparison whose minimum attainable p-value is at least 0.05 SHALL be labelled `underpowered`, with its effect size and interval shown as the result.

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

#### Scenario: Quality tests do not change these numbers
- **WHEN** the same phase is rendered with and without quality measures in its rows
- **THEN** every adjusted p-value for hidden pass fraction and for cost is the same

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
- **THEN** the label of every table header for that phase begins with `partial: ceiling reached after <n> of <m> runs`, and a further label follows it only where another requirement asks for one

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

When a row of the phase records living specs `withheld`, the third statement SHALL instead say that the griddle snapshots keep the repository's own instruction file, which was written for spec-first work and names commands of the `interlock` and `openspec` arms; that a session note tells every arm that its workflow section does not apply; that a second note tells an arm that started without the living specs that they are not in its copy; and that one test of the repository compares its code with a file of the living specs and is skipped when that file is absent, so that it can fail only for an arm that has the file.

#### Scenario: Confounds are printed
- **WHEN** a report is rendered for a phase in which no row records living specs `withheld`
- **THEN** its header contains all three statements

#### Scenario: The griddle statement follows the rows
- **WHEN** a report is rendered for a phase in which a row records living specs `withheld`
- **THEN** its header holds the first two statements and the replaced third, says that one test is skipped when the living specs are absent, and does not say that the griddle snapshots keep the living specs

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
The harness SHALL ship `open-tasks-pilot` and `open-tasks`, each with one repetition, every cap set, and the model, effort, CLI pin and permission mode of `three-way`. The pilot SHALL list `vibe` alone on the four open tasks, with `smoke: true`. The comparison SHALL list the four arms of `three-way` on the open tasks T11, T12 and `griddle-7`, and on `griddle-5`, the task that keeps a detailed contract. T13 is left out: in the pilot `vibe` met all ten of its behaviours, so it cannot separate the arms on correctness (owner's decision of 2026-12-21).

#### Scenario: The pilot is four runs
- **WHEN** `phases/open-tasks-pilot.json` is read
- **THEN** it validates with every cap positive, its matrix holds four runs, its ceiling is 120 USD, and a report of it is labelled `smoke`

#### Scenario: The comparison is sixteen runs
- **WHEN** `phases/open-tasks.json` is read
- **THEN** it validates, its matrix of four arms and four tasks holds sixteen runs, and it lists no T13, and its step budget, turn cap and gate limit equal those of `three-way`
- **AND** its ceiling is 100,000 USD and its wall-clock limit 1,440 minutes a step, which no run of the phase is expected to reach (owner's instruction of 2026-12-21: no ceiling and no time limit; the driver requires every cap to be a positive number)

#### Scenario: The published phases are left alone
- **WHEN** `phases/three-way.json` and `phases/three-way-smoke.json` are read after this change
- **THEN** they are as they were, and neither lists an open task

### Requirement: The open tasks run on Opus 5.6 under their own phase ids
The harness SHALL ship `open-tasks-pilot-opus-5-6` and `open-tasks-opus-5-6`, equal to `open-tasks-pilot` and `open-tasks` in every field but the id, the model (`claude-opus-5-6`) and the CLI pin (2.1.354, the first release that offers that model). `open-tasks-opus-5-6` SHALL also list the pack arms `spec-kit`, `superpowers` and `mattpocock`, after the arms of `open-tasks` (owner's request of 2026-12-22, made when those arms had rows). The two Opus 5.5 phase files SHALL stay as they were.

#### Scenario: A rerun on the new model mixes no rows
- **WHEN** the ledger holds rows of `open-tasks` on `claude-opus-5-5` and `open-tasks-opus-5-6` is started
- **THEN** no cell is skipped on their account, and no table of the new phase holds one of them

#### Scenario: Arms join a phase that has rows
- **WHEN** the ledger holds the sixteen rows of the first four arms and `open-tasks-opus-5-6` is started
- **THEN** only the twelve cells of the pack arms run, and the sixteen rows are neither run again nor rewritten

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

### Requirement: Quality measures per task and arm
For each task and arm the report SHALL show, over the scored runs, the median of: added code lines; touched functions; the largest cyclomatic and the largest cognitive complexity of a touched function; the touched functions above 10, with how many of them were above 10 at the grading base, and those above 15; erosion; and cloned added lines with their share. Added code lines SHALL be the first measure column, so no measure is read without size. A run whose measure is `unobserved` or absent SHALL be left out of that median and counted, never read as 0.

#### Scenario: Size stands first
- **WHEN** the quality table of a phase is rendered
- **THEN** its first measure column is added code lines, and erosion and the cloned share stand after it

#### Scenario: An absent erosion is not a zero
- **WHEN** one of an arm's three scored runs on a task touched no function, and the other two have erosion 0.2 and 0.4
- **THEN** the row shows a median erosion of 0.3 and says one run had none

#### Scenario: A target that is not measured
- **WHEN** every run of a task records the two criteria as `unobserved`
- **THEN** the task's rows show no value in any measure column and the reason once

### Requirement: Quality comparisons are a family of their own
In a phase that holds `vibe` and is not a smoke phase, the report SHALL run the paired test of the comparison against `vibe`, for each other arm, on three measures: added code lines, erosion, and the cloned share of added lines. They are fixed here before `open-tasks` has a row, and SHALL NOT be changed for a phase that has rows. These tests SHALL form one Holm family of their own. A row written before the measures existed holds no quality field. When a phase holds such a scored row, the report SHALL label its quality comparisons `chosen afterwards` and say that the measures were picked after the phase had rows. A run pair with the measure `unobserved` or absent on either side SHALL be dropped from that test and counted.

#### Scenario: Three arms against vibe give nine tests
- **WHEN** a phase holds `vibe`, `plan-mode`, `openspec` and `interlock`, with valid pairs in nine tasks
- **THEN** the quality table holds nine tests, every adjusted p-value is over those nine, and the smallest adjusted p-value a comparison can reach is 0.035

#### Scenario: A phase that ran before the measures were chosen
- **WHEN** the report renders `three-way`, whose rows hold no quality field, with measures from a regrade
- **THEN** its quality comparisons carry the label `chosen afterwards`

#### Scenario: A phase that ran after
- **WHEN** every scored row of a phase holds a quality field, whether its measures were taken or not
- **THEN** its quality comparisons do not carry the label

#### Scenario: A measure that never varies
- **WHEN** erosion is 0 in every scored run of a phase
- **THEN** each erosion comparison shows a mean difference of 0 and a raw p-value of 1, and still counts as one of the family's tests

#### Scenario: A five-task phase is underpowered
- **WHEN** an arm has valid pairs in 5 tasks
- **THEN** each of its quality comparisons prints a minimum attainable p-value of 0.0625 and the label `underpowered`, with its mean difference and interval as the result

#### Scenario: A smoke phase has no quality test
- **WHEN** the report renders a phase marked `smoke`
- **THEN** it holds the quality measures per task and arm, and no quality comparison

### Requirement: Pairs without vibe are described, not tested
For a pair of arms without `vibe`, the report SHALL show the mean paired difference and its interval on the three tested measures, and no p-value, so the family of tests stays small enough to reach a result.

#### Scenario: A pair without vibe is described, not tested
- **WHEN** a phase that holds `vibe`, `plan-mode`, `openspec` and `interlock` is rendered
- **THEN** the row for `interlock` against `openspec` shows a mean difference and an interval for each of the three measures, and no p-value

#### Scenario: A phase without vibe has no quality test
- **WHEN** a phase that is not a smoke phase holds no `vibe` arm
- **THEN** every pair of its arms is described on the three measures, and the report says no quality test was run because the phase has no control

### Requirement: The quality section says what it does not show
Above the quality tables the report SHALL print the same note in every phase. It SHALL say that the measures describe the code a run added and are not a verdict; that a run which did less of the task adds fewer lines, so each is read beside the hidden result; that 10 and 15 are SonarSource's default limits for cyclomatic and cognitive complexity and no study sets them; and that no computed measure of design exists, so design is judged.

#### Scenario: The note is fixed text
- **WHEN** the reports of two phases are rendered
- **THEN** both hold the same note above their quality tables, word for word

### Requirement: Quality measures of rows graded before
Every row written after this change SHALL hold a quality field with an entry for `change-complexity` and one for `change-duplication`: the values the driver copies from the criterion, or `unobserved` with the reason. A run that was not graded has both entries `unobserved`, with the reason it was not graded.

The report SHALL read each of the two criteria from the row. When the row holds no values for a criterion, because it has no quality field or the entry is `unobserved`, the report SHALL read that criterion from `grades.json` in the run's directory when that file holds values for it, and SHALL read nothing else from that file. It SHALL say how many runs' measures came from a regrade and how many runs have none, with the reasons.

#### Scenario: A new row
- **WHEN** a run is driven after this change
- **THEN** its row holds the quality measures, and the report reads them from the row

#### Scenario: A stored run that was regraded
- **WHEN** a row of `three-way` holds no quality measures, and `node bin/grade.mjs phase three-way` has written the run's `grades.json` with both criteria
- **THEN** the report shows that run's measures and counts it as read from a regrade

#### Scenario: A runner that lacked the packages
- **WHEN** a row records `change-complexity` as `unobserved` because a lint package was missing, and a later regrade wrote values for it
- **THEN** the report shows the values of the regrade and counts the run as read from a regrade

#### Scenario: A run that was never graded
- **WHEN** a run ends before its capture, so that no grader ran
- **THEN** its row holds both entries as `unobserved` with the reason it was not graded, and nothing says that it was graded before the measures existed

#### Scenario: A stored run that was not regraded
- **WHEN** a row holds no quality measures and its run directory holds no `grades.json` with the two criteria
- **THEN** the run has no value in any measure, is counted as having none, and is in no quality comparison

#### Scenario: Nothing else comes from the regrade
- **WHEN** a regrade's `grades.json` records another hidden result than the run's row
- **THEN** the report's hidden pass fraction, cost and criteria are those of the row

### Requirement: Judged tables use one schema
The report SHALL build its judged tables and its plot from judge files of one schema: schema 2 when a run of the phase has one, schema 1 otherwise. A run whose only judge file is of the other schema SHALL be counted as left out, with that reason. A dimension that the files in use do not hold SHALL show no value and be `uncalibrated`. The judged score of the plot SHALL be the mean over the dimensions the files in use hold, and the plot SHALL name them.

#### Scenario: A phase judged before this change
- **WHEN** every judge file of a phase is of schema 1
- **THEN** the five earlier dimensions show the values they showed before, `design` shows no value, and the plot's score is the mean of the five

#### Scenario: Two schemas in one phase
- **WHEN** three runs of a phase have schema 2 files and one run has only a schema 1 file
- **THEN** the judged tables hold the three runs, and the fourth is counted as left out because its judgment is of the earlier schema

### Requirement: The judged tables say how many calls they rest on
Above the judged tables, the report SHALL say how many group calls gave every score, out of how many. For each task with a call that did not, it SHALL name the order and what was missing, and say that the task's scores come from one order alone, or that it has none. The check on the two orders SHALL give its count per task when the phase has more than one.

#### Scenario: One of four calls gave no scores
- **WHEN** the forward call of `griddle-7-2` holds verdicts and no scores, and the other three calls of the phase are complete
- **THEN** the report says 3 of 4, names `griddle-7-2` and its forward order, and the check on the two orders reads `griddle-7-2: none`

### Requirement: Abandoned runs are named
When the phase has abandoned runs (`run-driver`, "Abandoned runs"), the head of the report SHALL give their number, and for each its run directory, its spend, `at least` when the figure is a lower bound, and the reason. No table SHALL hold them.

#### Scenario: A run was cut in its third step
- **WHEN** the only trace of a run is a directory whose two ended steps cost $3.50 together
- **THEN** the head of the report names it with "at least $3.50", and the arm's run count and cost are as without it

### Requirement: Judge reliability figures
With judge data, the report SHALL show four checks on the judge that need no human label:
- how often its two orders gave the same winner;
- of its reasons that cite a line, the share that are `anchored`, with the count of reasons that cite none beside it;
- for how many runs that passed every hidden test it listed an unmet requirement in at least one answered order, and how many of those claims are `unquoted`;
- the rank correlation, within tasks, of a run's mean judged score with its added code lines.

For the correlation, runs SHALL be ranked on each of the two within their own task, equal values sharing their mean rank, each task's mean rank SHALL be subtracted, and one correlation SHALL be taken over the runs of all tasks. So a large task does not stand in for a long answer. A task with one judged run adds nothing to it.

Each SHALL show the count it rests on, with each reason and each claim counted once however many judge files hold it, and none is a result about an arm.

#### Scenario: The judge flags a run that passed
- **WHEN** ten judged runs passed every hidden test, and the judge listed an unmet requirement for three of them, one of the three in one order only, with 5 claims in all of which 2 are `unquoted`
- **THEN** the report shows 3 of 10 runs and 2 of 5 claims, under a label that says hidden tests found these runs complete

#### Scenario: A claim that stands in four files counts once
- **WHEN** a group of four runs has 5 unmet claims in all, and the judge file of each of the four runs holds the answers for the whole group
- **THEN** the report counts 5 claims

#### Scenario: Orders that disagree are counted
- **WHEN** a phase has 24 judged pairs on six dimensions and the two orders named different winners in 36 of the 144
- **THEN** the report shows order agreement of 0.75 from 144

#### Scenario: Schema 1 files have no reasons
- **WHEN** the judge files in use are of schema 1
- **THEN** the report shows order agreement and the size correlation, and says that reasons and unmet lists are not recorded in these files

#### Scenario: Task size is not length bias
- **WHEN** a small task has runs of 10, 20, 30 and 40 added code lines with scores 8, 9, 9 and 8, and a large task has runs of 110, 120, 130 and 140 with scores 4, 5, 5 and 4
- **THEN** the correlation is 0, although the larger task has the lower scores

#### Scenario: Values that do not vary
- **WHEN** the judged runs of each task all have the same mean score
- **THEN** the correlation prints `not computed` with the reason that the scores do not vary within a task

#### Scenario: Too few runs for a correlation
- **WHEN** fewer than four judged runs have both values and stand in a task with another such run
- **THEN** the correlation prints `not computed` with that reason

### Requirement: What the headline leaves out
For a phase graded by rules 2 (`outcome-grading`, "Grader rules by version") the report SHALL add:
- the runs that pass every hidden test, per arm, among the scored runs and again with the capped and stalled ones counted by the result they left;
- per task and arm, the planted faults that the arm's own tests noticed and how often its suite was red on its own code;
- per arm, the share of its cost that each model took over all of its runs, when an arm used more than one.

In such a phase a stalled or capped run SHALL be paired with the result it left behind in every comparison of two arms, and the share of planted faults noticed SHALL be the fourth measure of the quality family. The report of a phase graded by rules 1 SHALL stay as it was, but for the planted faults of a run that has a `mutation.json`.

The table of planted faults SHALL count the runs that a comparison of two arms may pair: `ok` runs and, under rules 2, `capped` and `stalled` runs too. A `harness_failure` or `contaminated` run SHALL never count in it. The text above the table SHALL say which runs it counts. When the scores it counts were taken with different limits on the faults planted per run, that text SHALL say so and name the limits.

For a phase graded by rules 2 the header SHALL say that pass rates and per-arm figures score `ok` runs only, and that a comparison of two arms also pairs a capped or stalled run with the result it left behind, by a rule fixed before the first row. It SHALL say that the judge scores `ok` runs only. The pairing SHALL be said again above the first comparison table and above the sign-flip table, and no text of such a report SHALL say that a capped or stalled run is never a trial.

#### Scenario: An arm that stops after its work is done
- **WHEN** an arm stalls on a task of a rules-2 phase and its tree passes every hidden test
- **THEN** its pair on that task is compared, not dropped, and the table of unfinished runs shows both counts

#### Scenario: A run that leaked adds nothing to test strength
- **WHEN** an arm has one `ok` run and one `contaminated` run on a task, and both have a `mutation.json`
- **THEN** the arm's cell counts one run and the planted faults of the `ok` run alone

#### Scenario: A stalled run in the test-strength table
- **WHEN** an arm has one `ok` run and one `stalled` run on a task, and both have a `mutation.json`
- **THEN** its cell counts two runs under rules 2 and one run under rules 1

#### Scenario: Scores taken with two limits
- **WHEN** one counted run was measured with at most 40 faults and another with at most 10
- **THEN** the text above the table names 10 and 40 and says not to compare scores taken with different limits

#### Scenario: The header of a rules-2 phase
- **WHEN** a phase graded by rules 2 names a `focusArm` and one of its runs stalled
- **THEN** the header says that comparisons pair the stalled run, and the same is said above the focus table and above the sign-flip table

#### Scenario: An older phase
- **WHEN** the report of a phase without `graderRules` is rendered again from the same rows
- **THEN** it is byte-identical to the one rendered before

### Requirement: The arm a phase asks about
A phase MAY name one of its arms as `focusArm`. The report SHALL then compare that arm with every other arm on the hidden result and on the planted faults noticed, as one Holm family that holds nothing else, before any other comparison. The test SHALL deal the arm labels of the runs again inside each task (10,000 seeded deals, two-sided, the statistic being the mean over tasks of the difference of means), and the report SHALL say that its p speaks for these tasks only. A comparison in which no task has two runs on each side SHALL show its difference and no p.

#### Scenario: A family fixed before the first run
- **WHEN** `fair-tasks` names `interlock` as its `focusArm` and has four arms
- **THEN** the report's first comparison table holds six rows, and Holm's correction runs over those six

#### Scenario: One repetition
- **WHEN** every cell of the phase has one run
- **THEN** the table shows the differences and says why there is no p

### Requirement: Unequal inputs are named
When rows of a phase record living specs `kept` for some arms and `withheld` for others, the report header SHALL name the tasks, both groups of arms and the directories in one statement. It SHALL say that a difference between the groups is the workflow and the specs together, and that two arms of the same group had the same inputs. The statement SHALL come from the rows, not from the phase file.

#### Scenario: Two groups
- **WHEN** a report is rendered for a phase whose rows on `griddle-7-2` record `kept` for `openspec` and `interlock` and `withheld` for `vibe` and `plan-mode`
- **THEN** its header names `griddle-7-2`, the two arms that started with `openspec` and the two that started without it, and says that a difference between the groups is the workflow and the specs together

#### Scenario: A phase that mixes targets
- **WHEN** a phase has rows on a kettle task, which record null, and on a griddle task, which record both states
- **THEN** the statement names the griddle task alone

#### Scenario: The phase file is not asked
- **WHEN** the same rows are rendered with a phase file that holds no `livingSpecsFor`
- **THEN** the statement and the label of the captions are the same

### Requirement: Unequal inputs label every caption
In a phase whose rows record both states, every table caption SHALL hold the label `unequal inputs`, after a `smoke` or `partial` label and before a label that the table adds itself, such as `chosen afterwards`. The label SHALL be on captions only: the `Status:` line and the sentence that a partial phase is left out of trends SHALL read as they would without it.

#### Scenario: A complete phase
- **WHEN** a report is rendered for a complete phase whose rows record both states
- **THEN** every table caption holds `unequal inputs`
- **AND** the `Status:` line reads `Status: complete`, and the header does not say that a partial phase is excluded from any cross-phase trend

#### Scenario: Beside a partial label
- **WHEN** such a phase hit its ceiling after 6 of 8 runs
- **THEN** every table caption holds `partial: ceiling reached after 6 of 8 runs; unequal inputs`, and the `Status:` line reads as it does for any partial phase

#### Scenario: Beside a label of the table's own
- **WHEN** a scored row of such a phase was written before the quality measures existed, so that its quality comparisons are `chosen afterwards`
- **THEN** the captions of those comparisons end with `(unequal inputs; chosen afterwards)` in a complete phase, and with `; unequal inputs; chosen afterwards)` after the partial label in a partial one
- **AND** every other caption ends with `unequal inputs)`

### Requirement: Rows of one group change no caption
When every row of a phase that records a state records `withheld`, the report header SHALL say that no arm that has a row started with the living specs on those tasks, SHALL NOT call the inputs equal, and no caption SHALL gain a label. When every such row records `kept`, or no row records a state, the report SHALL print nothing about living specs beyond its known confounds, and SHALL be byte-identical to the report before this change.

#### Scenario: Withheld from every arm
- **WHEN** a report is rendered for a phase whose rows all record `withheld`
- **THEN** its header says that no arm that has a row started with the living specs and names the tasks and the directories, and no table caption holds `unequal inputs`

#### Scenario: A phase from before the field
- **WHEN** a report is rendered from rows that hold no `livingSpecs`, with the same seed as before this change
- **THEN** the output is byte-identical to the report before this change

#### Scenario: Kept by every arm
- **WHEN** a report is rendered for a phase whose rows all record `kept`
- **THEN** its header holds no statement about unequal inputs, and its three known confounds read as before

### Requirement: The arms a phase's main comparison is made against
A phase that names a `focusArm` MAY also name, under `focusAgainst`, the arms that comparison is made against. The family SHALL then hold those arms in place of every other arm. The section's heading SHALL name them, and its text SHALL name the arms of the phase that the family leaves out. Those arms stay in every other table of the report.

#### Scenario: A family that leaves some arms out
- **WHEN** a phase has the four arms and the three packs, names `interlock` as its `focusArm` and names `vibe`, `plan-mode` and `openspec` under `focusAgainst`
- **THEN** the report's first comparison table holds six rows, Holm's correction runs over those six, the heading names the three arms, and the text says that `spec-kit`, `superpowers` and `mattpocock` are not in this family

#### Scenario: The arms left out are still compared elsewhere
- **WHEN** the same phase is reported
- **THEN** the sign-flip comparisons and the per-arm tables hold all seven arms

### Requirement: A phase's list of compared arms is checked
Phase validation SHALL refuse a `focusAgainst` that comes without `focusArm`, is not a list, is empty, repeats a name, names the `focusArm`, or names an arm that is not in the phase. The report of a phase without the key SHALL be byte-identical to what it was.

#### Scenario: A list that names the arm itself
- **WHEN** a phase names `interlock` as `focusArm` and lists `interlock` under `focusAgainst`
- **THEN** phase validation refuses the phase and names `focusAgainst`

#### Scenario: A list without the arm it belongs to
- **WHEN** a phase sets `focusAgainst` and no `focusArm`
- **THEN** phase validation refuses the phase and names `focusAgainst`

#### Scenario: A phase without the key
- **WHEN** `fair-tasks`, which names a `focusArm` and no `focusAgainst`, is reported
- **THEN** its family holds every other arm and the report is as before
