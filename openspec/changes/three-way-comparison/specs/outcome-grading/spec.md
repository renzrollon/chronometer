# Spec Delta

## MODIFIED Requirements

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
