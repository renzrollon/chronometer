# runner-lifecycle Specification

## Purpose
Lets an operator who is not the author prove that a new machine or OS user meets the disposable-runner contract before a phase spends anything, and remove everything the harness left on that machine afterwards.

## Requirements

### Requirement: Readiness report without a model call
`node bin/doctor.mjs [phase]` SHALL check every runner requirement in one pass and print one row per requirement. It SHALL NOT stop at the first failure. It SHALL NOT make a model call: the only `claude` invocation it makes is `claude --version`. It SHALL write nothing except one probe directory under each work root it checks, which it removes before exiting.

#### Scenario: Several problems are reported together
- **WHEN** the doctor runs on a machine where uv is missing, `CHRONOMETER_DISPOSABLE_RUNNER` is unset and the kettle checkout lacks `4a65c70`
- **THEN** the output lists a failing row for each of the three, and every other requirement still has its own row

#### Scenario: No model is called
- **WHEN** the doctor runs with a stub `claude` first on `PATH` that logs its argv
- **THEN** the stub's log holds only `--version` invocations

### Requirement: Row shape and exit code
Each row SHALL carry a stable id, the requirement in words, a status of `pass`, `fail`, `unobserved` or `n/a`, and a reason. A `fail` row SHALL also say how to fix it. The doctor SHALL end with a count per status, and SHALL exit 1 when any row is `fail` and 0 otherwise. A check that throws SHALL become that row's `unobserved`, with the error as its reason. A command line the doctor cannot use SHALL exit 2 before any row, naming the problem.

#### Scenario: A clean runner exits 0
- **WHEN** every row is `pass`, `n/a` or `unobserved`
- **THEN** the doctor prints the counts and exits 0

#### Scenario: One failure exits 1
- **WHEN** exactly one row is `fail`
- **THEN** the doctor exits 1, and that row's reason names what it found and what the requirement expects

#### Scenario: A crashing check does not stop the others
- **WHEN** neither `/bin/zsh` nor `/bin/bash` exists, so no login-shell lookup can run
- **THEN** every login-shell part of a row is `unobserved` with that reason, and every other row is still reported

#### Scenario: An unknown phase is a usage error
- **WHEN** `node bin/doctor.mjs no-such-phase` runs
- **THEN** it exits 2 and names `no-such-phase`, printing no rows

### Requirement: Secrets are never printed
The doctor SHALL NOT print the value of the phase's authentication variable, or of any variable it reports as present. It names variables only.

#### Scenario: The token is reported by name
- **WHEN** `CLAUDE_CODE_OAUTH_TOKEN` is set and also exported by the login profile
- **THEN** the output names `CLAUDE_CODE_OAUTH_TOKEN` and does not contain its value anywhere

### Requirement: Tools resolve where the runs resolve them
The doctor SHALL look up each tool in the environments the harness uses it from. For `claude`, `node`, `git`, `uv` and `openspec`, that is the doctor's own `PATH` and the login shell `claude` children start in, without the authentication variable. For `jscpd`, `knip` and `eslint` it is the doctor's own `PATH`, because the graders run there. Each row SHALL name the path and version found in each environment, and passes only when every required one meets the tool's requirement.

#### Scenario: A profile that shadows the pinned claude fails
- **WHEN** the parent `PATH` finds `claude` 2.1.307 but the login profile puts an older `claude` first
- **THEN** the `claude` row fails and names both paths and versions beside the pin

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

### Requirement: Account checks
The doctor SHALL check that it is not running as root. It SHALL also check that every other user's home folder beside its own is unreadable, skipping shared system folders such as macOS `Shared` and `Guest`.

#### Scenario: Root is refused
- **WHEN** the doctor runs with effective uid 0
- **THEN** the not-root row fails

#### Scenario: A readable home folder fails
- **WHEN** another user's home folder can be listed
- **THEN** the home-folders row fails and names that folder

### Requirement: No stored forge credentials
The doctor SHALL fail when the runner account holds a stored credential for a git host: a `~/.git-credentials` file, a GitHub CLI hosts file, or a private key under `~/.ssh`. It SHALL name each one found, without its content, and say that a credential store it cannot read, such as the macOS keychain, was not checked. An arm runs under bypass, and a stored credential would let it fetch the target's answer commit.

#### Scenario: A leftover GitHub CLI login fails
- **WHEN** `~/.config/gh/hosts.yml` exists in the runner account
- **THEN** the forge-credentials row fails, names that file and says to log out before running a phase

#### Scenario: A public key alone passes
- **WHEN** `~/.ssh` holds only `id_ed25519.pub` and `known_hosts`
- **THEN** the forge-credentials row passes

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

### Requirement: Work root is usable
For each work root in scope, the doctor SHALL check that the root resolves outside every protected root. When the root exists, the current user must be able to create and remove a directory in it. When it does not exist, its nearest existing ancestor must be writable, and the doctor creates nothing.

#### Scenario: A work root owned by another user fails
- **WHEN** `/tmp/chronometer-work` exists and was created by another user without write permission for this one
- **THEN** the work-root row fails and names the owner

#### Scenario: A missing work root is not created
- **WHEN** `/tmp/chronometer-work` does not exist and `/tmp` is writable
- **THEN** the work-root row passes and `/tmp/chronometer-work` still does not exist afterwards

### Requirement: Phase-specific checks
Given a phase, the doctor SHALL check:
- the phase's schema and caps, failing on each null or non-positive cap;
- the probe verdicts, when the driver would require them;
- the built-in skills baseline recorded on the phase's CLI pin.

Without a phase, those rows SHALL be `unobserved` with the reason `no phase given`. The tool, target and work-root checks SHALL then cover every shipped phase.

#### Scenario: Unset caps are named
- **WHEN** the doctor is given `phases/phase-0.json` with its caps still `null`
- **THEN** the phase row fails and lists every null cap

#### Scenario: No phase given
- **WHEN** the doctor runs with no phase argument
- **THEN** the probe and phase rows are `unobserved: no phase given`, and the `claude` row checks the CLI pin the shipped phases name

### Requirement: Egress checks are opt-in
With `--network`, the doctor SHALL check that it can reach over HTTPS the Anthropic API and the hosts the in-scope arms' setup needs. Each row SHALL name the arms that need its host. Without `--network`, these rows SHALL be `unobserved` with the reason `--network not passed`.

#### Scenario: Only the API for prompt-only arms
- **WHEN** the doctor runs with `--network` on `phases/plan-mode-vs-vibe.json`
- **THEN** the API row is checked, and the `github.com` and PyPI rows are `n/a` because no arm in the phase needs them

#### Scenario: Without the flag nothing is fetched
- **WHEN** the doctor runs without `--network`
- **THEN** no network request is made and every egress row is `unobserved`

### Requirement: Harness leftovers are listed before anything is removed
`node bin/clean.mjs` SHALL list the harness's leftover scratch: the entries matching the harness's own name patterns directly under each work root in scope (`work-*`, `work-*.arm`, `chrono-materialized-*`, `chrono-oracle-*`, `doctor-*`) and under the system temporary directory (`chrono-cfg-*`, `chrono-judge-*`, `chrono-oracle-*`, `chrono-report-*`, `chrono-jscpd-*`, `chronometer-grade`, `chronometer-probes`, `chronometer-mutation`, `chronometer-review`, `chronometer-trial`). With `--state` it SHALL also list `.cache/`, `runs/`, `results/` and the probe outputs under the harness root. Without `--yes` it SHALL list each entry with its size, counting a file with several hard links once, and SHALL delete nothing. With `--yes` it SHALL list the entries without measuring them, saying the size was not measured.

#### Scenario: A dry run deletes nothing
- **WHEN** `node bin/clean.mjs --state` runs without `--yes`
- **THEN** it prints every matching path with its size, says nothing was deleted, and every listed path still exists

#### Scenario: A hard-linked tree is not counted per link
- **WHEN** a leftover holds one 4 KiB file under two hard links
- **THEN** its listed size counts those 4 KiB once

#### Scenario: A deleting run does not measure
- **WHEN** `node bin/clean.mjs --yes` runs
- **THEN** it lists the paths it will delete with `size not measured (--yes)` and walks no tree before deleting

#### Scenario: Results stay unless asked for
- **WHEN** `node bin/clean.mjs --yes` runs without `--state`
- **THEN** `results/`, `runs/`, `.cache/` and the probe outputs are untouched

#### Scenario: Scratch of an interrupted mutation measurement is removed
- **WHEN** an interrupted `bin/mutation.mjs` left `chronometer-mutation/` under the system temporary directory, and `node bin/clean.mjs --yes` runs
- **THEN** it lists that folder and removes it whole

#### Scenario: Scratch of an interrupted review is removed
- **WHEN** a `bin/review.mjs` that was killed left `chronometer-review/` under the system temporary directory, and `node bin/clean.mjs --yes` runs
- **THEN** it lists that folder and removes it whole

#### Scenario: Scratch of an interrupted grid is removed
- **WHEN** a `bin/grid.mjs` that was killed left the copies of its cells under `chronometer-review/`, and `node bin/clean.mjs --yes` runs
- **THEN** it lists that folder and removes it whole

#### Scenario: Scratch of an interrupted pack is removed
- **WHEN** a `bin/trial.mjs pack` or `grade` that was killed left `chronometer-trial/` under the system temporary directory, and `node bin/clean.mjs --yes` runs
- **THEN** it lists that folder and removes it whole

### Requirement: Cleanup scope
Given a phase, as a path or a phase id, the cleanup's work roots SHALL be that phase's work root. Without one, they SHALL be the work roots of every shipped phase. The system temporary directory is always in scope.

#### Scenario: One phase's work root
- **WHEN** `node bin/clean.mjs plan-mode-smoke` runs and another phase names a different work root
- **THEN** only `plan-mode-smoke`'s work root and the system temporary directory are listed

#### Scenario: Every shipped work root
- **WHEN** `node bin/clean.mjs` runs with no phase
- **THEN** every distinct work root named by a file under `phases/` is searched, each once

### Requirement: Cleanup never reaches outside its patterns
With `--yes`, the cleanup SHALL delete only paths it listed. It SHALL never delete the kettle checkout, the harness source tree outside the state directories, or a path whose name matches no harness pattern; a work root itself is never deleted, even when its leftovers were all it held. A matching entry that is a symlink SHALL be removed as a link, leaving its target untouched. Each deletion SHALL be reported, and a failed deletion SHALL make the command exit 1.

#### Scenario: A symlink into kettle removes only the link
- **WHEN** a work root holds `work-abc` as a symlink to the kettle checkout and `node bin/clean.mjs --yes` runs
- **THEN** the link is gone and the kettle checkout is byte-identical to before

#### Scenario: Unrelated temporary files survive
- **WHEN** the system temporary directory holds `chrono-cfg-1`, `chronometer-grade/` and `my-notes/`
- **THEN** the first two are removed and `my-notes/` is untouched

#### Scenario: An emptied work root stays
- **WHEN** a work root holds only `work-2` and `node bin/clean.mjs --yes` runs
- **THEN** `work-2` is removed and the work root remains, empty

### Requirement: Cleanup deletes only what the current user owns
Before scanning a work root, the cleanup SHALL refuse it when the root is a symlink, or a directory owned by another user. A refused work root SHALL be named with the reason, nothing under it SHALL be listed or deleted, and the command SHALL exit 1. A work root that does not exist holds nothing and is not an error. A matching entry owned by another user SHALL be listed as `not yours, skipped` and never deleted; it SHALL NOT be reported as a failed deletion, and it SHALL NOT change the exit code.

#### Scenario: A linked work root is not followed
- **WHEN** a phase's work root is a symlink to a folder holding `work-x`, and `node bin/clean.mjs --yes` runs
- **THEN** it names the work root as refused, exits 1, and `work-x` still exists

#### Scenario: Another user's temporary entries are skipped
- **WHEN** the system temporary directory holds a `chrono-cfg-*` folder owned by another user, and `node bin/clean.mjs --yes` runs
- **THEN** that folder is listed as `not yours, skipped`, still exists, and no `FAILED` line names it

### Requirement: State cleanup only in a chronometer checkout
With `--state`, the cleanup SHALL check that the harness root is a chronometer checkout: its `package.json` parses and names `chronometer`, and it holds `bin/clean.mjs`. When it is not, the cleanup SHALL name the root and what is missing, list and delete nothing, and exit 2, with or without `--yes`.

#### Scenario: A home folder named as the harness root
- **WHEN** `CHRONOMETER_ROOT=$HOME node bin/clean.mjs --state --yes` runs and `$HOME` holds `.cache/` but no chronometer `package.json`
- **THEN** it exits 2 and `$HOME/.cache` is untouched

### Requirement: Cleanup refuses while the harness is running
Before deleting, the cleanup SHALL look for a running harness command (`bin/run.mjs`, `bin/grade.mjs`, `bin/judge.mjs`, `bin/probe.mjs`, `bin/tasks.mjs`, `bin/doctor.mjs`, `bin/targets.mjs`, `bin/mutation.mjs`, `bin/review.mjs`, `bin/grid.mjs`, `bin/trial.mjs`, `bin/cards.mjs`, `bin/compare.mjs` or `targets/kettle/snapshot.mjs`) owned by the current user, reading each process's whole command line however long it is. When it finds one, or cannot list processes, it SHALL delete nothing, name the command or the reason, and exit 1. A dry run SHALL still list paths.

#### Scenario: A live phase blocks deletion
- **WHEN** `node bin/run.mjs phases/plan-mode-smoke.json` is running and `node bin/clean.mjs --yes` starts
- **THEN** the cleanup deletes nothing, names the running command and exits 1

#### Scenario: A live install or self-test blocks deletion
- **WHEN** `node bin/targets.mjs selftest griddle` or `node bin/targets.mjs install griddle` is running and `node bin/clean.mjs --state --yes` starts
- **THEN** the cleanup deletes nothing, names `bin/targets.mjs` and exits 1

#### Scenario: A live mutation measurement blocks deletion
- **WHEN** `node bin/mutation.mjs fair-tasks` is running and `node bin/clean.mjs --state --yes` starts
- **THEN** the cleanup deletes nothing, so the trees it tests and the runs it reads and writes stay, names `bin/mutation.mjs` and exits 1

#### Scenario: A live review blocks deletion
- **WHEN** `node bin/review.mjs spec-backed --ceiling-usd 50` is running and `node bin/clean.mjs --state --yes` starts
- **THEN** the cleanup deletes nothing, so the directory a paid call reads, the stored `review.json` files and the checklists stay, names `bin/review.mjs` and exits 1

#### Scenario: A live grid blocks deletion
- **WHEN** `node bin/grid.mjs spec-backed-3` is running and `node bin/clean.mjs --state --yes` starts
- **THEN** the cleanup deletes nothing, so the copies its cells run in, the `review.json` files it reads and the grid it writes stay, names `bin/grid.mjs` and exits 1

#### Scenario: A live trial or card command blocks deletion
- **WHEN** `node bin/trial.mjs grade` or `node bin/cards.mjs draw spec-backed` is running and `node bin/clean.mjs --state --yes` starts
- **THEN** the cleanup deletes nothing, names the running command and exits 1

#### Scenario: A live comparison blocks deletion
- **WHEN** `node bin/compare.mjs spec-backed-4` is running between two of its steps and `node bin/clean.mjs --state --yes` starts
- **THEN** the cleanup deletes nothing, so the rows and runs its next step reads stay, names `bin/compare.mjs` and exits 1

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

### Requirement: Arms in scope agree on a tool's version
When the arms in scope pin two or more different versions of `uv` or of `openspec`, that tool's row SHALL fail. It SHALL name each arm with the version it pins and say that one binary on the runner serves every arm. This holds with a phase argument and without one.

#### Scenario: Two spec arms pin different OpenSpec versions
- **WHEN** the phase lists `interlock`, pinning `openspec` 2.3.0, and `openspec`, pinning `openspec` 2.0.0
- **THEN** the `tool.openspec` row is `fail`, names both arms and both versions, and the doctor exits 1

#### Scenario: Both spec arms on one pin are checked once
- **WHEN** the phase lists `interlock` and `openspec`, both pinning `openspec` 2.3.0
- **THEN** the `tool.openspec` row requires 2.3.0 in both environments and names both arms as needing it

### Requirement: Lint packages row
The doctor SHALL report one row, `tool.eslint-packages`, for `eslint-plugin-sonarjs`, `@typescript-eslint/parser` and `typescript`. It SHALL find each as the graders do, from the `eslint` on the doctor's own `PATH`: the plugin and the parser as that `eslint` resolves them, and `typescript` as each of the two loads it. It SHALL pass only when each is at its grader pin. A failing row SHALL name each package that is missing or at another version, and give one `npm install` command for all three. When that `eslint` is not found, the row SHALL be `unobserved`. The doctor SHALL report the row, and name the three packages to the setup as needed, whenever it does so for `eslint`: for every phase and with no phase, whichever targets the phase uses.

#### Scenario: Every package at its pin
- **WHEN** the three packages are found from the `eslint` on the doctor's own `PATH`, each at its grader pin
- **THEN** the row passes and names each package with its version

#### Scenario: One package at another version
- **WHEN** the `typescript` that the parser loads reports a version other than its pin, and the other two are at theirs
- **THEN** the row fails, names `typescript` with the version found and the pin, and its fix is one `npm install` command naming all three packages at their pins

#### Scenario: A package that is missing
- **WHEN** that `eslint` cannot resolve `@typescript-eslint/parser`
- **THEN** the row fails and names it as missing

#### Scenario: No eslint to look from
- **WHEN** `eslint` is not on the doctor's own `PATH`
- **THEN** the row is `unobserved` with that reason, and the `eslint` row fails as before

#### Scenario: The packages are needed whenever eslint is
- **WHEN** the doctor runs for a phase, and again with no phase
- **THEN** both times it reports the row, and names the three packages to the setup as needed, as it names `eslint`
