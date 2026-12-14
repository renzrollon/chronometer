# Spec Delta

## RENAMED Requirements

- FROM: `### Requirement: Seven pre-registered arms`
- TO: `### Requirement: Pre-registered arms`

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
  - ordered steps. Each step holds a prompt template or command, flags and a resume policy. It may also hold `permissionMode: "plan"`, and a `repeatUntil` with a predicate, a maximum and a continue prompt.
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
- **WHEN** an `arm.json` lists `probes: ["no-such-probe"]`, or lists `plugin-slash`, whose verdict holds an answer and no pass
- **THEN** the catalog validator fails and names the arm and the probe

#### Scenario: A task list without evidence
- **WHEN** an `arm.json` declares a task list and no workflow evidence
- **THEN** the catalog validator fails and names the arm, because the list would never be read

### Requirement: Shared autonomy block
Every arm's `CLAUDE.append.md` SHALL use one shared skeleton. The skeleton says no human is available, tells the arm to take its own recommended answer and record it, and forbids pushing, opening pull requests or creating worktrees. Arm-specific lines SHALL only pre-answer that arm's documented gates.

#### Scenario: Skeleton is identical across arms
- **WHEN** the validator removes each file's arm-specific section
- **THEN** the remaining text is byte-identical across every arm

## ADDED Requirements

### Requirement: OpenSpec arm setup
The `openspec` arm's `setup.sh` SHALL refuse a Node older than 22.20.0 and any `openspec --version` other than the arm's pin. It SHALL then install OpenSpec's skills for Claude Code into the work tree, naming the tool, the `core` profile and the project scope. It SHALL point OpenSpec's global configuration and data folders at the run's arm scratch directory, which is `CHRONOMETER_ARM_DIR`, or `<work directory>.arm` when that is unset, and SHALL refuse one that already exists. It SHALL fail unless the work tree then holds exactly the seven skills of that profile.

#### Scenario: Setup installs the seven core skills
- **WHEN** `setup.sh` runs in a fresh work tree with OpenSpec 2.3.0 and Node 22.20.0
- **THEN** `.claude/skills/` holds `openspec`, `openspec-explore`, `openspec-propose`, `openspec-apply-change`, `openspec-archive-change`, `openspec-sync-specs` and `openspec-update-change`, and no other skill
- **AND** they are part of the scaffold commit, so the graded diff does not contain them unless the arm edits them later

#### Scenario: Another OpenSpec version refuses the OpenSpec arm's setup
- **WHEN** the arm pins OpenSpec 2.3.0 and `openspec --version` prints 2.0.0
- **THEN** `setup.sh` exits non-zero, names both versions, and installs nothing

#### Scenario: A Node older than OpenSpec's floor refuses the OpenSpec arm's setup
- **WHEN** `node --version` prints `v22.13.0`
- **THEN** `setup.sh` exits non-zero and names both `22.13.0` and `22.20.0`

#### Scenario: A different skill set refuses setup
- **WHEN** the install leaves `.claude/skills/` without `openspec-archive-change`, or with a skill outside the seven
- **THEN** `setup.sh` exits non-zero and names each missing and each unexpected skill

#### Scenario: The runner's OpenSpec configuration is not used
- **WHEN** `setup.sh` runs on a runner whose home holds a global OpenSpec configuration
- **THEN** the install command receives configuration and data folders under the run's arm scratch directory, names the profile and the scope itself, and writes no file under the runner's home

#### Scenario: Setup run by hand keeps its scratch outside the work tree
- **WHEN** `setup.sh` runs with `CHRONOMETER_ARM_DIR` unset
- **THEN** the configuration and data folders are under `<work directory>.arm`, and the work tree holds neither

#### Scenario: A scratch directory from an earlier run refuses setup
- **WHEN** the arm scratch directory already exists
- **THEN** `setup.sh` exits non-zero, names the directory, and installs nothing

### Requirement: OpenSpec arm steps
The `openspec` arm SHALL plan and then implement, as the `plan-mode` arm does, in three `claude` steps. Each is a skill called with a leading `/`. Explore, given the task's brief, and propose, which resumes the explore session, are the planning. Apply, in a new session and naming `{change}`, is the implementation, and the last step. The arm SHALL have no archive step. `{change}` is the last segment of the one new directory under `openspec/changes/`. The arm SHALL load no plugin and SHALL expect the skills `openspec` and `openspec-*`.

#### Scenario: Propose continues the explore session
- **WHEN** the explore step ends
- **THEN** the propose step's `claude` spawn resumes the explore step's session, and the apply step starts a session of its own

#### Scenario: The new change names the apply step
- **WHEN** the propose step leaves exactly one new directory, `openspec/changes/add-menu-notes/`
- **THEN** the apply step's prompt is `/openspec-apply-change add-menu-notes`
- **AND** the `openspec/changes/archive` folder that setup committed is not counted as a new change

#### Scenario: No change after propose stalls the run
- **WHEN** the propose step leaves no new directory under `openspec/changes/`
- **THEN** the run is `stalled` with a reason naming `{change}` and zero matches, and the apply step does not spawn

#### Scenario: The run ends at the implementation
- **WHEN** the apply step ends with every task complete
- **THEN** no further `claude` step is spawned, and the run is captured and graded

#### Scenario: The seven skills pass the fired check
- **WHEN** the first step's `system/init` lists the seven OpenSpec skills beside the built-in ones
- **THEN** the run is not a `harness_failure` on account of a skill outside the arm, the skill named `openspec` included

### Requirement: OpenSpec apply repeats until its tasks are complete
The `openspec` arm's apply step SHALL repeat, at most three times, until its reply reports every task complete: a count of the form `N/N tasks complete`, or the heading `Implementation Complete`. Each repeat SHALL resume the apply session with a prompt that says no human is available and tells it to take its own recommended answer and continue until every task is checked. That prompt SHALL hold no template token, because the driver sends a continue prompt as written; the resumed session already knows the change.

#### Scenario: A paused apply is resumed
- **WHEN** the apply step's reply reads `4/7 tasks complete` and ends with a question, after the step changed files
- **THEN** the driver resumes the same session with the arm's continue prompt exactly as `arm.json` holds it, with no brace token in it, and the row counts one repeat

#### Scenario: A finished apply moves on
- **WHEN** the apply step's reply reads `7/7 tasks complete`
- **THEN** the driver does not repeat the step, and the run's steps are over

#### Scenario: A partial count is not complete
- **WHEN** the apply step's reply reads `7/17 tasks complete`
- **THEN** the predicate is not met

#### Scenario: An apply that never finishes stalls the run
- **WHEN** the reply still reports unfinished tasks after three repeats
- **THEN** the run is `stalled` with a `repeat:` reason

### Requirement: OpenSpec workflow completeness
The `openspec` arm's workflow SHALL count as complete when the change was implemented. Its workflow evidence and its task list SHALL both be `openspec/changes/**/tasks.md`: the list the propose step writes and the apply step checks off.

#### Scenario: An implemented change completes the workflow
- **WHEN** a run ends with `openspec/changes/add-menu-notes/tasks.md` in its tree and all 7 of its tasks checked
- **THEN** the `workflow-complete` criterion passes

#### Scenario: A change that was only planned does not
- **WHEN** a run ends with that file in its tree and none of its tasks checked
- **THEN** the `workflow-complete` criterion fails and names the file and `0/7`

#### Scenario: A run that wrote no change does not
- **WHEN** a run ends with no `tasks.md` under `openspec/changes/`
- **THEN** the `workflow-complete` criterion fails and names the unmatched glob

#### Scenario: A change archived unasked still counts
- **WHEN** a run ends with every task checked in `openspec/changes/archive/2026-12-14-add-menu-notes/tasks.md`
- **THEN** the `workflow-complete` criterion passes

### Requirement: OpenSpec autonomy lines and recorded departures
The `openspec` arm's arm-specific autonomy lines SHALL pre-answer only the gates OpenSpec's skills document. Explore writes no file and ends with a recommendation. Propose records an assumption instead of asking. Apply takes its recommended option and continues, and stops once every task is checked, without archiving the change or syncing its specs. `NOTES.md` SHALL name each place the recipe departs from OpenSpec's published flow.

#### Scenario: The autonomy lines name the three stages and nothing else
- **WHEN** the arm-specific section of the arm's `CLAUDE.append.md` is read
- **THEN** it holds one line each for explore, propose and apply, and no line about what to build or how to test it

#### Scenario: Departures are recorded
- **WHEN** `arms/openspec/NOTES.md` is read
- **THEN** it names the session each step runs in, the missing archive step and why, the apply repeat and its predicate, the install's own configuration folders, and each pre-answered gate
