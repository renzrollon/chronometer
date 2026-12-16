# Spec Delta

## ADDED Requirements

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

## MODIFIED Requirements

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
