# task-catalog Specification

## Purpose
Defines the ten tasks every arm receives: what the owner asks for, what the hidden tests pin, which paths count as in scope, and proof that each task can be solved on its snapshot.

## Requirements

### Requirement: Task definition
Each task T1–T10 SHALL have a directory containing:
- `brief.md`: owner-voice intent, ending with the shared test line "tests required, node:test, no sleeping, no ports";
- `contract.md`: the routes, module paths and export names the hidden tests import or call; the driver hands it to every arm after the brief, as part of `{brief}`;
- `allowed.txt`: one glob per line, the paths the task may touch;
- `task.json`: snapshot id, hidden test paths, oracle source paths, source commit `4a65c70`, and a content hash per hidden and oracle file.

#### Scenario: Catalog validation passes for every task
- **WHEN** the catalog validator runs
- **THEN** each of T1–T10 has all four files, `task.json` parses, every hidden and oracle path is listed with a hash, and the brief ends with the shared test line

#### Scenario: A brief must not leak findings
- **WHEN** the validator scans a brief and its contract
- **THEN** it fails the task if either contains a source path outside the contract's module list, a phrase from the kettle brief's `Codebase Findings` or `Critical Files` sections, or a commit id

### Requirement: Slice composition
Task oracle and hidden-test sets SHALL follow the slices of `4a65c70`.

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

T1–T8 and T10 SHALL use the baseline snapshot. T9 SHALL use the wiring snapshot.

#### Scenario: Slices partition the feature commit
- **WHEN** the validator compares the union of T1–T9 oracle paths with the `src/` paths changed in `4a65c70`
- **THEN** the two sets are equal, and no path appears in two of T1–T9

### Requirement: Allowed paths
Each task's `allowed.txt` SHALL include its oracle source globs, `test/**`, `README.md` and `CHANGELOG.md`. Every task whose contract adds a route SHALL also include `src/router.mjs`.

#### Scenario: Mounting a route is in scope
- **WHEN** an arm on T1 adds its routes to `src/router.mjs`
- **THEN** the scope grader counts those lines as in scope

### Requirement: Oracle check
The harness SHALL refuse to run or grade a task unless its oracle check passes. The check SHALL:
1. build the task's snapshot;
2. apply the task's oracle files;
3. copy in the hidden tests;
4. run `node --test` on the hidden test files and on every baseline test file the task did not replace, through the same command the graders use;
5. require all of those tests to pass.

#### Scenario: Unsatisfiable task refuses the matrix
- **WHEN** a phase includes a task whose oracle check fails
- **THEN** the driver refuses to start the phase and names the task, the failing test names and the command output tail

#### Scenario: Oracle result is cached by content
- **WHEN** the oracle check has passed for a task and neither its manifest hashes nor the snapshot inputs have changed
- **THEN** a later check reuses the recorded pass without rerunning the suite, and says so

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
