# Design

## Context

See `proposal.md` for why. This is change 1 of six (D3); the epic and the evidence are in `.claude/handoff/explore-separable-workflow-evals-20261214-184949.md`.

What the code does today, and what constrains the approach:

- **Kettle is called by name.** Eight files import `kettleRepoPath()` and seven build `.cache/kettle` by hand (`lib/grade-run.mjs:250`, `bin/tasks.mjs:33`, `bin/run.mjs:280`, `bin/judge.mjs:512`, `bin/probe.mjs:413`). `protectedRoots()` knows one checkout (`lib/scratch.mjs:47-51`). The doctor forbids one checkout variable in a login profile (`bin/doctor.mjs:238`).
- **The task set is a constant.** `TASK_IDS` is the key list of `TASK_SLICES` (`lib/catalog.mjs:54-72`), read by `bin/tasks.mjs:168-177` and `bin/grade.mjs:118`. A run directory's task is recognised by `/^T\d+$/` (`lib/grade-run.mjs:404`).
- **One runner.** `testArgv` and `parseTapTests` (`graders/hidden.mjs:20-23, 38-76`) serve hidden fail-to-pass, pass-to-pass and the oracle check.
- **No install.** `initBaseline` copies the snapshot and commits everything with `git add -A -f` (`lib/workdir.mjs:101-112`). The baseline SHA is checked again at grading (`lib/workdir.mjs:207-216`), so nothing may enter that commit that is not in the snapshot.
- **The driver needs no checkout.** Its preflight loads each task from the cache and uses the checkout path only as a protected root (`bin/run.mjs:261-283`); `test/driver-e2e.test.mjs:29-32` records that.
- **The doctor's rows are a fixed list.** `ROW_IDS` is the key list of `REQUIREMENTS` (`bin/doctor.mjs:72-98`). Four tests assert the printed rows equal it (`test/doctor.test.mjs:961, 992, 1091, 1358`), and the operator guide's failure table must name every id and no other (`test/operator-guide.test.mjs:513-516`).
- **Already generic:** `materializeTask` takes the manifest, the checkout and the cache directory as arguments (`targets/kettle/materialize.mjs:53`), and the snapshot helpers take their inputs as arguments (`targets/kettle/snapshot.mjs:126`).

Decisions inherited from the brief that this change records but does not act on: scored phases will use a continuous primary outcome (D5). This epic is specced alongside the three-workflow changes and edits none of them (D6). The owner's work repository stays a size reference, not a target (D2). Whether Interlock's own source repository is dropped as a scored target is the owner's call and is open (D9); nothing here depends on it.

## Goals / Non-Goals

**Goals:**
- A second target can be added by writing a declaration and tasks, with no edit to the driver or the graders.
- Kettle's snapshots, oracle results and grades are unchanged, and a test proves it.
- A target with dependencies can be run and graded without any install happening during a run.

**Non-Goals:**
- Any griddle task, phase or cap. Griddle is declared and self-tested only (D1).
- Tasks whose real solution rewrites existing tests. Pass-to-pass and integrity treat every baseline test as fixed, as today. Change 2 (`scored-task-standard`) decides how a task marks the tests it supersedes.
- Static tools on TypeScript. Griddle lists none, so its static criteria are `unobserved` (D16).
- The judge and the probes for other targets (D15).
- The operator guide, apart from its failure table (D18).
- Skipping the doctor's static-tool rows for a phase whose targets list no static tools. The rows stay required.
- Python, multi-repository targets, per-target caps.

## Decisions

### 1. A target is a JSON declaration plus an optional rules module

`targets/<name>/target.json`:

```json
{
  "name": "griddle",
  "repo": { "env": "GRIDDLE_REPO", "default": "~/IdeaProjects/griddle" },
  "projectDir": "hub",
  "node": "26.0.0",
  "runner": "vitest",
  "install": {
    "argv": ["npm", "ci", "--ignore-scripts", "--no-audit", "--no-fund"],
    "inputs": ["hub/package.json", "hub/package-lock.json"],
    "dir": "hub/node_modules",
    "offlineEnv": { "npm_config_offline": "true" }
  },
  "testFiles": ["hub/src/**/*.test.ts", "hub/test/**/*.test.ts"],
  "testPaths": ["hub/src/**/*.test.ts", "hub/test/**"],
  "sourcePaths": ["hub/src/**", "hub/db/**", "hub/scripts/**"],
  "frozen": ["hub/package-lock.json", "hub/vitest.config.ts"],
  "strip": [],
  "requiredAllowed": [],
  "staticTools": [],
  "briefLine": "tests required, vitest, no sleeping, no ports, no new dependencies",
  "checkCommit": "6b26065a381bab5cd992b66032c348a8c4177341"
}
```

Kettle's declaration: `projectDir` `"."`; `node` `"20.0.0"` (its own `engines`); `runner` `"node-test"`; `install` `null`; `testFiles` the six `test/**/*.{test,spec}.{js,mjs,cjs}` globs written out, because `lib/globs.mjs` has no brace expansion; `testPaths` `["test/**"]`; `sourcePaths` `["src/**"]`; `frozen` `["test/legacy-csv.test.mjs"]`; `strip` the nine entries now in `targets/kettle/strip-list.mjs`; `requiredAllowed` `["test/**", "README.md", "CHANGELOG.md"]`; all three static tools; today's brief line; `checkCommit` `18a56dec62ef588e910205bea6b7a6aa79ffa2d0`; and `snapshots`, naming `baseline` (ref `demo-baseline`, commit `18a56de`) and `wiring`.

Validation rules beyond field presence: `name` equals the directory name; no two declarations share a `repo.env`; every list entry is a relative path that stays inside the checkout; a `frozen` entry is an exact path with no wildcard; no install input matches the target's own strip globs, so the dependency key is the same whether it is read from a snapshot or from the commit. Catalog validation also rejects `snapshots` on a target whose rules module exports no builder for it; that check arrives with kettle's rules module, in task 2.1.

Rules that are facts about one target live in `targets/<name>/rules.mjs`, optional, exporting `validateTask`, `validateTasks` and, for named snapshots, `buildSnapshot`. Kettle's holds the slice table, the commit prefix, the T9 snapshot rule, the T10 union, the route tasks and "the contract names an oracle module" (`lib/catalog.mjs:54-74, 313-315, 345-347, 424-432`).

The one definition of kettle's baseline pin is the declaration. `targets/kettle/snapshot.mjs` reads the tag and commit from it and still exports `BASELINE_TAG` and `BASELINE_COMMIT`, which two test files import. A test asserts that `checkCommit` begins with the baseline commit.

*Why JSON and not a module per target:* the doctor, the validator and the leakage audit must read a target without running its code. *Why a rules module at all:* the slice checks are code, and forcing them into data would mean inventing a rule language for one target.

### 2. One resolver, and no kettle path anywhere else

New `lib/targets.mjs`: `loadTargets(root)`, `validateTarget`, `targetOf(manifest, targets)`, `repoPath(target, env, home)`, `cacheDir(root, target)`, `snapshotId({ commit, strip })`, `snapshotOf({ root, target, manifest })`, `runnerOf(target)`, and the file lists `testFilesIn` and `testPathsIn`, which apply a target's globs to a snapshot.

**Where declarations are read from (D22).** Every command resolves a harness root, from `CHRONOMETER_ROOT` or its own location (`lib/grade-run.mjs:43`). `loadTargets(root)` reads the code repository's `targets/*/target.json` first, then `<root>/targets/*/target.json` when the root is another directory; a declaration there adds a target or replaces the shipped one of the same name. A root with no `targets/` gets the shipped declarations. Rules modules are imported from the code repository only, never from a data root. So an existing fixture root keeps working once its `task.json` names `kettle`, and a test that needs its own target writes `targets/<name>/target.json` into its fixture root. `loadTask` accepts any snapshot id whose directory exists under the target's cache, as today; the check that a snapshot id is one the target defines belongs to catalog validation.

This is the invariant sweep for this change. The value that changes meaning is "the target": it was one constant, it becomes a lookup. Every reader moves to the resolver:

| Reader today | Becomes |
|---|---|
| `kettleRepoPath()` in `bin/run.mjs`, `bin/tasks.mjs`, `bin/doctor.mjs`, `bin/judge.mjs`, `bin/probe.mjs`, `lib/grade-run.mjs`, `targets/kettle/snapshot.mjs`, `targets/kettle/materialize.mjs` | `repoPath(target, env)` |
| `.cache/kettle` literals in `lib/grade-run.mjs:250`, `bin/tasks.mjs:33`, `bin/run.mjs:280`, `bin/judge.mjs:512`, `bin/probe.mjs:413-590`, `targets/kettle/snapshot.mjs:44`, `targets/kettle/materialize.mjs:128` | `cacheDir(root, target)` |
| `protectedRoots({ kettleRepo })` in `bin/run.mjs` (whose `runProtectedRoots` also serves `bin/clean.mjs`), `bin/tasks.mjs`, `bin/judge.mjs`, `bin/probe.mjs`, `lib/grade-run.mjs` | `protectedRoots({ repoRoot, env })`, which lists every declared target's checkout, whichever target the run uses (D20) |
| `name === 'KETTLE_REPO'` in the doctor's login-profile check (`bin/doctor.mjs:79, 238, 266, 271`) | every declared target's `repo.env` |
| `TASK_IDS` in `bin/tasks.mjs:168-177`, `bin/grade.mjs:118` | `listTaskIds(root)`, the directories under `tasks/` |
| `/^T\d+$/` in `taskOfRunDir` (`lib/grade-run.mjs:404`) | the id pattern of the task-catalog delta |
| `SHARED_TEST_LINE`, `REQUIRED_ALLOWED`, `ROUTE_TASKS`, `TASK_SOURCE_COMMIT` and the `src/….mjs` path pattern (`lib/catalog.mjs:37-38, 74-75, 284`) | the task's target declaration (`briefLine`, `requiredAllowed`, `sourcePaths`), or kettle's rules module |
| `testArgv`, `parseTapTests`, `runNodeTests` in `graders/hidden.mjs`, `graders/pass-to-pass.mjs`, `bin/tasks.mjs` | `runnerOf(target)` |
| `baselineTestFiles`, `baselineRunnableTests`, `isRunnableTest` in `graders/common.mjs`, `graders/integrity.mjs`, `graders/pass-to-pass.mjs`, `bin/tasks.mjs` | `testPathsIn` and `testFilesIn` |
| `BASELINE_TAG`, `BASELINE_COMMIT` in `bin/doctor.mjs` | kettle's declared `snapshots.baseline` |

**Old names stay alive until the last section.** The readers move in parallel tasks, so each old export keeps working, as a wrapper over the resolver, until every reader has moved: `kettleRepoPath`, `TASK_IDS`, the `kettleRepo` argument of `protectedRoots`, the three runner exports of `graders/hidden.mjs`, the one-argument test lists of `graders/common.mjs`, and `targets/kettle/git.mjs`. Task 3.1 deletes all of them at once and adds a test that fails if one comes back: no `.mjs` file under `bin/`, `lib/`, `graders/` or `targets/` holds the text `KETTLE_REPO` or `kettleRepoPath`, or joins `'.cache'` with `'kettle'`. The variable's name then lives only in `targets/kettle/target.json`.

`materializeTask` and the git helpers serve every target after this change, so their bodies move to `lib/materialize.mjs` and `lib/target-git.mjs`, and their messages name the target's own checkout variable. `targets/kettle/` keeps its builders with their `kettleRepo` parameter for good, as kettle's wrappers, so the 19 call sites in `test/kettle-catalog.test.mjs` do not change.

*Alternative rejected:* keep `kettleRepoPath` for good as a thin wrapper. A wrapper leaves a working stale reader, which is the failure the sweep exists to prevent. A wrapper with a removal task and a guard test is a different thing: it exists for one wave.

### 3. Every task names its target; nothing defaults

`task.json` gains a required `target`. T1 to T10 get `"target": "kettle"` (D21); that one line is the only change to the kettle tasks (D4). The oracle cache key is built from named fields only (`bin/tasks.mjs:41-52`), so adding a field invalidates no recorded pass.

A task has exactly one of `snapshot` (an id its target's declaration defines) or `base` (40 hex digits), with optional `strip` globs beside `base` (D14). Kettle keeps `baseline` and `wiring`, because the wiring snapshot is a composite no single commit holds (`targets/kettle/snapshot.mjs:251-262`).

Task ids are open, with two reserved: `snapshots` and `deps`. Materialized files go to `<cacheDir>/<task>/`, and `materializeTask` replaces that directory whole (`targets/kettle/materialize.mjs:97-111`), so a task with either name would delete every snapshot or every dependency entry of its target.

The brief-leak check reads the target's `sourcePaths` instead of kettle's `src/….mjs` pattern. No kettle brief names a source path today, so T1 to T10 validate as before. Each hidden test path must match the target's `testPaths`, which is already true of every kettle task.

*Alternative rejected:* treat a missing `target` as kettle. It makes ten files shorter and one silent mistake possible.

### 4. Snapshots by commit reuse the baseline builder

`buildBaselineSnapshot` already does archive, strip, prune and blob-id verification. Its body moves to `lib/snapshot.mjs` as `buildArchiveSnapshot({ repo, commit, strip, outDir })`; kettle's baseline builder calls it with its tag check in front.

Snapshot id for a `base` task, from `snapshotId` in `lib/targets.mjs`: the first 12 hex digits of the commit, a dash, and the first 8 of the SHA-256 of the sorted union of the target's and the task's strip globs. Hashing the union matters: a glob added to a target's strip list must not be served from a snapshot built before it. Path: `.cache/<name>/snapshots/<id>`.

### 5. Install is a separate operator command; runs and grading only copy

`node bin/targets.mjs install <target> [--task <id>] [--online]` (D10):

1. Take the snapshot of the check commit, or of the named task.
2. Make a temporary directory inside `.cache/<name>/deps/`, and copy in only `install.inputs`, at their relative paths.
3. Run `install.argv` in the directory of the lockfile, under the grading environment (no authentication variable). Without `--online`, add the declaration's `install.offlineEnv` (D27).
4. Write `deps.json` (key, argv, Node version, platform, file count) and rename the directory to `.cache/<name>/deps/<key>/`. A failure removes the temporary directory, prints the tail of the installer's output and, when the install was offline, a line naming `--online`. If the entry appeared meanwhile, because a second install of the same key finished first, the loser removes its temporary directory and reports the existing entry.

On a target with no install, the command says so, writes nothing and exits 0.

Key: SHA-256 over each input file's path and bytes, then `-<platform>-<arch>-node<major>`. The Node major is that of the `node` the grading `PATH` resolves, read with `node --version`, because that is the Node the tests run under (D13); it need not be the Node running the harness. Native optional packages differ by platform and Node major, so one lockfile needs one entry per runner shape.

Every message about a missing entry names the command that installs that entry: `node bin/targets.mjs install <target> --task <id>` for a task's snapshot, because the bare command installs for the check commit's lockfile, which may be another one.

Lifecycle scripts are off (`--ignore-scripts`, D12): the harness then never runs third-party install code. Griddle's own `scripts` hold no install hook (`griddle/hub/package.json`). Whether one of its dependencies needs a script is `unobserved`; the self-test is what answers it.

The network policy is the owner's (D8). The design works either way: offline against a seeded package cache by default, registry access only when the operator passes `--online`.

*Alternative rejected:* install at the start of each run. It puts the network and several minutes inside the measured run, and makes two runs of one cell differ by registry state.

### 6. Dependency trees are copied, never linked, and never committed by the driver

`placeDeps({ root, target, snapshotDir, treeDir })` copies `.cache/<name>/deps/<key>/<install.dir>` to `<treeDir>/<install.dir>` with `fs.cpSync` (`recursive`, `verbatimSymlinks`, `COPYFILE_FICLONE`), so the copy is a copy-on-write clone where the filesystem has them and a full copy where it has not (D7, D11). When the tree is a repository it then creates `<treeDir>/.git/info/` and appends the dependency directory to `info/exclude`. The directory must be created: work trees come from `git init --template=` (`lib/workdir.mjs:106`), which leaves no `info/`.

Where it is called:

| Tree | When |
|---|---|
| A run's work tree | after `initBaseline`, before the arm's scaffold (`bin/run.mjs:571-574`) |
| Hidden, pass-to-pass and own-suite checkouts | after `rebuildRun` checks out HEAD |
| The oracle check's tree | after the oracle and hidden files are copied in (`bin/tasks.mjs:131-140`) |
| The self-test tree | after the snapshot is copied |

The oracle run built by `buildOracleRun` gets no copy: it runs no code in that tree, and `gradeRun` places its own copies in the checkouts it rebuilds (`lib/grade-run.mjs:305-346`).

Three layers keep the tree out of git:

1. The baseline commit uses `git add -A -f`, which ignores exclude rules (`lib/workdir.mjs:107`). The copy is placed after it.
2. The `info/exclude` line keeps the arm's own `git add -A` from picking the tree up by accident.
3. The driver's scaffold commit (`bin/run.mjs:604`), its dirty check and its end-of-run commit (`bin/run.mjs:967-971`) pass a pathspec that excludes `install.dir`. This holds whatever the arm did to the ignore files.

An arm that force-adds the dependency directory in a commit of its own fails integrity on the diff path.

Failure after readiness passed, for example a full disk: in a run, the copy fails before the scaffold, no step spawns, and the row is `harness_failure` with reason `setup: dependency copy failed`. In grading, the three test-running graders record `unobserved` with the reason.

Grading uses the entry for the *snapshot's* install inputs, not the run's. A run that changed the lockfile is tested against the baseline dependencies and fails integrity.

*Alternative rejected:* a symlink into the cache. A test or tool writing under `node_modules` would then change every later run, and any read through the link resolves into `.cache/`, a protected root (`lib/leakage.mjs:155`), so honest runs would read as contaminated.

### 7. Runner adapters share one result shape

`lib/runners/node-test.mjs` and `lib/runners/vitest.mjs` each export:

- `argv({ files, depsDir, reportFile })`: the command, run with the project directory as the working directory and `files` relative to it;
- `parse({ stdout, reportFile, files, projectDir })`: `{ tests: [{ name, passed }], skipped, todo }`, the shape `parseTapTests` returns today;
- `counts(output)`: the test counts from an arm's own test command, or `null`;
- `version({ depsDir })`: the runner's version, or `null`.

`node-test` is the existing code moved, byte for byte in behaviour. Its `counts` is today's reading: `parseNodeTestCounts`, with `failed` taken as 0 when the command exits 0 and prints no count (`graders/own-suite.mjs:59-60`). Kettle's recorded numbers therefore do not change. `graders/hidden.mjs` keeps `outcomeFields` and `verdict`, which are runner-neutral.

`vitest`: the command is `node <entry> run --reporter=json --outputFile=<reportFile> <files>`, where `<entry>` is read from the `bin` field of `vitest/package.json` inside the dependency copy, so the harness runs the snapshot's vitest and never a script from the run tree. `reportFile` is in the grader's scratch directory, outside the checkout. Three rules for `parse`:

- A test's name is its file path relative to the project directory and its full title, joined by ` > `. The report's path is made relative even when the runner wrote it absolute, so one test has one name in every checkout.
- Only outcomes of the requested files are kept. `vitest run`'s positional arguments filter by name, so `test/a.test.ts` can also match `test/ab.test.ts`.
- A file entry marked failed with no test results is one failing outcome named after the file. A missing or unparseable report yields no outcomes, which `verdict` already turns into a failure.

`vitest`'s `counts` returns `null`; own-suite then records `total`, `passed` and `failed` as null with `countsReason`.

The harness pins no vitest version (D19). The runner is whatever the snapshot's lockfile installs: 5.0.3 at griddle's check commit. The parser is written from a report captured at that version, and its unit tests use a hand-written report of the same shape, so no target source is tracked.

Frozen files (D17): before running, hidden fail-to-pass and pass-to-pass overwrite each `frozen` path with its snapshot content. An arm cannot then pass or hide tests by editing the runner config. This extends the existing rule that the grader never runs the run tree's `scripts.test`.

Node (D13): the tests run under the `node` on `PATH`, as today. A target's floor is enforced by the doctor and the phase preflight. The harness does not switch Node per target.

### 8. Graders take the target as an argument

`loadTask` returns the target with the task. `gradeRun` passes it to each grader, which derives the working directory (`<checkout>/<projectDir>`), the runner, the frozen list and the static tool list from it. `own-suite` reads `<projectDir>/package.json` and prepends `<projectDir>/node_modules/.bin` to `PATH`, as it does today (`graders/own-suite.mjs:57`); for a target with an install that directory is the dependency copy. Integrity's legacy-CSV rule becomes the frozen-file rule; for kettle the same file fails it, so every stored kettle run keeps its status. Like today's rule, it skips a frozen path the snapshot does not hold (`graders/integrity.mjs:74-79`), and the restore before a test run skips it too.

### 9. Readiness: the doctor checks more than the driver refuses on

`targetReadiness({ root, target, manifests, env })` in `lib/target-readiness.mjs` returns two groups of findings:

- **run findings:** a snapshot that is not built, a `node` on the grading `PATH` below the target's floor, a missing dependency entry;
- **checkout findings:** a missing checkout, a ref or commit that does not resolve.

The driver's preflight refuses a phase on run findings only (D23). A kettle phase therefore still starts from the cache alone, as it does today, and the existing driver fixtures need no checkout. The doctor reports both groups, so it can never pass a phase the driver then refuses.

The dependency key comes from the built snapshot when there is one. When there is none, readiness reads the install input files from the starting commit with `git show`, which is read-only, so the doctor still writes nothing. With neither a snapshot nor a checkout, the finding is `unobserved` and names the command that builds the snapshot.

**The doctor's rows stay a fixed list (D24).** The row list is a function of the declarations in use: where `target.kettle` stands today, one `target.<name>` per declared target and one `deps.<name>` per declared target with an install, in name order. `ROW_IDS` is that list for the shipped declarations, so it gains `target.griddle` and `deps.griddle`, and kettle has no `deps` row. A root that declares a target of its own gets that target's rows as well. A target no task in scope uses gets `n/a` with that reason, the way `uv` and `openspec` do for arms. Each row's requirement text is built from the declaration. The four `ROW_IDS` assertions in `test/doctor.test.mjs` hold without an edit, and the guide's failure table gains the two new ids.

The login-profile row forbids every declared target's `repo.env`, not only kettle's. A profile that exports `GRIDDLE_REPO` would otherwise hand every arm the path of the checkout that holds the answers.

### 10. The judge and the probes stay on kettle

`bin/judge.mjs` reads kettle's conventions from the kettle baseline snapshot (`bin/judge.mjs:512`) and its rules say "a small Node.js service" (`judge/rubric.mjs:33`). Until change 5 makes it target-aware, it reads each run's task, and a run whose target is not kettle is listed as not judged, with the target in the reason (D15). `bin/probe.mjs` keeps building from the kettle baseline, through the resolver.

### 11. What is left alone

- **Kettle's tasks, contracts and phases**, apart from the `target` line (D4).
- **The operator guide**, apart from two lines in its failure table for `target.griddle` and `deps.griddle` (D18). No griddle phase ships and no tool pin is added, so nothing else in the guide has anything new to name. The rest changes with change 3.
- **Static tools for griddle** (D16): `graders/eslint.config.mjs` has no TypeScript parser. Change 4 adds structure measures for TypeScript.

### 12. The kettle pin can follow a signature but not a value

Task 1.1 records today's kettle behaviour before any code moves (D25). Its literals live in `test/fixtures/kettle-unchanged.json`: the two snapshot hashes, one oracle cache key, and every criterion of two fixture runs. That file is never edited after task 1.1.

`test/kettle-unchanged.test.mjs` calls the harness through entry points whose shape this change keeps: `buildBaselineSnapshot`, `buildWiringSnapshot`, `snapshotHash`, `oracleCheck` and `gradeStoredRun`. Its fixture root holds no `targets/` directory and a `task.json` that already carries `"target": "kettle"`; today's code ignores the field, and after this change it is what the resolver reads. If a later task still has to change how the test calls the harness, it may edit the calls and nothing else. Task 1.1 reports the SHA-256 of the JSON file, and task 3.2 checks it.

*Alternative rejected:* a test file that may never be edited at all. It forces either a silent kettle default in `gradeRun` or a red pin for a reason that is not behaviour.

### 13. "Self-test", not "smoke"

The harness already has smoke phases and a `smoke` label that the guide explains in reports (`test/operator-guide.test.mjs:502`). The check that a target's own suite runs under the harness calls no model and scores nothing, so it gets its own word: `bin/targets.mjs selftest`, `selftest.json`, `checkCommit` (D26).

## Risks / Trade-offs

- **[Risk] A missed kettle reader keeps working by accident** → the guard test in decision 2 fails on any kettle path, variable or old export left in a source file.
- **[Risk] Kettle results drift during the refactor** → task 1.1 pins the snapshot hashes, an oracle cache key and two fixture runs before any code moves, and the pinned values cannot be edited (decision 12).
- **[Risk] The vitest report shape differs from what the parser expects** → the parser is written from a report captured at the check commit's version; an unreadable report yields no outcomes and so a failure, never a pass.
- **[Risk] `npm ci --ignore-scripts` leaves griddle unable to run** → the self-test shows it. If it does, the owner decides whether that target's install may run scripts (part of D8).
- **[Risk] Copies are slow where the filesystem has no clones.** Griddle's tree is about 450 MB, and one graded run needs four copies → the self-test records its duration; a slow runner is a reason to pick a filesystem, not to link.
- **[Risk] The griddle self-test result is `unobserved` at the end of this change** → that is an allowed outcome and is stated in the hand-off. The sandbox may refuse the install's network or the snapshot write; the owner then runs the two commands.
- **[Risk] Another change edits the same requirements.** `add-openspec-arm` is being specced at the same time and touches `outcome-grading`, `run-isolation` and `runner-lifecycle` → whichever is archived second re-reads the other's deltas before it is shipped.
- **[Trade-off] Griddle cannot yet take a task whose solution edits existing tests.** Accepted here; change 2 owns it.
- **[Trade-off] `task-catalog`'s Purpose still says "the ten tasks".** True until a later change adds one; that change edits the Purpose.

## Migration Plan

1. Land the change. `.cache/kettle/` keeps its layout, so no snapshot or oracle pass is rebuilt.
2. `node bin/tasks.mjs validate` and `npm test` must pass with ten kettle tasks.
3. Optional, on a machine with the griddle checkout: `node bin/targets.mjs install griddle --online`, then `node bin/targets.mjs selftest griddle`.

Rollback: revert the commit. The new commands write only under `.cache/<target>/`: dependency entries, check-commit snapshots and `selftest.json`. `bin/clean.mjs --state` already removes `.cache/`.

## Open Questions

- Is the griddle suite green at the check commit, and how long does it take? Answered by the self-test; it changes no spec here.
- Does a Linux runner's filesystem clone the dependency tree? Answered by the self-test's recorded duration.
