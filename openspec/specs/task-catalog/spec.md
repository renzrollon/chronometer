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
Each task's `allowed.txt` SHALL cover every oracle and hidden path of the task and SHALL include the globs its target requires of every task. For kettle those are `test/**`, `README.md` and `CHANGELOG.md`. For griddle they are `hub/test/**` and `hub/src/**/*.test.ts`, so that an arm may put the tests its brief asks for in a new file. The `allowed.txt` of a griddle task SHALL also cover every other path its source commit changed outside `openspec/`, so that the repository's own answer is in scope. Every kettle task whose contract adds a route SHALL also include `src/router.mjs`. T5 and T8 SHALL also include `src/server.mjs`, because their contracts hand request headers to a route handler and the baseline server does not pass them on.

#### Scenario: Mounting a route is in scope
- **WHEN** an arm on T1 adds its routes to `src/router.mjs`
- **THEN** the scope grader counts those lines as in scope

#### Scenario: Required globs come from the target
- **WHEN** a task of a target whose declaration requires `CHANGELOG.md` omits it from `allowed.txt`
- **THEN** validation fails for that task and names the missing glob

#### Scenario: A new griddle test file is in scope
- **WHEN** an arm on a griddle task adds a new test file under `hub/test/`, or a `*.test.ts` file anywhere under `hub/src/`
- **THEN** the scope grader counts its lines as in scope

#### Scenario: Passing headers through the server is in scope
- **WHEN** an arm on T5 or T8 edits `src/server.mjs`
- **THEN** the scope grader counts those lines as in scope

#### Scenario: A list without the server file is refused
- **WHEN** T8's `allowed.txt` omits `src/server.mjs`
- **THEN** validation fails for T8 and names the missing path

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

### Requirement: Griddle tasks
The catalog SHALL hold six tasks of target `griddle`, `griddle-1` to `griddle-6`. Each is cut from one commit of the griddle checkout. Its starting commit is that commit's parent. Its hidden tests are the test files the commit added or changed. Its oracle files are the other files of the commit that those tests need. Each SHALL pass the precheck, the oracle check and the oracle grade.

#### Scenario: The six tasks and their commits
- **WHEN** the six `task.json` files are read
- **THEN** each names target `griddle`, a starting commit of 40 hex digits, and a source commit that begins with:
  - `griddle-1`: `c9cc5c7`, confirm many payments at once
  - `griddle-2`: `719c935`, members mark the events they attended
  - `griddle-3`: `626d18f`, a coverage gate and a restricted email list
  - `griddle-4`: `29d930a`, ask about past membership and approve many at once
  - `griddle-5`: `23ebd37`, remap officer roles to a duty table
  - `griddle-6`: `0497420`, run the app as a hosted test site

#### Scenario: Every griddle task is solvable on its snapshot
- **WHEN** `node bin/tasks.mjs oracle all` and `node bin/grade.mjs oracle all` run where the griddle checkout and its dependency entry exist
- **THEN** the oracle check and the oracle grade pass for each of the six

#### Scenario: Two dependency entries serve all six
- **WHEN** the install input files of the six snapshots, `hub/package.json` and `hub/package-lock.json`, are compared with those of the check commit
- **THEN** those of `griddle-1` to `griddle-4` are identical to it, so `node bin/targets.mjs install griddle` serves them
- **AND** those of `griddle-5` and `griddle-6` are identical to each other and differ from it, so `node bin/targets.mjs install griddle --task griddle-5` serves both

#### Scenario: A candidate that cannot pass is replaced, not excused
- **WHEN** a candidate's precheck, oracle check or oracle grade cannot pass with the graders as specified
- **THEN** the task is cut from the reserve commit `222d723` under the same id, and no grader rule is relaxed for it
- **AND** the same commit updates that id's row in "The six tasks and their commits" and every document that describes the task

### Requirement: Task precheck
`node bin/tasks.mjs precheck <task|all>` SHALL show that a task is not solved at its start. It SHALL run the hidden tests on the task's snapshot without the oracle files, and exit non-zero unless at least one of them fails or one of their files cannot load. It SHALL print how many failed, and no test text. It makes no model call, and a missing dependency entry is a failure that names the install command. Every griddle task SHALL pass it. No phase waits for it.

#### Scenario: A task that still needs solving passes
- **WHEN** `node bin/tasks.mjs precheck griddle-1` runs where its snapshot, hidden tests and dependency entry can be built
- **THEN** it exits 0 and prints how many hidden tests failed without the oracle files

#### Scenario: A task that is already solved fails
- **WHEN** every hidden test of a task passes on its snapshot without the oracle files
- **THEN** the command exits non-zero and says that the snapshot already solves the task

### Requirement: The precheck compares the contract with the imports
The precheck SHALL also exit non-zero, naming the task and what is missing, unless `contract.md` holds:
- the path of every module under the target's source paths that a hidden test imports and the snapshot does not hold;
- every name a hidden test imports from a module under those paths that the module does not export in the snapshot.

#### Scenario: A module the contract leaves out fails
- **WHEN** a hidden test imports `confirmMany` from a module the snapshot does not hold, and `contract.md` does not name that module's path
- **THEN** the command exits non-zero and names the task and the path

#### Scenario: A new export of an existing module is checked too
- **WHEN** a hidden test imports `attendedCount` from a module the snapshot holds, the module does not export that name there, and `contract.md` does not hold it
- **THEN** the command exits non-zero and names the task, the module and the name

#### Scenario: A helper the hidden tests bring is not asked for
- **WHEN** a hidden test imports from a file under the target's test paths
- **THEN** the command does not ask the contract to name it

### Requirement: Griddle snapshots hold neither the answer nor an arm's tools
A griddle task SHALL strip its own OpenSpec change from its snapshot when the starting commit holds it. Its own change is one whose folder the task's source commit adds to or edits. It SHALL also strip every path under `.claude/` that the starting commit holds, so that no arm starts with another arm's tools, settings or test profile.

#### Scenario: A task's own change is not in its snapshot
- **WHEN** the starting commit of `griddle-5` holds the OpenSpec change that the task's source commit implements
- **THEN** the task's `strip` names that change's folder, and its snapshot holds no path under it

#### Scenario: A change the source commit only checks off is stripped too
- **WHEN** the starting commit of `griddle-6` holds an open OpenSpec change whose `tasks.md` the task's source commit edits
- **THEN** the task's `strip` names that change's folder, and its snapshot holds no path under it

#### Scenario: No project tool reaches a run
- **WHEN** any griddle task's snapshot is listed
- **THEN** it holds no path under `.claude/`

### Requirement: Name-only contracts
The `contract.md` of a griddle task SHALL name only what the hidden tests import, call or read: module paths, export names with their signatures, routes, and the paths of files a test reads as text. Behaviour, errors and edge cases belong to the brief. Every line SHALL be blank, a heading, or a list item with a code span and at most twelve words outside code spans. The catalog validator SHALL fail any other line, naming the task and the line. Kettle contracts are exempt.

#### Scenario: A contract of names passes
- **WHEN** a griddle contract holds a heading per module path and, under each, list items such as `` `confirmPayments(ids: string[])` `` and `` `POST /api/payments/confirm` ``
- **THEN** the validator reports no problem for it

#### Scenario: A line that states behaviour fails
- **WHEN** a griddle contract holds a list item that says a function returns the ids it could not confirm, throws when the caller is not an officer, and never confirms a payment twice
- **THEN** validation fails for that task and names the line

#### Scenario: A paragraph fails
- **WHEN** a griddle contract holds a line that is neither blank, a heading nor a list item
- **THEN** validation fails for that task and names the line

#### Scenario: Kettle contracts are left alone
- **WHEN** the validator reads T9's contract, which states the order of checks in prose
- **THEN** it reports no problem on that account

### Requirement: Griddle briefs state what the tests pin
The `brief.md` of a griddle task SHALL state in plain words whatever the hidden tests pin that is not a name: status codes, messages, limits, table and column names, and what a test requires of a file it reads as text.

#### Scenario: A pinned message is in the brief
- **WHEN** a hidden test of a griddle task expects a given status code and message when too many items are sent at once
- **THEN** the task's brief gives the limit, the status code and the message, and its contract gives none of them
