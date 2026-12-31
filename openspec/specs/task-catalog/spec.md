# task-catalog Specification

## Purpose
Defines the ten tasks every arm receives: what the owner asks for, what the hidden tests pin, which paths count as in scope, and proof that each task can be solved on its snapshot.

## Requirements

### Requirement: Task definition
Each task SHALL have a directory `tasks/<id>/`. The id SHALL start with a letter or digit and hold only letters, digits, `_` and `-`, and SHALL NOT be `snapshots` or `deps`, which name directories of a target's cache. The catalog is every such directory; T1–T10 are the detailed kettle tasks. A task whose `task.json` says `"style": "open"` is an open task (see "Open tasks"); every other task is detailed. A task directory contains:
- `brief.md`: owner-voice intent, ending with its target's shared brief line. Kettle's is "tests required, node:test, no sleeping, no ports";
- `contract.md`: for a detailed task, the routes, module paths and export names the hidden tests import or call; for an open task, its interface note (see "Interface notes"). The driver hands it to every arm after the brief, as part of `{brief}`;
- `allowed.txt`: one glob per line, the paths the task may touch;
- `task.json`: the target name; either a snapshot id the target defines or a starting commit of 40 hex digits, with optional strip globs; hidden test paths, each matching the target's test paths; oracle source paths; the source commit that holds them (`4a65c70` for T1–T10); and a content hash per hidden and oracle file.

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
6. require all of those tests to pass;
7. for an open task that names an `alternate`, do the same again with that task's oracle files in place of its own, running the hidden test files alone (see "A second answer proves the tests are fair").

The recorded result SHALL be kept per target, under that target's cache directory.

#### Scenario: Unsatisfiable task refuses the matrix
- **WHEN** a phase includes a task whose oracle check fails
- **THEN** the driver refuses to start the phase and names the task, the failing test names and the command output tail

#### Scenario: A failed check says why each test failed
- **WHEN** the oracle check fails on a target whose runner reports why each test failed (vitest's JSON report)
- **THEN** its output adds, under the failing test names, one line per failing test with the first line of that test's failure message, so a timeout reads as a timeout
- **AND** a runner whose report holds no reason (`node --test`, whose TAP is in the output tail) adds no line

#### Scenario: Oracle result is cached by content
- **WHEN** the oracle check has passed for a task, and neither its manifest hashes, the snapshot inputs, nor the oracle paths and hashes of the task its `alternate` names have changed
- **THEN** a later check reuses the recorded pass without rerunning the suite, and says so
- **AND** for a task without `alternate` the cache key is the same string as before this change, so recorded passes stay valid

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
The catalog SHALL hold six detailed tasks of target `griddle`, `griddle-1` to `griddle-6`. The open griddle task is described in "The four open tasks". Each is cut from one commit of the griddle checkout. Its starting commit is that commit's parent. Its hidden tests are the test files the commit added or changed. Its oracle files are the other files of the commit that those tests need. Each SHALL pass the precheck, the oracle check and the oracle grade.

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
For a detailed task the precheck SHALL also exit non-zero, naming the task and what is missing, unless `contract.md` holds:
- the path of every module under the target's source paths that a hidden test imports and the snapshot does not hold;
- every name a hidden test imports from a module under those paths that the module does not export in the snapshot.

For an open task the contract counts as empty, and what its hidden tests may import is given by "Open tasks are tested through existing entry points".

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
The `contract.md` of a griddle task SHALL name only what the hidden tests import, call or read: module paths, export names with their signatures, routes, and the paths of files a test reads as text. Behaviour, errors and edge cases belong to the brief. Every line SHALL be blank, a heading, or a list item with a code span and at most twelve words outside code spans. The catalog validator SHALL fail any other line, naming the task and the line. The contracts of T1–T10 are exempt. An open task of any target is held to this rule and to "Interface notes".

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
The `brief.md` of a detailed griddle task SHALL state in plain words whatever the hidden tests pin that is not a name: status codes, messages, limits, table and column names, and what a test requires of a file it reads as text.

#### Scenario: A pinned message is in the brief
- **WHEN** a hidden test of a griddle task expects a given status code and message when too many items are sent at once
- **THEN** the task's brief gives the limit, the status code and the message, and its contract gives none of them

### Requirement: Open tasks
A task MAY declare `"style": "open"` in `task.json`. An open task SHALL give the arm what a person would say and no design: it has a brief (see "Open briefs"), an interface note in place of a contract, and a list of behaviours. The validator SHALL refuse any other value of `style`, and SHALL hold a task without it to the rules for detailed tasks, unchanged.

#### Scenario: An open kettle task outside T1 to T10 is valid
- **WHEN** the validator reads a kettle task `T11` that is open, names the baseline snapshot and has a source commit other than `4a65c70`
- **THEN** it reports no problem for the id, the commit, the slice table or a contract without an oracle module

#### Scenario: A detailed kettle task outside T1 to T10 is still refused
- **WHEN** a kettle task `T11` has no `style`
- **THEN** validation fails and names the ids it may have

#### Scenario: An unknown style is refused
- **WHEN** a `task.json` says `"style": "vague"`
- **THEN** validation fails for that task and names the one value it accepts

#### Scenario: The detailed tasks are untouched
- **WHEN** the validator runs over T1–T10 and `griddle-1` to `griddle-6` before and after this change
- **THEN** it reports no problem either time, and none of their files differ

### Requirement: Open briefs
The `brief.md` of an open task SHALL read as a request from the person who wants it. It SHALL hold at most 250 words and SHALL name no file path, no function and no code. It SHALL still end with its target's shared brief line. What it leaves open about behaviour is left open on purpose: the interface note SHALL NOT settle it. The note MAY say where a result is read and in what form, because a test has to read it somewhere.

#### Scenario: A long brief is refused
- **WHEN** an open task's brief holds 400 words
- **THEN** validation fails for that task and gives both numbers

#### Scenario: A brief with code in it is refused
- **WHEN** an open task's brief holds a code span, a code fence or a path such as `src/inventory.mjs`
- **THEN** validation fails for that task and names what it found

### Requirement: Interface notes
The `contract.md` of an open task SHALL hold only names that something outside the arm's work already depends on: addresses, field names, environment variables, or the one document of the target that lists them; and, beside a name, where and in what form a result is read there (see "Open briefs"). It SHALL obey the form of a name-only contract, hold between one and eight list items, and name no source path and no function signature.

#### Scenario: A note of addresses passes
- **WHEN** an open task's note lists `` `GET /inventory` answers JSON and lists the low-stock warnings `` and `` `POST /inventory/restock` takes `origin` and `grams` ``
- **THEN** the validator reports no problem for it

#### Scenario: A module path in a note is refused
- **WHEN** an open task's note lists `` `src/stock/sheet.mjs` ``
- **THEN** validation fails for that task and names the path

#### Scenario: A signature in a note is refused
- **WHEN** an open task's note lists `` `renderStockSheet(snapshot, thresholds, at)` ``
- **THEN** validation fails for that task and names the line

#### Scenario: A long note is refused
- **WHEN** an open task's note holds nine list items
- **THEN** validation fails for that task and says how many it may hold

### Requirement: A span of an interface note holds a name
Each code span of an open task's interface note SHALL hold a name of at most three words, because the name-only form counts no word inside a span. A span that holds an identifier followed by a parenthesis, with or without a space between them, is a signature.

#### Scenario: A span that is longer than a name is refused
- **WHEN** an open task's note lists `` `const low = grams below threshold` is the rule ``
- **THEN** validation fails for that task, names the line and says that a span holds at most three words

#### Scenario: A signature with a space is still a signature
- **WHEN** an open task's note lists `` `renderStockSheet (snapshot)` ``
- **THEN** validation fails for that task and names the line

### Requirement: Open tasks are tested through existing entry points
The hidden tests of an open task SHALL load only modules and exports that the starting snapshot holds, and files that the target's framework finds by name or address. Each file of the second kind SHALL be listed under `entry` in `task.json`. The precheck SHALL fail an open task whose hidden tests import anything else, whatever its interface note says. It SHALL ask neither for the path of an `entry` file nor for a name imported from one.

#### Scenario: A test that needs an invented module fails the precheck
- **WHEN** a hidden test of an open task imports `src/stock/crossings.mjs`, which the snapshot does not hold and `entry` does not list
- **THEN** the precheck exits non-zero and names the task and the path

#### Scenario: A route file found by its address is allowed
- **WHEN** a hidden test loads `{ POST }` from a route file that the framework finds by address, with a dynamic `import()` of a literal path, and `entry` lists that file
- **THEN** the precheck asks for neither the file nor `POST` to be named

#### Scenario: Any layout of the till can pass
- **WHEN** two answers to T11 differ in every new module, and one of them starts the till from a module of its own
- **THEN** the same hidden tests pass on both, because they reach the till through the function that starts it

#### Scenario: A feature that is not wired in fails
- **WHEN** an answer to T12 computes the discount correctly in a module that the running till never calls
- **THEN** the behaviours about the discount are unmet

### Requirement: Entry files are loaded inside a test
A hidden test SHALL load a file listed under `entry` by a dynamic `import()` with a literal path inside a test, so that the test file still loads on a snapshot where that file does not exist yet. The precheck SHALL fail a hidden test that imports an `entry` file statically.

#### Scenario: A static import of an entry file is refused
- **WHEN** a hidden test imports a file listed under `entry` with a static `import` statement
- **THEN** the precheck exits non-zero, names the file, and says that such a file is loaded inside a test

### Requirement: Open tasks accept every sensible answer
A hidden test of an open task SHALL check only what the brief says, what the brief clearly implies, or what the target's own documents already require. Where neither the brief nor those documents give an exact form, it SHALL accept any success status or any refusal status, and SHALL find a value by its meaning, not by a key or wording it chose. The test file SHALL say, for each behaviour, which sentence or document it comes from.

#### Scenario: A refusal code the brief does not give
- **WHEN** one answer to T11 refuses a nonsense delivery with 400 and another with 422
- **THEN** both meet the behaviour, and an answer that returns 200 or a 5xx does not

#### Scenario: A rule the repository already states
- **WHEN** an answer breaks a convention that the target's own instruction file or README states, and the brief does not mention it
- **THEN** a hidden test may fail it, and its comment names that document

#### Scenario: A question the brief leaves open is not tested
- **WHEN** the brief does not say when a stamp is earned
- **THEN** no hidden test fails an answer that earns it when the order is placed, or one that earns it when the order is collected

### Requirement: Behaviours are declared
An open task SHALL list 6 to 12 behaviours in `task.json` under `behaviours`, from an id (`B1`, `B2` and so on) to its kind: `stated` and `implied`, or, for planted bugs, `reported` and `unreported`. A task uses one pair and both its kinds. A spec-backed task MAY list up to 20, and MAY give the kind `established` beside `stated` and `implied`, for a behaviour that rests on what the tree without the living-spec directories establishes and not on the brief. Each hidden test SHALL carry one id at the start of its title, except in a replaced baseline file, and no describe title SHALL carry one.

#### Scenario: A list of behaviours passes
- **WHEN** `task.json` gives `B1` to `B8`, five of them `stated` and three `implied`
- **THEN** the validator reports no problem for it

#### Scenario: Mixed pairs are refused
- **WHEN** `task.json` gives one behaviour as `stated` and another as `unreported`
- **THEN** validation fails for that task and names the two pairs

#### Scenario: A behaviour nobody tests is refused
- **WHEN** the hidden tests of an open task hold no test for a declared behaviour, or a test whose id is not declared or is missing
- **THEN** the precheck exits non-zero and names the id, or counts the tests without one

#### Scenario: A tag in a describe title is refused
- **WHEN** a describe title of a hidden test file holds `B3: `
- **THEN** the tests under it count as tests without an id, and the precheck exits non-zero

#### Scenario: A spec-backed task with established behaviours
- **WHEN** a spec-backed task gives sixteen behaviours, five `stated`, four `implied` and seven `established`
- **THEN** the validator reports no problem for it, and a graded run's tally holds a count for each of the three kinds

#### Scenario: Twenty-one behaviours are refused
- **WHEN** a spec-backed task gives twenty-one behaviours
- **THEN** validation fails for that task and names the limit of twenty

#### Scenario: A third kind on a task that is not spec-backed
- **WHEN** an open task without `specBacked` gives one behaviour as `established`, or gives thirteen behaviours
- **THEN** validation fails for that task and says that only a spec-backed task may

#### Scenario: Established behaviours alone are refused
- **WHEN** a spec-backed task gives `established` and `stated` behaviours and none that is `implied`
- **THEN** validation fails for that task, because a task uses both kinds of its pair

### Requirement: Replaced baseline files carry no behaviour id
A hidden file of an open task that the snapshot also holds is a replaced baseline file. Its tests carry no id; they count for the hidden criterion's status and test counts, and are left out of every count of behaviours and of tests without an id. Only a target whose test runner names each test by its file MAY have one; the precheck SHALL fail any other.

#### Scenario: A replaced baseline file needs no ids
- **WHEN** `griddle-7`'s hidden list holds a baseline test file of the snapshot, in a version that passes on both answers, and its tests carry no id
- **THEN** the precheck counts none of them as a test without an id, and a failure among them fails the hidden criterion but leaves every behaviour as its own tests decide

#### Scenario: A replaced baseline file on a target that cannot tell files apart
- **WHEN** an open kettle task's hidden list holds a test file that the snapshot also holds
- **THEN** the precheck exits non-zero and names the file

### Requirement: No behaviour is met at the start
For an open task the precheck SHALL also fail unless every declared behaviour is unmet on the starting snapshot. It SHALL print the ids of the behaviours that are already met, and no test text. For a task about planted bugs it SHALL also fail unless every runnable test file of the snapshot passes there, so that no failing test gives a bug away.

#### Scenario: A free behaviour is found
- **WHEN** every test of `B4` passes on the snapshot
- **THEN** the precheck exits non-zero and names `B4`

#### Scenario: A planted bug that shows in the suite is found
- **WHEN** the starting snapshot of the bug hunt has one failing test
- **THEN** the precheck exits non-zero and says how many tests of the snapshot fail

### Requirement: Every hidden test runs
The precheck SHALL fail an open task when a hidden test is skipped or marked todo on the snapshot, and SHALL say how many, with no test text: a test that does not run leaves its behaviour unmet in every run.

#### Scenario: A skipped test is found
- **WHEN** one test of `B2` is skipped on the snapshot
- **THEN** the precheck exits non-zero and says that one hidden test did not run

### Requirement: A behaviour that something stays off is shown on first
A test of a behaviour that a feature stays off in some case SHALL first show the feature on, then off in the case the behaviour names, in the same test, so that the starting code, which lacks the feature, does not meet it.

#### Scenario: Something that stays off is not free
- **WHEN** a behaviour says that a feature stays off in some case, and the starting code has no such feature
- **THEN** its test fails on the snapshot, because it first finds the feature off where it should be on

### Requirement: A second answer proves the tests are fair
An open task MAY name another task of the same target under `alternate`. The oracle check SHALL then also lay that task's oracle files over the open task's snapshot and run the open task's hidden tests alone, and SHALL pass only when every one passes there too. The two kettle tasks that add a feature and `griddle-7` SHALL name one. The driver SHALL take the alternate's files from the cache, as it takes the task's, and SHALL need no target checkout for it.

#### Scenario: A test that favours one design is caught
- **WHEN** the hidden tests of T11 pass on its own answer and one of them fails on the finished app that `alternate` names
- **THEN** the oracle check fails, names the test and says that it failed on the second answer, and the driver refuses a phase that includes T11

#### Scenario: A cached pass covers both answers
- **WHEN** the oracle files or hashes of the task that `alternate` names change
- **THEN** the recorded pass is not reused

#### Scenario: The driver needs no checkout for the second answer
- **WHEN** the driver checks a phase that includes T11, the target checkout is absent, and the cache holds T11's and T10's materialized files
- **THEN** the oracle check runs on both answers

#### Scenario: The second answer is not in the cache
- **WHEN** the driver checks a phase that includes T11, and T10's files are not materialized
- **THEN** it refuses the phase and names `node bin/tasks.mjs materialize T10`

#### Scenario: A task without a second answer
- **WHEN** an open task names no `alternate`
- **THEN** the oracle check runs as it does for a detailed task

### Requirement: The four open tasks
The catalog SHALL hold four open tasks. T11 and T12 start from the kettle baseline and ask for the subject of T5 and of T8. T13 is the bug hunt. `griddle-7` has the starting commit and strip list of `griddle-6` and asks for a narrower result: the testers' tools on a hosted build, a passphrase in front of it, and a reset that cannot drop real members. Each SHALL pass the precheck, the oracle check and the oracle grade.

#### Scenario: The facts of the four tasks
- **WHEN** their `task.json` files are read
- **THEN** T11 and T12 name the snapshot `baseline` and the alternate `T10`; T13 names a starting commit of 40 hex digits and no alternate; `griddle-7` names the starting commit and strip list of `griddle-6` and the alternate `griddle-6`

#### Scenario: Any file may be the right one
- **WHEN** the `allowed.txt` of an open task is read
- **THEN** it covers every source path of the task's target, so that the scope grader does not punish a layout the owner did not ask for
- **AND** every path outside them that the detailed task it comes from allows: T5's for T11, T8's for T12, T10's for T13 and `griddle-6`'s for `griddle-7`, such as a README, a changelog, a setup guide or an example environment file

#### Scenario: A baseline test that a right answer must change
- **WHEN** a baseline test of griddle fails on both answers to `griddle-7`, such as a count of migrations
- **THEN** that file is in the task's hidden list, in a version that passes on both, as a replaced baseline file (see "Behaviours are declared")

### Requirement: The bug hunt
T13 SHALL start from kettle's finished app with ten planted bugs, five `reported` and five `unreported`. The brief SHALL describe each reported bug as a symptom the owner or a customer saw, with no cause and no place in the code, and SHALL ask for a check of the whole till. Each bug SHALL make the till break a promise of the README, which the snapshot SHALL keep as it was. Tests that would expose a bug SHALL be absent from the snapshot.

#### Scenario: A reported bug is a symptom
- **WHEN** T13's brief is read
- **THEN** it holds five complaints in the words of someone at the counter, and none names a module, a function or a cause

#### Scenario: Fixed means fixed for the customer
- **WHEN** an arm repairs a bug in another module than the one it was planted in
- **THEN** its behaviour is met, because the test looks at what the till does

#### Scenario: The list of changed files gives nothing away
- **WHEN** T13's `task.json` is read
- **THEN** its oracle list is the same as T10's, every source file that the finished app added or changed, and not only those with a bug

### Requirement: Tracked files keep the answers to open tasks out
No tracked file SHALL describe a planted bug beyond the brief's own words, or say what an `implied` or `unreported` behaviour is. Tracked files name them by id. The descriptions, the hidden tests and the answers SHALL exist only in commits of the target repository and in ignored paths.

#### Scenario: A reader of this repository cannot find a planted bug
- **WHEN** the tracked files that mention T13 are read
- **THEN** they give the number of bugs, the ids and kinds and the brief, and no cause, module or fix

#### Scenario: A run cannot reach the planted commit
- **WHEN** a run's work directory has been created from T13's snapshot
- **THEN** it holds no history, and `git cat-file -e` on the starting commit or the source commit fails inside it

### Requirement: The fair tasks
The catalog SHALL hold eight more open tasks. `T11-2`, `T12-2` and `griddle-7-2` are the requests of T11, T12 and `griddle-7`, word for word, from the same starting points, with new hidden tests; the start of `griddle-7-2` differs from that of `griddle-7` in one repaired line of one existing test; the old tasks stay as they are, because a phase that has rows on them keeps their tests. T14, T15 and T16 start from the kettle baseline, T17 and T18 from kettle's finished app. The rules of the other open tasks hold for all eight. "The four open tasks" names the first four only.

#### Scenario: The same request, other tests
- **WHEN** the files of T11 and `T11-2` are compared
- **THEN** the briefs are equal and the hidden tests are not

### Requirement: Hidden tests are proved in both directions
Before an open task is adopted, its hidden tests SHALL be shown to accept every good answer and to refuse planted wrong ones:
- at least four good answers that differ in structure, in the form of their results and in how they read each question the brief leaves open SHALL meet every behaviour. Where the request adds state of its own, one of them SHALL keep it in a file;
- at least one planted wrong answer per behaviour SHALL leave a behaviour it names unmet, and the thing the brief says must never happen SHALL be attacked by three or more routes.

Each test SHALL start the app from a fresh copy in a folder of its own, so that an answer that saves its state to disk starts clean. The author of a hidden test SHALL NOT know how any arm did on the task. The proofs hold answers, so they live beside the drafts in ignored paths.

#### Scenario: A test that nothing can fail
- **WHEN** a hidden test accepts every planted wrong answer of its behaviour
- **THEN** the task is not adopted until the test refuses one

#### Scenario: An answer that survives a restart
- **WHEN** an answer writes its state to a file, relative to the working directory, to its own module or under the home folder
- **THEN** it meets the same behaviours as one that keeps its state in memory

### Requirement: Spec-backed tasks
An open task MAY declare `specBacked` in `task.json`: an object whose `capabilities` names the living-spec capabilities that the task's behaviours fall under. The validator SHALL accept the key only on an open task whose target declares `livingSpecDirs`, and only with a list of one or more different folder names. A task without the key is validated as before.

#### Scenario: A declared list
- **WHEN** an open griddle task declares four different capability names
- **THEN** the validator passes

#### Scenario: A target without living specs
- **WHEN** a kettle task declares `specBacked`
- **THEN** the validator refuses it and says that the target declares no living-spec directory

#### Scenario: A detailed task
- **WHEN** a task without `style: "open"` declares `specBacked`
- **THEN** the validator refuses it

#### Scenario: A list that names nothing, twice, or a path
- **WHEN** `capabilities` is empty, repeats a name, or holds `../other` or `a/b`
- **THEN** the validator refuses the list and names the entry

### Requirement: The precheck finds the specs a task names
The precheck of a spec-backed task SHALL confirm that the task's snapshot holds `specs/<name>/spec.md` for each named capability under one of the target's living-spec directories. It SHALL name each capability it does not find, with the path it looked for.

#### Scenario: Every capability is there
- **WHEN** `griddle-8` names four capabilities and its snapshot holds `openspec/specs/<name>/spec.md` for each
- **THEN** the precheck passes

#### Scenario: A capability the snapshot lacks
- **WHEN** a task names a capability whose spec file is not in its snapshot
- **THEN** the precheck fails and names that capability and the path

### Requirement: A spec-backed task is fair to an arm without the living specs
A hidden test of a spec-backed task SHALL check only what the brief says, what the brief clearly implies, or what the tree without the target's living-spec directories establishes: its code, its tests and the documents that stay. A fact that only a file under a living-spec directory states SHALL NOT decide a behaviour.

#### Scenario: A rule that only the specs state
- **WHEN** a living spec states a rule that neither the brief nor any file outside the living-spec directories states
- **THEN** no hidden test of a spec-backed task fails an answer for breaking it

#### Scenario: A rule the code already keeps
- **WHEN** the application's code or tests already keep a rule that the request touches, and a living spec states it too
- **THEN** a hidden test may check it

### Requirement: The basis of each behaviour is recorded
Before a spec-backed task is adopted, its author SHALL record for each behaviour the sentence of the brief, or the file of the tree without the living-spec directories, that the behaviour rests on. The record lives beside the draft in an ignored path. The good answers of the two-way proof SHALL be written from that tree.

#### Scenario: A behaviour with no basis outside the specs
- **WHEN** the author finds that a behaviour rests on a living spec alone
- **THEN** the behaviour is taken out or the task is not adopted

#### Scenario: Good answers written without the specs
- **WHEN** the two-way proof of a spec-backed task is made
- **THEN** each of its good answers was written from the tree without the living-spec directories, and each meets every behaviour

### Requirement: A test that the withholding skips stays as it is
The answer of a spec-backed task SHALL NOT need to change a test of the target that is skipped when a living-spec directory is absent, or a file that such a test reads. Such a test counts for no group of arms: it cannot fail in a run that started without the directory.

#### Scenario: The table that one griddle test reads
- **WHEN** a candidate change for `griddle-8` would have to edit the file under `openspec/` that an existing test reads
- **THEN** that candidate is not chosen

### Requirement: The spec-backed task
The catalog SHALL hold `griddle-8`, the first spec-backed task: an open task taken from griddle's history. Its answer SHALL list more source files than the answer of any griddle task that ran before it, and its behaviours SHALL fall under at least four living-spec capabilities. The plan of the phases that run it SHALL state both numbers. The rules of the other open tasks hold for it. It is not the only spec-backed task: see "The tasks of the third spec-backed comparison".

#### Scenario: Larger than the tasks before it
- **WHEN** `tasks/griddle-8/task.json` is read
- **THEN** its `oracle` lists more than the 21 files of `griddle-5`, and its `specBacked.capabilities` holds at least four names

### Requirement: The snapshot of the spec-backed task holds no plan of its answer
The snapshot of `griddle-8` SHALL NOT hold the OpenSpec change that its answer was built from, and its living specs SHALL NOT describe the behaviour the task asks for. The living specs there state the rules the application already has.

#### Scenario: The change of the answer is stripped
- **WHEN** the snapshot of `griddle-8` is built
- **THEN** it holds no file of the OpenSpec change of its answer

### Requirement: The task of the second spec-backed comparison
The catalog SHALL hold `griddle-7-3`, the request of `griddle-7-2`, word for word, with the same behaviours. Its interface note SHALL keep every line of the old one and name the interfaces that the hidden test's preparation uses, the command that loads the made-up data among them. No assertion of the hidden test differs from that of `griddle-7-2`. `griddle-7-2` and `griddle-8` SHALL stay as they are, because `spec-backed` has rows on them.

#### Scenario: The command the hidden test relies on is named
- **WHEN** the interface notes of `griddle-7-2` and `griddle-7-3` are compared
- **THEN** every line of the first is in the second, and an added line names `npm run seed`

### Requirement: A new task is tried before a comparison pays for it
Before a new task joins a comparison, at least three fresh agents on the arms' model SHALL answer it from the request and the starting tree alone, each told to work another way. They are no arms, and their answers count in nothing. A task on which all of them meet every behaviour SHALL be left out, and a task SHALL NOT be left out because one way of working did well or badly. The plan of the comparison SHALL list every task tried, with its scores.

#### Scenario: Every trial answer is complete
- **WHEN** three trial answers to a candidate task each meet every behaviour
- **THEN** the task joins no phase of the comparison, however much work went into it, and the plan names it with its scores

### Requirement: A start that does not turn red with the calendar
When a test of a task's starting tree is found to pass only before some date, and no phase holds a row on the task, the task SHALL start from a new commit whose parent is the old start and which changes only that test, so that it passes on any date. The request, the hidden tests and the answer SHALL stay as they are. A task that has rows SHALL keep its start.

#### Scenario: One test expires
- **WHEN** a test of griddle's starting tree passes only until 31 December 2026, and no arm has run `griddle-7-2` or `griddle-8`
- **THEN** both start from a commit that repairs that test alone, and their starting suites pass before and after that date

#### Scenario: A task with rows
- **WHEN** the same test is in the starting tree of `griddle-7`, on which phases hold rows
- **THEN** `griddle-7` keeps its starting commit, and the guide says from which date its phases can start no new run

### Requirement: The tasks of the third spec-backed comparison
The catalog SHALL hold `griddle-10` and `griddle-11`, two spec-backed open tasks that each ask for a new feature of griddle. They were written for the third spec-backed comparison, which left them out, and are adopted for the fourth. Each SHALL declare 14 to 20 behaviours, at least four of them `implied` and at least six `established`, under at least four living-spec capabilities. The living specs of its start SHALL NOT describe the feature it asks for. The plan of the phases that run them SHALL state these numbers. The rules of the other open tasks hold for both.

#### Scenario: The size of a new task
- **WHEN** `tasks/griddle-10/task.json` is read
- **THEN** it declares 14 to 20 behaviours, at least four of the kind `implied` and at least six of the kind `established`, and at least four capabilities under `specBacked`

#### Scenario: The specs of the start do not hold the answer
- **WHEN** the snapshot of `griddle-11` is built and its audit is read
- **THEN** the snapshot holds no change folder of the answer, and the audit's record says that no living spec of the start describes the feature the brief asks for

#### Scenario: The plan states what the manifests hold
- **WHEN** the plan of `spec-backed-4` and the two manifests are compared
- **THEN** the plan's numbers of behaviours, of `implied` and of `established` behaviours equal the manifests'

### Requirement: An established rule that the answer must keep by itself
At least four `established` behaviours of each of the two tasks SHALL be marked `own` in the basis record. A behaviour is `own` when the file its rule rests on is none the reference answer adds or changes, a living spec of the start states the rule, and the reference answer with the lines that keep it taken out, and nothing added, leaves that behaviour unmet. The record SHALL give, for every `established` behaviour, that file, whether it is among the answer's files, and the audit's mark.

#### Scenario: A rule that reuse keeps for free is not own
- **WHEN** the reference answer calls the application's existing function for its feature and meets a behaviour without a line of its own for that rule
- **THEN** the behaviour is not marked `own`

#### Scenario: The answer with the lines taken out
- **WHEN** the lines that keep an `own` behaviour are taken out of the reference answer and nothing is added
- **THEN** the hidden tests leave that behaviour unmet on the result

#### Scenario: A rule in a file the answer changes is not own
- **WHEN** the file an `established` behaviour rests on is in the task's list of answer files
- **THEN** the behaviour is not marked `own`

### Requirement: The living specs are audited against each behaviour
Before a spec-backed task is adopted, someone who knows no arm's result SHALL read each behaviour, and each item of the task's review checklist, against the living specs of the task's start and mark it `agrees`, `silent` or `contradicts`. One marked `contradicts` SHALL be repaired or taken out, so that no answer is failed, and no problem is counted, for following a living spec. The marks live with the basis record; the plan SHALL give how many behaviours of each task carry each mark.

#### Scenario: A behaviour a living spec speaks against
- **WHEN** the audit finds that a living spec states the opposite of what a behaviour's test expects
- **THEN** the behaviour is repaired or taken out before the task is adopted, and the two-way proof is made again

#### Scenario: A checklist item a living spec speaks against
- **WHEN** an item of the task's checklist rests on a file whose rule a living spec states differently
- **THEN** the item is taken out before the checklist is pinned

#### Scenario: A rule the specs and the code state differently
- **WHEN** the living specs say that one role may do a thing and the code lets another role do it
- **THEN** no behaviour and no checklist item of the task decides which of the two an answer follows

#### Scenario: The plan gives the audit's counts
- **WHEN** the plan of `spec-backed-3` is read
- **THEN** it gives, for each task, how many behaviours are marked `agrees` and `silent`, and says that none is marked `contradicts`

### Requirement: A spec-backed task is tried with and without the living specs
Before a spec-backed task joins a comparison, at least three fresh agents SHALL answer it from a tree without the living-spec directories and three from a tree with them, each group in three different ways of working. The trial SHALL be read on the main measure of that comparison, by a rule that reads no label of an answer and that is written down before an answer is measured. Where the main measure is the share of behaviours met, the task SHALL be left out only when every answer meets every behaviour. Where it is planted faults noticed, the task SHALL be left out only when the scores leave no room: fewer than four of every six answers have an observed score, or the scores span less than 0.10, or more than half of them reach 0.95. It SHALL NOT be chosen, left out or changed because one input's answers did better. The plan SHALL list each candidate tried with both groups' scores.

#### Scenario: Six complete answers
- **WHEN** all six trial answers of a candidate meet every behaviour, and the main measure of the comparison is the share of behaviours met
- **THEN** the candidate joins no phase of that comparison, and the plan names it with its scores

#### Scenario: The answers with the specs did better
- **WHEN** the three answers with the specs meet more behaviours than the three without
- **THEN** the task stays as it is, and the plan gives both scores as what the trial showed and not as a result

#### Scenario: One group is complete and the other is not
- **WHEN** the three answers without the specs meet every behaviour and one answer with them does not
- **THEN** the task is kept, because not every trial answer is complete

#### Scenario: Complete answers whose tests differ
- **WHEN** every trial answer of a task meets every behaviour, their shares of planted faults noticed run from 0.75 to 0.98, and two of six reach 0.95
- **THEN** the task may join a comparison whose main measure is planted faults noticed, and that plan says that every trial answer was complete

#### Scenario: Tests that leave no room
- **WHEN** four of six trial answers of a task notice 0.95 or more of their planted faults
- **THEN** the task joins no comparison whose main measure is planted faults noticed

#### Scenario: The rule reads no label
- **WHEN** the scores of the trial answers are read for room
- **THEN** the rule is applied to all answers of the task together, and which of them had the living specs changes nothing

### Requirement: Three candidates, one revision each
The candidates for the two tasks SHALL be tried in the order the plan fixes before the first trial, and at most three SHALL be tried. A candidate MAY be revised once after its trial, by someone who is told neither which input nor which way of working each trial answer had, and SHALL then be tried again with new agents. When fewer than two candidates are adopted, no phase of the comparison SHALL start, and the plan SHALL report the trials as the result. A candidate that one comparison left out MAY be adopted for a later comparison with another main measure, unchanged; the plan of that comparison SHALL say which comparison left it out and why.

#### Scenario: A candidate that every answer completes twice
- **WHEN** all trial answers of a candidate are complete, and all trial answers of its one revision are complete too
- **THEN** the candidate is left out and the next one in the plan's order is tried

#### Scenario: Only one candidate is adopted
- **WHEN** three candidates were tried and one was adopted
- **THEN** the driver refuses both phases for the missing task, and the plan reports the trials as the result

#### Scenario: The reviser does not know the inputs
- **WHEN** a candidate is revised after its trial
- **THEN** the reviser reads the trial answers under letters, and nothing it is given says which answer had the living specs or how its agent was told to work

#### Scenario: A task left out on behaviours is adopted for its tests
- **WHEN** a candidate was left out because every trial answer was complete, and a later comparison decides on planted faults noticed
- **THEN** its request, its start, its reference answer and its hidden tests are adopted as they were, and the later plan names the earlier comparison and its reason

### Requirement: A trial answer is built and graded by the harness
`node bin/trial.mjs build` SHALL make a trial tree from a starting tree, a brief and an interface note, with the target's dependencies and without its living-spec directories unless `--with-specs` is given. `grade` SHALL run given hidden tests on a trial answer under the grading environment, only on a disposable runner, and SHALL count a behaviour as met only when a test of it ran and all its tests passed. Neither SHALL call a model, write a ledger row or need an adopted task.

#### Scenario: A tree without the specs
- **WHEN** a trial tree is built from a start that holds a living-spec directory, without `--with-specs`
- **THEN** the tree holds no file under that directory and no `.claude/` folder, and its `REQUEST.md` holds the brief and the interface note

#### Scenario: A tree with the specs
- **WHEN** the same tree is built with `--with-specs`
- **THEN** it holds the living-spec directory as the start has it, and nothing else differs

#### Scenario: A test file that does not load
- **WHEN** a hidden test file fails to load in a trial tree
- **THEN** every behaviour that only that file tests is unmet, and `grade` says that the file did not load and exits non-zero

#### Scenario: A skipped test meets nothing
- **WHEN** the only test of a behaviour is skipped
- **THEN** that behaviour is unmet

#### Scenario: Off the runner, no trial is graded
- **WHEN** `grade` runs without `CHRONOMETER_DISPOSABLE_RUNNER=1`
- **THEN** it runs no code of the trial tree and says so

#### Scenario: A trial leaves no record in the ledger
- **WHEN** a trial tree is built and graded
- **THEN** the ledger holds no new row, no model was called, and the result is a file beside the trial tree

### Requirement: Grading leaves a trial tree as it was
`grade` SHALL run in a copy of the trial tree, under `chronometer-trial/` in the system temporary directory, and SHALL leave the tree as it found it, with no hidden test and no result file in it. It SHALL write its result beside the tree. On an interrupt or a termination signal it SHALL end its test run with every process it started and remove the copy.

#### Scenario: A graded tree holds no hidden test
- **WHEN** a trial tree has been graded
- **THEN** every file of the tree is what it was before, and the tree holds no hidden test and no result file

#### Scenario: A grading that is interrupted
- **WHEN** `grade` is interrupted while the hidden tests run
- **THEN** no process it started is running, its copy is gone, and it exits non-zero

### Requirement: A trial tree becomes an answer the review can read
`node bin/trial.mjs pack` SHALL turn a tree that answers an adopted task into a run directory in the stored shape: the task's snapshot as the baseline and one commit with the tree's differences, less `REQUEST.md` and every hidden test path of the task. With `--reference` it SHALL pack the task's reference answer without its hidden tests. The record SHALL carry no mark that exempts a run from the run-code gate. A packed answer SHALL rebuild to the tree it was packed from, less what was left out.

#### Scenario: A packed answer rebuilds
- **WHEN** a trial tree is packed and the result is rebuilt as a stored run is
- **THEN** the rebuilt tree equals the trial tree, file for file, apart from the dependency folder and `REQUEST.md`

#### Scenario: The reference answer holds no hidden test
- **WHEN** the reference answer of a task is packed
- **THEN** the packed tree holds the answer's files and no hidden test of the task

#### Scenario: A tree that still holds a hidden test
- **WHEN** the tree given to `pack` holds a file at a hidden test path of the task
- **THEN** the packed answer holds no file at that path

#### Scenario: A packed answer is not exempt from the gate
- **WHEN** a packed answer, the reference answer among them, is graded with `node bin/grade.mjs` without `CHRONOMETER_DISPOSABLE_RUNNER=1`
- **THEN** no code of it is executed, because its record does not mark it as an oracle run

#### Scenario: A task that is not adopted
- **WHEN** `pack` is given a task that has no folder under `tasks/`
- **THEN** it exits non-zero and names the task

### Requirement: The tasks of the fourth spec-backed comparison
`spec-backed-4` and its control SHALL run `griddle-10`, `griddle-11`, `griddle-7-3` and `griddle-8`. The room of each SHALL be read on planted faults noticed, by the rule of "A spec-backed task is tried with and without the living specs", with a fault at every site. Where no trial answer of a task is kept, its room SHALL be read from stored runs that answered the same request. The plan SHALL give, for each task, the answers read, where they come from, the lowest and the highest score and the decision, and SHALL say which tasks an arm has run before.

#### Scenario: A task whose trial answers are gone
- **WHEN** the trial answers of `griddle-7-3` are no longer there, and seven stored runs answered the same request as `griddle-7-2`
- **THEN** its room is read from those seven, and the plan says so

#### Scenario: The plan gives the figures of all four
- **WHEN** the plan of `spec-backed-4` is read
- **THEN** a table holds one row for each of the four tasks, and each decision is what the rule gives for the row's figures
