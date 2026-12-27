# Spec Delta

## ADDED Requirements

### Requirement: The control is read before the comparison
The guide SHALL run and report `spec-backed-control` after the pilot is read, and SHALL tell the operator to read it before `spec-backed` starts: whether both runs of `openspec` and of `interlock` did their whole workflow from a copy without the `openspec/` folder. It SHALL name `workflow-complete` and `scope` as the criteria that show it, and SHALL say that the control is compared with the pilot by reading and not by a test.

#### Scenario: An arm cannot work without the folder
- **WHEN** a run of the control did not do its workflow
- **THEN** the guide says that this is a finding to settle before the comparison, and that the arm's recipe does not change once a phase has rows for it

#### Scenario: A run writes its own files under the folder
- **WHEN** a reader sees that a run of the control wrote files under `openspec/`
- **THEN** the guide says that `scope` counts them as the run's own files, so they do not fail it

### Requirement: The guide explains a report with unequal inputs
The reading section SHALL explain the `Inputs:` line, the `unequal inputs` label, and the section that compares the phase's `focusArm` with the arms under `focusAgainst`. It SHALL say how low a p-value the sign-flip tests and the main comparison can reach with the tasks and repetitions of `spec-backed`. It SHALL give the number of behaviours of `griddle-7-2`, and for `griddle-8` SHALL name the manifest in place of a number.

#### Scenario: A lead between the groups is explained
- **WHEN** a reader finds a difference between an arm that kept the living specs and one that did not
- **THEN** the guide says that the difference is the workflow and the specs together

#### Scenario: The main comparison is told apart from the other tables
- **WHEN** the guide test reads the line on the main comparison
- **THEN** the line names the arms that `phases/spec-backed.json` names, and says that the packs are not in it and are in every other table

#### Scenario: How little two tasks can show
- **WHEN** a reader sees `underpowered` in the report of `spec-backed`
- **THEN** the guide says that the sign-flip tests cannot go below p = 0.5 with two tasks, and that the main comparison can at best reach a corrected p of 0.03

### Requirement: The fair tasks do not wait for the next run
The guide SHALL say that `fair-tasks-pilot` and `fair-tasks` do not depend on the next run, may run before or after it, and need `main` as it does. It SHALL give the reason to run them first: the result with equal inputs stays apart from the one with unequal inputs.

#### Scenario: The fair tasks may run first
- **WHEN** a reader wants to run the fair tasks before the next run
- **THEN** the guide says that they may, and names no phase that has to finish first

## MODIFIED Requirements

### Requirement: The guide is written around the next run
The guide SHALL take the phases of the next run from the code to the report. They are `spec-backed-pilot`, then `spec-backed-control`, then `spec-backed`. It SHALL say which arms keep griddle's living specs and which start without them. It SHALL leave out nothing that the driver refuses a phase without, and SHALL name every other shipped phase with its state.

#### Scenario: The steps are in order
- **WHEN** the guide test reads the guide's command blocks
- **THEN** it finds, in this order: the bundles published on the owner's machine; the archive of old results; the fetch and reset; `sh setup.sh spec-backed`; the doctor; the probes; the run and the report of `spec-backed-pilot`; the run and the report of `spec-backed-control`; and the run, `bin/mutation.mjs`, the judge and the report of `spec-backed`

#### Scenario: The table says what the phase files say
- **WHEN** the guide test reads the table of the next run
- **THEN** each phase's row holds the arms, the arms that keep the living specs, the tasks, the number of runs and the ceiling of its phase file

#### Scenario: Every declared probe is there
- **WHEN** an arm of `spec-backed` declares a readiness probe
- **THEN** the guide runs it with `--phase spec-backed`, and a chain probe with the cap flags `--max-budget-usd 10 --max-turns 200 --timeout-minutes 45`

#### Scenario: The costs are marked as estimates
- **WHEN** a reader looks for what the phases cost
- **THEN** the guide gives about 170 USD for the pilot, 60 USD for the control, 510 USD for the comparison and 35 USD for its judge, and says that they are scaled from the griddle runs of `open-tasks-opus-5-6`, not measured, and that the packs are a guess

#### Scenario: A limit does not end the phase
- **WHEN** a reader looks for what to do when the phase stops at a limit
- **THEN** the guide says to run the same command again, gives a loop that repeats it while its exit code is 75, says to raise `ceilingUsd` after the phase ceiling, and says that a run stopped by a step cap is recorded as `capped` and is never retried

#### Scenario: Every other phase is named
- **WHEN** a phase file is added to `phases/` and is not one of the phases of the next run
- **THEN** the guide test fails until the closing section names it

### Requirement: The pilot is read before the comparison
The guide SHALL tell the operator to read every behaviour that an arm left unmet in `spec-backed-pilot`, in the run's own code, before going on, and to decide whether the run or the test is wrong. A test that refuses a sensible answer SHALL be corrected with `adopt.mjs --again <id>` before `spec-backed` has a row, by someone who is not told which arm gave the answer.

#### Scenario: The task was too easy
- **WHEN** every arm of the pilot met every behaviour of a task
- **THEN** the guide says to take the task out of `phases/spec-backed.json`, that a task leaves for no other reason, and that with one task left the main comparison can show nothing

#### Scenario: An arm could not run at all
- **WHEN** an arm could not run on griddle in the pilot, because the setup of a pack failed for example
- **THEN** the guide says to take the arm out of `phases/spec-backed.json` before its first row

#### Scenario: Nothing is tuned towards an arm
- **WHEN** a reader wants to change a test, a cap, a recipe or a task after `spec-backed` has rows
- **THEN** the guide says not to, because it would be fitted to the arms' answers

### Requirement: The guide adds the packs to the phase that has rows
The guide SHALL have a section that adds the three pack arms to `open-tasks-opus-5-6`. It SHALL say first that this is optional, because the packs run in the next run, and then that `main` no longer runs that phase and why. It SHALL have the runner check out commit `a701718` and check that the sixteen rows are there before anything is paid for. It SHALL give the probes of the packs, the run, the judge and the report.

#### Scenario: The packs join the sixteen rows
- **WHEN** the guide test reads that section
- **THEN** it finds, in this order: the count of the rows, which must be 16; the probes; the run; the judge; and the report
- **AND** the section says that the judge scores every task again and that no other condition may change

#### Scenario: The packs need an earlier commit
- **WHEN** the guide test reads that section
- **THEN** it finds, in this order: that the section is optional; that `main` no longer runs the phase; the archive of old results; the checkout of `a701718`, the last commit whose `interlock` recipe is that of the sixteen rows; the count of the rows; the report; and the return to `main`
- **AND** the table of the other phases, the changelog entry and `README.md` name that commit wherever they send a reader to the 12 runs
