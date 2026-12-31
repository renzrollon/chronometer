# run-driver Specification

## Purpose
Runs the arms × tasks × repetitions matrix one run at a time under explicit money and time caps and one fixed continuation policy. It records each run as an append-only ledger row that can be resumed after an interruption and regraded without new model calls.

## Requirements

### Requirement: Phase configuration with explicit caps
A phase config SHALL name its id, arms, tasks, repetitions, session model, CLI version, permission mode, auth variable, work root, phase ceiling in USD, per-step budget in USD, per-step turn cap, per-step wall-clock limit in minutes, and gate repeat limit. The driver SHALL refuse to start a phase while any money, turn or wall-clock cap is null, zero or negative. It SHALL also refuse when no `claude` is on the child `PATH`, or when `claude --version` differs from the phase's CLI pin, naming the path or both versions.

#### Scenario: Shipped phase configs refuse until caps are set
- **WHEN** the operator runs a shipped phase config without editing it
- **THEN** the driver exits non-zero and lists every cap that is still null

#### Scenario: Missing CLI refuses the phase
- **WHEN** no `claude` executable is on the child `PATH`
- **THEN** the driver exits non-zero before the first run, names the `PATH` it searched, and writes no ledger row

#### Scenario: Step caps reach the CLI
- **WHEN** a `claude` step runs under a phase with a per-step budget of 5 and a turn cap of 200
- **THEN** that `claude -p` invocation carries `--max-budget-usd 5 --max-turns 200`

### Requirement: Interleaved order, concurrency one
The driver SHALL run the matrix task by task. Within each task it SHALL cycle through every arm once per repetition round, rotating which arm goes first in each round; an arm in the phase's `onceFor` SHALL run in the first round only. It SHALL never run two runs at the same time.

#### Scenario: Order for two tasks, three arms, two repetitions
- **WHEN** the matrix is T1, T3 × A, B, C × 2
- **THEN** the run order is T1: A B C, B C A; then T3: A B C, B C A

#### Scenario: Arms that run once
- **WHEN** the matrix is T1 × A, B, C, D × 2 and `onceFor` holds A and D
- **THEN** the run order is A B C D, then B C

### Requirement: Phase ceiling
Before each run, the driver SHALL compare the phase's spend so far with the ceiling. The spend so far SHALL include that of the phase's abandoned runs (see "Abandoned runs"). A run's spend SHALL be its transcript recompute (see `process-capture`), with any model missing from the price table charged at the table's highest rates. When the sum has reached the ceiling, the driver SHALL stop, mark the phase `partial`, and start no further runs.

#### Scenario: Ceiling reached mid-phase
- **WHEN** completed runs total $398 against a $400 ceiling and the next run would start
- **THEN** the driver starts it. When the sum then reaches or passes $400, the driver stops before the following run and marks the phase `partial`.

#### Scenario: Unpriced model counts at the highest rate
- **WHEN** a run's transcripts name a model absent from the price table
- **THEN** that model's tokens count toward the ceiling at the table's highest per-token rates, while the run's scored cost for that model stays `unobserved`

### Requirement: Template substitution and path discovery
The driver SHALL substitute `{brief}`, `{task}` and `{cfg}` from the run in every step's prompt and command. `{brief}` SHALL be the task's `brief.md` followed by a blank line and its `contract.md`, both trimmed, so that every arm receives the module paths and export names the hidden tests import. An arm MAY declare more tokens in `arm.json` `discover`. Each declared token is a glob rooted at the work tree, or at the run's config directory when the glob starts with `{cfg}/`, and is optionally marked to substitute the match's last path segment instead of its path. Before a step that uses a declared token, the driver SHALL match its glob against two sets: for work-tree globs, files and directories absent from the grading-base tree; for config globs, paths in the config directory. Exactly one match SHALL be substituted. Zero or several matches SHALL end the run `stalled` with reason `discover: {<token>} matched <n>` and the matched paths, skip the remaining steps, and still grade the tree. A template that uses an undeclared token SHALL fail catalog validation.

#### Scenario: The new change directory names the Interlock shell step
- **WHEN** the interlock arm's first step created `openspec/changes/add-sold-out/`, and the shell step's command is `interlock-run {change} --host claude` with `{change}` declared as the last segment of `openspec/changes/*`
- **THEN** the driver runs `interlock-run add-sold-out --host claude`

#### Scenario: No plan file stalls the run
- **WHEN** the plan-mode arm's second step names `{planFile}` and nothing under `{cfg}/plans/` matches
- **THEN** the run is `stalled` with reason `discover: {planFile} matched 0`, the second step never spawns, and the graders run on the tree

#### Scenario: Two candidates stall the run
- **WHEN** two new directories under `openspec/changes/` match `{change}`
- **THEN** the run is `stalled` and the reason lists both paths

### Requirement: Step continuation
After each `claude` step that ends with `subtype: success`, the driver SHALL apply exactly one of two rules. Which rule applies depends on whether the step declares `repeatUntil`.

- **Repeat rule (the step declares `repeatUntil`).** The predicate is a path glob, a pattern on the result text, or `tasksChecked`: a glob of task lists, met when it matches at least one file, and every matching file is readable, holds a task and has every task checked. A `tasksChecked` glob in the work tree skips the files the scaffold commit holds. While it is unmet, the driver SHALL resume the same session with the step's own `continuePrompt`, up to the step's `max` repeats. It resumes whether or not the tree changed and whether or not the result asks a question. Every resume SHALL count as one repeat. If the predicate is still unmet after `max` repeats, the run SHALL end `stalled` with reason `repeat: <predicate> unmet after <max>`.
- **Gate rule (no `repeatUntil`).** The driver SHALL resume the session with the shared answer when both of these hold:
  - the working tree and HEAD are unchanged since the step began;
  - the result asks a question, meaning its last paragraph (the text after the final blank line, trailing whitespace removed) contains `?`.

  The shared answer is: "No human is available. Take your own recommended answer, record it, and continue." The driver SHALL do this at most the phase's gate repeat limit times per step, then end the run `stalled` with reason `gate: limit <K> at step <n>`. Every resume SHALL count as one gate hit.

#### Scenario: Question with no code is answered
- **WHEN** a step without `repeatUntil` ends with `subtype: success`, no file changed, and a last paragraph that asks a question
- **THEN** the driver resumes that session with the shared answer and increments the run's gate-hit count

#### Scenario: A question in an earlier paragraph is not a gate
- **WHEN** a step without `repeatUntil` leaves the tree unchanged, and its result has a `?` only before the final blank line
- **THEN** the driver does not resume, and the next step runs

#### Scenario: Working steps are not interrupted by the gate rule
- **WHEN** a step without `repeatUntil` changed files and ends with a question
- **THEN** the driver does not resume, and the next step runs

#### Scenario: The repeat rule runs whatever the turn did
- **WHEN** a step declares `repeatUntil` glob `docs/superpowers/plans/*` with max 3, and ends having written files, with no `?` in its result and no file matching the glob
- **THEN** the driver resumes with the step's `continuePrompt` and counts a repeat, not a gate hit

#### Scenario: A task-list repeat ends on the boxes, not on the reply
- **WHEN** a step declares `repeatUntil` with `tasksChecked` `openspec/changes/**/tasks.md`, and its turn checks every task in the one new `tasks.md` and replies without a count or a completion heading
- **THEN** the driver does not resume, and counts no repeat

#### Scenario: A claimed completion over an open box is repeated
- **WHEN** the same step replies `## Implementation Complete` while a task in that file is unchecked
- **THEN** the driver resumes with the step's `continuePrompt` and counts a repeat

#### Scenario: Gate limit stalls the run
- **WHEN** a step has been resumed the gate limit number of times and still ends with a question and no change
- **THEN** the run is recorded as `stalled` with the gate-hit count and the last question, and grading still runs on whatever the tree holds

#### Scenario: Repeat limit stalls the run
- **WHEN** a step's predicate is still unmet after its `max` repeats
- **THEN** the run is recorded as `stalled` with reason `repeat: <predicate> unmet after <max>`, and grading still runs

### Requirement: Cap outcomes are reported as capped
A run SHALL end `capped` when any of these happens:
- a step's result `subtype` is `error_max_turns` or `error_max_budget_usd`;
- a step's result is `success` with `is_error` and its text is a context-window or output-length error ("Context limit reached", "Prompt is too long", "… output token maximum", "… context window"): the arm overran its context, so the cause is `context`;
- a step reaches the per-step wall-clock limit;
- a shell step reaches its budget.

On a wall-clock or shell-budget cap, the driver SHALL kill the step's whole process group. The reason SHALL be `cap: <cause> at step <n>`. A capped run SHALL be written to the ledger and graded, even when the tree is still at the grading base. It SHALL be reported separately, never as a score of zero.

#### Scenario: Budget cap
- **WHEN** a step returns `error_max_budget_usd`
- **THEN** the run row has status `capped`, reason `cap: error_max_budget_usd at step <n>`, and the graders still run on the tree

#### Scenario: Cap before the first edit is still a row
- **WHEN** the first step returns `error_max_turns` before any file changed
- **THEN** the ledger holds a `capped` row for that cell, and a resumed phase skips the cell

#### Scenario: A hung step is killed
- **WHEN** a step is still running at the per-step wall-clock limit
- **THEN** the driver kills its process group and records `capped` with reason `cap: wall-clock at step <n>`

#### Scenario: A full context window counts against the arm
- **WHEN** a step's result is `success` with `is_error` and the text "Context limit reached · /compact or /clear to continue", or "Prompt is too long" with `api_error_status` 400
- **THEN** the run is `capped` with reason `cap: context at step <n>`, and the graders still run on the tree

### Requirement: Shell steps are capped by their transcripts
A `shell` step SHALL receive the run's clean environment and config directory. While it runs, the driver SHALL recompute, at least every 15 seconds, the cost of the transcripts written to the config directory since the step began, charging unpriced models at the price table's highest rates. When that cost reaches the per-step budget, the driver SHALL kill the step's process group and end the run `capped`. The turn cap SHALL NOT apply to a shell step; its turn criterion is `n/a` with that reason. A non-zero exit SHALL end the run `stalled` with reason `shell: exit <code> at step <n>`, except when a transcript the step wrote or extended (modified at or after the step began) ends with the CLI's own message for a usage limit or for an error of "An API error that says nothing about the arm stops the phase": an assistant message with model `<synthetic>` whose text is the usage, spend or rate-limit wording, or that is a refused token, a server error or no connection by the rule of that requirement. The driver then stops the phase as for the same error in a `claude` step: exit code 75, or 1 for a refused token, no ledger row, and the cell runs again on resume. A usage limit in any of these transcripts goes before the other errors. Such a message that a later assistant message follows, or one that the model itself wrote, does not stop the phase.

#### Scenario: interlock-run is stopped at the step budget
- **WHEN** the interlock arm's shell step has spent the per-step budget, according to its transcripts
- **THEN** the driver kills `interlock-run` and its children, and the run is `capped` with reason `cap: shell budget at step <n>`

#### Scenario: Shell failure is named
- **WHEN** a shell step exits with code 2
- **THEN** the run is `stalled` with reason `shell: exit 2 at step <n>`, and the graders run on the tree

#### Scenario: A usage limit inside a shell step stops the phase
- **WHEN** `interlock-run` exits non-zero and the last assistant message of a session it drove is the CLI's `<synthetic>` "Claude AI usage limit reached" message
- **THEN** the driver exits 75 with no ledger row for the cell, removes the run's work, clone and config directories, and a resumed phase runs the cell again

#### Scenario: No connection inside a shell step stops the phase
- **WHEN** `interlock-run` exits non-zero and the last assistant message of a session it drove is the CLI's `<synthetic>` "API Error: Connection refused — a firewall or proxy may be blocking it (ECONNREFUSED)"
- **THEN** the driver exits 75 with no ledger row for the cell, and a resumed phase runs the cell again

#### Scenario: A refused token inside a shell step
- **WHEN** `interlock-run` exits non-zero and that last message is "Failed to authenticate. API Error: 401 OAuth access token has expired"
- **THEN** the driver exits 1 with no ledger row for the cell, and says to set a new token

#### Scenario: An error the session went past
- **WHEN** `interlock-run` exits with code 3, and in the one session it drove such a `<synthetic>` message is followed by a message of the model
- **THEN** the run is `stalled` with reason `shell: exit 3 at step <n>`

### Requirement: Run outcomes
Every run the driver starts and does not abandon SHALL end with exactly one status and a reason. The reason's prefix SHALL come from that status's closed list. When more than one status applies, the run SHALL take the first that applies, in this order: `contaminated`, `harness_failure`, `capped`, `stalled`, `ok`. Only `ok` runs are scored.

| Status | Reason prefixes | Scored |
|---|---|---|
| `ok` | none | yes |
| `capped` | `cap` | no |
| `stalled` | `gate`, `repeat`, `discover`, `shell` | no |
| `harness_failure` | `spawn`, `setup`, `subtype`, `pin`, `fired`, `permission` | no |
| `contaminated` | `leakage` | no |

The `harness_failure` prefixes mean:
- `spawn`: `claude` failed to start, or exited before its first stream event or without a `result` event;
- `setup`: the dependency copy failed (`setup: dependency copy failed`, see `run-isolation`), or the work directory or the scaffold commit could not be made. A `setup.sh` that fails leaves no row ("A setup that fails stops the phase"); rows written before that rule hold `setup: exit <code>`;
- `subtype`: a result subtype other than `success` and the two cap subtypes (`subtype: <raw value> at step <n>`); or a `success` result that carries `is_error` for any cause other than a usage limit, a context cap and the errors of "An API error that says nothing about the arm stops the phase", such as a 400, a 403, a timeout, or an unknown message with no `api_error_status` (`subtype: success with is_error at step <n>`, followed by ` (api_error_status <code>)` when the result gives one);
- `pin`: a model or CLI mismatch;
- `fired`: the proof that the arm fired failed;
- `permission`: a step that ran under `bypassPermissions` reported non-zero `permission_denials`, not counting a denial that the step's stream attributes to Claude Code's own safety check (a `system` event of subtype `permission_denied` with `decision_reason_type` `safetyCheck` and the same tool call id). That check is part of the tool, refuses the same command in every arm, and leaves the arm to carry on; such a denial is still counted in the step's `permission_denials` and in the report's total.

For every step, the row SHALL record the raw result subtype (or `none`), the exit code, and the permission mode the step ran under.

#### Scenario: Setup failure is a named harness failure
- **WHEN** the scaffold commit of a run fails
- **THEN** no step spawns, and the row is `harness_failure` with a reason that begins with `setup:`

#### Scenario: Denials under bypass exclude the run
- **WHEN** a step that ran under `bypassPermissions` reports two `permission_denials`
- **THEN** the run is `harness_failure` with reason `permission: 2 denials at step <n>`, and it stays out of scored aggregates

#### Scenario: A safety-check denial does not exclude the run
- **WHEN** a step that ran under `bypassPermissions` reports one `permission_denials` entry, and its stream holds a `permission_denied` event for that tool call with `decision_reason_type` `safetyCheck`
- **THEN** the denial does not make the run `harness_failure`, and the step still records one permission denial
- **AND** a denial with no such event, or one for another reason, still makes the run `harness_failure` with reason `permission: <n> denials at step <n>`, `<n>` counting only those

#### Scenario: Unknown subtype is not guessed
- **WHEN** a step's result `subtype` is a value the driver does not know
- **THEN** the run is `harness_failure` with reason `subtype: <raw value> at step <n>`

#### Scenario: An API failure is not scored against the arm
- **WHEN** a step's result is `success` with `is_error`, `api_error_status` 400 and a text that names no context limit
- **THEN** the run is `harness_failure` with reason `subtype: success with is_error at step <n> (api_error_status 400)`, and it stays out of scored aggregates

#### Scenario: A failed dependency copy is a setup failure
- **WHEN** a run's dependency copy fails before the arm's scaffold
- **THEN** no step spawns, the row is `harness_failure` with reason `setup: dependency copy failed`, and the run stays out of scored aggregates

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

### Requirement: Run ledger
The driver SHALL append one JSON row to `results/runs.jsonl` for every run it starts, with:
- phase, task, arm and repetition;
- status and reason (see Run outcomes);
- recipe hashes and grading base;
- every captured value, each paired with its reason.

A run cut short by the driver's own exit has no row. On resume, that cell SHALL run again in a new run directory.

#### Scenario: Resume after interruption
- **WHEN** the driver is restarted on a phase whose ledger already holds rows for some cells
- **THEN** it skips every cell that already has a row, whatever that row's status, and continues with the first cell that has none

#### Scenario: Regrade needs no model call
- **WHEN** the operator regrades a stored phase
- **THEN** the graders rerun from each stored run's bundle, `meta.json` and run directory, and no `claude` process is spawned

### Requirement: Abandoned runs
A run that was started and got no ledger row is abandoned: an interrupt, a usage limit, another API error that stops the phase, or a crash cut it short. The driver SHALL write `started.json` into every run directory before the arm starts, with the phase, task, arm, repetition and start time. When the driver stops a run itself, it SHALL write `abandoned.json` there with the reason and the run's spend, read from the transcripts before the config directory is removed.

A run directory that no row names SHALL count as an abandoned run of the phase that its `started.json` names. One without that file SHALL count for the phase whose rows carry its stamp. When no spend was recorded, the envelope cost of the steps that ended SHALL stand in as a lower bound, each session counted once. The ledger SHALL hold nothing of an abandoned run, and its cell SHALL still run again.

#### Scenario: A usage limit stops a run
- **WHEN** a usage limit stops the phase in the third step of a run
- **THEN** the run directory holds `abandoned.json` with the reason and the spend, the ledger has no row for the cell, and the next start of the phase says that one abandoned run is included in the spend

#### Scenario: A run directory of an older driver
- **WHEN** a run directory has no `started.json`, two ended steps of one session that report $1.91 and then $3.50, and a stamp that rows of the phase carry
- **THEN** it is an abandoned run of that phase with a spend of at least $3.50

### Requirement: Run conditions
A phase MAY list `conditions`, from this closed set. Each gives every arm of the phase something the driver or the graders already have:
- `git-identity`: the work repository has a local git identity and signs nothing, so an arm can commit whatever the runner's own git settings are;
- `test-workers`: the environment of every step carries the target's `armWorkers` cap, in the variable the target's test runner reads. A target without `armWorkers` gives none;
- `shell-model`: the environment of a `shell` step names the phase's model in `ANTHROPIC_MODEL`. A `claude` that the step starts with a `--model` of its own keeps that model.

A phase without the key SHALL run with none of them, so a phase that has rows keeps the conditions of its first row. The chain probes SHALL apply the conditions of the phase they are run for. Every row SHALL record the list and the cap that its target got.

#### Scenario: A phase from before the key
- **WHEN** a phase file holds no `conditions` and one of its arms runs a `shell` step
- **THEN** the step's environment holds no `ANTHROPIC_MODEL` and no worker cap, the work repository has no git identity, and the row records an empty list

#### Scenario: Every arm can commit
- **WHEN** a phase lists `git-identity` and the runner's own git settings ask for signed commits with a key that is not there
- **THEN** `git commit` in the work repository succeeds

#### Scenario: An unknown condition is refused
- **WHEN** a phase lists a condition that is not in the set
- **THEN** the phase is refused before any run, and the message names the set

### Requirement: The last message of a run
Every row SHALL record what the run said last: the reply of its last step, or, for a `shell` step, the end of what it printed. `finalResult` keeps the reply of the last `claude` step, which for an arm that ends in a `shell` step was written before any code.

#### Scenario: An arm that ends in a shell step
- **WHEN** a run's last step is a `shell` step that prints a summary
- **THEN** `lastMessage` holds the end of that summary, the step's number and its kind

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

### Requirement: A phase names the arms that run once
A phase MAY hold `onceFor`, a list of its arms that run each task once, whatever its `repetitions` says. The list SHALL be non-empty, SHALL repeat no name, and SHALL leave at least one arm of the phase out; otherwise the phase is invalid and the message names `onceFor`. The number of planned runs that the driver and the report give SHALL be the number of runs in the driver's order. A phase without the key SHALL run as before.

#### Scenario: An arm the phase does not hold
- **WHEN** `onceFor` names an arm that is not one of the phase's arms
- **THEN** the phase is invalid, and the message names `onceFor` and the arm

#### Scenario: Every arm is named
- **WHEN** `onceFor` holds every arm of the phase
- **THEN** the phase is invalid, and the message says to set `repetitions` to 1 instead

#### Scenario: The planned runs of a partial phase
- **WHEN** a phase of six arms, two tasks and two repetitions names four arms in `onceFor`, and its report is written as partial after ten runs
- **THEN** the report says 10 of 16 runs

### Requirement: An API error that says nothing about the arm stops the phase
A step that one of these errors ended SHALL stop the phase as a usage limit does: the cell gets no ledger row, the run is recorded as abandoned with its spend, its work, clone and config directories are removed, and the next start makes the cell again. The errors are, on a `claude` step's result that carries `is_error`:
- a refused token: `api_error_status` 401, or a message that begins with the CLI's own wording for a revoked or expired login, with status 403 or none;
- a server error: `api_error_status` 500 or above, 529 included, except a timeout (504, 524, or a 500 whose message names one);
- no connection: no `api_error_status`, and a message that begins with the CLI's own wording for a connection to the API that was never made.

Where there is no `api_error_status`, a status that the CLI's message names at its start SHALL count as one. A status SHALL decide over any wording, and a wording SHALL be read from the start of the message.

Each of these would end every later run of the phase the same way, and a row is permanent. None of them can be caused by what a run sends: an error that one run can cause would stop the phase at every start, because its cell is made again. So any other 403, a timeout of an answer, and a connection that was lost after the request was sent SHALL NOT stop the phase, and neither SHALL a 400, a context limit, a refusal, an error the driver does not know, a network error of a command the arm ran or the arm's own prose. They SHALL end the run as "Run outcomes" says.

After a usage limit, a server error or no connection the driver SHALL exit 75, because waiting is the cure. After a refused token it SHALL exit 1 and say that the API refused the token, naming the phase's authentication variable, that no row was written, and that a new token and the same command go on. In each case it SHALL name the task, the arm, the repetition and the step, with the CLI's message.

#### Scenario: The token is refused in the second cell
- **WHEN** the first cell of a phase has its row and a step of the second ends with `success`, `is_error` and `api_error_status` 401
- **THEN** the driver exits 1 and names the authentication variable, the first row stays, the second cell has none, and the next start makes the second cell and not the first

#### Scenario: The API is overloaded
- **WHEN** a step's result is `success` with `is_error` and `api_error_status` 529
- **THEN** the driver exits 75 with no ledger row for the cell, and the next start makes it

#### Scenario: The API cannot be reached
- **WHEN** a step's result is `success` with `is_error`, no `api_error_status` and the text "API Error: Connection refused — a firewall or proxy may be blocking it (ECONNREFUSED)"
- **THEN** the driver exits 75 with no ledger row for the cell

#### Scenario: A 403 that a run can cause
- **WHEN** a step's result is `success` with `is_error`, `api_error_status` 403 and the text "API Error: Request blocked before it reached Anthropic's API (HTTP 403)", or one that names no revoked token
- **THEN** the run is `harness_failure`, its row is written, and the driver goes on to the next cell

#### Scenario: An answer that takes too long
- **WHEN** a step's result is `success` with `is_error` and `api_error_status` 504, or with none and the text "Request timed out. If the API is slow to answer, …"
- **THEN** the run is `harness_failure`, its row is written, and the driver goes on to the next cell

#### Scenario: The same words from the arm
- **WHEN** a step's result carries no `is_error` and its text quotes that message, or it carries `is_error` with no `api_error_status` and a text in which the message does not come first
- **THEN** the phase does not stop

### Requirement: A setup that fails stops the phase
When an arm's `setup.sh` cannot start, exits non-zero or runs into the wall-clock limit, the driver SHALL stop the phase without a row for the run, as at a usage limit, and exit 75. It SHALL name the task, the arm, the repetition, how the setup ended and where its output is, and say that nothing was spent. A setup fetches from the network, no step has started, and a row would be permanent. Every other failure before the first step (the work directory, the dependency copy, the scaffold commit) SHALL keep its `harness_failure` row.

#### Scenario: The clone of a setup fails
- **WHEN** the setup of the second cell exits 1 because it cannot reach GitHub
- **THEN** the driver exits 75, the first row stays, the second cell has no row and no step of it was started, and the next start makes it

### Requirement: Two harness failures in a row stop the driver
When two runs in a row, in one start of the driver, end as `harness_failure` and cells are still open, the driver SHALL start no further run, say so with the reason of the last one and the number of open cells, and exit 1. Both runs SHALL keep their rows. The next start SHALL go on with the first open cell.

#### Scenario: A cause that no known error explains
- **WHEN** a network that resets every connection ends the first two runs of a phase of three cells as `harness_failure`
- **THEN** the driver exits 1 with two rows written, and the next start makes the third cell only

#### Scenario: A run between two failures
- **WHEN** the first and the third run of a phase end as `harness_failure` and the second is `ok`
- **THEN** the driver goes on to the fourth
