# Spec Delta

## ADDED Requirements

### Requirement: The guide explains the result of the next run
The reading section SHALL explain the section `Spec workflows against plain prompting` as the result of the comparison: which runs stand on each side and that neither side is given the living specs, when a test is not made, the four secondary tests and that they are corrected together, and what is description. It SHALL give the plan's figures on how large a difference the design would find, and say that they are simulated.

#### Scenario: The two sides of the main question
- **WHEN** the `plainArms` of `phases/spec-backed-4.json` are `vibe` and `plan-mode`
- **THEN** the guide sets the 16 runs of the control against the 16 runs of those two arms, and says that the difference is the workflow, because nobody on either side has the specs

#### Scenario: The tests beside the primary one
- **WHEN** a reader finds that the faults found in review read `unobserved`
- **THEN** the guide says that the review is not done yet and that its test keeps its place among the four secondary tests

### Requirement: The guide says how the faults found in review get into the report
The reading section SHALL say, after the results are back on the owner's machine, how the list of a review made outside the harness gets into `results/spec-backed-4/review-faults/`: `faults.json` first, then its hash in `faults.sha256`, and `key.json` only after that. It SHALL give the form of both files and what refuses the report. It SHALL then give the command that writes the report of `spec-backed-4` again, and say that the primary test is the same in both reports.

#### Scenario: The list is frozen before the key
- **WHEN** the guide test reads that subsection
- **THEN** it finds, in this order: `faults.json`, the command that writes `faults.sha256`, `key.json`, and `node bin/report.mjs spec-backed-4`
- **AND** every command there is for the owner's machine

#### Scenario: A list that is refused
- **WHEN** a reader changes a count after the hash was written
- **THEN** the guide says that the report is refused, and that no count changes after the key was opened

#### Scenario: The report is written again
- **WHEN** a reader compares the report written after the runs with the one written after the list
- **THEN** the guide says what can differ: the row of the faults found in review, the correction of the four secondary tests and the ranks

## MODIFIED Requirements

### Requirement: The guide is written around the next run
The guide SHALL take the phases of the next run from the code to the report. They are `spec-backed-4-control`, then `spec-backed-4`. It SHALL say which arms keep griddle's living specs and which start without them. It SHALL leave out nothing that the driver refuses a phase without, and SHALL name every other shipped phase with its state.

#### Scenario: The steps are in order
- **WHEN** the guide test reads the guide's command blocks
- **THEN** it finds, in this order: the bundles published on the owner's machine; the archive of old results; the fetch and reset; `sh setup.sh spec-backed-4`; the doctor; the probes; the one command with `--dry-run` and then without it; the run, `bin/mutation.mjs` and the report of `spec-backed-4-control`; and the run, `bin/mutation.mjs`, the report and the summary of `spec-backed-4`

#### Scenario: The table says what the phase files say
- **WHEN** the guide test reads the table of the next run
- **THEN** each phase's row holds the arms, the arms that keep the living specs, the tasks, the number of runs and the ceiling of its phase file

#### Scenario: Every declared probe is there
- **WHEN** an arm of `spec-backed-4` declares a readiness probe
- **THEN** the guide runs it with `--phase spec-backed-4`, under the caps the one command gives it, which are `--max-budget-usd 10 --max-turns 200 --timeout-minutes 45` for a chain probe

#### Scenario: An account without kettle
- **WHEN** the setup for `spec-backed-4` ran on an account that has no kettle checkout
- **THEN** the guide clones it from the bundle that the setup fetched, before the first probe, and says that the probes work on a copy of kettle's baseline and that the setup brings griddle alone

#### Scenario: The costs are marked as estimates
- **WHEN** a reader looks for what the next run costs
- **THEN** the guide gives about 158 USD for the control, 332 USD for the comparison and 490 USD in all, and about 26 hours, says that they are scaled from the runs of `spec-backed`, not measured, and that measuring the planted faults takes about 7 hours more and calls no model

#### Scenario: A limit does not end the phase
- **WHEN** a reader looks for what to do when the phase stops at a limit
- **THEN** the guide says to run the same command again, gives a loop that repeats it while its exit code is 75, says to raise `ceilingUsd` after the phase ceiling, and says that a run stopped by a step cap is recorded as `capped` and is never retried

#### Scenario: Every other phase is named
- **WHEN** a phase file is added to `phases/` and is not one of the phases of the next run
- **THEN** the guide test fails until the closing section names it

#### Scenario: The group judge is not part of the next run
- **WHEN** the guide test reads the commands of the next run
- **THEN** none of them is `bin/judge.mjs`, `bin/review.mjs`, `bin/grid.mjs` or `bin/cards.mjs`, and the guide says that nothing a model weighs enters the deciding test, and that the faults found in review come after the runs from a review made outside the harness

#### Scenario: The review covers the sixteen runs of the test
- **WHEN** a reader wants a phase with a control reviewed by the harness, which the next run is not
- **THEN** the closing section gives one review command for the control and one for the phase, both with `--every-run` and the second with the control's arms, and a grid command that names the list with the reference answer of each task, and says to repeat a review that stopped until the grid's dry run waits for nothing, or only for an answer whose call was not sent, which leaves the count of that task `unobserved` and does not hold up the report

#### Scenario: The phases that were prepared and never run
- **WHEN** a reader looks for `spec-backed-2`, `spec-backed-3` or the control of either
- **THEN** the closing section says that both comparisons were removed before any run, that `spec-backed-3` took the place of `spec-backed-2` and `spec-backed-4` that of `spec-backed-3`, and that the plan of each is kept

#### Scenario: The control of the first comparison is not needed
- **WHEN** a reader looks for `spec-backed-control`
- **THEN** the closing section says that it has not run and is not needed any more, because `spec-backed-4-control` is read for the same thing, and no command of the guide runs it

### Requirement: Nothing is tuned towards an arm
The guide SHALL tell the operator to read every behaviour that a run left unmet, in the run's own code, only when both phases have all their rows, for the runs of both alike, and to decide whether the run or the test is wrong. A test that refuses a sensible answer SHALL be corrected by someone who is not told which arm or which phase gave the answer. The stored answers of both phases SHALL then be graded again, and no run made again, because the hidden tests decide nothing in this comparison. The guide SHALL say that only a fault in the runs themselves needs new runs, under new ids. The guide SHALL say that no arm leaves `spec-backed-4` because of how an arm did in the control, its planted faults included, and that no round is added to either phase later.

#### Scenario: One cause fails most behaviours
- **WHEN** a run left most behaviours of a task unmet
- **THEN** the guide says to suspect the test's own preparation first, and that the one command does not stop for it

#### Scenario: A change after the first row
- **WHEN** a reader wants to change a test, a step cap, a recipe or a task after either phase has rows
- **THEN** the guide says not to, because it would be fitted to the arms' answers

#### Scenario: Unmet behaviours are read for both sides at once
- **WHEN** the control has all its rows and `spec-backed-4` has none
- **THEN** the guide says to read the control for whether its runs did their workflow and were scored, and to leave the reading of single unmet behaviours until both phases are complete

#### Scenario: A test repaired after the control ran
- **WHEN** a hidden test is corrected after both phases have all their rows
- **THEN** the guide gives the command that grades the stored answers of each phase again, and says that the rows in the ledger stay as they are and that the results give both counts

#### Scenario: A fault in the runs themselves
- **WHEN** a run had a wrong arm, a wrong input or a wrong start, or failed in the harness in a way that the same command cannot mend
- **THEN** the guide says that this is what needs new runs, and that they get new ids

### Requirement: The control is read before the comparison
The guide SHALL run and report `spec-backed-4-control` first. It SHALL say that the one command reads it by the plan's rule before `spec-backed-4` starts, and SHALL tell an operator who runs the single commands to apply the same rule: whether the runs of `openspec` and of `interlock` did their whole workflow from a copy without the `openspec/` folder. It SHALL name `workflow-complete` and `scope` as the criteria that show it, and SHALL say that the control is compared with `spec-backed-4` by the tests the plan names, which the report of `spec-backed-4` holds.

#### Scenario: An arm cannot work without the folder
- **WHEN** an arm of the control does not pass the rule
- **THEN** the guide says to stop there, because both questions of the plan need both arms, that the plan is changed before anything else is paid for, and that the arm's recipe does not change once a phase has rows for it

#### Scenario: The control stopped at its ceiling
- **WHEN** runs of the control have no row
- **THEN** the guide says to raise `ceilingUsd` in the control's phase file and to run the same command again

#### Scenario: A run writes its own files under the folder
- **WHEN** a reader sees that a run of the control wrote files under `openspec/`
- **THEN** the guide says that `scope` counts them as the run's own files, so they do not fail it

### Requirement: The guide explains a report with unequal inputs
The reading section SHALL explain the `Inputs:` line and the `unequal inputs` label, and SHALL say that the main question does not suffer from it, because both of its sides start without the living specs. It SHALL say that the section of a phase's `focusArm` is not in the report of `spec-backed-4`, because the plan tests no pair of arms. It SHALL say how low a p-value the sign-flip tests can reach with the tasks of `spec-backed-4`. For each task of `spec-backed-4` it SHALL name the manifest in place of a number of behaviours.

#### Scenario: A lead between the groups is explained
- **WHEN** a reader finds a difference between an arm that kept the living specs and one that did not
- **THEN** the guide says that the difference is the workflow and the specs together

#### Scenario: The main comparison is told apart from the other tables
- **WHEN** the guide test reads the lines on the sections of the report
- **THEN** one names `Spec workflows against plain prompting` as the result, one names `Living specs: kept against withheld` as the second question, and the line on the quality section says that it tests no pair of arms in this run

#### Scenario: How much one task can show
- **WHEN** a reader sees `underpowered` in the report of `spec-backed-4`
- **THEN** the guide says that a sign-flip test over four tasks cannot go below p = 0.125 and decides nothing, and that the plan's five tests are of another kind, which deals the runs again inside each task

### Requirement: The guide explains the reviewed problems and the test of the specs
The reading section SHALL say on which measure the primary test of the comparison is made, what planted faults noticed is, what a run without a score means, how each outcome is read, and what a lead would not mean. It SHALL explain the section of kept against withheld as the second question: what is compared, that its test is one of the four secondary tests and gets its verdict in the section of the result, what the line of the runs that are not in the test shows, and that a tie does not prove that the specs do nothing. It SHALL explain the section of reviewed problems, and say that only a phase that the harness reviewed has it, and that it is another count than the faults found in review: what a probe of the review, an admitted probe, a deciding answer, a reviewed problem, a `read-only` problem and each class and mark are, what the two floors measure, and that a gap within them is no finding.

#### Scenario: Every class is explained
- **WHEN** the guide test collects the classes and the marks the grid can give
- **THEN** each appears in the reading section

#### Scenario: The measure of the one test is explained
- **WHEN** the `mainMeasure` of `phases/spec-backed-4.json` is `plantedFaults`
- **THEN** the guide says that the score is the share of small faults, planted in the production lines a run added, that made the run's own tests fail, and that a run whose own suite is red on its own code has no score, is never counted as 0, and is left out and named

#### Scenario: The result is read as the plan says
- **WHEN** a reader has the p-value and the difference of the primary test
- **THEN** the guide gives the four outcomes of the plan in the plan's order, each with its reading, and says that the first that fits is the reading

#### Scenario: A tie is read as the plan says
- **WHEN** the primary p-value is 0.05 or more
- **THEN** the guide says that this design could show no difference in test strength, gives how often it would show one of 10, 8, 5 and 3 points, claims no equality, and says that the tie is the result and that no further run follows

#### Scenario: What the result would not mean
- **WHEN** a reader finds that one side noticed more planted faults
- **THEN** the guide says that this is no count of mistakes, and sends the reader to the number of complete runs and the behaviours left unmet for correctness

#### Scenario: The second question
- **WHEN** a reader has the p-value of kept against withheld
- **THEN** the guide says that 16 runs with the specs stand against 16 of the same two arms without them, that the p-value is the same in both sections, and that the corrected one and the verdict stand in the section of the result

#### Scenario: Behaviours beside the second question
- **WHEN** a reader looks for the share of `established` behaviours met
- **THEN** the guide says that it stands there without a p-value, and names the tasks that declare such behaviours
