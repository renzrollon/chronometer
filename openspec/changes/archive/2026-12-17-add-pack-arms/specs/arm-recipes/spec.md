# Spec Delta

## ADDED Requirements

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

### Requirement: Pack arms record their departures
Each pack arm's `NOTES.md` SHALL name every place where its recipe departs from the pack's published flow, with the reason, and what stays unobserved until its probes have run.

#### Scenario: The departures are named
- **WHEN** the three `NOTES.md` files are read
- **THEN** spec-kit's names the rewritten legend line and the constitution; superpowers' names the skill called by name, the missing marker and the work in place; and mattpocock's names `implement` in place of `implement-spec`, the one session for all tickets, the commit before the code review, the closing line and the ticket convention, each with its reason

## MODIFIED Requirements

### Requirement: Shared autonomy block
Every arm's `CLAUDE.append.md` SHALL use one shared skeleton. The skeleton says no human is available, tells the arm to take its own recommended answer and record it, and forbids pushing, opening pull requests or creating worktrees. Arm-specific lines SHALL only pre-answer that arm's documented gates, or state a departure from the pack's published flow that the arm's `NOTES.md` names with its reason.

#### Scenario: Skeleton is identical across arms
- **WHEN** the validator removes each file's arm-specific section
- **THEN** the remaining text is byte-identical across every arm

#### Scenario: A line that departs from the flow is on record
- **WHEN** the `mattpocock` arm-specific section asks for the work to be committed before the code review
- **THEN** the arm's `NOTES.md` names that departure and its reason, that the review compares its fixed point with `HEAD`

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
