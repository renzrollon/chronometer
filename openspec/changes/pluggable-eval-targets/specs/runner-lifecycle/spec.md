# Spec Delta

## MODIFIED Requirements

### Requirement: Environment checks
The doctor SHALL check that:
- `CHRONOMETER_DISPOSABLE_RUNNER` is `1`;
- the phase's authentication variable is set and non-empty;
- `DISABLE_UPDATES` is `1`;
- the login profile adds none of the authentication variable, `ANTHROPIC_*`, other `CLAUDE_*` variables or the checkout variable of any declared target, such as `KETTLE_REPO`, to the environment it was given.

#### Scenario: Missing disposable marker fails
- **WHEN** `CHRONOMETER_DISPOSABLE_RUNNER` is unset
- **THEN** the disposable-marker row fails and says the driver would refuse every phase

#### Scenario: A profile export fails
- **WHEN** the login profile exports `KETTLE_REPO`
- **THEN** the login-environment row fails and names `KETTLE_REPO`

#### Scenario: Another target's checkout variable fails too
- **WHEN** the login profile exports `GRIDDLE_REPO`, and the phase lists kettle tasks only
- **THEN** the login-environment row fails and names `GRIDDLE_REPO`

### Requirement: Tool requirements
`claude` SHALL equal the phase CLI pin. uv and openspec SHALL equal the pin an in-scope arm declares, or merely be present when no arm declares one. They are `n/a` when no arm in scope needs them. `jscpd`, `knip` and `eslint` SHALL equal their grader pins. `node` SHALL meet the highest Node floor among the harness and the targets of the tasks in scope, and the row SHALL say which of them set that floor. `git` SHALL be present.

#### Scenario: A static tool at another version fails
- **WHEN** `eslint --version` on the doctor's own `PATH` prints a version other than the grader pin
- **THEN** the `eslint` row fails and names both versions

#### Scenario: A tool no arm in scope needs is not applicable
- **WHEN** the phase's arms are `vibe` and `plan-mode`
- **THEN** the `uv` and `openspec` rows are `n/a`, with a reason naming the arms that would need them

#### Scenario: A target raises the Node floor
- **WHEN** the doctor is given a phase that lists a task of a target whose Node floor is 26, and `node --version` reports 22
- **THEN** the `node` row fails and names 26, the target that needs it and the version found

### Requirement: Target checkout holds the pinned refs
The doctor SHALL print one row, `target.<name>`, for each declared target, in name order. For a target that a task in scope uses, it SHALL resolve the checkout the harness would use and check that it exists and that every ref and commit the target's declaration and the in-scope tasks name resolves. For kettle that means `demo-baseline` resolves to the pinned baseline commit and the task source commit resolves. For a target no task in scope uses, the row SHALL be `n/a` with that reason. It SHALL run only read-only git commands against a checkout.

#### Scenario: A single-branch clone is caught
- **WHEN** the kettle checkout holds `demo-baseline` but not `4a65c70`
- **THEN** the target row fails, names `4a65c70` as missing, and says to clone with every branch

#### Scenario: The checkout is left unchanged
- **WHEN** the doctor has run against a kettle checkout
- **THEN** that checkout's refs, index and working tree are byte-identical to before

#### Scenario: One row per declared target
- **WHEN** the doctor is given a phase whose tasks use two targets
- **THEN** it prints `target.<name>` for each, and a failure in one does not hide the other

#### Scenario: A target no task in scope uses is not applicable
- **WHEN** the doctor runs over the shipped phases, which list kettle tasks only
- **THEN** `target.kettle` is checked, and `target.griddle` is `n/a` with the reason that no task in scope uses it

## ADDED Requirements

### Requirement: Dependency cache row
For each declared target that declares an install, the doctor SHALL print a row, `deps.<name>`. It passes only when a dependency cache entry exists for every in-scope task's snapshot. A failing row SHALL name the missing keys and the command that installs each. The row SHALL be `n/a` when no task in scope uses the target. A target that declares no install has no such row.

#### Scenario: A missing entry fails with the command
- **WHEN** a phase lists a task of a target that declares an install and no cache entry exists for its snapshot
- **THEN** the dependency row fails and names `node bin/targets.mjs install <target> --task <id>`

#### Scenario: Kettle has no dependency row
- **WHEN** the doctor runs over the shipped phases
- **THEN** no `deps.kettle` row is printed, and `deps.griddle` is `n/a` with the reason that no task in scope uses it

### Requirement: Dependency keys are read without writing
To check the dependency row, the doctor SHALL install nothing and build no snapshot. It SHALL compute each key for this platform, CPU and the major version of the `node` that would run the tests, from the built snapshot when there is one and otherwise from the task's starting commit with read-only git commands. When neither exists, the row SHALL be `unobserved`.

#### Scenario: An unbuilt snapshot does not hide a missing entry
- **WHEN** a task's snapshot is not built and its target checkout holds the starting commit
- **THEN** the doctor reads the install input files from that commit, computes the same key a built snapshot would give, and writes nothing

#### Scenario: Neither a snapshot nor a checkout
- **WHEN** a task's snapshot is not built and its target checkout is missing
- **THEN** the dependency row is `unobserved`, with a reason naming the command that builds the snapshot

#### Scenario: The key follows the Node that runs the tests
- **WHEN** the `node` on the grading `PATH` is version 26 and the doctor itself runs under another major version
- **THEN** the key the doctor looks for ends in `node26`
