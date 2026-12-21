# Spec Delta

## MODIFIED Requirements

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

## ADDED Requirements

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
