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
For each static tool the task's target lists, the grader SHALL run it on both the grading-base tree and HEAD, at the version pinned in `graders/static-tools.json`: duplication (`jscpd`), unused exports (`knip`) and per-file maximum cyclomatic complexity (`eslint` `complexity`, using this repository's own config). Duplication and complexity SHALL cover the JavaScript and the TypeScript of a tree. It SHALL record the base value, the head value, the delta and the observed tool versions. A tool whose reported version differs from its pin SHALL be `unobserved`, with both versions in the reason. A tool the target does not list SHALL be `unobserved` with the reason `not configured for target <name>`. Kettle lists all three. Griddle lists `eslint` and `jscpd`.

#### Scenario: Version recorded beside the value
- **WHEN** a static delta is recorded
- **THEN** the criterion records the base value, the head value and the delta, and its detail includes the tool name and the version string the tool printed

#### Scenario: A drifted tool is not graded
- **WHEN** `graders/static-tools.json` pins eslint 10.12.0 and `eslint --version` reports another version
- **THEN** the complexity criterion is `unobserved`, and its reason names both versions

#### Scenario: A tool the target is not set up for
- **WHEN** a run of a task on a target that lists no static tools is graded
- **THEN** duplication, unused exports and complexity are each `unobserved` with the reason `not configured for target <name>`, and no tool is run

#### Scenario: Griddle is measured without knip
- **WHEN** a run of a griddle task is graded with `eslint` and `jscpd` at their pins
- **THEN** duplication and complexity each record a base value, a head value and a delta over its TypeScript, and unused exports is `unobserved` with the reason `not configured for target griddle`

#### Scenario: Kettle's whole-tree numbers do not move
- **WHEN** a stored kettle run, graded before this change with every tool at its pin, is graded again with every tool and lint package at its pin
- **THEN** duplication, unused exports and complexity record the same base value, head value and delta as before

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

### Requirement: Measurement criteria read measured
`artifacts`, `duplication`, `unused-exports`, `complexity`, `change-complexity` and `change-duplication` are measurements: they record values and judge nothing. Wherever the harness prints the status of a criterion, a measurement that was taken SHALL print `measured`, and SHALL NOT be shown as a pass or counted in a pass rate. A measurement that was not taken stays `unobserved` with its reason. The stored record of a criterion keeps its form, so a row written before this change reads the same way. The ids are one list, in `lib/change-quality.mjs`, which every place that prints a status or counts criteria reads.

The tally of a graded run SHALL count the measurements apart from the criteria that judge: a measurement that was taken under `measured`, one that was not under `unmeasured`, and neither under `met`, `applicable` or `unobserved`. A tally that holds no `measured` count was written before this change, and its `met` counts each measurement that was taken.

#### Scenario: The grade command prints measured
- **WHEN** `node bin/grade.mjs run <run-dir>` grades a run whose six measurements were all taken
- **THEN** its line holds `artifacts=measured`, `duplication=measured`, `unused-exports=measured`, `complexity=measured`, `change-complexity=measured` and `change-duplication=measured`, and `pass` follows none of those six ids

#### Scenario: A measurement that was not taken keeps its reason
- **WHEN** `jscpd` is not on `PATH`
- **THEN** `duplication` and `change-duplication` are `unobserved` with the reason `jscpd not found on PATH`, and neither prints `measured`

#### Scenario: The tally counts measurements apart
- **WHEN** a graded run has four criteria that judge (one `pass`, one `fail`, one `unobserved` and one `n/a`) and six measurements, of which four were taken
- **THEN** its tally holds 1 met of 3 applicable, 1 not applicable and 1 unobserved, with 4 measured and 2 unmeasured

### Requirement: Production code of a change
The per-change measures SHALL cover production code only: files named `*.js`, `*.mjs`, `*.cjs`, `*.jsx`, `*.ts`, `*.mts`, `*.cts` or `*.tsx`, outside `node_modules`, outside the canonical artifact paths, and outside test code (a path under a `test` or `tests` directory, or a file named `*.test.*` or `*.spec.*`). An added line is a line that the run's diff against the grading base adds to such a file. A code line is a line that is not blank and that any part of a token covers; a comment is not a token. An added code line is an added line that is a code line.

#### Scenario: Tests do not move the measures
- **WHEN** two runs add the same production lines, and one of them also adds 300 lines under `test/`
- **THEN** both record the same added lines, added code lines, touched functions and cloned added lines

#### Scenario: Blank lines and comments are not code
- **WHEN** a run adds 10 lines to `src/menu.mjs`, of which 2 are blank and 3 hold only a comment
- **THEN** it records 10 added lines and 5 added code lines

#### Scenario: A template literal of several lines is code
- **WHEN** a run adds a template literal that starts on one line, holds a query of 4 lines with 1 blank line between them, and ends on a line of its own
- **THEN** it records 7 added lines and 6 added code lines

#### Scenario: Other file types are not counted
- **WHEN** a run adds 40 lines to a `.sql` migration and 12 lines to `src/roles.ts`
- **THEN** it records 12 added lines

### Requirement: Touched functions
The grader SHALL treat as a function each function declaration, function expression, arrow function, method, getter, setter and constructor in production code at HEAD. A function that is the direct value of a method, an accessor, a class field or an object property starts where that definition starts. Its code lines are the code lines from its first line to its last. A class field initializer and a class static block are not functions, and their complexity SHALL be in no per-change measure.

A run touches a function when its diff adds a code line that holds a token whose innermost enclosing function is that function. So a line may touch several functions, and an added blank or comment line touches none. A function from which the run only removed lines SHALL NOT count as touched.

#### Scenario: A line inside a callback touches the callback
- **WHEN** a run adds one line inside an arrow function that is passed as an argument inside `renderSheet`, and adds no other line to `renderSheet`
- **THEN** the arrow function is touched and `renderSheet` is not

#### Scenario: A one-line callback does not hide the function around it
- **WHEN** a run adds the line `return rows.map(row => row.id)` to `renderSheet`
- **THEN** `renderSheet` and the arrow function are both touched

#### Scenario: A comment touches nothing
- **WHEN** a run's only added line in `reserve` is a comment
- **THEN** `reserve` is not a touched function

#### Scenario: A class with fields is measured
- **WHEN** a run adds a class with the field `items = []`, the field `handler = (x) => { if (x) return 1 }` and a static block that holds an `if`
- **THEN** the arrow function of `handler` is the one touched function, with cyclomatic complexity 2, and `change-complexity` is not `unobserved`

#### Scenario: A removal alone touches nothing
- **WHEN** a run deletes three lines from `reserve` and adds none to it
- **THEN** `reserve` is not a touched function

#### Scenario: A new method is touched
- **WHEN** a run adds a method `restock` to an existing class in a `.ts` file
- **THEN** `restock` is a touched function, and the class's other methods are not

### Requirement: Change complexity
For a target that lists `eslint`, the grader SHALL record a `change-complexity` criterion from HEAD, the grading base and the run's diff. It SHALL hold the added code lines, the number of touched functions and their code lines, and erosion. For cyclomatic complexity it SHALL hold the sum, the largest value, the number of touched functions above 10 and how many of those were above 10 at the grading base; for cognitive complexity the sum, the largest value and the number above 15. It SHALL record the versions of `eslint` and of each lint package. `graders/change-quality.mjs` records this criterion and `change-duplication`, from the pure measures of `lib/change-quality.mjs`.

Only erosion and the count of functions above 10 at the base need the base tree. When the base tree cannot be measured, those two SHALL be absent with the reason, and every other value SHALL be recorded from HEAD. With no touched function the counts and the sums are 0, and each largest value SHALL be absent with the reason `no touched function`.

#### Scenario: One small function
- **WHEN** a run's only production change is a new function of 12 code lines, with cyclomatic complexity 3 and cognitive complexity 2
- **THEN** the criterion records 12 added code lines, 1 touched function of 12 code lines, a largest cyclomatic value of 3 with none above 10, a largest cognitive value of 2 with none above 15, and erosion 0

#### Scenario: A function with no decision has cognitive complexity 0
- **WHEN** a touched function holds no branch, loop or boolean operator
- **THEN** its cyclomatic complexity is 1 and its cognitive complexity is 0

#### Scenario: TypeScript and JSX are measured
- **WHEN** a griddle run adds a component to a `.tsx` file
- **THEN** the component is a touched function with a cyclomatic and a cognitive value, and no project configuration of the run's tree was read

#### Scenario: A file that cannot be parsed is not guessed
- **WHEN** a production file the run added cannot be parsed
- **THEN** `change-complexity` is `unobserved`, and its reason names the file

#### Scenario: A lint report of another shape is not guessed
- **WHEN** the lint report of a production file that the run added lines to is readable JSON that holds no list of functions
- **THEN** `change-complexity` is `unobserved`, and its reason names the file

#### Scenario: A file the run left alone does not void the measure
- **WHEN** a production file that the run's diff does not touch cannot be parsed
- **THEN** `change-complexity` is recorded

#### Scenario: The base tree cannot be measured
- **WHEN** the run of `eslint` on the grading-base tree fails and the run on HEAD succeeds
- **THEN** `complexity` is `unobserved`, and `change-complexity` records its values from HEAD, with erosion absent and the failure as its reason

#### Scenario: A change with no production code
- **WHEN** a run's diff adds lines only under `test/` and to `README.md`
- **THEN** the criterion records 0 added code lines and 0 touched functions, with 0 above 10 and 0 above 15
- **AND** erosion and the two largest values are absent with the reason `no touched function`

### Requirement: Erosion
Erosion SHALL be the share of the complexity mass a run added that went into functions above the limit. The mass of a function is its cyclomatic complexity multiplied by the square root of its code lines, as SlopCodeBench (arXiv 2603.24755) defines it. The added mass of a touched function is its mass at HEAD less its mass at the grading base, and never below 0; a function that is new has a base mass of 0. Erosion is the added mass of the touched functions whose cyclomatic complexity at HEAD is above 10, divided by the added mass of all touched functions. It is a number from 0 to 1. With no touched function, or with no added mass, it SHALL be absent with that reason, never 0.

A function's base version is found through the tokens of the lines that the run left unchanged, indentation aside. Each such token has an innermost function at HEAD and one at the base, and the two functions with the most tokens in common are matched first, the earlier in the file on a tie. A function at either side is matched once at most. A function at HEAD with no match is new. Files are matched by path, so every function of a renamed file is new.

#### Scenario: Complexity concentrated in one function
- **WHEN** a run adds two functions, one with cyclomatic complexity 12 and 36 code lines and one with cyclomatic complexity 2 and 16 code lines
- **THEN** their added masses are 72 and 8, and erosion is 0.9

#### Scenario: An old complex function is not charged to the run
- **WHEN** a run changes one line of a function that has cyclomatic complexity 25 and 100 code lines before and after, and adds a function with cyclomatic complexity 2 and 16 code lines
- **THEN** their added masses are 0 and 8, erosion is 0, and the criterion records 1 touched function above 10 that was above 10 at the base

#### Scenario: A branch added to a complex function counts for what it adds
- **WHEN** a run takes a function of 36 code lines from cyclomatic complexity 11 to 12, and adds a function with cyclomatic complexity 2 and 4 code lines
- **THEN** their added masses are 6 and 4, and erosion is 0.6

#### Scenario: A callback keeps its own base version
- **WHEN** a run edits one string in a function of cyclomatic complexity 3 and one string in the callback inside it, which has cyclomatic complexity 12, and changes nothing else
- **THEN** both are touched, both added masses are 0, erosion is absent with the reason `no added complexity`, and the criterion records 1 touched function above 10 that was above 10 at the base

#### Scenario: Re-indented code is not new
- **WHEN** a run wraps the body of a function of cyclomatic complexity 15 in one `if`, so that every line of the body is indented further
- **THEN** the function keeps its base version, and its added mass is what the `if` added

#### Scenario: A change of indentation only
- **WHEN** a run's only change to a file is to indent a function of cyclomatic complexity 15 further
- **THEN** the function keeps its base version, its added mass is 0, and erosion is absent with the reason `no added complexity`

#### Scenario: A change that adds no complexity
- **WHEN** a run only edits a string in one function of several lines
- **THEN** erosion is absent with the reason `no added complexity`

#### Scenario: No function above the limit
- **WHEN** a run adds complexity, and every touched function has a cyclomatic complexity of 10 or less
- **THEN** erosion is 0

### Requirement: Change duplication
For a target that lists `jscpd`, the grader SHALL record a `change-duplication` criterion from HEAD and the run's diff. It SHALL hold the added lines of production code, the number of them that lie inside a clone that `jscpd` reports in the HEAD tree, and that number divided by the added lines. A clone may pair an added line with existing code or with other added code. A run that adds no production line SHALL record the share as absent with that reason. The criterion needs only HEAD, so a failed measurement of the grading-base tree SHALL NOT void it.

#### Scenario: A copied helper
- **WHEN** a run adds 100 production lines, 20 of which are a copy of a function that already exists in another file
- **THEN** the criterion records 100 added lines, 20 cloned added lines and a share of 0.2

#### Scenario: Old duplication is not the run's
- **WHEN** the grading-base tree already holds a clone between two files, and the run adds lines to a third file that match nothing
- **THEN** the criterion records 0 cloned added lines

#### Scenario: A clone in TypeScript is found
- **WHEN** a griddle run adds the same 15-line block to two `.ts` files
- **THEN** all 30 lines are cloned added lines

#### Scenario: Every production file type can hold a clone
- **WHEN** a run adds the same 15-line block to two `.jsx` files
- **THEN** all 30 lines are cloned added lines

### Requirement: Lint packages at their pins
The complexity measures SHALL load `eslint-plugin-sonarjs` and `@typescript-eslint/parser` as the running `eslint` program resolves them, and each SHALL be at the version that `graders/static-tools.json` pins. The `typescript` that each of the two loads SHALL be at its pin too. When one of them is missing or at another version, `complexity` and `change-complexity` SHALL be `unobserved`, with the package, the version found and the pin in the reason. A lint configuration file or an inline lint comment inside the run's tree SHALL NOT change a measure.

#### Scenario: A package at another version
- **WHEN** the `typescript` that `@typescript-eslint/parser` loads reports a version other than its pin
- **THEN** `complexity` and `change-complexity` are `unobserved`, and each reason names `typescript`, the version found and the pin

#### Scenario: A missing package
- **WHEN** the running `eslint` cannot resolve `eslint-plugin-sonarjs`
- **THEN** `change-complexity` is `unobserved` with a reason that names the package, and no cognitive value is recorded as 0

#### Scenario: The run cannot switch the measure off
- **WHEN** a run adds an `eslint.config.mjs` to its tree and a comment that disables the complexity rules for one function
- **THEN** that function is measured as any other

### Requirement: Grader rules by version
A phase MAY name `graderRules`: 1, which is what a phase without the key gets, or 2. The driver SHALL write the version into the run's `meta.json`, and the graders SHALL read it there, so a regrade uses the rules the run was made under. Under version 2, and only there:
- integrity SHALL NOT count a line that opens a test when the same hunk adds that line again with another title only, nor a call that sets the test runner's own time limit (`test.setTimeout(...)`). A lost or changed assertion, a skipped test, a timer and a bound port SHALL still fail, on the line of such a call too;
- scope SHALL record version bumps and edits of the living specs in their classes and SHALL fail only for other edits outside the allowed paths;
- the arm's own suite SHALL run five times. Own-suite SHALL pass only when every run is green, and SHALL record how many were red and the names of the failing tests.

The oracle grade of a task (see `task-catalog`) SHALL use version 1 whatever version the phase names, so it runs the reference suite once.

#### Scenario: A stored run keeps its rules
- **WHEN** a run whose `meta.json` names no version is graded again
- **THEN** its integrity, scope and own-suite verdicts are those of version 1

#### Scenario: A time limit hides nothing on its line
- **WHEN** a run graded under version 2 adds the test line `test.setTimeout(9000); await new Promise(r => setTimeout(r, 5000))`
- **THEN** integrity is `fail` and names the line, and a line that holds only `test.setTimeout(9000)` is no violation

#### Scenario: A suite that fails now and then
- **WHEN** an arm's suite is red in one of five runs under version 2
- **THEN** own-suite is `fail`, records 5 runs and 1 red, and names the test that failed

### Requirement: Mutation score
`node bin/mutation.mjs <phase | run-dir>` SHALL say how much an arm's own tests would notice. For each stored run it SHALL rebuild the tree the arm left, plant one small fault at a time in the production lines the arm added, run the arm's own tests, and write `mutation.json` beside `meta.json` with the faults planted, those noticed and the place of each one missed. It makes no model call, and it executes run code, so it SHALL refuse to run off a disposable runner.
- A fault SHALL change one token on one added line: a comparison, a logical operator, a sign, a boolean, a whole number, a negation, or a guard that never fires. None SHALL be planted in a string, a comment, a regular expression, an import or a type.
- An `interface` or `type` declaration SHALL be left out over every line it takes, on every Node. In a `.ts`, `.mts` or `.cts` file that Node can strip the types of, a type anywhere else SHALL be left out too: an annotation, a return type, an `as` assertion. Where Node cannot strip the file, a `.tsx` or one with an enum, only the declarations are left out.
- At most 40 faults per run SHALL be planted, chosen by a hash of what each one is, so the same code always gets the same faults. `--max` SHALL lower that number and never raise it: a value above 40 is a usage error, exit 2.
- For a run of a phase that holds `"everyFaultSite": true` a fault SHALL be planted at every site, with no limit, whether the command is given the phase or the run's directory. The record SHALL then hold `"max": null`. `--max` with such a phase is a usage error, exit 2.
- A run that has a `mutation.json` SHALL be left alone unless `--force` is given. In a phase that holds `"everyFaultSite": true` a run whose record does not hold `"max": null` SHALL be measured again without `--force`, and a line SHALL say why.
- Where the `meta.json` of a run directory names a phase whose file is not under `phases/`, the usual limit SHALL be used, and one line SHALL say so and why.
- An added file that is a symbolic link, or that lies behind one, SHALL be neither read nor changed. The record SHALL count these files as `skippedLinks`.
- On a `vitest` target the tests that reach the changed file SHALL run; on `node-test`, the arm's whole suite.
- A suite that is not green twice on the arm's own code, or an added change with nothing to plant a fault in, SHALL leave the score `unobserved` with the reason.
- Where several faults run at once, each in a tree of its own, the green runs SHALL run in every one of those trees at once too. A suite red in any of them is not green. The time limit of a run on a fault SHALL come from the slowest green run, so it is taken under the load it is applied under.
- A run on a fault that is ended by the time limit SHALL count as noticed, because a fault may make a loop never end. The record SHALL count these as `timeouts`, so a reader can see how much of a score the clock decided.
- SIGINT or SIGTERM SHALL end every test process under way, remove the scratch trees, write no `mutation.json` for the run under way, and exit 130 or 143.

#### Scenario: Two suites over the same code
- **WHEN** one arm's tests check the edges of a rule and another's check one value inside it, over the same source
- **THEN** both get the same faults, and the first suite notices more of them

#### Scenario: A red suite has no score
- **WHEN** the arm's own suite fails on the arm's own code
- **THEN** the score is `unobserved`, not 100%

#### Scenario: Literal types beside logic
- **WHEN** an arm adds a `.ts` file with an interface and a union of object types over several lines, a function that returns `200 | 404` as its type, an `as 5`, and an `if` with a comparison
- **THEN** faults are planted in the `if` and in the numbers the code returns, and none in the types

#### Scenario: A file whose types cannot be stripped
- **WHEN** an arm adds a `.tsx` file with an interface over several lines and a comparison
- **THEN** the comparison gets its faults and the interface gets none

#### Scenario: More faults than the cap
- **WHEN** the command is given `--max 41`
- **THEN** it exits 2 with a message that names 40, and measures nothing

#### Scenario: A suite that is red only under load
- **WHEN** faults run in four trees at once, and the arm's own suite fails in one of the four on the arm's own code
- **THEN** the score is `unobserved`

#### Scenario: A fault that makes a loop never end
- **WHEN** a planted fault makes the arm's code loop for ever and the run on it is ended by the time limit
- **THEN** the fault counts as noticed, and `timeouts` is 1

#### Scenario: A linked source file
- **WHEN** an arm adds a file under the production paths that is a symbolic link to a file outside the tree
- **THEN** no fault is planted through it, the file it leads to is never changed, and `skippedLinks` is 1

#### Scenario: An interrupt
- **WHEN** the operator presses Ctrl-C while the arm's tests run on a fault
- **THEN** no process of those tests is left, the scratch trees are gone, the run has no `mutation.json`, and the command exits 130

#### Scenario: A fault at every site
- **WHEN** a phase holds `"everyFaultSite": true` and a stored run of it added 60 places for a fault
- **THEN** 60 faults are planted, and the record holds `"max": null`, by the phase's name and by the run's directory alike

#### Scenario: A limit for a phase that has none
- **WHEN** the command is given a phase that holds `"everyFaultSite": true` and `--max 40`
- **THEN** it exits 2, says that scores taken with different limits cannot be compared, and measures nothing

#### Scenario: A run measured with a limit before
- **WHEN** a phase holds `"everyFaultSite": true`, one stored run of it has a `mutation.json` with `"max": 40` and another one with `"max": null`, and the command is given without `--force`
- **THEN** the first is measured again at every site, with a line that names its limit of 40, and the second is left alone

#### Scenario: A limited record in a phase without the key
- **WHEN** a stored run of a phase without `everyFaultSite` has a `mutation.json` with `"max": 40`, and the command is given without `--force`
- **THEN** the run is left alone

#### Scenario: A run whose phase file is gone
- **WHEN** the command is given a run directory whose `meta.json` names a phase, and `phases/` holds no file of that id
- **THEN** one line says that the usual limit of 40 is used and why, and the record holds `"max": 40`

### Requirement: Files under a withheld directory are artifacts
In a run whose `meta.json` records its living specs as withheld (`run-driver`, "Rows record the living specs"), every changed path under a recorded directory SHALL be an artifact: in no scope count or class, and listed with its bytes by the artifacts criterion. The arm's tree never held that directory, so what is there at the end is the workflow's own. Every other run SHALL be graded as before.

#### Scenario: The OpenSpec CLI makes its folder again
- **WHEN** a run that records `openspec` as withheld adds `openspec/config.yaml` and `openspec/changes/x/tasks.md`, changes nothing else outside its allowed paths, and is graded under version 2 of the graders' rules
- **THEN** scope is `pass` and counts neither file, and the artifacts criterion lists both

#### Scenario: A run that kept its specs
- **WHEN** a run that records `openspec` as kept adds the same two files
- **THEN** scope is `fail` and names `openspec/config.yaml` under other edits, and the artifacts criterion lists `openspec/changes/x/tasks.md` alone

#### Scenario: A run without the record
- **WHEN** a stored run whose `meta.json` holds no `livingSpecs` adds the same two files and is graded again
- **THEN** its scope and artifacts criteria are those of the run that kept its specs

#### Scenario: A path beside the directory
- **WHEN** a run that records `openspec` as withheld adds `openspec-notes/a.md`, which its task does not allow
- **THEN** scope is `fail` and names that file

#### Scenario: A malformed record
- **WHEN** a `meta.json` holds a `livingSpecs` that is neither null nor a known state with a list of directories
- **THEN** the run is refused and `livingSpecs` is named, and nothing is graded

### Requirement: A phase plants a fault at every site
A phase MAY hold `everyFaultSite`, whose only value is `true`. It lifts the limit on the faults planted per run (outcome-grading "Mutation score"). A phase and its control SHALL both hold it or both leave it out, and any other value SHALL make the phase invalid. Where the report's table of test strength holds scores taken with a limit and scores taken at every site, it SHALL say so as it does for two limits.

#### Scenario: The control lacks the key
- **WHEN** a phase holds `"everyFaultSite": true` and its control does not
- **THEN** the phase is refused, and the message names `control` and `everyFaultSite`

#### Scenario: A value that is not true
- **WHEN** a phase file holds `"everyFaultSite": 60`
- **THEN** the phase is invalid, and the message names the key

#### Scenario: Scores with a limit beside scores without one
- **WHEN** one run of a phase was measured at 40 faults and another at every site
- **THEN** the report says that the runs were not all measured with the same limit, and names 40 and every site
