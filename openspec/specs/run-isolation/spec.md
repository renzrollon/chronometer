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

#### Scenario: History holds only the baseline before the scaffold
- **WHEN** a run's work directory has been created and before the arm's scaffold runs
- **THEN** `git log --all` there lists exactly one commit, `git remote` prints nothing, and `.git` is a directory, not a file

#### Scenario: Baseline commit is reproducible
- **WHEN** the same snapshot is initialised twice, and the user's global git config sets `commit.gpgsign=true`
- **THEN** both `baseline` commits have the same SHA

#### Scenario: Work root inside this repository is refused
- **WHEN** the configured work root resolves, after following symlinks, to this repository or a path inside it
- **THEN** the driver refuses to start and names the resolved path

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
