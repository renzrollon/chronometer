# run-isolation Specification

## Purpose
Guarantees that every eval run starts from the same clean state, so a difference between arms is the workflow and not leftover configuration, skills, credentials, history or a different CLI or model.

## Requirements

### Requirement: Fresh configuration directory per run
The harness SHALL create a new, empty `CLAUDE_CONFIG_DIR` under the system temporary directory for every run. It SHALL pass that directory to every `claude` invocation in the run and SHALL never reuse it for another run. Every invocation SHALL also set `CLAUDE_CODE_DISABLE_AUTO_MEMORY=1` and `DISABLE_UPDATES=1` and pass `--strict-mcp-config`.

#### Scenario: Two runs never share a config directory
- **WHEN** the driver starts two runs, even of the same arm and task
- **THEN** each run's `claude` invocations receive a different `CLAUDE_CONFIG_DIR`, and neither directory existed before its run began

#### Scenario: User-level skills do not leak in
- **WHEN** a run starts on a machine whose own `~/.claude` holds user-level skills, plugins or memory
- **THEN** none of them appears in the run's `system/init` skills, plugins or agents list

### Requirement: Clean child environment
The harness SHALL spawn `claude` through a login shell whose environment contains only `HOME`, `USER`, `PATH`, `TERM`, one authentication variable, and the variables this capability names. Variables inherited from the calling process, including `ANTHROPIC_BASE_URL`, model overrides and `NODE_TEST_CONTEXT`, SHALL NOT reach the child.

#### Scenario: Gateway variables in the parent are dropped
- **WHEN** the driver runs with `ANTHROPIC_BASE_URL` and `ANTHROPIC_MODEL` set in its own environment
- **THEN** the spawned `claude` process's environment contains neither variable

#### Scenario: Exactly one authentication variable is passed
- **WHEN** a phase config names `CLAUDE_CODE_OAUTH_TOKEN` as its auth variable and both it and `ANTHROPIC_API_KEY` are set in the parent
- **THEN** only `CLAUDE_CODE_OAUTH_TOKEN` reaches the child, and every run in the phase uses the same variable

#### Scenario: Missing authentication refuses the run
- **WHEN** the phase config's auth variable is unset or empty
- **THEN** the driver refuses to start the phase, says which variable is missing, and writes no run-ledger row

### Requirement: Fresh repository per run
Each run SHALL work in a new directory created from the task's snapshot by unpacking it, running `git init`, and making one commit named `baseline`. The work directory SHALL NOT be a git worktree, SHALL have no remotes, SHALL share no object store with any other repository, and SHALL resolve outside this repository. The driver's own git commands SHALL run with global and system git configuration disabled. Building the same snapshot then always gives the same `baseline` commit SHA.

When a run's living specs are withheld (`run-driver`, "Living specs for named arms"), the withheld directories SHALL be removed from the unpacked copy before `git init`, so that no commit, object or file of the work directory holds a path under them. The snapshot itself SHALL NOT change. Building the same snapshot with the same withheld directories always gives the same `baseline` commit SHA, and building it with none gives the SHA it gave before this change.

#### Scenario: History holds only the baseline before the scaffold
- **WHEN** a run's work directory has been created and before the arm's scaffold runs
- **THEN** `git log --all` there lists exactly one commit, `git remote` prints nothing, and `.git` is a directory, not a file

#### Scenario: Baseline commit is reproducible
- **WHEN** the same snapshot is initialised twice, and the user's global git config sets `commit.gpgsign=true`
- **THEN** both `baseline` commits have the same SHA

#### Scenario: Work root inside this repository is refused
- **WHEN** the configured work root resolves, after following symlinks, to this repository or a path inside it
- **THEN** the driver refuses to start and names the resolved path

#### Scenario: Withheld directories are in no commit
- **WHEN** a work directory has been created with `openspec` withheld
- **THEN** it holds no path under `openspec/`, `git ls-tree -r` of its `baseline` commit lists none, and `git log --all` lists exactly one commit

#### Scenario: Two groups have two baselines
- **WHEN** the same snapshot is initialised once with `openspec` withheld and once with nothing withheld
- **THEN** the two `baseline` commits have different SHAs, and the second equals the SHA the snapshot gave before this change

#### Scenario: A withheld baseline is reproducible
- **WHEN** the same snapshot is initialised twice with `openspec` withheld
- **THEN** both `baseline` commits have the same SHA

#### Scenario: The snapshot is left whole
- **WHEN** a work directory has been created with `openspec` withheld
- **THEN** the snapshot it was unpacked from still holds every file under `openspec/`, byte for byte

### Requirement: Permission mode guard
Every step of every run in a phase SHALL use the phase's single permission mode. The one exception is a step that declares `permissionMode: "plan"`: that step alone runs in plan mode. `plan` SHALL be the only step-level override the catalog accepts. A phase's permission mode SHALL be `bypassPermissions`, and the driver SHALL refuse a phase that names any other mode. The driver SHALL also refuse to start a phase whose permission mode is `bypassPermissions` unless the environment variable `CHRONOMETER_DISPOSABLE_RUNNER` equals `1`.

#### Scenario: Other phase modes are refused
- **WHEN** a phase config sets `permissionMode` to `dontAsk`
- **THEN** the driver exits non-zero before any `claude` call and names the only accepted mode

#### Scenario: Bypass refused on an undeclared machine
- **WHEN** a phase config sets `bypassPermissions` and `CHRONOMETER_DISPOSABLE_RUNNER` is unset
- **THEN** the driver exits non-zero before any `claude` call. The message explains that the marker declares the machine disposable, with egress limited to the API.

#### Scenario: Bypass allowed on a declared runner
- **WHEN** a phase config sets `bypassPermissions` and `CHRONOMETER_DISPOSABLE_RUNNER=1`
- **THEN** every step of every run in the phase that declares no override is invoked with `--permission-mode bypassPermissions`

#### Scenario: Only plan mode may override a step
- **WHEN** an `arm.json` step declares `permissionMode: "bypassPermissions"` or any value other than `plan`
- **THEN** catalog validation fails and names the arm and step

### Requirement: Pin assertion
Each run SHALL read the CLI version and session model from the first step's `system/init` event. If either differs from the phase's pinned values, the run SHALL be marked a harness failure: excluded from scores, recorded with the observed and expected values, and not retried.

#### Scenario: Model mismatch fails the run
- **WHEN** the phase pins `claude-opus-5-5` and `system/init.model` reports a different model
- **THEN** the driver stops the run after that step, records `harness_failure` with reason `model mismatch: expected claude-opus-5-5, got <observed>`, and keeps the row out of scored aggregates

#### Scenario: CLI version mismatch fails the run
- **WHEN** the phase pins CLI `2.1.307` and `system/init` reports another version
- **THEN** the run is recorded as `harness_failure` with both versions in the reason

### Requirement: Dependency copy per run
When a task's target declares an install, the driver SHALL place a dependency copy (see `eval-targets`) in the run's work tree after the `baseline` commit and before the arm's scaffold. The `baseline` commit SHA SHALL NOT depend on the copy. A copy that fails SHALL end the run as a setup failure (see `run-driver`).

#### Scenario: Baseline is the same with and without dependencies
- **WHEN** the same snapshot is initialised once for a run that gets a dependency copy and once for grading without one
- **THEN** both `baseline` commits have the same SHA

#### Scenario: A failed copy starts no step
- **WHEN** the dependency copy fails while a run's work tree is prepared
- **THEN** no step spawns, and the row is `harness_failure` with reason `setup: dependency copy failed`

#### Scenario: A target with no install gets nothing extra
- **WHEN** a run on kettle starts
- **THEN** its work tree holds exactly the snapshot's files and the `.git` directory before the arm's scaffold runs

### Requirement: The driver never commits the dependency copy
The driver's own commits, the scaffold and the end-of-run commit, SHALL never add the dependency directory, whatever the target's ignore rules say and whatever the arm did to the work tree's ignore files. A run whose own commits hold a path under the dependency directory fails integrity (see `outcome-grading`).

#### Scenario: Dependencies never reach the capture
- **WHEN** a run on a target that declares an install finishes, the arm committed nothing under the dependency directory, and the target's own ignore file does not list that directory
- **THEN** `diff.patch` and `run.bundle` hold no path under the dependency directory

#### Scenario: An arm that removes the ignore rule changes nothing
- **WHEN** an arm deletes every ignore rule in its work tree and leaves the tree dirty
- **THEN** the driver's end-of-run commit holds no path under the dependency directory

### Requirement: OpenSpec telemetry is off in every child
The harness SHALL set `OPENSPEC_TELEMETRY=0` in the environment of every child process it starts: `claude` steps, shell steps, an arm's `setup.sh`, probe steps, graders, the judge and the doctor's tool lookups. It SHALL be set last, so that no parent variable, phase or arm changes it. At OpenSpec 2.3.0 this one variable stops both the CLI's telemetry and its update check.

#### Scenario: A parent that enables telemetry is overridden
- **WHEN** the driver runs with `OPENSPEC_TELEMETRY=1` in its own environment
- **THEN** every `claude` step, shell step and `setup.sh` it starts sees `OPENSPEC_TELEMETRY=0`

#### Scenario: Probe children carry the switch
- **WHEN** a probe runs an arm's `setup.sh` and then a `claude` step, with `OPENSPEC_TELEMETRY=1` in its own environment
- **THEN** both processes see `OPENSPEC_TELEMETRY=0`

#### Scenario: Children without a token carry it too
- **WHEN** a grader runs the arm's own test suite, or the doctor asks `openspec` for its version
- **THEN** that process sees `OPENSPEC_TELEMETRY=0` and no authentication variable

### Requirement: A stored run rebuilds to the tree it started from
Rebuilding a stored run SHALL remove the directories that its `meta.json` records as withheld before making the `baseline` commit, and SHALL refuse, as before, when the rebuilt SHA differs from the recorded one. A `meta.json` whose `livingSpecs` is absent, null or `kept` SHALL rebuild from the whole snapshot. A directory that is absolute or leaves the work directory, and a record of any other shape, SHALL be refused before anything is created or removed.

#### Scenario: A withheld run is graded
- **WHEN** a stored run whose `meta.json` records `openspec` as withheld is rebuilt for grading
- **THEN** the rebuilt `baseline` has the recorded SHA, the checkout holds no path under `openspec/` that the arm did not create, and the graders run

#### Scenario: A run from before the field
- **WHEN** a stored run whose `meta.json` holds no `livingSpecs` is rebuilt
- **THEN** it rebuilds from the whole snapshot to its recorded `baseline`, as before this change

#### Scenario: A record that does not match the tree
- **WHEN** the `meta.json` of a withheld run is edited to record `kept`
- **THEN** the rebuild refuses with a baseline mismatch that names both SHAs, and nothing is graded

#### Scenario: A directory that leaves the work directory
- **WHEN** a `meta.json` records a withheld directory of `../other` or an absolute path
- **THEN** the rebuild refuses, names the entry, and creates and removes nothing

#### Scenario: A malformed record
- **WHEN** a `meta.json` holds a `livingSpecs` with an unknown state, with directories that are not a list of strings, or with an empty list
- **THEN** the rebuild refuses and names `livingSpecs`, before anything is created
