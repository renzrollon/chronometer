# Spec Delta

## ADDED Requirements

### Requirement: The guide gives the one command first
The running section SHALL give `node bin/compare.mjs spec-backed-4` before the single commands it stands for, with its `--dry-run`. It SHALL say that the command asks once for a `yes`, what it does in which order, that it can be run again after any stop, and what each of its exit codes means and asks of the operator. It SHALL state the rule by which the command reads the control. The single commands SHALL follow, as what the command runs.

#### Scenario: The one command comes first
- **WHEN** the guide test reads the guide's command blocks
- **THEN** the one command stands after the setup, the doctor and the probes, and before every single command that `bin/compare.mjs` starts on a ready runner, each of which the guide gives in the same order
- **AND** no other command before it but a probe spends money

#### Scenario: Every exit code has an answer
- **WHEN** the guide test collects the exit codes of `bin/compare.mjs`
- **THEN** the guide's table holds each of them once and no other: 0 for done, 1 for a failed step, a runner that is not ready or missing runs, 2 for a refusal or no `yes`, 3 for a control that stopped it and 75 for a usage limit, each with what to do

#### Scenario: The rule is the command's
- **WHEN** the number of runs that may fail to pass changes in the code
- **THEN** the guide test fails until the guide's rule gives the same number

### Requirement: The guide keeps the review for a phase that wants one
The closing section SHALL hold the check of the review and the review of a phase's answers, and SHALL say first that they are no part of the next run. It SHALL give the command that puts each private input in place, the dry run, the paid reviews, both grids, the cards and their scoring, the five thresholds that the third plan fixed with the grid each is read from, and the review, the grid and the report of a phase and its control. No command of `bin/review.mjs`, `bin/grid.mjs` or `bin/cards.mjs` SHALL stand outside that section.

#### Scenario: The review is a section of its own
- **WHEN** the guide test reads the guide's command blocks
- **THEN** every command of the review stands in that section, the dry run before the paid reviews, and each review command carries `--ceiling-usd` and the review model that the third plan names

#### Scenario: The private inputs are put in place
- **WHEN** a reader looks for where the checklists and the listed answers come from
- **THEN** the guide copies them from the `review/` folder of the private targets repository into `.cache/review/`, says that nothing can be reviewed while the owner has not published that folder, and says that the stored runs of `spec-backed` must lie under `runs/`, with their rows in `results/runs.jsonl`, on the machine where the check runs

#### Scenario: A threshold that is not met
- **WHEN** a reader finds that one of the five thresholds is not met, or cannot be read because a review did not finish or a grid is incomplete
- **THEN** the guide says to repeat the review command for a review that did not finish, and the grid command until its grid is complete, and to read the threshold then; for one that is not met, or that stays unread only because a call cannot be sent, it says to leave `reviewedProblems` as `leads`

#### Scenario: The grid's time is given
- **WHEN** a reader looks for how long a grid takes
- **THEN** the guide says to read the number of cells from the grid's dry run, that each cell is one start of the target's runner on a fresh copy, and that a stopped grid goes on where it stopped

## MODIFIED Requirements

### Requirement: Getting the code
The guide SHALL show how to clone chronometer from GitHub, how the owner publishes each target as a git bundle made with every branch and tag into the private targets repository `renzrollon/chronometer-targets`, and how the owner makes the read-only token of that repository that the runner gives the setup script, so that the runner never copies a file, never stores a credential and never holds a URL for a target's own host. It SHALL name the kettle refs a checkout must hold. It SHALL use no command that drops branches or history (`--single-branch`, `--depth`), and SHALL NOT copy a working tree. It SHALL NOT name griddle's real repository, its organisation or its people.

#### Scenario: The kettle refs are named
- **WHEN** the guide test reads the getting-the-code section
- **THEN** it finds `demo-baseline`, the pinned baseline commit and the task source commit

#### Scenario: No shallow or single-branch clone
- **WHEN** the guide test scans every command block in the guide
- **THEN** none contains `--single-branch` or `--depth`

#### Scenario: The targets arrive as bundles
- **WHEN** the guide test reads the getting-the-code section
- **THEN** for kettle and for griddle it finds a `git bundle create` with `--all` into the targets repository on the owner's machine, followed by a commit and a push, and no runner command that handles a bundle
- **AND** no command gives the runner a URL of a git host for griddle

#### Scenario: The owner's checkout lacks a published tag
- **WHEN** the published griddle bundle holds tags that the owner's own checkout does not, because a task was adopted in a temporary clone
- **THEN** the owner's commands bring the targets repository up to date and fetch the tags of that bundle into the checkout before they make a new bundle

#### Scenario: An existing runner is updated safely
- **WHEN** a reader has a runner that has already run a phase
- **THEN** the guide archives `runs`, `results` and `probes` before a `git fetch` and a `git reset --hard`, and says not to pull because the clone may predate a rewritten history

#### Scenario: The checkout is confirmed without a model call
- **WHEN** a reader looks for how to know the griddle checkout is complete
- **THEN** the guide names the doctor's `target.griddle` row, which checks every commit a griddle task starts from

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
- **THEN** the guide gives about 80 USD for the control, 150 USD for the comparison and 230 USD in all, says that they are scaled from the runs of `spec-backed`, not measured, and that measuring the planted faults calls no model

#### Scenario: A limit does not end the phase
- **WHEN** a reader looks for what to do when the phase stops at a limit
- **THEN** the guide says to run the same command again, gives a loop that repeats it while its exit code is 75, says to raise `ceilingUsd` after the phase ceiling, and says that a run stopped by a step cap is recorded as `capped` and is never retried

#### Scenario: Every other phase is named
- **WHEN** a phase file is added to `phases/` and is not one of the phases of the next run
- **THEN** the guide test fails until the closing section names it

#### Scenario: The group judge is not part of the next run
- **WHEN** the guide test reads the commands of the next run
- **THEN** none of them is `bin/judge.mjs`, `bin/review.mjs`, `bin/grid.mjs` or `bin/cards.mjs`, and the guide says that nothing a model weighs enters this comparison

#### Scenario: The review covers the sixteen runs of the test
- **WHEN** a reader wants a phase of this shape reviewed, which the next run is not
- **THEN** the closing section gives one review command for the control and one for the phase, both with `--every-run` and the second with the control's arms, and a grid command that names the list with the reference answer of each task, and says to repeat a review that stopped until the grid's dry run waits for nothing, or only for an answer whose call was not sent, which leaves the count of that task `unobserved` and does not hold up the report

#### Scenario: The phases that were prepared and never run
- **WHEN** a reader looks for `spec-backed-2`, `spec-backed-3` or the control of either
- **THEN** the closing section says that both comparisons were removed before any run, that `spec-backed-3` took the place of `spec-backed-2` and `spec-backed-4` that of `spec-backed-3`, and that the plan of each is kept

#### Scenario: The control of the first comparison is not needed
- **WHEN** a reader looks for `spec-backed-control`
- **THEN** the closing section says that it has not run and is not needed any more, because `spec-backed-4-control` is read for the same thing, and no command of the guide runs it

### Requirement: Nothing is tuned towards an arm
The guide SHALL tell the operator to read every behaviour that a run left unmet, in the run's own code, only when both phases have all their rows, for the runs of both alike, and to decide whether the run or the test is wrong. A test that refuses a sensible answer SHALL be corrected by someone who is not told which arm or which phase gave the answer, and both phases SHALL then start again under new ids. The guide SHALL say that no arm leaves `spec-backed-4` because of how an arm did in the control, its planted faults included, and that no round is added to either phase later.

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
- **WHEN** a hidden test is corrected after `spec-backed-4-control` has rows
- **THEN** the guide says that neither phase goes on under its id, and that the rows already written stay in the ledger and count in nothing

### Requirement: The control is read before the comparison
The guide SHALL run and report `spec-backed-4-control` first. It SHALL say that the one command reads it by the plan's rule before `spec-backed-4` starts, and SHALL tell an operator who runs the single commands to apply the same rule: whether the runs of `openspec` and of `interlock` did their whole workflow from a copy without the `openspec/` folder. It SHALL name `workflow-complete` and `scope` as the criteria that show it, and SHALL say that the control is compared with `spec-backed-4` by the one test the plan names, which the report of `spec-backed-4` holds.

#### Scenario: An arm cannot work without the folder
- **WHEN** an arm of the control does not pass the rule
- **THEN** the guide says to stop there, because the plan's test needs both arms on both sides, that the plan is changed before anything else is paid for, and that the arm's recipe does not change once a phase has rows for it

#### Scenario: The control stopped at its ceiling
- **WHEN** runs of the control have no row
- **THEN** the guide says to raise `ceilingUsd` in the control's phase file and to run the same command again

#### Scenario: A run writes its own files under the folder
- **WHEN** a reader sees that a run of the control wrote files under `openspec/`
- **THEN** the guide says that `scope` counts them as the run's own files, so they do not fail it

### Requirement: The guide explains a report with unequal inputs
The reading section SHALL explain the `Inputs:` line, the `unequal inputs` label, and the section that compares the phase's `focusArm` with the arms under `focusAgainst`. It SHALL say how low a p-value the sign-flip tests, the main comparison and the test of kept against withheld can reach with the tasks and repetitions of `spec-backed-4`. For `griddle-10` and `griddle-11` it SHALL name the manifests in place of a number of behaviours.

#### Scenario: A lead between the groups is explained
- **WHEN** a reader finds a difference between an arm that kept the living specs and one that did not
- **THEN** the guide says that the difference is the workflow and the specs together

#### Scenario: The main comparison is told apart from the other tables
- **WHEN** the guide test reads the line on the main comparison
- **THEN** the line names the arms that `phases/spec-backed-4.json` names, says that this comparison is description in this run, and says that the plan's one test is in the section below it

#### Scenario: How much one task can show
- **WHEN** a reader sees `not tested` or `underpowered` in the report of `spec-backed-4`
- **THEN** the guide says that the sign-flip tests are not made with two tasks, that the main comparison is not tested against `vibe` and `plan-mode`, which run each task once, and cannot go below p = 0.056 against `openspec`, 0.11 after correction, so it shows no significant difference, and that the test of kept against withheld can reach p = 0.0015

### Requirement: The guide explains the reviewed problems and the test of the specs
The reading section SHALL explain the section of kept against withheld as the result of the comparison: what is compared, that its first test is the plan's one test and is made on the main measure of the phase file, what planted faults noticed is, what a run without a score means, which two measures stand beside it, how each outcome is read, and what the result would not mean. It SHALL explain the section of reviewed problems, and say that only a phase that was reviewed has it: what a probe of the review, an admitted probe, a deciding answer, a reviewed problem, a `read-only` problem and each class and mark are, what the two floors measure, and that a gap within them is no finding.

#### Scenario: Every class is explained
- **WHEN** the guide test collects the classes and the marks the grid can give
- **THEN** each appears in the reading section

#### Scenario: The measure of the one test is explained
- **WHEN** the `mainMeasure` of `phases/spec-backed-4.json` is `plantedFaults`
- **THEN** the guide says that the score is the share of small faults, planted in the production lines a run added, that made the run's own tests fail, and that a run whose own suite is red on its own code has no score, enters nothing, is never counted as 0 and is named beside the table

#### Scenario: The result is read as the plan says
- **WHEN** a reader has the p-value and the difference of the test
- **THEN** the guide gives the four outcomes of the plan in the plan's order, each with its reading, and says that the first that fits is the reading

#### Scenario: A tie is read as the plan says
- **WHEN** a reader finds that the test of kept against withheld shows no difference
- **THEN** the guide tells a difference smaller than 0.10, which is within what two runs of one arm differed by, from a larger one, which is quoted and is no proof of equality, and says that a tie does not prove that the specs do nothing

#### Scenario: What the result would not mean
- **WHEN** a reader finds that one side noticed more planted faults
- **THEN** the guide says that this is no count of mistakes, sends the reader to the runs that met every behaviour and the behaviours left unmet for correctness

## REMOVED Requirements

### Requirement: The control of the first comparison runs first
**Reason**: `spec-backed-control` is no part of the next run. The control of the fourth comparison runs first and is read for the same thing: whether `openspec` and `interlock` can do their work without the `openspec/` folder.
**Migration**: "The control is read before the comparison" holds the reading and what follows when an arm cannot work. The phase file stays, and the closing section names it with its state.

### Requirement: The check of the review comes before the paid runs
**Reason**: The fourth comparison runs no review, so nothing has to be checked before its paid runs.
**Migration**: "The guide keeps the review for a phase that wants one" holds the walk-through, its thresholds and its scenarios, for a phase that asks for a review.
