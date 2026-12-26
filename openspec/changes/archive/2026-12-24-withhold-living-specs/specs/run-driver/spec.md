# Spec Delta

## ADDED Requirements

### Requirement: Living specs for named arms
A phase MAY set `livingSpecsFor`, a list of its own arms, which MAY be empty. In a run whose task has living-spec directories in its snapshot (`eval-targets`, "Living-spec directories"), an arm on the list SHALL start with them, and every other arm of the phase SHALL start without them (`run-isolation`, "Fresh repository per run"). A phase without the key SHALL give every arm the whole snapshot, as before.

#### Scenario: Two groups in one phase
- **WHEN** a phase lists `openspec` and `interlock` under `livingSpecsFor` and runs `vibe`, `plan-mode`, `openspec` and `interlock` on a griddle task
- **THEN** the work directories of `openspec` and `interlock` hold `openspec/` before their first step, and those of `vibe` and `plan-mode` do not

#### Scenario: An empty list withholds from every arm
- **WHEN** a phase sets `livingSpecsFor` to an empty list and runs a griddle task
- **THEN** no arm's work directory holds `openspec/` before its first step

#### Scenario: A list of every arm withholds from none
- **WHEN** a phase lists every one of its arms under `livingSpecsFor`, names version 2 of the graders' rules and runs a griddle task
- **THEN** it is not refused for the key, every arm starts with `openspec/`, and every row records the state `kept`

#### Scenario: A phase without the key
- **WHEN** a phase file holds no `livingSpecsFor` and runs a griddle task
- **THEN** every arm's work directory holds `openspec/`, and its `baseline` commit has the SHA it had before this change

#### Scenario: A task whose target declares none
- **WHEN** a phase that lists `openspec` under `livingSpecsFor` also runs a kettle task
- **THEN** every arm starts the kettle task from the whole snapshot

#### Scenario: Probes and the oracle run start from the whole snapshot
- **WHEN** a chain probe or the oracle check runs for a phase that sets `livingSpecsFor`
- **THEN** its work directory holds every directory of the snapshot

### Requirement: A phase that cannot withhold as written is refused
The driver SHALL refuse a phase, before any run and with no ledger row, when `livingSpecsFor` is not a list of arm names, names an arm the phase does not run, or repeats a name; when the phase sets the key without version 2 of the graders' rules; when a path that a target declares as a living-spec directory is a file or a symbolic link in a task's snapshot; and when no task of the phase has a living-spec directory in its snapshot. Each message SHALL name the key and say what is wrong.

#### Scenario: An arm outside the phase
- **WHEN** a phase runs `vibe` and `openspec` and lists `interlock` under `livingSpecsFor`
- **THEN** the phase is refused, and the message names `livingSpecsFor` and `interlock`

#### Scenario: The first version of the grader rules
- **WHEN** a phase sets `livingSpecsFor` and names no `graderRules`, or names 1
- **THEN** the phase is refused, and the message says that the key needs version 2

#### Scenario: Nothing to withhold
- **WHEN** a phase sets `livingSpecsFor` and every task of it belongs to a target that declares no living-spec directory
- **THEN** the phase is refused before any run, and the message names `livingSpecsFor` and says that no task of the phase has a living-spec directory

#### Scenario: A declared path that is no directory
- **WHEN** a phase sets `livingSpecsFor`, and a path its target declares as a living-spec directory is a symbolic link or a file in the task's snapshot
- **THEN** the phase is refused before any run, and the message names the path

#### Scenario: An empty list is accepted
- **WHEN** a phase sets `livingSpecsFor` to an empty list, names version 2 of the graders' rules and runs a griddle task
- **THEN** the phase is not refused for the key

### Requirement: Rows record the living specs
Every row, and every `meta.json` the driver writes for a run, SHALL record `livingSpecs`. In a run under `livingSpecsFor` whose task has living-spec directories in its snapshot, it SHALL hold the state, `kept` or `withheld`, and those directories in the order the target declares them. In every other run it SHALL be null. The row of a run that ends at any point of its setup SHALL record the same value as a run that finishes.

#### Scenario: A withheld run
- **WHEN** `vibe` runs a griddle task in a phase that lists only `openspec` under `livingSpecsFor`
- **THEN** its row and its `meta.json` record the state `withheld` and the directory `openspec`

#### Scenario: A kept run
- **WHEN** `openspec` runs the same task in the same phase
- **THEN** its row and its `meta.json` record the state `kept` and the directory `openspec`

#### Scenario: A phase without the key records null
- **WHEN** any arm runs any task in a phase that holds no `livingSpecsFor`
- **THEN** its row and its `meta.json` record `livingSpecs` as null

#### Scenario: A directory the snapshot lacks
- **WHEN** a target declares two living-spec directories and a task's snapshot holds only the first
- **THEN** the rows of that task list the first directory alone

#### Scenario: A run that ends in its setup
- **WHEN** the setup of a withheld run exits non-zero
- **THEN** its row still records the state `withheld` and the directories

#### Scenario: A run that ends before its baseline commit
- **WHEN** the work directory of a withheld run cannot be built, so that its row has no `baseline`
- **THEN** its row still records the state `withheld` and the directories
- **AND** the same phase, started again unchanged, is not refused for the key

### Requirement: Living specs are frozen once a phase has rows
The driver SHALL refuse a phase, before any run, when an earlier row of that phase for the same arm and task records a `livingSpecs` that differs from the one a new run of that arm and task would get. A row written before this field existed SHALL count as null. The message SHALL name the arm, the task and both values, and SHALL say to start a new phase id.

#### Scenario: The list changes after the first row
- **WHEN** a phase has a row for `vibe` on a griddle task that records `withheld`, and `vibe` is then added to `livingSpecsFor`
- **THEN** the phase is refused before any run, and the message names `vibe`, the task, `withheld` and `kept`

#### Scenario: A target's directories change after the first row
- **WHEN** a phase has rows that record the directory `openspec`, and the target then declares a second directory that the snapshot holds
- **THEN** the phase is refused before any run

#### Scenario: An unchanged phase resumes
- **WHEN** a phase with rows is started again with the same `livingSpecsFor` and the same target declarations
- **THEN** it is not refused for the key, and it continues with the first cell that has no row

## MODIFIED Requirements

### Requirement: End-of-run capture
When a run's steps finish, the driver SHALL do the following, in order:
1. if the tree is dirty, commit it as `eval: end of run` and record that the arm did not commit;
2. write `git diff <scaffold>..HEAD` to `diff.patch`;
3. write `run.bundle`, holding every ref, with the `baseline` commit as its only prerequisite;
4. write `meta.json` with:
   - the baseline SHA, the grading base and HEAD;
   - the run's living specs (see "Rows record the living specs");
   - every commit's SHA and subject from `git log --all`;
   - the `git remote` and `git worktree list` output;
5. evaluate the arm's workflow evidence (see `process-capture`);
6. copy every transcript out of the run's config directory;
7. keep `stream.jsonl` and `result.json` for each step;
8. delete the work directory and the config directory.

#### Scenario: Run directory survives cleanup
- **WHEN** a run finishes
- **THEN** `runs/<stamp>/<task>/<arm>/<n>/` holds `diff.patch`, `run.bundle`, `steps/<i>/stream.jsonl`, `steps/<i>/result.json`, `transcripts/` and `meta.json`. It holds no kettle content beyond what the diff and the bundle carry after the `baseline` commit.

#### Scenario: A stored run can be checked out again
- **WHEN** a grader rebuilds a stored run
- **THEN** it does the following:
  - rebuilds the `baseline` commit from the task's snapshot, less the directories that `meta.json` records as withheld (`run-isolation`, "A stored run rebuilds to the tree it started from");
  - refuses, naming both SHAs, if that commit differs from the one in `meta.json`;
  - fetches `run.bundle` into it;
  - checks out the recorded HEAD.
