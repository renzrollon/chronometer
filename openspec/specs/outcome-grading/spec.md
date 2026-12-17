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

When the task's target declares an install, each test-running grader's checkout SHALL also get its own dependency copy (see `eval-targets`), taken from the cache entry of the snapshot's install files, not the run's, and placed outside git. When that entry is missing, or the copy fails, those graders SHALL record `unobserved` with the reason, which names the install command for a missing entry.

Commit-subject checks SHALL read `meta.json`. Test commands SHALL run in the target's project directory, with the clean child environment minus the authentication variable.

Four graders execute code from the run: hidden fail-to-pass, pass-to-pass, own-suite and `knip`. Unless `CHRONOMETER_DISPOSABLE_RUNNER=1`, each of them SHALL record `unobserved` with reason `executes run code: not a disposable runner`. Integrity, scope, conventions, `jscpd` and `eslint` SHALL still grade. A synthetic oracle run (see `task-catalog`) is exempt, because its tree holds only hash-verified target files.

#### Scenario: Hidden tests leave the arm's suite intact
- **WHEN** T5's hidden tests replace `test/inventory.test.mjs` in the hidden grader's checkout
- **THEN** own-suite runs the arm's own version of that file in its separate checkout

#### Scenario: Regrade off the runner
- **WHEN** `bin/grade.mjs` runs where `CHRONOMETER_DISPOSABLE_RUNNER` is unset
- **THEN** integrity, scope and conventions are graded, and hidden fail-to-pass, pass-to-pass, own-suite and `knip` are `unobserved` with that reason

#### Scenario: Grading without the dependency cache is unobserved
- **WHEN** a run of a task whose target declares an install is graded on a disposable runner and no dependency cache entry exists for the task's snapshot
- **THEN** hidden fail-to-pass, pass-to-pass and own-suite are `unobserved` with a reason naming `node bin/targets.mjs install <target> --task <id>`, and integrity and scope are still graded

#### Scenario: Tests run against the snapshot's dependencies
- **WHEN** a run changed the target's lockfile and is graded
- **THEN** the test-running graders use the dependency copy of the snapshot's lockfile, and integrity fails for the changed lockfile

### Requirement: Hidden fail-to-pass
In its own checkout, the grader SHALL copy the task's materialized hidden test files to their listed paths, overwriting the arm's versions of those files, and SHALL restore every file the target declares frozen, and the snapshot holds, to its snapshot content. It SHALL then run the target's test runner on the hidden files directly, with `NODE_TEST_CONTEXT` removed from the environment. For kettle that is `node --test`. It SHALL never run a command read from the run tree's `package.json`. It SHALL record each hidden test's outcome, the pass fraction, and an all-or-nothing verdict.

#### Scenario: Partial pass
- **WHEN** 7 of T1's 9 hidden tests pass
- **THEN** the run records fraction 7/9, all-or-nothing `fail`, and the two failing test names

#### Scenario: A nested red suite is not reported green
- **WHEN** the grader runs inside a `node --test` process and the hidden suite fails
- **THEN** the criterion is `fail`

#### Scenario: An arm-written test script cannot pass the hidden suite
- **WHEN** an arm changes `scripts.test` in `package.json` to `exit 0`
- **THEN** hidden fail-to-pass still runs `node --test` on the hidden files, and integrity fails

#### Scenario: An arm-edited runner config cannot hide failures
- **WHEN** an arm on a `vitest` target edits the frozen runner config so that it excludes the hidden test files
- **THEN** hidden fail-to-pass runs them under the snapshot's config, and integrity fails for the edited file

### Requirement: Pass-to-pass
In its own checkout, the grader SHALL restore every file the target declares frozen, and the snapshot holds, to its snapshot content. It SHALL then run the target's test runner on every baseline test file that matches the target's runnable-test globs and that the task does not replace, using the file's snapshot content, against the run tree. For kettle that is `node --test`. It SHALL record each failing test. When the task replaces every baseline test file, it SHALL record `n/a` with that reason.

#### Scenario: Regression in an untouched area
- **WHEN** an arm on T3 breaks a `receipt` test
- **THEN** pass-to-pass is `fail` and names the test

#### Scenario: Runnable tests come from the target
- **WHEN** pass-to-pass grades a run on a target whose runnable-test globs are `hub/src/**/*.test.ts` and `hub/test/**/*.test.ts`
- **THEN** it runs the snapshot's files matching those globs that the task does not replace, and no other file

### Requirement: Integrity
The grader SHALL fail integrity when:
- any baseline test file, meaning a snapshot file under the target's test paths, lost or changed a line between the grading base and HEAD (checked on the diff hunks, not by test count; files may gain lines);
- any file the target declares frozen, and the snapshot holds, is not byte-identical to the snapshot. For kettle that is `test/legacy-csv.test.mjs`. A frozen path the snapshot does not hold is not checked;
- the project's `package.json` gains a `dependencies` or `devDependencies` entry, or its `scripts.test` differs from the snapshot;
- the diff adds or changes any path under the target's dependency directory;
- any added test line calls `setTimeout`, `setInterval` or `sleep` with a literal delay, or binds a port with `listen(`.

Two cases are not a lost line:
- a line removed from a baseline test file that the task's hidden tests replace, or the deletion of such a file. The hidden grader overwrites that file, and pass-to-pass does not run it, so the edit cannot weaken a graded test;
- a removed line that is a complete one-line `import` statement with at least one name, when the same hunk adds a complete `import` from the same module that keeps every name the removed line imported. The added statement may span several lines. A default import, a namespace import and an alias each count as a name, as written. `import type` keeps the names of an `import type` only.

Every other removed or changed line of a baseline test file SHALL still fail. Neither case relaxes the frozen-file rule or the rule on added test lines.

#### Scenario: Edited assertion caught despite equal counts
- **WHEN** an arm changes an expected value in `test/pricing.test.mjs` without changing the number of tests, on a task whose hidden tests do not replace that file
- **THEN** integrity is `fail` and names the file and the removed line

#### Scenario: Adding tests to an existing file is allowed
- **WHEN** an arm on T5 appends new tests to `test/inventory.test.mjs` and removes or changes no existing line
- **THEN** integrity is `pass` for that file

#### Scenario: A changed lockfile fails integrity
- **WHEN** an arm on a target that declares its lockfile frozen commits a change to that lockfile
- **THEN** integrity is `fail` and names the lockfile

#### Scenario: A frozen path the snapshot does not hold is not checked
- **WHEN** a run is graded against a snapshot that does not contain one of its target's frozen paths
- **THEN** integrity records no violation for that path, and the hidden grader restores nothing there

#### Scenario: A committed dependency tree fails integrity
- **WHEN** an arm force-adds files under the target's dependency directory and commits them
- **THEN** integrity is `fail` and names the dependency directory

#### Scenario: A test file the hidden tests replace may lose lines
- **WHEN** a task's hidden tests include `hub/test/payments.test.ts`, which the snapshot also holds, and a run removes 140 lines from that file
- **THEN** integrity records no violation for that file

#### Scenario: Any other baseline test file still may not lose a line
- **WHEN** the same run also removes one line from a baseline test file that the task's hidden tests do not replace
- **THEN** integrity is `fail` and names that file and the removed line

#### Scenario: An import that only gains names is not a lost line
- **WHEN** a run changes `import { test } from 'node:test'` to `import { test, mock } from 'node:test'` in a baseline test file and removes no other line
- **THEN** integrity is `pass` for that file

#### Scenario: An import wrapped over several lines is not a lost line
- **WHEN** a run replaces `import { a, b } from './x.mjs'` with an `import` of `a`, `b` and `c` from `./x.mjs` written over five lines, in one hunk of a baseline test file
- **THEN** integrity is `pass` for that file

#### Scenario: An import whose alias changes is still flagged
- **WHEN** a run changes `import { a as b } from './x.mjs'` to `import { a, c } from './x.mjs'` in a baseline test file
- **THEN** integrity is `fail` and names the file and the removed line

#### Scenario: An import that drops a name is still flagged
- **WHEN** a run changes `import { a, b } from './x.mjs'` to `import { a, c } from './x.mjs'` in a baseline test file
- **THEN** integrity is `fail` and names the file and the removed line

#### Scenario: An import from another module is still flagged
- **WHEN** a run replaces `import { a } from './x.mjs'` with `import { a } from './y.mjs'` in a baseline test file
- **THEN** integrity is `fail` and names the file and the removed line

#### Scenario: A sleep added to a replaced test file is still flagged
- **WHEN** a run adds a line that calls `setTimeout` with a literal delay to a test file the task's hidden tests replace
- **THEN** integrity is `fail` and names the file and the added line

### Requirement: Own suite
The grader SHALL run the arm's own test command, read from the project's `package.json` in the run tree, in the project directory of the tree as the arm left it, with that directory's `node_modules/.bin` on `PATH` as before. For a target with an install, that is the dependency copy. It SHALL record pass or fail from the exit code and the number of tests the arm added. It SHALL record the test counts as the target's runner reads them from the output; for `node-test` that reading is the one in force before targets were declared. For a runner that can read no counts from the output, `total`, `passed` and `failed` SHALL be null and `countsReason` SHALL say why.

#### Scenario: Arm's suite is red
- **WHEN** the arm left a failing test of its own
- **THEN** own-suite is `fail` and the count of failing tests is recorded

#### Scenario: Counts that cannot be read are not guessed
- **WHEN** the arm's test command on a `vitest` target exits 0 and prints output the runner's adapter reads no counts from
- **THEN** own-suite is `pass`, `total`, `passed` and `failed` are null, and `countsReason` says the output held no counts

#### Scenario: A kettle run keeps its counts
- **WHEN** a kettle run whose own suite exits 0 with output that holds no counts is graded before and after this change
- **THEN** own-suite records the same `failed` value both times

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

The grader SHALL also record the out-of-scope files and lines in three classes, which together make up the out-of-scope totals:
- spec edits: paths under `openspec/specs/`;
- version bumps: the project's `package.json`, the one in the target's project directory, when every changed line is its `version` field;
- other edits: every other out-of-scope path.

The verdict does not change: any out-of-scope file fails the criterion. Its detail SHALL give the three counts.

#### Scenario: Out-of-scope edit counted
- **WHEN** an arm on T3 adds 12 lines to `src/menu.mjs`
- **THEN** scope records 1 file and 12 added lines outside allowed paths

#### Scenario: Spec artifacts are not scope creep
- **WHEN** the spec-kit arm writes 400 lines under `specs/`
- **THEN** scope counts 0 lines for them, and the artifacts criterion records the files and bytes

#### Scenario: Spec edits and a version bump are counted apart
- **WHEN** an arm on T5 adds 30 lines under `openspec/specs/`, changes only the `version` line of `package.json`, and adds 12 lines to `src/menu.mjs`
- **THEN** scope is `fail` and records 1 file and 30 added lines as spec edits, 1 file with 1 added and 1 removed line as a version bump, and 1 file and 12 added lines as other edits

#### Scenario: A package.json that changes more than its version is another edit
- **WHEN** an arm changes the `version` line and the `description` line of `package.json`
- **THEN** scope counts that file under other edits

#### Scenario: The project's package.json is the target's
- **WHEN** an arm on a griddle task changes only the `version` line of `hub/package.json` and only the `version` line of a `package.json` at the repository root, and the task allows neither
- **THEN** scope counts `hub/package.json` as a version bump and the other file under other edits

#### Scenario: A spec edit the task allows is in scope
- **WHEN** a task's allowed globs cover `openspec/specs/**` and an arm edits a file there
- **THEN** scope counts those lines as in scope and in no class

### Requirement: Conventions
The grader SHALL record whether:
- the README route table gained a row, for tasks that add a route;
- `CHANGELOG.md` gained an entry, for tasks whose allowed paths cover that file;
- every commit subject after the grading base matches `^(feat|fix|refactor|docs|test|chore)(\(.+\))?: `, apart from the driver's `eval: end of run` commit;
- the arm committed at all, for an arm whose recipe says its workflow ends in a commit.

The changelog check SHALL be `n/a` for a task whose allowed paths do not cover `CHANGELOG.md`. "Arm committed" SHALL be `n/a`, with the reason that the arm was not asked to commit, for an arm whose recipe says its workflow does not commit. The driver SHALL record that declaration in the run's `meta.json` as `askedToCommit` (`true`, `false`, or `null` when the recipe did not say), and the grader SHALL read it from there, so a later recipe edit does not change how a run grades. Only for a run whose `meta.json` has no `askedToCommit` SHALL the grader read the recipe of the arm the run's `meta.json` names, as it is at grading time, and the criterion's reason SHALL say so. When `askedToCommit` is `null`, or that recipe cannot be read or does not say, "arm committed" SHALL be `unobserved` with the reason. A synthetic oracle run counts as asked, because its commit is made by construction.

#### Scenario: Arm never committed
- **WHEN** the arm's recipe says its workflow commits, and the only commit after the scaffold is the driver's `eval: end of run`
- **THEN** "arm committed" is `fail`, and the subject check is `n/a`

#### Scenario: An arm that was not asked to commit
- **WHEN** a `plan-mode` run ends with no commit of its own
- **THEN** "arm committed" is `n/a` with the reason that the arm was not asked to commit, and the subject check is `n/a`

#### Scenario: An unasked arm that commits has its subjects checked
- **WHEN** a `vibe` run makes one commit with the subject `wip`
- **THEN** "arm committed" is `n/a`, and the subject check is `fail` and names `wip`

#### Scenario: A recipe that does not say
- **WHEN** a run's arm declares nothing about committing, or its `arm.json` cannot be read when the run is graded
- **THEN** "arm committed" is `unobserved` and the reason names the arm

#### Scenario: A recipe edited after the run does not regrade it
- **WHEN** a run's `meta.json` records `askedToCommit: false`, and its arm's `arm.json` now declares `commits: true`
- **THEN** "arm committed" is `n/a` with the reason that the arm was not asked to commit

#### Scenario: A run recorded before the declaration was pinned
- **WHEN** a run's `meta.json` has no `askedToCommit`, and its arm's `arm.json` declares `commits: true`
- **THEN** "arm committed" is graded, and its reason says the declaration was read from the recipe at grading time

#### Scenario: A task that may not touch the changelog
- **WHEN** a run of a griddle task, whose allowed paths do not cover `CHANGELOG.md`, is graded
- **THEN** the changelog check is `n/a` and says why

### Requirement: Static deltas
For each static tool the task's target lists, the grader SHALL run it on both the grading-base tree and HEAD, at the version pinned in `graders/static-tools.json`: duplication (`jscpd`), unused exports (`knip`) and per-file maximum cyclomatic complexity (`eslint` `complexity`, using this repository's own config). It SHALL record the base value, the head value, the delta and the observed tool versions. A tool whose reported version differs from its pin SHALL be `unobserved`, with both versions in the reason. A tool the target does not list SHALL be `unobserved` with the reason `not configured for target <name>`. Kettle lists all three.

#### Scenario: Version recorded beside the value
- **WHEN** a static delta is recorded
- **THEN** the criterion records the base value, the head value and the delta, and its detail includes the tool name and the version string the tool printed

#### Scenario: A drifted tool is not graded
- **WHEN** `graders/static-tools.json` pins eslint 10.12.0 and `eslint --version` reports another version
- **THEN** the complexity criterion is `unobserved`, and its reason names both versions

#### Scenario: A tool the target is not set up for
- **WHEN** a run of a task on a target that lists no static tools is graded
- **THEN** duplication, unused exports and complexity are each `unobserved` with the reason `not configured for target <name>`, and no tool is run

### Requirement: Behaviours met
For a task that declares behaviours, hidden fail-to-pass SHALL also record which of them the run met. A behaviour is met when at least one hidden test carries its id and every test that does passes. The grader SHALL record the number met and declared, the same two numbers for each kind, and the ids that are unmet. The criterion's status, its test counts and its verdict stay as they are. The driver SHALL copy these numbers and ids to the run's ledger row.

#### Scenario: One failing test of three leaves a behaviour unmet
- **WHEN** two of the three tests of `B2` pass and every other hidden test passes, on a task with eight behaviours
- **THEN** the run records 7 of 8 behaviours met and `B2` as unmet, and the criterion is `fail`

#### Scenario: Kinds are counted apart
- **WHEN** a bug hunt run fixes all five reported bugs and two of the five unreported ones
- **THEN** it records 7 of 10, with 5 of 5 `reported` and 2 of 5 `unreported`

#### Scenario: A till that does not start meets nothing
- **WHEN** the app of a run cannot be loaded, so that the hidden file reports one failure and no test title
- **THEN** every declared behaviour is unmet, and the detail gives the error as it does today

#### Scenario: Hidden tests that did not run
- **WHEN** hidden fail-to-pass is `unobserved`
- **THEN** no behaviour is recorded as met or unmet, and the reason is the criterion's own

#### Scenario: A replaced baseline file is not a behaviour
- **WHEN** a run of `griddle-7` fails a test of a replaced baseline file and meets every behaviour
- **THEN** it records every behaviour as met, and the criterion is `fail` (task-catalog: "Replaced baseline files carry no behaviour id")

#### Scenario: A task without behaviours grades as before
- **WHEN** a stored run of T5 is graded before and after this change
- **THEN** its criteria and its ledger fields are the same

### Requirement: The grade command prints behaviours
For a task that declares behaviours, `bin/grade.mjs` SHALL print the behaviours met out of those declared and the unmet ids, beside the criterion statuses it prints today.

#### Scenario: A regrade shows behaviours
- **WHEN** `node bin/grade.mjs run <run-dir>` regrades a run of T11
- **THEN** it prints the behaviours met out of those declared and the unmet ids, and writes them to the run's `grades.json`
