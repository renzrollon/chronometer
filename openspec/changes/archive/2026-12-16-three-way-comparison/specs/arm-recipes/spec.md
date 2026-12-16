# Spec Delta

## MODIFIED Requirements

### Requirement: Pre-registered arms
The harness SHALL define the arms `interlock`, `mattpocock`, `pstack`, `superpowers`, `spec-kit`, `vibe`, `plan-mode` and `openspec`. Each SHALL have:
- `arm.json`, holding:
  - the source URL and pinned commit, for an arm that has a source;
  - the version of each tool it pins;
  - the load method;
  - an optional work branch;
  - declared discovery tokens;
  - workflow evidence globs, and an optional task list glob that makes the evidence complete only when every task is checked;
  - the gate answer;
  - expected plugin and skill names;
  - the readiness probes it depends on, if any;
  - whether its workflow ends in a commit, when the arm says so;
  - ordered steps. Each step holds a prompt template or command, flags and a resume policy. It may also hold a stage name, `permissionMode: "plan"`, and a `repeatUntil` with a predicate, a maximum and a continue prompt.
- `setup.sh`: the arm's scaffold step;
- `CLAUDE.append.md`: the eval-only autonomy block.

Every `arm.json` source SHALL pin a full 40-character commit SHA, not a branch or tag. That SHA SHALL match the revision named in the eval plan. The one exception is `interlock`: its revision is the release this requirement names, v1.24.0, which is later than the plan's. For `pstack`, the SHA SHALL be the upstream commit that ships the plan's version, v0.15.28, as a Claude Code build (decision D10).

`vibe`, `plan-mode` and `openspec` SHALL declare no source. `openspec` takes its workflow from the OpenSpec CLI, which it pins by version.

No two arms SHALL pin different versions of the same tool, because one binary on the runner serves every arm. A probe an arm declares SHALL be a readiness probe the harness provides, which is a probe whose verdict records a pass or a fail. An arm that declares a task list SHALL also declare evidence. The catalog validator SHALL report each of these faults with the arms and the values involved. It SHALL also report, by name, a directory under `arms/` that is not one of the arms above.

#### Scenario: Pins match the plan
- **WHEN** the catalog validator reads every `arm.json`
- **THEN** each external arm's pin is:
  - `interlock`: `f7b29006eebaca82cd9e694186deef3be1562854` (v1.24.0, the commit the tag `v1.24.0` points at)
  - `mattpocock`: `49dd158d1076134a641b33efb035946536778336`
  - `superpowers`: `2ce8aa15d05bd57213e6f746f953aafb7ded7a8b` (v7.0.1)
  - `spec-kit`: `74be0a63e93c7087c5b06556b7561810d8f78a45` (v1.2.2)
  - `pstack`: `https://github.com/cursor/plugins` at `d457567332aa6989e753ea289f30ea2bfbc80bc0` (v0.15.28, the same version as the plan's mirror commit `e44668c`)
- **AND** `vibe`, `plan-mode` and `openspec` declare no source
- **AND** `openspec` pins the OpenSpec CLI at 2.3.0, the version `interlock` pins

#### Scenario: Unresolved source refuses setup
- **WHEN** an arm that takes its workflow from a source has a null `source.url`
- **THEN** that arm's `setup.sh` exits non-zero and names the missing field, and the driver refuses any phase that includes the arm

#### Scenario: Recipes are frozen once a phase has run
- **WHEN** `results/runs.jsonl` holds a row for an arm and that arm's `arm.json`, `setup.sh` or `CLAUDE.append.md` hash differs from the hash recorded in that row
- **THEN** the driver refuses to add rows for that arm to the same phase until the operator starts a new phase id

#### Scenario: The catalog holds the eight arms
- **WHEN** the catalog validator lists the directories under `arms/`
- **THEN** it accepts the eight arms and `_shared`, and reports any other directory by name without stating how many arms there are

#### Scenario: Two arms pin different versions of one tool
- **WHEN** `interlock` pins `openspec` 2.3.0 and `openspec` pins `openspec` 2.0.0
- **THEN** the catalog validator fails and names the tool, both arms and both versions

#### Scenario: An arm declares a probe that records no pass
- **WHEN** an `arm.json` lists `probes: ["no-such-probe"]`, or lists `exit-plan-mode`, whose verdict holds an answer and no pass
- **THEN** the catalog validator fails and names the arm and the probe

#### Scenario: A task list without evidence
- **WHEN** an `arm.json` declares a task list and no workflow evidence
- **THEN** the catalog validator fails and names the arm, because the list would never be read

### Requirement: Scaffold commit is the grading base
Each run SHALL check out the arm's declared work branch, if it has one. It SHALL then execute the arm's `setup.sh` in the fresh work directory. It SHALL append to `CLAUDE.md` the session note of the task's target, when the target has one (see `eval-targets`), and then the arm's `CLAUDE.append.md`, and commit the result as `scaffold: <arm>`. That commit's SHA SHALL be recorded as the run's grading base. `vibe` and `plan-mode` SHALL scaffold nothing of their own but the autonomy block.

#### Scenario: Scaffold files are outside the scored diff
- **WHEN** the spec-kit arm's setup writes `.specify/`, `.claude/skills/speckit-*` and a one-line constitution
- **THEN** those files are in the scaffold commit, and the graded diff `<scaffold>..HEAD` does not contain them unless the arm edits them later

#### Scenario: Superpowers works on a named branch
- **WHEN** the superpowers arm, which declares branch `eval/{task}`, is scaffolded for task T3
- **THEN** the work directory is on branch `eval/T3` before the first step

#### Scenario: The session note comes before the arm's block
- **WHEN** any arm is scaffolded for a task of a target that has a session note
- **THEN** the committed `CLAUDE.md` holds the repository's own text, then the note, then the arm's block, with one blank line between them
- **AND** the graded diff holds none of the note

## ADDED Requirements

### Requirement: Arms name their stages
A step MAY declare a stage name. An arm that names one step's stage SHALL name every step's, and no two steps of one arm SHALL share a name. The four arms of the comparison SHALL name theirs: `vibe` has `implement`; `plan-mode` has `plan` and `implement`; `openspec` has `explore`, `propose` and `apply`; `interlock` has `spec`, `resolve` and `ship`. The driver SHALL record each step's stage name on that step's record in the run's row.

#### Scenario: The four arms of the comparison name their stages
- **WHEN** the catalog validator reads the `arm.json` of `vibe`, `plan-mode`, `openspec` and `interlock`
- **THEN** every step of each holds one of the names above, in that order

#### Scenario: A half-named arm is refused
- **WHEN** an `arm.json` names the stage of its first step and not of its second
- **THEN** the catalog validator fails and names the arm and the step without a name

#### Scenario: Two steps with one name are refused
- **WHEN** an `arm.json` names two steps `implement`
- **THEN** the catalog validator fails and names the arm and the repeated name

#### Scenario: The row carries the stage names
- **WHEN** an `interlock` run ends after its three steps
- **THEN** the three step records of its row hold `spec`, `resolve` and `ship`

#### Scenario: An arm without stage names still runs
- **WHEN** an arm that names no stage runs
- **THEN** its step records hold no stage name, and that is not a fault

### Requirement: Arms say whether their workflow commits
The four arms of the comparison SHALL each declare whether their workflow ends in a commit. `interlock` SHALL declare that it does, because `interlock-run` commits unless it is told not to. `vibe`, `plan-mode` and `openspec` SHALL declare that theirs does not, because nothing in their recipes asks for a commit. The catalog validator SHALL refuse a declaration that is neither `true` nor `false`.

#### Scenario: The declarations of the four arms
- **WHEN** the catalog validator reads the four arms' `arm.json`
- **THEN** `interlock` declares a workflow that commits, and `vibe`, `plan-mode` and `openspec` declare one that does not

#### Scenario: A value that is not a yes or a no is refused
- **WHEN** an `arm.json` declares its commit as `"sometimes"`
- **THEN** the catalog validator fails and names the arm and the value

### Requirement: Setup receives the task's target
Whenever the harness runs an arm's `setup.sh`, in a run or in a probe, it SHALL set `CHRONOMETER_TARGET`, `CHRONOMETER_TARGET_RUNNER` and `CHRONOMETER_TARGET_PROJECT_DIR` to the name, the test runner and the project directory of the task's target. These stand beside `CHRONOMETER_ARM_DIR` and `CHRONOMETER_TASK`.

#### Scenario: A griddle task
- **WHEN** the driver runs an arm's `setup.sh` for `griddle-1`
- **THEN** the setup's environment holds `CHRONOMETER_TARGET=griddle`, `CHRONOMETER_TARGET_RUNNER=vitest` and `CHRONOMETER_TARGET_PROJECT_DIR=hub`

#### Scenario: A kettle task
- **WHEN** the driver runs an arm's `setup.sh` for T5
- **THEN** the three variables hold `kettle`, `node-test` and `.`

#### Scenario: A probe that runs a setup
- **WHEN** a probe runs an arm's `setup.sh` on the kettle baseline snapshot
- **THEN** the setup's environment holds kettle's three values

### Requirement: Interlock test profile comes from the target
The `interlock` arm's `setup.sh` SHALL write `.claude/testing/profile.json` from the target's runner and project directory, in the form the pinned Interlock release documents. The unit command SHALL be `npm test`, run in the project directory. The single-file command SHALL be `node --test <path>` for `node-test` and `npx vitest run <path>` for `vitest`. The profile SHALL enable no end-to-end command. Setup SHALL refuse a runner it does not know, and a variable that is not set.

#### Scenario: A kettle task keeps kettle's profile
- **WHEN** `setup.sh` runs with the runner `node-test` and the project directory `.`
- **THEN** the profile's unit command is `npm test` in `.`, its single-file command is `node --test <path>`, and its filter command is `node --test --test-name-pattern '<regex>' <path>`

#### Scenario: A griddle task gets a vitest profile
- **WHEN** `setup.sh` runs with the runner `vitest` and the project directory `hub`
- **THEN** the profile's unit command is `npm test` in `hub`, its single-file command is `npx vitest run <path>`, and its filter command is `npx vitest run -t '<pattern>' <path>`

#### Scenario: An unknown runner refuses setup
- **WHEN** `setup.sh` runs with the runner `jest`
- **THEN** it exits non-zero, names `jest` and the runners it knows, and writes no profile

#### Scenario: Setup run by hand without the variables refuses
- **WHEN** `setup.sh` runs with `CHRONOMETER_TARGET_RUNNER` unset
- **THEN** it exits non-zero and names that variable, and writes no profile

### Requirement: Interlock workflow completeness
The `interlock` arm's workflow SHALL count as complete when the change was implemented, by the rule the `openspec` arm uses. Its workflow evidence and its task list SHALL both be `openspec/changes/**/tasks.md`: the list `/interlock:spec` writes and `interlock-run` checks off.

#### Scenario: An implemented change completes the workflow
- **WHEN** a run ends with `openspec/changes/add-menu-notes/tasks.md` in its tree and all 9 of its tasks checked
- **THEN** the `workflow-complete` criterion passes

#### Scenario: A change that was only specified does not
- **WHEN** a run ends with that file in its tree and none of its tasks checked
- **THEN** the `workflow-complete` criterion fails and names the file and `0/9`

#### Scenario: A run that wrote no change does not
- **WHEN** a run ends with no new `tasks.md` under `openspec/changes/`
- **THEN** the `workflow-complete` criterion fails and names the unmatched glob

#### Scenario: A change the snapshot already held is not the arm's
- **WHEN** a griddle snapshot holds an open change with unchecked tasks, and the arm adds a change with every task checked
- **THEN** the `workflow-complete` criterion passes and counts the added change's tasks alone

### Requirement: Interlock readiness probes
The `interlock` arm SHALL declare the readiness probes `plugin-slash` and `interlock-chain`, so that every phase that lists the arm waits for both (see `phase-zero-probes`).

#### Scenario: The catalog accepts the declaration
- **WHEN** the catalog validator reads `arms/interlock/arm.json`, which lists both probes
- **THEN** it reports no problem for the arm

#### Scenario: A phase that lists interlock waits for the chain
- **WHEN** the phase `three-way-smoke` lists `interlock` and `probes/interlock-chain/` holds no verdict
- **THEN** the driver refuses the phase before any run and names `interlock`, `interlock-chain` and `node bin/probe.mjs interlock-chain --phase three-way-smoke`
