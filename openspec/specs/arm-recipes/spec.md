# arm-recipes Specification

## Purpose
Defines how each of the seven workflows is installed, scaffolded and prompted. All of this is fixed before any run, so no arm is tuned after its results are seen and every arm follows its own published instructions.

## Requirements

### Requirement: Seven pre-registered arms
The harness SHALL define the arms `interlock`, `mattpocock`, `pstack`, `superpowers`, `spec-kit`, `vibe` and `plan-mode`. Each SHALL have:
- `arm.json`, holding:
  - the source URL and pinned commit;
  - the load method;
  - an optional work branch;
  - declared discovery tokens;
  - workflow evidence globs;
  - the gate answer;
  - expected plugin and skill names;
  - ordered steps. Each step holds a prompt template or command, flags and a resume policy. It may also hold `permissionMode: "plan"`, and a `repeatUntil` with a predicate, a maximum and a continue prompt.
- `setup.sh`: the arm's scaffold step;
- `CLAUDE.append.md`: the eval-only autonomy block.

Every `arm.json` source SHALL pin a full 40-character commit SHA, not a branch or tag. That SHA SHALL match the revision named in the eval plan. The one exception is `interlock`: its revision is the release this requirement names, v1.24.0, which is later than the plan's. For `pstack`, the SHA SHALL be the upstream commit that ships the plan's version, v0.15.28, as a Claude Code build (decision D10).

#### Scenario: Pins match the plan
- **WHEN** the catalog validator reads every `arm.json`
- **THEN** each external arm's pin is:
  - `interlock`: `f7b29006eebaca82cd9e694186deef3be1562854` (v1.24.0, the commit the tag `v1.24.0` points at)
  - `mattpocock`: `49dd158d1076134a641b33efb035946536778336`
  - `superpowers`: `2ce8aa15d05bd57213e6f746f953aafb7ded7a8b` (v7.0.1)
  - `spec-kit`: `74be0a63e93c7087c5b06556b7561810d8f78a45` (v1.2.2)
  - `pstack`: `https://github.com/cursor/plugins` at `d457567332aa6989e753ea289f30ea2bfbc80bc0` (v0.15.28, the same version as the plan's mirror commit `e44668c`)
- **AND** `vibe` and `plan-mode` declare no source

#### Scenario: Unresolved source refuses setup
- **WHEN** an arm's `source.url` is null
- **THEN** that arm's `setup.sh` exits non-zero and names the missing field, and the driver refuses any phase that includes the arm

#### Scenario: Recipes are frozen once a phase has run
- **WHEN** `results/runs.jsonl` holds a row for an arm and that arm's `arm.json`, `setup.sh` or `CLAUDE.append.md` hash differs from the hash recorded in that row
- **THEN** the driver refuses to add rows for that arm to the same phase until the operator starts a new phase id

### Requirement: Shared autonomy block
Every arm's `CLAUDE.append.md` SHALL use one shared skeleton. The skeleton says no human is available, tells the arm to take its own recommended answer and record it, and forbids pushing, opening pull requests or creating worktrees. Arm-specific lines SHALL only pre-answer that arm's documented gates.

#### Scenario: Skeleton is identical across arms
- **WHEN** the validator removes each file's arm-specific section
- **THEN** the remaining text is byte-identical across all seven arms

### Requirement: Scaffold commit is the grading base
Each run SHALL check out the arm's declared work branch, if it has one. It SHALL then execute the arm's `setup.sh` in the fresh work directory, append `CLAUDE.append.md` to `CLAUDE.md`, and commit the result as `scaffold: <arm>`. That commit's SHA SHALL be recorded as the run's grading base. `vibe` and `plan-mode` SHALL scaffold only the autonomy block.

#### Scenario: Scaffold files are outside the scored diff
- **WHEN** the spec-kit arm's setup writes `.specify/`, `.claude/skills/speckit-*` and a one-line constitution
- **THEN** those files are in the scaffold commit, and the graded diff `<scaffold>..HEAD` does not contain them unless the arm edits them later

#### Scenario: Superpowers works on a named branch
- **WHEN** the superpowers arm, which declares branch `eval/{task}`, is scaffolded for task T3
- **THEN** the work directory is on branch `eval/T3` before the first step

### Requirement: Arm-specific recipe facts
The arm recipes SHALL encode the per-arm facts in plan §2 and its appendix, as this table amends them. Every arm except `vibe` SHALL declare workflow evidence: the globs its workflow writes before it implements.

| Arm | Recipe |
|---|---|
| `interlock` | Load with `--plugin-dir` and put the clone's `cli/` first on `PATH`. Setup fails unless the clone holds an executable `cli/interlock-run`, unless `node --version` is at least 22.20.0, the Node that OpenSpec 2.3.0 declares, and unless `openspec --version` prints the arm's pin, 2.3.0. Steps: `/interlock:spec`; a resume that resolves `needs_human` rows; then `interlock-run {change} --host claude`. `{change}` is the last segment of the one new directory under `openspec/changes/`. |
| `mattpocock` | One `-p` call per command, chained with `--resume`. grill-with-docs, to-spec and to-tickets each repeat until the file the README says that command writes exists. `implement-spec` runs in a fresh session and names `{specFile}`, the one new spec file. Uses the local-markdown tracker. Code review is named `mattpocock-skills:code-review`. Never `--bare`. |
| `pstack` | Load with `--plugin-dir <clone>/harness/pstack/claude-code`. One `/pstack:poteto-mode` step that grants autonomy and pre-approves comment removal. Never "run until done". |
| `superpowers` | Load with `--plugin-dir`. Set `SUPERPOWERS_DISABLE_TELEMETRY=1`. Work on branch `eval/{task}`. The arm-specific block pre-answers the design approval, the worktree preference (none: work in place), the execution method (subagent-driven), a baseline-test failure, and the finish menu (keep the branch as-is). Steps: the brief; a `--continue` step whose `repeatUntil` is the glob `docs/superpowers/plans/*.md`, with the continue prompt "Use your recommendation and continue."; then a `--continue` step that approves `{planFile}`, the one new plan file, and asks for implementation, repeating until the result shows the finishing skill's keep-the-branch option. |
| `spec-kit` | Five steps: specify, plan, tasks, implement, converge. The tests-required wording is in every step. Converge repeats with an implement continue prompt, for at most three rounds. |
| `plan-mode` | A step with `permissionMode: "plan"`, then a resumed implement step in the phase's mode. The implement step names `{planFile}`, the one plan file under `{cfg}/plans/`. |

#### Scenario: Each repeating step names its predicate and continue prompt
- **WHEN** the validator reads a step that resumes until a condition holds
- **THEN** the step declares that condition as a path glob or a result-text pattern, a maximum repeat count, and its own continue prompt

#### Scenario: Superpowers implements its plan
- **WHEN** a superpowers run's second step ends with exactly one new file under `docs/superpowers/plans/`
- **THEN** the third step continues the session with a prompt naming that file, and resumes with "Use your recommendation and continue." until the result shows the keep-the-branch option, at most three times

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
