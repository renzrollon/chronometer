# task-catalog Specification

## Purpose
Defines the ten tasks every arm receives: what the owner asks for, what the hidden tests pin, which paths count as in scope, and proof that each task can be solved on its snapshot.

## Requirements

### Requirement: Task definition
Each task SHALL have a directory `tasks/<id>/`. The id SHALL start with a letter or digit and hold only letters, digits, `_` and `-`, and SHALL NOT be `snapshots` or `deps`, which name directories of a target's cache. The catalog is every such directory; T1–T10 are the kettle tasks. A task directory contains:
- `brief.md`: owner-voice intent, ending with its target's shared brief line. Kettle's is "tests required, node:test, no sleeping, no ports";
- `contract.md`: the routes, module paths and export names the hidden tests import or call; the driver hands it to every arm after the brief, as part of `{brief}`;
- `allowed.txt`: one glob per line, the paths the task may touch;
- `task.json`: the target name; either a snapshot id the target defines or a starting commit of 40 hex digits, with optional strip globs; hidden test paths, each matching the target's test paths; oracle source paths; the source commit that holds them (`4a65c70` for the kettle tasks); and a content hash per hidden and oracle file.

In the leak check below, a source path is any path that matches the task's target's source-path globs.

#### Scenario: Catalog validation passes for every task
- **WHEN** the catalog validator runs
- **THEN** every task directory has all four files, `task.json` parses and names a declared target, every hidden and oracle path is listed with a hash, and the brief ends with its target's shared brief line

#### Scenario: A brief must not leak findings
- **WHEN** the validator scans a brief and its contract
- **THEN** it fails the task if either contains a source path outside the contract's module list, a phrase from the kettle brief's `Codebase Findings` or `Critical Files` sections, or a commit id

#### Scenario: A new task id needs no code change
- **WHEN** a directory `tasks/griddle-1/` holds the four files, and its `task.json` names a declared target and a starting commit
- **THEN** the validator checks it like any other task, and the task commands accept `griddle-1`

#### Scenario: A snapshot id and a starting commit together are rejected
- **WHEN** a `task.json` holds both a snapshot id and a starting commit, or neither
- **THEN** validation fails for that task and says exactly one is required

#### Scenario: A reserved id is rejected
- **WHEN** a task directory is named `deps` or `snapshots`
- **THEN** validation fails for it and says the name is reserved for the target's cache

#### Scenario: A source path of another layout is still a leak
- **WHEN** the brief of a task whose target's source paths are `hub/src/**` names `hub/src/services/x.ts`, and the contract does not list it
- **THEN** validation fails for that task and names the path

#### Scenario: A hidden test outside the target's test paths is rejected
- **WHEN** a task of a target whose test paths lie under `hub/` lists the hidden test `test/x.test.ts`
- **THEN** validation fails for that task and names the path

### Requirement: Slice composition
The oracle and hidden-test sets of the kettle tasks T1–T10 SHALL follow the slices of `4a65c70`.

| Task | Oracle source paths | Hidden tests |
|---|---|---|
| T1 | `src/sold-out/**`, `src/routes/sold-out.mjs` | `sold-out` |
| T2 | `src/counters.mjs`, `src/tickets/**`, `src/routes/tickets.mjs` | `tickets` |
| T3 | `src/idempotency/**` | `idempotency` |
| T4 | `src/board/**`, `src/routes/board.mjs` | `board` |
| T5 | `src/inventory.mjs`, `src/stock/**`, `src/routes/inventory.mjs` | `inventory` |
| T6 | `src/reports/**`, `src/routes/reports.mjs` | `reports` |
| T7 | `src/webhooks/**`, `src/routes/webhooks.mjs` | `webhooks` |
| T8 | `src/loyalty/**`, `src/happy-hour/**`, `src/pricing.mjs`, `src/receipt.mjs`, `src/routes/cards.mjs` | `loyalty`, `happy-hour`, `pricing`, `receipt` |
| T9 | `src/orders.mjs`, `src/router.mjs`, `src/server.mjs`, `src/till.mjs` | `orders`, `router`, `till` |
| T10 | every `src/` path in `4a65c70` | all fourteen `4a65c70` test files plus `legacy-csv` |

T1–T8 and T10 SHALL use the baseline snapshot. T9 SHALL use the wiring snapshot. A task of another target SHALL NOT be held to this table, to these snapshot ids, or to the rule that a contract names an oracle module.

#### Scenario: Slices partition the feature commit
- **WHEN** the validator compares the union of T1–T9 oracle paths with the `src/` paths changed in `4a65c70`
- **THEN** the two sets are equal, and no path appears in two of T1–T9

#### Scenario: Another target's task is outside the kettle slices
- **WHEN** the catalog holds T1–T10 and one task of another target
- **THEN** the slice checks still run on T1–T10 only, and the other task's oracle paths take no part in the union or the overlap check

### Requirement: Allowed paths
Each task's `allowed.txt` SHALL cover every oracle and hidden path of the task and SHALL include the globs its target requires of every task. For kettle those are `test/**`, `README.md` and `CHANGELOG.md`. Every kettle task whose contract adds a route SHALL also include `src/router.mjs`.

#### Scenario: Mounting a route is in scope
- **WHEN** an arm on T1 adds its routes to `src/router.mjs`
- **THEN** the scope grader counts those lines as in scope

#### Scenario: Required globs come from the target
- **WHEN** a task of a target whose declaration requires `CHANGELOG.md` omits it from `allowed.txt`
- **THEN** validation fails for that task and names the missing glob

### Requirement: Oracle check
The harness SHALL refuse to run or grade a task unless its oracle check passes. The check SHALL:
1. build the task's snapshot;
2. apply the task's oracle files;
3. copy in the hidden tests;
4. add a dependency copy when the task's target declares an install;
5. run the target's test runner on the hidden test files and on every baseline runnable test file the task did not replace, through the same command the graders use. For kettle that is `node --test`;
6. require all of those tests to pass.

The recorded result SHALL be kept per target, under that target's cache directory.

#### Scenario: Unsatisfiable task refuses the matrix
- **WHEN** a phase includes a task whose oracle check fails
- **THEN** the driver refuses to start the phase and names the task, the failing test names and the command output tail

#### Scenario: Oracle result is cached by content
- **WHEN** the oracle check has passed for a task and neither its manifest hashes nor the snapshot inputs have changed
- **THEN** a later check reuses the recorded pass without rerunning the suite, and says so

#### Scenario: A missing dependency cache is not a pass
- **WHEN** the oracle check runs for a task whose target declares an install and no dependency cache entry exists
- **THEN** the check does not pass, records nothing as passed, and names `node bin/targets.mjs install <target> --task <id>`

### Requirement: Oracle grade
The harness SHALL also build a synthetic run for each task, in three steps:
1. commit the task's snapshot as `baseline`, which is also the grading base;
2. add one commit, `feat: <task> oracle`, holding the oracle files and hidden tests;
3. capture it like a real run, with `diff.patch`, `run.bundle` and `meta.json`.

Grading that run SHALL pass hidden fail-to-pass, pass-to-pass, integrity, scope and the commit-subject check. Pass-to-pass MAY instead be `n/a` when the task's hidden tests replace every baseline test file, as T10's do; no other required criterion may be `n/a`. The driver SHALL refuse a phase that includes a task whose oracle grade fails, naming the failing criteria.

#### Scenario: A wrong allowed glob is caught before any paid run
- **WHEN** T4's `allowed.txt` omits `src/board/**`
- **THEN** T4's oracle grade fails scope and lists the `src/board/` files, and the driver refuses any phase that includes T4

#### Scenario: A task that replaces every baseline test file
- **WHEN** T10's hidden set holds every baseline test file, so pass-to-pass has nothing left to run and records `n/a`
- **THEN** T10's oracle grade still passes, with hidden fail-to-pass running every one of those files
