# Spec Delta

## ADDED Requirements

### Requirement: The control of the first comparison runs first
Before the check of the review, the guide SHALL run and report `spec-backed-control`, the control of the first comparison, which never ran. It SHALL say what it is read for: whether `openspec` and `interlock` each do their whole workflow from a tree without the `openspec/` folder. It SHALL say that its rows count in nothing of `spec-backed-3`, and that an arm that cannot work without the folder is settled before anything else is paid for.

#### Scenario: The first paid step
- **WHEN** the guide test reads the guide's command blocks
- **THEN** the run and the report of `spec-backed-control` stand after the readiness probes and before the first command of the check, and the guide gives about 40 USD for it

#### Scenario: An arm that cannot work without the folder
- **WHEN** a run of `spec-backed-control` did not do its workflow
- **THEN** the guide says to stop there, because the plan's test needs both arms on both sides, and that the plan is changed before any row of `spec-backed-3-control`

### Requirement: The check of the review comes before the paid runs
Before `spec-backed-3-control`, the guide SHALL take the operator through the check of the review: the command that puts each private input in place, the dry run, the review of stored runs of `griddle-7-2` and of the listed answers of `griddle-10`, both grids, the cards and their scoring. It SHALL give the plan's five thresholds with the grid each is read from, and SHALL say that `reviewedProblems` is set to `measure` only when all are met, before the first row of either phase.

#### Scenario: The check is in the guide's order
- **WHEN** the guide test reads the guide's command blocks
- **THEN** the commands of the check stand before the run of `spec-backed-3-control`, the dry run comes first, and each review command carries `--ceiling-usd` and the review model the plan names, and the listed answers are reviewed and gridded under `spec-backed-3`

#### Scenario: The private inputs are put in place
- **WHEN** a reader looks for where the checklists and the listed answers come from
- **THEN** the guide copies them from the `review/` folder of the private targets repository into `.cache/review/`, and says that the stored runs of `spec-backed` must lie under `runs/`, with their rows in `results/runs.jsonl`, on the machine where the check runs

#### Scenario: A threshold that is not met
- **WHEN** a reader finds that one of the five thresholds is not met, or cannot be read because a review did not finish or a grid is incomplete
- **THEN** the guide says to repeat the review command for a review that did not finish, and the grid command until its grid is complete, and to read the threshold then; for one that is not met, or that stays unread only because a call cannot be sent, it says to leave `reviewedProblems` as `leads`, and that both phases run all the same, because the plan's one test does not need the count

#### Scenario: The grid's time is given
- **WHEN** a reader looks for how long a grid takes
- **THEN** the guide says to read the number of cells from the grid's dry run, that each cell is one start of the target's runner on a fresh copy, and that a stopped grid goes on where it stopped

### Requirement: The guide explains the reviewed problems and the test of the specs
The reading section SHALL explain the section of reviewed problems: what a probe of the review, an admitted probe, a deciding answer, a reviewed problem, a `read-only` problem and each class and mark are, what the two floors measure, and that a gap within them is no finding. It SHALL explain the section of kept against withheld: what is compared, that its first test is the plan's one test, which three measures stand beside it, and how a result that is not shown is read.

#### Scenario: Every class is explained
- **WHEN** the guide test collects the classes and the marks the grid can give
- **THEN** each appears in the reading section

#### Scenario: A tie is read as the plan says
- **WHEN** a reader finds that the test of kept against withheld shows no difference
- **THEN** the guide says to read the runs that met everything and the behaviours both sides left unmet, names the three kinds of tie the plan gives, and says that none of them proves that the specs do nothing

## MODIFIED Requirements

### Requirement: The guide is written around the next run
The guide SHALL take the phases of the next run from the code to the report. They are `spec-backed-3-control`, then `spec-backed-3`. It SHALL say which arms keep griddle's living specs and which start without them. It SHALL leave out nothing that the driver refuses a phase without, and SHALL name every other shipped phase with its state.

#### Scenario: The steps are in order
- **WHEN** the guide test reads the guide's command blocks
- **THEN** it finds, in this order: the bundles published on the owner's machine; the archive of old results; the fetch and reset; `sh setup.sh spec-backed-3`; the doctor; the probes; `sh setup.sh spec-backed-control` and its doctor, then the run and the report of `spec-backed-control`; the check of the review; the run, `bin/mutation.mjs` and the report of `spec-backed-3-control`; and the run and `bin/mutation.mjs` of `spec-backed-3`, the review of both phases, the grid and the report of `spec-backed-3`

#### Scenario: The table says what the phase files say
- **WHEN** the guide test reads the table of the next run
- **THEN** each phase's row holds the arms, the arms that keep the living specs, the tasks, the number of runs and the ceiling of its phase file

#### Scenario: Every declared probe is there
- **WHEN** an arm of `spec-backed-3` declares a readiness probe
- **THEN** the guide runs it with `--phase spec-backed-3`, and a chain probe with the cap flags `--max-budget-usd 10 --max-turns 200 --timeout-minutes 45`

#### Scenario: The costs are marked as estimates
- **WHEN** a reader looks for what the next run costs
- **THEN** the guide gives about 40 USD for the control of the first comparison, 70 USD for the check of the review, 80 USD for the control, 150 USD for the comparison and 90 USD for the review of the sixteen answers of the test, says that they are scaled from the runs and the judge calls of `spec-backed`, not measured, and that a review may cost twice its figure

#### Scenario: A limit does not end the phase
- **WHEN** a reader looks for what to do when the phase stops at a limit
- **THEN** the guide says to run the same command again, gives a loop that repeats it while its exit code is 75, says to raise `ceilingUsd` after the phase ceiling, and says that a run stopped by a step cap is recorded as `capped` and is never retried

#### Scenario: Every other phase is named
- **WHEN** a phase file is added to `phases/` and is not one of the phases of the next run
- **THEN** the guide test fails until the closing section names it

#### Scenario: The group judge is not part of the next run
- **WHEN** the guide test reads the commands of the next run
- **THEN** none of them is `bin/judge.mjs`, and the guide says that the review and the grid take its place in this comparison

#### Scenario: The review covers the sixteen runs of the test
- **WHEN** the guide test reads the review commands of the two phases
- **THEN** both carry `--every-run`, the one of `spec-backed-3` carries `--arms openspec,interlock`, the grid's command names the list that holds the reference answer of each task, and the guide says to repeat a review that stopped until the grid's dry run waits for nothing, or only for an answer whose call was not sent, which leaves the count of that task `unobserved` and does not hold up the report

#### Scenario: The phases that were prepared and never run
- **WHEN** a reader looks for `spec-backed-2` and `spec-backed-2-control`
- **THEN** the closing section says that both were removed before any run, that `spec-backed-3` and its control took their place, and that the plan of the second comparison is kept and says so

### Requirement: Nothing is tuned towards an arm
The guide SHALL tell the operator to read every behaviour that a run left unmet, in the run's own code, only when both phases have all their rows, for the runs of both alike, and to decide whether the run or the test is wrong. A test that refuses a sensible answer SHALL be corrected by someone who is not told which arm or which phase gave the answer, and both phases SHALL then start again under new ids. The guide SHALL say that no arm leaves `spec-backed-3` because of how an arm did in the control, and that no round is added to either phase later.

#### Scenario: One cause fails most behaviours
- **WHEN** a run of the control leaves most behaviours of a task unmet
- **THEN** the guide says to suspect the test's own preparation first, to settle it before `spec-backed-3` starts, and that the control then starts again under a new id

#### Scenario: A change after the first row
- **WHEN** a reader wants to change a test, a cap, a recipe, a task, a checklist or `reviewedProblems` after either phase has rows
- **THEN** the guide says not to, because it would be fitted to the arms' answers

#### Scenario: Unmet behaviours are read for both sides at once
- **WHEN** the control has all its rows and `spec-backed-3` has none
- **THEN** the guide says to read the control for whether its runs did their workflow and could be graded, and to leave the reading of single unmet behaviours until both phases are complete

#### Scenario: A test repaired after the control ran
- **WHEN** a hidden test is corrected after `spec-backed-3-control` has rows
- **THEN** the guide says that neither phase goes on under its id, and that the rows already written stay in the ledger and count in nothing

### Requirement: The control is read before the comparison
The guide SHALL run and report `spec-backed-3-control` first, and SHALL tell the operator to read it before `spec-backed-3` starts: whether every run of `openspec` and of `interlock` did its whole workflow from a copy without the `openspec/` folder. It SHALL name `workflow-complete` and `scope` as the criteria that show it, and SHALL say that the control is compared with `spec-backed-3` by the one test the plan names, which the report of `spec-backed-3` holds.

#### Scenario: An arm cannot work without the folder
- **WHEN** a run of the control did not do its workflow
- **THEN** the guide says that this is a finding to settle before the comparison, and that the arm's recipe does not change once a phase has rows for it

#### Scenario: A run writes its own files under the folder
- **WHEN** a reader sees that a run of the control wrote files under `openspec/`
- **THEN** the guide says that `scope` counts them as the run's own files, so they do not fail it

### Requirement: The guide explains a report with unequal inputs
The reading section SHALL explain the `Inputs:` line, the `unequal inputs` label, and the section that compares the phase's `focusArm` with the arms under `focusAgainst`. It SHALL say how low a p-value the sign-flip tests, the main comparison and the test of kept against withheld can reach with the tasks and repetitions of `spec-backed-3`. For `griddle-10` and `griddle-11` it SHALL name the manifests in place of a number of behaviours.

#### Scenario: A lead between the groups is explained
- **WHEN** a reader finds a difference between an arm that kept the living specs and one that did not
- **THEN** the guide says that the difference is the workflow and the specs together

#### Scenario: The main comparison is told apart from the other tables
- **WHEN** the guide test reads the line on the main comparison
- **THEN** the line names the arms that `phases/spec-backed-3.json` names, says that correctness is the primary measure, and says that this comparison is description in this run

#### Scenario: How much one task can show
- **WHEN** a reader sees `not tested` or `underpowered` in the report of `spec-backed-3`
- **THEN** the guide says that the sign-flip tests are not made with two tasks, that the main comparison is not tested against `vibe` and `plan-mode`, which run each task once, and cannot go below p = 0.056 against `openspec`, 0.11 after correction, so it shows no significant difference, and that the test of kept against withheld can reach p = 0.0015
