# eval-targets Specification

## Purpose
Lets the harness evaluate workflows on more than one target repository. A target is declared as data: where its checkout is, how its dependencies are installed, how its tests run and which files a run must leave alone. Everything derived from a target stays in a gitignored cache.

## Requirements

### Requirement: Target declaration
Each target SHALL be declared in `targets/<name>/target.json`. The declaration SHALL give the target's name, the environment variable and default path of its checkout, the project directory inside the checkout, the Node floor, the test runner, the shared brief line and a check commit. A declaration with a missing field, or a value outside the accepted set, SHALL fail catalog validation with the target and the field named.

#### Scenario: A complete declaration validates
- **WHEN** the catalog validator reads `targets/kettle/target.json` and `targets/griddle/target.json`
- **THEN** both validate and the validator reports no target problem

#### Scenario: An unknown runner is rejected
- **WHEN** a declaration names a runner other than `node-test` or `vitest`
- **THEN** validation fails and names the target, the field and the two accepted values

#### Scenario: A missing field is named
- **WHEN** a declaration omits its shared brief line
- **THEN** validation fails and names the target and the missing field

#### Scenario: A name that differs from its directory is rejected
- **WHEN** `targets/alpha/target.json` gives the name `beta`
- **THEN** validation fails and names both

#### Scenario: Two targets cannot share a checkout variable
- **WHEN** two declarations name the same environment variable for their checkout
- **THEN** validation fails and names both targets and the variable

### Requirement: Target install and path lists
A declaration SHALL also give the install command with its input files, dependency directory and offline setting, or state that the target has no install. It SHALL give globs for runnable test files, test paths and source paths, the exact paths of the files a run must not change, strip globs, the globs every task's allowed list must hold, and the static tools the target supports. A list MAY be empty. Every glob and path SHALL be relative to the checkout root and SHALL NOT leave it.

#### Scenario: Kettle declares no install
- **WHEN** the validator reads kettle's declaration, which has no install, one frozen file and all three static tools
- **THEN** it validates, and no dependency directory is expected for any kettle task

#### Scenario: A path that leaves the checkout is rejected
- **WHEN** a declaration's frozen list holds `../outside.txt` or an absolute path
- **THEN** validation fails and names the target, the list and the entry

#### Scenario: A wildcard in the frozen list is rejected
- **WHEN** a declaration's frozen list holds `hub/*.config.ts`
- **THEN** validation fails and says a frozen entry is an exact path

#### Scenario: An install input cannot be stripped
- **WHEN** one of a declaration's install input files matches one of its own strip globs
- **THEN** validation fails and names the file and the glob

### Requirement: Targets resolve in one place
The harness SHALL resolve a target's checkout from the environment variable its declaration names when that variable is set, and from the declared default path otherwise. Everything derived from a target SHALL live under `.cache/<name>/`. A task or command that names an undeclared target SHALL be refused with the name and the list of declared targets.

#### Scenario: The environment variable wins
- **WHEN** `KETTLE_REPO` is set to a path other than the default
- **THEN** every command that needs the kettle checkout uses that path

#### Scenario: An undeclared target is refused
- **WHEN** a task's `task.json` names the target `nonesuch`
- **THEN** catalog validation fails, names `nonesuch` and lists the declared targets

### Requirement: Declarations come from the harness and the root in use
The harness SHALL read declarations from its own `targets/` directory. When the harness root in use is another directory, declarations under that root's `targets/` SHALL be added, and one with the same name SHALL replace the shipped one. A root with no `targets/` directory SHALL get the shipped declarations. Code that belongs to a target SHALL be loaded only from the harness's own `targets/`.

#### Scenario: A root without targets inherits the shipped ones
- **WHEN** a command runs with a harness root that holds `tasks/` and `phases/` and no `targets/`
- **THEN** kettle and griddle are the declared targets, and the kettle checkout is still a protected root

#### Scenario: A root adds a target of its own
- **WHEN** a harness root holds `targets/fixture/target.json`
- **THEN** three targets are declared, and a task under that root may name `fixture`

### Requirement: Kettle results are unchanged
The kettle declaration SHALL reproduce the behaviour kettle had before targets were declared. Its snapshots SHALL keep their paths and content hashes, a recorded oracle pass SHALL still be reused, and regrading a stored kettle run SHALL give the same status and the same recorded numbers for every criterion. There are two exceptions:
- a rule that `outcome-grading` itself restates for every target: the two cases that are not a lost line under integrity, and the cases in which a conventions check is `n/a` or `unobserved`;
- the allowed paths of T5 and T8, which gain `src/server.mjs` (see `task-catalog`), so the scope of a run that edited that file changes.

#### Scenario: Snapshot hashes are the same
- **WHEN** the baseline and wiring snapshots are built from the same kettle checkout before and after this change
- **THEN** each has the same content hash, at `.cache/kettle/snapshots/baseline` and `.cache/kettle/snapshots/wiring`

#### Scenario: A recorded oracle pass is reused
- **WHEN** a kettle task's oracle check passed before this change and neither its manifest hashes nor its snapshot changed
- **THEN** the next oracle check reuses that pass without rerunning the suite

#### Scenario: A stored run regrades the same
- **WHEN** a kettle run that neither exception touches, graded before this change, is graded again
- **THEN** every criterion has the same status and the same counts as before

#### Scenario: A restated grading rule may change a regrade
- **WHEN** a stored kettle run whose only integrity violation was an import line that gained names, by an arm that was not asked to commit, is graded again
- **THEN** its integrity is `pass` and its "arm committed" is `n/a`, and every other criterion has the same status and the same counts as before

#### Scenario: A wider allowed list changes the scope of a regrade
- **WHEN** a stored T5 run whose only out-of-scope file was `src/server.mjs` is graded again
- **THEN** its scope is `pass` with 0 out-of-scope files, and its total added and removed lines are the same as before

### Requirement: Snapshot by starting commit
For a task that names a starting commit, the harness SHALL build its snapshot from `git archive` of that commit in the target checkout. It SHALL remove every path matching the target's or the task's strip globs and every directory left empty, and SHALL verify each kept file against the commit. The snapshot SHALL be a plain file tree with no `.git`, stored under `.cache/<name>/snapshots/` with an id derived from the commit and from every strip glob that applies, the target's and the task's.

#### Scenario: Stripped paths are absent
- **WHEN** a task names a starting commit and the strip glob `openspec/changes/add-thing/**`
- **THEN** its snapshot holds no path under `openspec/changes/add-thing/`, and every other file is byte-identical to that commit

#### Scenario: Different strip globs give different snapshots
- **WHEN** two tasks name the same starting commit and different strip globs
- **THEN** they get two snapshots with different ids, and neither overwrites the other

#### Scenario: A new target strip glob is not served from an old snapshot
- **WHEN** a glob is added to a target's strip list after a task's snapshot was built
- **THEN** the task's snapshot id changes, and the earlier snapshot is not used

#### Scenario: A commit that does not resolve refuses the build
- **WHEN** a task's starting commit is absent from the target checkout
- **THEN** the build fails, names the commit and the checkout path, and leaves no partial snapshot

#### Scenario: A run cannot reach the solution
- **WHEN** a run's work directory has been created from such a snapshot
- **THEN** `git cat-file -e` on the task's source commit fails inside it

### Requirement: Dependency cache built by one command
For a target that declares an install, `node bin/targets.mjs install <target>` SHALL run the declared install command in a directory holding only the declared input files, taken from the snapshot of the check commit or, with `--task <id>`, of that task. An installer still running after ten minutes SHALL be killed, which is a failed install. It SHALL store the result under `.cache/<name>/deps/<key>/`, where the key combines the hash of those input files with the platform, CPU and Node major version. No other harness command SHALL install dependencies.

#### Scenario: The same lockfile is installed once
- **WHEN** the install command runs twice for snapshots whose install input files are identical
- **THEN** the second run reports the existing entry and installs nothing

#### Scenario: A failed install leaves no entry
- **WHEN** the declared install command exits non-zero
- **THEN** the command exits non-zero, prints the tail of the install output, and no entry exists for that key

#### Scenario: An installer that never exits is a failed install
- **WHEN** the declared install command is still running at the limit
- **THEN** it is killed, the command exits non-zero and names the limit, and neither an entry nor a partial directory is left

#### Scenario: A target with no install has nothing to install
- **WHEN** `node bin/targets.mjs install kettle` runs
- **THEN** it says kettle declares no install, writes nothing and exits 0

### Requirement: Installs are offline unless asked
Unless `--online` is given, the install command SHALL run the installer with the offline setting the declaration gives. When such an install fails, the command SHALL print the tail of the installer's output and a line naming `--online`.

#### Scenario: Offline by default
- **WHEN** the install command runs without `--online` for a target whose offline setting is the variable `npm_config_offline=true`
- **THEN** the installer's environment holds that variable

#### Scenario: A failed offline install names the flag
- **WHEN** an install without `--online` exits non-zero
- **THEN** the output ends with the tail of the installer's output and a line naming `--online`

#### Scenario: Online is explicit
- **WHEN** the install command runs with `--online`
- **THEN** the installer's environment does not hold the offline setting

### Requirement: Dependency copies are independent
Every tree that runs a target's code SHALL get its own copy of the cache entry at the declared dependency directory. A copy SHALL NOT be a link into the cache or into another copy, so that a write to one copy changes neither the cache nor any other copy. A copy SHALL NOT be placed, and no test SHALL run, through a link that leads out of the tree or nowhere: the graders that needed it record `unobserved` with the link named. When the entry is missing, the tree SHALL NOT be used and the missing entry SHALL be reported with the command that installs it.

#### Scenario: A write stays in its own copy
- **WHEN** a test in one checkout writes a file inside its dependency directory
- **THEN** the cache entry and every other checkout's dependency directory are unchanged

#### Scenario: A project directory linked out of the checkout is refused
- **WHEN** a run's last commit holds the target's project directory as a link to a directory outside the checkout
- **THEN** nothing at the other end of the link is deleted, replaced or run, and the graders that run tests are `unobserved` with the link named

#### Scenario: A missing entry is reported, not installed
- **WHEN** a tree of a task needs a dependency copy and no cache entry exists for its key
- **THEN** nothing is installed, and the error names the target, the key and `node bin/targets.mjs install <target> --task <id>`

### Requirement: Test runner adapters
The harness SHALL support the runners `node-test` and `vitest`. Given test files, each SHALL return one outcome, passed or failed, for every named leaf test, with skipped tests counted apart. A test file that cannot load SHALL count as one failing test named after the file. Output the adapter cannot read SHALL yield no outcomes, never a pass. The harness SHALL build the command itself, from the dependency copy, and never from a script in the run tree.

#### Scenario: Both runners report the same shape
- **WHEN** a suite of three tests with one failure runs under each runner
- **THEN** each returns three outcomes, two passed and one failed, with the failing test's name

#### Scenario: A file that cannot load is one failure
- **WHEN** a `vitest` test file throws while it is imported
- **THEN** the outcomes hold one failed test named after that file

#### Scenario: An unreadable report is not a pass
- **WHEN** the runner exits without writing a report the adapter can parse
- **THEN** no outcome is returned, and a grader using it records a failure with the reason `no test outcome was reported`

#### Scenario: Skipped tests are neither passes nor failures
- **WHEN** a suite holds one passing test and one skipped test
- **THEN** one outcome is returned, and the skipped count is 1

### Requirement: Test names do not depend on the checkout
A test's recorded name SHALL NOT depend on where its checkout is. A runner that reports file paths SHALL have them recorded relative to the project directory. Outcomes of files that were not requested SHALL be left out.

#### Scenario: The same test has the same name in two checkouts
- **WHEN** one `vitest` suite runs in two checkouts under differently named scratch directories
- **THEN** every outcome has the same name in both

#### Scenario: A file that was not requested is left out
- **WHEN** the adapter is asked for `test/a.test.ts` and the runner's report also holds results for `test/ab.test.ts`
- **THEN** only the outcomes of `test/a.test.ts` are returned

### Requirement: Target readiness before a paid run
The driver SHALL refuse to start a phase, before any model call, when for any listed task the snapshot is not built, the Node that would run the tests is below the target's floor, or the dependency cache entry is missing. The refusal SHALL name the task, the target and the command that fixes it. The driver SHALL NOT need the target checkout once a task's snapshot and materialized files exist.

#### Scenario: A missing dependency cache refuses the phase
- **WHEN** a phase lists a task whose target declares an install and no cache entry exists for the task's snapshot
- **THEN** the driver starts no run, writes no ledger row, and names the task, the target and `node bin/targets.mjs install <target> --task <id>`

#### Scenario: Node below the floor refuses the phase
- **WHEN** a phase lists a task whose target needs Node 26 and the `node` that would run its tests reports 22
- **THEN** the driver starts no run and names both versions

#### Scenario: A built snapshot needs no checkout
- **WHEN** a phase lists kettle tasks whose snapshots and materialized files are in the cache, and the kettle checkout does not exist
- **THEN** the readiness check passes, as it did before targets were declared

### Requirement: Target self-test
`node bin/targets.mjs selftest <target>` SHALL snapshot the target's declared check commit, add a dependency copy, and run every runnable baseline test through the target's runner. It SHALL record the commit, dependency key, Node version, runner version, passed and total counts, failing names and duration in `.cache/<name>/selftest.json`. A runner still going after ten minutes SHALL be killed and recorded as a failure with that reason. It SHALL exit non-zero unless at least one test ran and all passed. When it cannot run, it SHALL record `unobserved` with the reason.

#### Scenario: A green suite is recorded
- **WHEN** the self-test runs and every baseline test passes
- **THEN** it exits 0 and `selftest.json` holds the commit, the counts and the versions

#### Scenario: A missing checkout is unobserved
- **WHEN** the self-test runs and the target checkout does not exist
- **THEN** it exits non-zero and records `unobserved` with the path it tried

#### Scenario: A failing baseline test is named
- **WHEN** one baseline test fails at the check commit
- **THEN** the self-test exits non-zero and `selftest.json` names that test

### Requirement: No target source is tracked
This repository SHALL NOT track any file whose content comes from a target's source or tests. Snapshots, hidden tests, oracle files, dependency entries and self-test results SHALL exist only under `.cache/`.

#### Scenario: Tracked files hold no target source
- **WHEN** the test suite lists the files tracked by this repository
- **THEN** no tracked path is under `.cache/`, and for each declared target whose checkout is present no tracked file is byte-identical to a file under that target's source or test paths at its check commit or at a commit a task names

#### Scenario: An absent checkout is said, not passed
- **WHEN** that test runs on a machine without the griddle checkout
- **THEN** the griddle half is reported as skipped with the path it looked for, and the kettle half still runs

### Requirement: Griddle declaration
The harness SHALL ship a declaration for `griddle`, the codename of a private repository, with the facts the first scenario lists. Griddle's tasks are defined by `task-catalog`, and the phases that use them by `eval-report`.

#### Scenario: The declaration's facts
- **WHEN** the catalog validator reads `targets/griddle/target.json`
- **THEN** it validates and gives:
  - the checkout from `GRIDDLE_REPO`, defaulting to `~/IdeaProjects/griddle`;
  - the project directory `hub` and the Node floor 26;
  - install by `npm ci` with lifecycle scripts off;
  - the runner `vitest`, with runnable tests `hub/src/**/*.test.ts` and `hub/test/**/*.test.ts`;
  - `hub/package-lock.json` and `hub/vitest.config.ts` frozen;
  - `hub/test/**` and `hub/src/**/*.test.ts` required in every task's allowed paths;
  - the static tools `eslint` and `jscpd`, and not `knip`;
  - the check commit `6b26065a381bab5cd992b66032c348a8c4177341`

#### Scenario: The catalog holds griddle tasks beside kettle's
- **WHEN** the catalog validator runs after this change
- **THEN** it reports sixteen tasks, ten of target `kettle` and six of target `griddle`, and two declared targets

#### Scenario: The check commit keeps its snapshot and its dependency entry
- **WHEN** `targets/griddle/target.json` is compared with the one shipped before this change
- **THEN** only its static tools differ, so the check-commit snapshot and its dependency entry keep their ids

### Requirement: A target's session note
A target MAY have a session note, `targets/<name>/CLAUDE.append.md`, read from the directory its declaration came from. The note SHALL be the same for every arm, and SHALL NOT name an arm or favour one. Kettle SHALL have none.

#### Scenario: Every arm gets the same note
- **WHEN** the four arms of the comparison are scaffolded for one griddle task in a phase that withholds no living specs
- **THEN** the text between the repository's own instructions and the arm's block is byte-identical in all four

#### Scenario: The session note is the same in both groups
- **WHEN** the four arms of the comparison are scaffolded for one griddle task in a phase that withholds the living specs from two of them
- **THEN** the session note's own text is byte-identical in all four, and only the two withheld copies hold the second note after it (see "A note for a copy without the living specs")

#### Scenario: A target without a note changes nothing
- **WHEN** an arm is scaffolded for a kettle task
- **THEN** the committed `CLAUDE.md` is byte-identical to the one the same recipe gave before this change

#### Scenario: The snapshot still equals its commit
- **WHEN** a griddle snapshot is built
- **THEN** its instruction file is byte-identical to the starting commit's, and the note is in no snapshot

### Requirement: Griddle's session note
Griddle SHALL have a session note. It SHALL say that the section of griddle's instruction file that prescribes a workflow does not apply in the session, and that every other rule of the file does.

#### Scenario: An arm with no spec step may implement on griddle
- **WHEN** `vibe` or `plan-mode` is scaffolded for a griddle task
- **THEN** the work tree's `CLAUDE.md` says that a plain request may be implemented directly, with no spec first, after the section that tells the reader to work spec-first

#### Scenario: A workflow command is still followed
- **WHEN** `openspec` or `interlock` is scaffolded for a griddle task
- **THEN** the same note says that a prompt which starts a workflow command is followed to that command's end

### Requirement: A worker cap for the arms
A target MAY declare `armWorkers`, a positive whole number: the cap its arms get under the `test-workers` condition (`run-driver`, "Run conditions"). It is apart from `workers`, the graders' own cap, because a whole suite on one worker outlasts the default time limit of an arm's shell tool. Griddle SHALL declare 3. In `open-tasks-opus-5-6`, 24 of 25 whole-suite runs at the runner's default parallelism were red.

#### Scenario: Two caps
- **WHEN** a griddle run is made under `test-workers` and then graded
- **THEN** the arm's steps see `VITEST_MAX_WORKERS=3` and the graders run on one worker

### Requirement: Living-spec directories
A target MAY declare `livingSpecDirs`, a list of directories that hold its living specs, relative to the checkout root. Each SHALL be a plain relative path with no wildcard, and none SHALL lie inside another. Griddle SHALL declare `openspec`. Kettle SHALL declare none.

#### Scenario: Griddle declares its folder
- **WHEN** griddle's declaration is validated
- **THEN** it is accepted, and its `livingSpecDirs` holds `openspec` alone

#### Scenario: Snapshots keep their ids
- **WHEN** `targets/griddle/target.json` is compared with the one shipped before this change
- **THEN** only `livingSpecDirs` was added, so every griddle snapshot, its oracle cache entry and its dependency entry keep their ids

#### Scenario: An unusable directory is refused
- **WHEN** a target declares a living-spec directory that is absolute, holds a `..` segment, holds a wildcard, is the checkout root, or lies inside another declared one
- **THEN** the declaration is refused, and the message names the entry

#### Scenario: Kettle is unchanged
- **WHEN** `targets/kettle/target.json` is compared with the one shipped before this change
- **THEN** the two are byte-identical

### Requirement: No declared path lies in a living-spec directory
A target declaration SHALL be refused when a test, source, frozen, required-allowed or install-input path of it could lie inside a living-spec directory or hold one, and when its project directory or its dependency directory is a living-spec directory or lies inside one. No path that a grader takes from the declaration is then in a withheld directory. A living-spec directory MAY lie inside the project directory.

#### Scenario: A directory that holds source is refused
- **WHEN** a target declares the living-spec directory `hub` and a source path of `hub/src/**`
- **THEN** the declaration is refused, and the message names `livingSpecDirs`, the directory and the source path

#### Scenario: A path that could reach inside is refused
- **WHEN** a target declares a living-spec directory and a test path that begins with a wildcard, such as `**/*.test.ts`
- **THEN** the declaration is refused, because the path cannot be shown to stay outside the directory

#### Scenario: A project at the checkout root may declare one
- **WHEN** a target whose project directory is `.` and whose source paths are `src/**` declares the living-spec directory `openspec`
- **THEN** the declaration is accepted

#### Scenario: A directory that holds the project is refused
- **WHEN** a target whose project directory is `docs/app` declares the living-spec directory `docs`
- **THEN** the declaration is refused, and the message names `livingSpecDirs`, the directory and the project directory

### Requirement: A note for a copy without the living specs
A target that declares living-spec directories MAY have a second note, `targets/<name>/CLAUDE.withheld.md`. It SHALL be appended after the session note, and only in a run whose living specs are withheld. It SHALL NOT name an arm or favour one, and SHALL NOT say how to work without the specs. A target without living-spec directories SHALL have none.

#### Scenario: Only a copy without the specs gets it
- **WHEN** `vibe` and `openspec` are scaffolded for one griddle task in a phase that lists only `openspec` under `livingSpecsFor`
- **THEN** the `CLAUDE.md` of `vibe` holds the second note, and that of `openspec` does not

#### Scenario: A target without living-spec directories has none
- **WHEN** a target that declares no `livingSpecDirs` has a `CLAUDE.withheld.md` beside its declaration
- **THEN** the target set is refused, and the message names the file

### Requirement: Griddle's note for a copy without the living specs
Griddle SHALL have a second note. It SHALL say that the specs and the change history that the instruction file describes are not part of this copy, and that every other rule of that file still applies, and nothing else. It SHALL NOT write the folder's path, because `openspec` is also the name of an arm.

#### Scenario: It says what is missing and no more
- **WHEN** griddle's second note is read
- **THEN** it says that the specs and the change history are not part of this copy and that every other rule still applies, and it holds no advice on what to work from

#### Scenario: It names no arm
- **WHEN** griddle's second note is read
- **THEN** no name of a folder under `arms/` occurs in it, not even inside a path, and neither does a command from any arm's steps

#### Scenario: The note is in no snapshot
- **WHEN** a griddle snapshot is built
- **THEN** its instruction file is byte-identical to the starting commit's, and it holds none of the second note
