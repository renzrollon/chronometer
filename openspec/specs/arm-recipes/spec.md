# arm-recipes Specification

## Purpose
Defines how each workflow is installed, scaffolded and prompted. All of this is fixed before any run, so no arm is tuned after its results are seen and every arm follows its own published instructions.

## Requirements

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

Every `arm.json` source SHALL pin a full 40-character commit SHA, not a branch or tag. That SHA SHALL match the revision named in the eval plan. The one exception is `interlock`: its revision is the release this requirement names, v1.27.0+2bfb930, which is later than the plan's. For `pstack`, the SHA SHALL be the upstream commit that ships the plan's version, v0.15.28, as a Claude Code build (decision D10).

`vibe`, `plan-mode` and `openspec` SHALL declare no source. `openspec` takes its workflow from the OpenSpec CLI, which it pins by version.

No two arms SHALL pin different versions of the same tool, because one binary on the runner serves every arm. A probe an arm declares SHALL be a readiness probe the harness provides, which is a probe whose verdict records a pass or a fail. An arm that declares a task list SHALL also declare evidence. The catalog validator SHALL report each of these faults with the arms and the values involved. It SHALL also report, by name, a directory under `arms/` that is not one of the arms above.

#### Scenario: Pins match the plan
- **WHEN** the catalog validator reads every `arm.json`
- **THEN** each external arm's pin is:
  - `interlock`: `2bfb9304a43b40357caad199ec434fd1bb9e2562` (v1.27.0+2bfb930)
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

### Requirement: Shared autonomy block
Every arm's `CLAUDE.append.md` SHALL use one shared skeleton. The skeleton says no human is available, tells the arm to take its own recommended answer and record it, and forbids pushing, opening pull requests or creating worktrees. Arm-specific lines SHALL only pre-answer that arm's documented gates, or state a departure from the pack's published flow that the arm's `NOTES.md` names with its reason.

#### Scenario: Skeleton is identical across arms
- **WHEN** the validator removes each file's arm-specific section
- **THEN** the remaining text is byte-identical across every arm

#### Scenario: A line that departs from the flow is on record
- **WHEN** the `mattpocock` arm-specific section asks for the work to be committed before the code review
- **THEN** the arm's `NOTES.md` names that departure and its reason, that the review compares its fixed point with `HEAD`

### Requirement: Scaffold commit is the grading base
Each run SHALL check out the arm's declared work branch, if it has one. It SHALL then execute the arm's `setup.sh` in the fresh work directory. It SHALL append to `CLAUDE.md` the session note of the task's target, when the target has one (see `eval-targets`), then the target's note for a copy without the living specs, when the run's living specs are withheld and the target has that note, and then the arm's `CLAUDE.append.md`, and commit the result as `scaffold: <arm>`. That commit's SHA SHALL be recorded as the run's grading base. `vibe` and `plan-mode` SHALL scaffold nothing of their own but the autonomy block.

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

#### Scenario: The second note follows the session note
- **WHEN** an arm is scaffolded for a griddle task in a run whose living specs are withheld
- **THEN** the committed `CLAUDE.md` holds the repository's own text, then the session note, then the note for a copy without the living specs, then the arm's block, with one blank line between them
- **AND** the graded diff holds neither note

#### Scenario: A kept run has no second note
- **WHEN** an arm is scaffolded for a griddle task in a run whose living specs are kept, or in a phase without `livingSpecsFor`
- **THEN** the committed `CLAUDE.md` is byte-identical to the one the same recipe gave before this change

### Requirement: Arm-specific recipe facts
The arm recipes SHALL encode the per-arm facts in plan §2 and its appendix, as this table amends them. Every arm except `vibe` SHALL declare workflow evidence: the globs its workflow writes before it implements.

| Arm | Recipe |
|---|---|
| `interlock` | Load with `--plugin-dir` and put the clone's `cli/` first on `PATH`. Setup fails unless the clone holds an executable `cli/interlock-run`, unless `node --version` is at least 22.20.0, the Node that OpenSpec 2.3.0 declares, and unless `openspec --version` prints the arm's pin, 2.3.0. Steps: `/interlock:spec`; a resume that resolves `needs_human` rows; then `interlock-run {change} --host claude`. `{change}` is the last segment of the one new directory under `openspec/changes/`. |
| `mattpocock` | One `-p` call per command. grill-with-docs repeats until its reply holds the line that says a shared understanding was reached. to-spec and to-tickets resume that session, and each repeats until the file the README says that command writes exists. `implement` runs in a fresh session, names `{specFile}`, the one new spec file, and the tickets beside it, and repeats until every acceptance criterion of every ticket is ticked. Uses the local-markdown tracker. Code review is named `mattpocock-skills:code-review`; its fixed point is pre-answered, and the work is committed before the review, because the review compares the fixed point with `HEAD`. Never `--bare`. |
| `pstack` | Load with `--plugin-dir <clone>/harness/pstack/claude-code`. One `/pstack:poteto-mode` step that grants autonomy and pre-approves comment removal. Never "run until done". |
| `superpowers` | Load with `--plugin-dir`. Set `SUPERPOWERS_DISABLE_TELEMETRY=1`. Work on branch `eval/{task}`. Declares no bootstrap marker, because the SessionStart hook adds its text to the context and leaves nothing in an assistant turn. The arm-specific block pre-answers the design approval, the visual companion (declined), the plan review, the worktree preference (none: work in place), the execution method (subagent-driven), a baseline-test failure, and the finish menu (keep the branch as-is, reported in the skill's own words). Steps: `/superpowers:brainstorming` with the brief, whose `repeatUntil` is the glob `docs/superpowers/plans/*.md`; then a resumed step that approves `{planFile}`, the one new plan file, and asks for implementation, repeating until the result holds the finishing skill's report that it keeps the branch. |
| `spec-kit` | Five steps: specify, plan, tasks, implement, converge. The tests-required wording is in every step. Implement repeats until every task in `specs/*/tasks.md` is checked, for at most three rounds. Converge repeats with an implement continue prompt, for at most three rounds. |
| `plan-mode` | A step with `permissionMode: "plan"`, then a resumed implement step in the phase's mode. The implement step names `{planFile}`, the one plan file under `{cfg}/plans/`. |

#### Scenario: Each repeating step names its predicate and continue prompt
- **WHEN** the validator reads a step that resumes until a condition holds
- **THEN** the step declares that condition as a path glob, a task list whose every task is checked, or a result-text pattern, a maximum repeat count, and its own continue prompt

#### Scenario: Superpowers implements its plan
- **WHEN** a superpowers run's first step ends with exactly one new file under `docs/superpowers/plans/`
- **THEN** the second step resumes the session with a prompt naming that file, and repeats with the arm's continue prompt until the result holds `Keeping branch`, at most three times
- **AND** the menu line `3. Keep the branch as-is` alone does not end the step

#### Scenario: Plan mode runs in plan mode
- **WHEN** the plan-mode arm runs in a phase whose mode is `bypassPermissions`
- **THEN** its first `claude` spawn carries `--permission-mode plan`, its second carries `--permission-mode bypassPermissions`, and the row records both

#### Scenario: Resumed steps are counted once
- **WHEN** a plan-mode run finishes its resumed second step
- **THEN** the run's cost and tokens come from the transcript recompute, which counts each message once. The envelope cross-check takes the second step's result alone, because a resumed result already totals the whole conversation.

#### Scenario: The shell step runs the clone's interlock-run
- **WHEN** the interlock arm's shell step runs `interlock-run {change} --host claude`, and the driver's own `PATH` also holds an `interlock-run` of another release
- **THEN** the command that runs is the clone's `cli/interlock-run`, because the driver puts the clone's `cli/` first on the `PATH` it hands to every child of the run

#### Scenario: A clone without the pinned binaries refuses setup
- **WHEN** the clone holds no executable `interlock-run` in the directory the arm puts first on `PATH`
- **THEN** `setup.sh` exits non-zero and names the missing path, the run is `harness_failure` with reason `setup: exit 1`, and no step spawns

#### Scenario: Another OpenSpec version refuses Interlock's setup
- **WHEN** the interlock arm pins OpenSpec 2.3.0 and `openspec --version` prints 2.0.0
- **THEN** `setup.sh` exits non-zero and names both versions

#### Scenario: A Node older than OpenSpec's floor refuses Interlock's setup
- **WHEN** the interlock arm pins OpenSpec 2.3.0, which declares Node 22.20.0 or newer, and `node --version` prints `v22.13.0`
- **THEN** `setup.sh` exits non-zero and names both `22.13.0` and `22.20.0`

#### Scenario: A plan that already exists is not asked for again
- **WHEN** the superpowers arm's first call ends with the plan file written
- **THEN** no continue prompt is sent in that step, and the next prompt is the approval of the plan

#### Scenario: A shown interview round does not end the interview
- **WHEN** the mattpocock arm's first call ends with a round of questions and no closing line
- **THEN** the driver resumes the session with the arm's continue prompt, which accepts every recommended answer, and a `GLOSSARY.md` written meanwhile does not end the step

#### Scenario: The mattpocock arm implements in place
- **WHEN** the mattpocock arm's recipe is read
- **THEN** its last step calls `/mattpocock-skills:implement`, and no step calls `implement-spec`, whose instructions need a worktree for each ticket

#### Scenario: A superpowers run is not failed for a missing marker
- **WHEN** a superpowers run's first step lists the plugin and its skills in `system/init`, and no assistant turn calls the `using-superpowers` skill
- **THEN** the fired check passes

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
The `openspec` arm's apply step SHALL repeat, at most three times, until every task is checked: its `repeatUntil` is `tasksChecked` on `openspec/changes/**/tasks.md`, the arm's task list. The wording of the reply SHALL NOT decide it. Each repeat SHALL resume the apply session with a prompt that says no human is available and tells it to take its own recommended answer and continue until every task is checked. That prompt SHALL hold no template token, because the driver sends a continue prompt as written; the resumed session already knows the change.

#### Scenario: A paused apply is resumed
- **WHEN** the apply step leaves 4 of 7 tasks checked and ends with a question, after the step changed files
- **THEN** the driver resumes the same session with the arm's continue prompt exactly as `arm.json` holds it, with no brace token in it, and the row counts one repeat

#### Scenario: A finished apply moves on
- **WHEN** the apply step leaves all 7 tasks checked, whatever its reply says (`7/7 tasks complete`, or `9 of 9`)
- **THEN** the driver does not repeat the step, and the run's steps are over

#### Scenario: A claimed completion over an open box is not complete
- **WHEN** the apply step's reply reads `## Implementation Complete` while 5 of 7 tasks are checked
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

### Requirement: Arms name their stages
A step MAY declare a stage name. An arm that names one step's stage SHALL name every step's, and no two steps of one arm SHALL share a name. Every arm but `pstack` SHALL name theirs: `vibe` has `implement`; `plan-mode` has `plan` and `implement`; `openspec` has `explore`, `propose` and `apply`; `interlock` has `spec`, `resolve` and `ship`; `spec-kit` has `specify`, `plan`, `tasks`, `implement` and `converge`; `superpowers` has `plan` and `implement`; `mattpocock` has `grill`, `spec`, `tickets` and `implement`. The driver SHALL record each step's stage name on that step's record in the run's row.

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

#### Scenario: The three pack arms name their stages
- **WHEN** the catalog validator reads the `arm.json` of `spec-kit`, `superpowers` and `mattpocock`
- **THEN** every step of each holds one of the names above, in that order

### Requirement: Arms say whether their workflow commits
Every arm but `pstack` SHALL declare whether its workflow ends in a commit. `interlock` SHALL declare that it does, because `interlock-run` commits unless it is told not to. `superpowers` and `mattpocock` SHALL declare that theirs does, because their skills tell the implementer to commit. `vibe`, `plan-mode`, `openspec` and `spec-kit` SHALL declare that theirs does not, because nothing in their recipes asks for a commit. The catalog validator SHALL refuse a declaration that is neither `true` nor `false`.

#### Scenario: The declarations of the four arms
- **WHEN** the catalog validator reads the four arms' `arm.json`
- **THEN** `interlock` declares a workflow that commits, and `vibe`, `plan-mode` and `openspec` declare one that does not

#### Scenario: A value that is not a yes or a no is refused
- **WHEN** an `arm.json` declares its commit as `"sometimes"`
- **THEN** the catalog validator fails and names the arm and the value

#### Scenario: The declarations of the three pack arms
- **WHEN** the catalog validator reads the `arm.json` of `spec-kit`, `superpowers` and `mattpocock`
- **THEN** `superpowers` and `mattpocock` declare a workflow that commits, and `spec-kit` declares one that does not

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

### Requirement: Pack arms declare readiness probes
The three pack arms SHALL each declare the readiness probes their recipe depends on, so that every phase that lists one waits for them (see `phase-zero-probes`). `spec-kit` SHALL declare `project-skill` and `spec-kit-chain`; `superpowers` SHALL declare `plugin-slash` and `superpowers-chain`; `mattpocock` SHALL declare `plugin-slash-user-only` and `mattpocock-chain`.

#### Scenario: The catalog accepts the declarations
- **WHEN** the catalog validator reads the three `arm.json` files
- **THEN** it reports no problem for any of them

#### Scenario: A phase that lists a pack waits for its chain
- **WHEN** the phase `packs-smoke` lists `superpowers` and `probes/superpowers-chain/` holds no verdict
- **THEN** the driver refuses the phase before any run and names `superpowers`, `superpowers-chain` and `node bin/probe.mjs superpowers-chain --phase packs-smoke`

### Requirement: Spec-kit setup leaves only real tasks in the task template
The `spec-kit` arm's `setup.sh` SHALL rewrite the legend line of the installed task template that a task counter reads as an unfinished task, so that it keeps its meaning and is no longer counted. It SHALL fail when the template does not hold that line exactly once, because the pack then changed and the recipe has to be read again.

#### Scenario: The legend is not a task
- **WHEN** `setup.sh` has run and the harness counts the tasks of `.specify/templates/tasks-template.md`
- **THEN** every counted line is one of the template's numbered sample tasks, and the legend for the `[P]` mark is still in the file

#### Scenario: A template without the line refuses setup
- **WHEN** the installed template holds no such legend line, or holds it twice
- **THEN** `setup.sh` exits non-zero and names the file and the line it looked for

### Requirement: Spec-kit constitution names the task's target
The constitution that the `spec-kit` arm's `setup.sh` writes SHALL name the repository's own instruction file for conventions, and the test command and the directory it runs in from the task's target. It SHALL restate no target's conventions. Setup SHALL refuse a target project directory that is not set.

#### Scenario: A griddle task
- **WHEN** `setup.sh` runs with `CHRONOMETER_TARGET_PROJECT_DIR=hub`
- **THEN** the constitution names `CLAUDE.md` and `npm test` in `hub`, and holds no kettle convention

#### Scenario: A kettle task
- **WHEN** `setup.sh` runs with `CHRONOMETER_TARGET_PROJECT_DIR=.`
- **THEN** the constitution names `CLAUDE.md` and `npm test` in the repository root

#### Scenario: Setup run by hand without the variable refuses
- **WHEN** `setup.sh` runs with `CHRONOMETER_TARGET_PROJECT_DIR` unset
- **THEN** it exits non-zero and names that variable

### Requirement: Spec-kit workflow completeness
The `spec-kit` arm's workflow SHALL count as complete when every task was implemented: its task list SHALL be `specs/*/tasks.md`, the list its tasks step writes, its implement step checks off and its converge step may extend.

#### Scenario: An implemented feature completes the workflow
- **WHEN** a run ends with a plan and a `tasks.md` under `specs/001-menu-notes/` and every task marked `[X]`
- **THEN** the `workflow-complete` criterion passes

#### Scenario: Tasks that converge appended still count
- **WHEN** converge appended two tasks and a run ends with them unchecked
- **THEN** the `workflow-complete` criterion fails and names the file and the counts

#### Scenario: A checklist is not a task list
- **WHEN** `specs/001-menu-notes/checklists/requirements.md` holds unchecked items and every task of `tasks.md` is checked
- **THEN** the `workflow-complete` criterion passes

### Requirement: Mattpocock tickets have a closed state
The pack says that a ticket is resolved "the way the issue tracker closes work", and its local-markdown tracker document does not say how. The `mattpocock` arm's `setup.sh` SHALL add that convention to the tracker document it installs: every ticket carries its acceptance criteria as checkboxes, at least one; each criterion that holds is ticked, and the ticket's status line then reads `resolved`. A criterion that does not hold stays unticked.

#### Scenario: The tracker document says how a ticket closes
- **WHEN** `setup.sh` has run
- **THEN** `docs/agents/issue-tracker.md` holds the pack's own text unchanged, followed by a section that asks for at least one acceptance criterion as a checkbox in every ticket and says how a ticket is closed
- **AND** it is part of the scaffold commit, so the graded diff does not contain it

### Requirement: Mattpocock workflow completeness
The `mattpocock` arm's workflow SHALL count as complete when every acceptance criterion of every ticket is ticked. Its task list SHALL be `.scratch/*/issues/*.md`, the tickets its tickets step writes, and the repeat of its implement step SHALL read the same files. Completeness reads the checkboxes only, not the status line: a ticket whose criteria are all ticked counts as closed whatever its status says, and a ticket with no checkbox fails the criterion, as a task list file with no task does.

#### Scenario: Closed tickets complete the workflow
- **WHEN** a run ends with a spec, three tickets beside it and every acceptance criterion of each ticked
- **THEN** the `workflow-complete` criterion passes

#### Scenario: One open ticket does not
- **WHEN** one of the three tickets still holds an unticked criterion
- **THEN** the `workflow-complete` criterion fails and names that ticket's file and its counts

#### Scenario: The status line is not read
- **WHEN** every criterion of every ticket is ticked and one ticket's status line still reads `ready-for-agent`
- **THEN** the `workflow-complete` criterion passes

### Requirement: Superpowers workflow completeness covers the plan only
The `superpowers` arm SHALL declare no task list, because its executors never tick the plan's boxes and delete their own progress file when they finish. Its evidence SHALL be the plan file. `workflow-complete` then says that the plan was written, as it does for `plan-mode`.

#### Scenario: Unticked plan boxes do not fail a finished run
- **WHEN** a run ends with its one plan file holding 30 unticked steps and the work committed
- **THEN** the `workflow-complete` criterion passes

### Requirement: The packs that commit have a git identity
The `setup.sh` of `superpowers` and of `mattpocock` SHALL set a git identity in the configuration of the work repository, because a run has none of its own and the reviews of both packs compare commits. It SHALL leave no file in the graded diff.

#### Scenario: A commit on a runner with no identity
- **WHEN** `setup.sh` has run and the arm calls `git commit` on an account with no global git identity
- **THEN** the commit is made, by `chronometer <eval@chronometer.invalid>`

### Requirement: Pack arms record their departures
Each pack arm's `NOTES.md` SHALL name every place where its recipe departs from the pack's published flow, with the reason, and what stays unobserved until its probes have run.

#### Scenario: The departures are named
- **WHEN** the three `NOTES.md` files are read
- **THEN** spec-kit's names the rewritten legend line and the constitution; superpowers' names the skill called by name, the missing marker and the work in place; and mattpocock's names `implement` in place of `implement-spec`, the one session for all tickets, the commit before the code review, the closing line and the ticket convention, each with its reason
