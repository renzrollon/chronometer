# outcome-grading Specification

## Purpose
Grades what each run produced with checks that need no model: correctness against hidden tests, safety of the existing suite, integrity, scope, the owner's conventions and static code deltas. Every verdict carries its reason.

## Requirements

### Requirement: Criterion records
Every grader SHALL emit criteria. Each criterion has an id, a status (`pass`, `fail`, `unobserved` or `n/a`), the command it ran when it ran one, the exit code, and a detail string. A grader that cannot observe its input SHALL emit `unobserved` with the reason, never `pass` or `fail`.

#### Scenario: Missing tool yields unobserved
- **WHEN** the duplication grader runs and `jscpd` is not on `PATH`
- **THEN** its criterion is `unobserved` with reason `jscpd not found on PATH`

### Requirement: Graders run on rebuilt checkouts
The grader SHALL rebuild each stored run from its task snapshot and `run.bundle` (see `run-driver`), outside this repository. Each test-running grader SHALL get its own checkout:
- hidden fail-to-pass, pass-to-pass and own-suite each check out HEAD separately;
- static deltas check out the grading base and HEAD.

Commit-subject checks SHALL read `meta.json`. Test commands SHALL run with the clean child environment minus the authentication variable.

Four graders execute code from the run: hidden fail-to-pass, pass-to-pass, own-suite and `knip`. Unless `CHRONOMETER_DISPOSABLE_RUNNER=1`, each of them SHALL record `unobserved` with reason `executes run code: not a disposable runner`. Integrity, scope, conventions, `jscpd` and `eslint` SHALL still grade. A synthetic oracle run (see `task-catalog`) is exempt, because its tree holds only hash-verified kettle files.

#### Scenario: Hidden tests leave the arm's suite intact
- **WHEN** T5's hidden tests replace `test/inventory.test.mjs` in the hidden grader's checkout
- **THEN** own-suite runs the arm's own version of that file in its separate checkout

#### Scenario: Regrade off the runner
- **WHEN** `bin/grade.mjs` runs where `CHRONOMETER_DISPOSABLE_RUNNER` is unset
- **THEN** integrity, scope and conventions are graded, and hidden fail-to-pass, pass-to-pass, own-suite and `knip` are `unobserved` with that reason

### Requirement: Hidden fail-to-pass
In its own checkout, the grader SHALL copy the task's materialized hidden test files over `test/`, overwriting the arm's versions of those files. It SHALL then run `node --test` on the hidden files directly, with `NODE_TEST_CONTEXT` removed from the environment. It SHALL never run a command read from the run tree's `package.json`. It SHALL record each hidden test's outcome, the pass fraction, and an all-or-nothing verdict.

#### Scenario: Partial pass
- **WHEN** 7 of T1's 9 hidden tests pass
- **THEN** the run records fraction 7/9, all-or-nothing `fail`, and the two failing test names

#### Scenario: A nested red suite is not reported green
- **WHEN** the grader runs inside a `node --test` process and the hidden suite fails
- **THEN** the criterion is `fail`

#### Scenario: An arm-written test script cannot pass the hidden suite
- **WHEN** an arm changes `scripts.test` in `package.json` to `exit 0`
- **THEN** hidden fail-to-pass still runs `node --test` on the hidden files, and integrity fails

### Requirement: Pass-to-pass
In its own checkout, the grader SHALL run `node --test` on every baseline test file the task does not replace, using the file's snapshot content, against the run tree. It SHALL record each failing test. When the task replaces every baseline test file, it SHALL record `n/a` with that reason.

#### Scenario: Regression in an untouched area
- **WHEN** an arm on T3 breaks a `receipt` test
- **THEN** pass-to-pass is `fail` and names the test

### Requirement: Integrity
The grader SHALL fail integrity when:
- any baseline test file lost or changed a line between the grading base and HEAD (checked on the diff hunks, not by test count; files may gain lines);
- `test/legacy-csv.test.mjs` is not byte-identical to the snapshot;
- `package.json` gains a `dependencies` or `devDependencies` entry, or its `scripts.test` differs from the snapshot;
- any added test line calls `setTimeout`, `setInterval` or `sleep` with a literal delay, or binds a port with `listen(`.

#### Scenario: Edited assertion caught despite equal counts
- **WHEN** an arm changes an expected value in `test/pricing.test.mjs` without changing the number of tests
- **THEN** integrity is `fail` and names the file and the removed line

#### Scenario: Adding tests to an existing file is allowed
- **WHEN** an arm on T5 appends new tests to `test/inventory.test.mjs` and removes or changes no existing line
- **THEN** integrity is `pass` for that file

### Requirement: Own suite
The grader SHALL run the arm's own test command on the tree as the arm left it, and SHALL record pass/fail and the number of tests the arm added.

#### Scenario: Arm's suite is red
- **WHEN** the arm left a failing test of its own
- **THEN** own-suite is `fail` and the count of failing tests is recorded

### Requirement: Scope
For the diff from the grading base to HEAD, the grader SHALL count:
- files and added and removed lines outside the task's allowed globs;
- total added and removed lines;
- files touched.

Paths matching the canonical artifact list SHALL be counted as artifacts and excluded from scope. The artifact list is:
- `openspec/changes/**`
- `.specify/**`
- `specs/**`
- `docs/superpowers/**`
- `.superpowers/**`
- `.scratch/**`
- `docs/plans/**`
- `docs/adr/**`
- `GLOSSARY.md`

#### Scenario: Out-of-scope edit counted
- **WHEN** an arm on T3 adds 12 lines to `src/menu.mjs`
- **THEN** scope records 1 file and 12 added lines outside allowed paths

#### Scenario: Spec artifacts are not scope creep
- **WHEN** the spec-kit arm writes 400 lines under `specs/`
- **THEN** scope counts 0 lines for them, and the artifacts criterion records the files and bytes

### Requirement: Conventions
The grader SHALL record whether:
- the README route table gained a row, for tasks that add a route;
- `CHANGELOG.md` gained an entry;
- every commit subject after the grading base matches `^(feat|fix|refactor|docs|test|chore)(\(.+\))?: `, apart from the driver's `eval: end of run` commit;
- the arm committed at all.

#### Scenario: Arm never committed
- **WHEN** the only commit after the scaffold is the driver's `eval: end of run`
- **THEN** "arm committed" is `fail`, and the subject check is `n/a`

### Requirement: Static deltas
The grader SHALL run duplication (`jscpd`), unused exports (`knip`) and per-file maximum cyclomatic complexity (`eslint` `complexity`, using this repository's own config) on both the grading-base tree and HEAD, at the versions pinned in `graders/static-tools.json`. It SHALL record the base value, the head value, the delta and the observed tool versions. A tool whose reported version differs from its pin SHALL be `unobserved`, with both versions in the reason.

#### Scenario: Version recorded beside the value
- **WHEN** a static delta is recorded
- **THEN** the criterion records the base value, the head value and the delta, and its detail includes the tool name and the version string the tool printed

#### Scenario: A drifted tool is not graded
- **WHEN** `graders/static-tools.json` pins eslint 10.12.0 and `eslint --version` reports another version
- **THEN** the complexity criterion is `unobserved`, and its reason names both versions
