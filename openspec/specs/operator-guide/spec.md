# operator-guide Specification

## Purpose
Gives a new operator one written path to reproduce a chronometer phase, from an empty machine or OS user to a cleaned-up one, that stays in step with the pins the code enforces.

## Requirements

### Requirement: One path, in order
`docs/operator-guide.md` SHALL hold these sections in this order:
1. getting the code;
2. installing the tools;
3. checking the runner;
4. running a phase;
5. reading the results;
6. cleaning up and uninstalling.

`README.md` and `docs/workflow-test-plan.md` SHALL link to the guide for setup and run order, and SHALL NOT carry their own install commands.

#### Scenario: The sections are present in order
- **WHEN** the guide test reads `docs/operator-guide.md`
- **THEN** it finds the six section headings, in that order

#### Scenario: No second copy of the install steps
- **WHEN** the guide test reads `README.md` and `docs/workflow-test-plan.md`
- **THEN** each links to `docs/operator-guide.md`, and neither contains an `npm install -g` line

#### Scenario: A link into the guide names a section that exists
- **WHEN** a document under `docs/` or `README.md` links to a section of the guide
- **THEN** the guide test fails when the guide has no such heading

### Requirement: Getting the code
The guide SHALL show how to clone chronometer from GitHub, how the owner publishes each target as a git bundle made with every branch and tag into the private targets repository `renzrollon/chronometer-targets`, and how the owner makes the read-only token of that repository that the runner gives the setup script, so that the runner never copies a file, never stores a credential and never holds a URL for a target's own host. It SHALL name the kettle refs a checkout must hold. It SHALL use no command that drops branches or history (`--single-branch`, `--depth`), and SHALL NOT copy a working tree. It SHALL NOT name griddle's real repository, its organisation or its people.

#### Scenario: The kettle refs are named
- **WHEN** the guide test reads the getting-the-code section
- **THEN** it finds `demo-baseline`, the pinned baseline commit and the task source commit

#### Scenario: No shallow or single-branch clone
- **WHEN** the guide test scans every command block in the guide
- **THEN** none contains `--single-branch` or `--depth`

#### Scenario: The targets arrive as bundles
- **WHEN** the guide test reads the getting-the-code section
- **THEN** for kettle and for griddle it finds a `git bundle create` with `--all` into the targets repository on the owner's machine, followed by a commit and a push, and no runner command that handles a bundle
- **AND** no command gives the runner a URL of a git host for griddle

#### Scenario: An existing runner is updated safely
- **WHEN** a reader has a runner that has already run a phase
- **THEN** the guide archives `runs`, `results` and `probes` before a `git fetch` and a `git reset --hard`, and says not to pull because the clone may predate a rewritten history

#### Scenario: The checkout is confirmed without a model call
- **WHEN** a reader looks for how to know the griddle checkout is complete
- **THEN** the guide names the doctor's `target.griddle` row, which checks every commit a griddle task starts from

### Requirement: Clones leave no credential behind
Every clone command in the guide SHALL run with the git credential helper disabled, so a credential typed during the clone is not stored. The guide SHALL tell the operator to log out of any git host before running a phase, and to rerun the doctor to confirm.

#### Scenario: Clone commands store nothing
- **WHEN** the guide test finds each `git clone` in a command block
- **THEN** each one carries `-c credential.helper=`

### Requirement: Two runner shapes
The installing section SHALL give a block that creates a dedicated standard macOS account and one for a fresh Linux machine or non-root user. The Linux block includes the OS packages it needs. No Node download URL in the guide SHALL hard-code one OS-architecture pair such as `darwin-arm64`.

#### Scenario: Both platforms have an account block
- **WHEN** the guide test reads the installing section
- **THEN** it finds a block with `sysadminctl -addUser` and one with `useradd -m`

### Requirement: Names every pin the code enforces
The guide SHALL name the Claude Code CLI pin of every shipped phase, the uv pin and every other tool pin the arm recipes declare, the static-tool pins, the harness's Node floor, and the Node floor of every declared target that a shipped task uses. A test SHALL read these pins from the code, the target declarations and the phase files, and fail on each one the guide does not name.

#### Scenario: A pin bump without a docs update fails
- **WHEN** a static-tool pin in the grader pin file changes and the guide is not updated
- **THEN** the guide test fails and names the tool and the new version

#### Scenario: A target's Node floor is named
- **WHEN** griddle's declaration gives Node 26 as its floor and a shipped task uses griddle
- **THEN** the guide names Node 26 for griddle, and the guide test fails, naming the target and the floor, when it does not

### Requirement: Secrets and target paths stay out of login profiles
No block in the guide that writes a login-profile file SHALL export the authentication variable, any `ANTHROPIC_*` variable or `KETTLE_REPO`. The guide SHALL tell the operator to export the token per session, because the harness spawns its children through a login shell.

#### Scenario: Profile blocks are clean
- **WHEN** the guide test finds each command block that writes to `~/.zprofile`, `~/.bash_profile` or `~/.profile`
- **THEN** none of those blocks contains `CLAUDE_CODE_OAUTH_TOKEN`, `ANTHROPIC_` or `KETTLE_REPO`

### Requirement: No operator-specific paths
The guide SHALL NOT contain an absolute home path of a named user, such as `/Users/<name>` or `/home/<name>`. It SHALL use `$HOME`, `~` or a placeholder in angle brackets. The macOS shared folder `/Users/Shared` is not a personal path.

#### Scenario: A personal path fails the test
- **WHEN** the guide contains `/Users/caro`
- **THEN** the guide test fails and names the line

#### Scenario: Shared and placeholder paths pass
- **WHEN** the guide contains `/Users/Shared/` and `/Users/<runner>/`
- **THEN** the guide test does not flag either

### Requirement: Says when the eval runs
The running section SHALL state that the driver itself runs each arm's workflow on a throwaway copy of the target and grades it as soon as it finishes. It SHALL also state that the operator implements nothing in the target repository before, during or after a phase. It SHALL give the order of probes, smoke phase, comparison phase, judge and report.

#### Scenario: The timing question has an answer
- **WHEN** a reader looks for when to run the eval relative to the workflow under evaluation
- **THEN** the running section answers it in its first paragraph, and the order of the five stages follows

### Requirement: Explains the results
The reading section SHALL explain:
- each report section, the quality section among them;
- the run statuses and which are scored, with the exception that version 2 of the graders' rules makes for a comparison of two arms;
- every criterion and what pass, fail, `measured`, unobserved and n/a mean for it, and what version 2 of the graders' rules changes;
- the `underpowered`, `uncalibrated`, `chosen afterwards`, `partial` and `smoke` labels;
- where each per-run file lives, `judge.1.json` included;
- what the judge is given, and that its list of unmet requirements is information only.

It SHALL show `bin/summary.mjs` as the per-run reading.

#### Scenario: Every criterion is explained
- **WHEN** the guide test collects the criterion ids the graders can emit, plus `workflow-complete` and `autonomy`
- **THEN** each id appears in the reading section, `change-complexity` and `change-duplication` among them

#### Scenario: A measurement is not explained as a pass
- **WHEN** the guide test reads the row of the criteria table that holds `complexity`
- **THEN** that row holds every id of the harness's list of measurements and the word `measured`, and no other row holds one of those ids

#### Scenario: Version 2 of the graders' rules is explained
- **WHEN** a reader reads the results of a phase that has `graderRules` 2
- **THEN** the guide says, below the criteria table, how `own-suite`, `integrity` and `scope` differ under it, and at the status table that a comparison of two arms also pairs a capped or stalled run with the result it left behind

#### Scenario: The guide says what the judge sees
- **WHEN** the guide test reads the reading section
- **THEN** it says that the judge reads the brief and the contract and that hidden tests stay the measure of correctness, and nothing in the guide says that the judge does not see the brief

### Requirement: Cleanup says what kettle needs
The cleanup section SHALL state that the harness never writes to the target checkout, so the checkout needs no reset or fresh clone. It SHALL list what the harness and its tools leave on the machine, give the `bin/clean.mjs` commands, and give the account-removal command for each runner shape.

#### Scenario: The kettle question has an answer
- **WHEN** a reader asks whether to re-clone kettle after a phase
- **THEN** the cleanup section says no and says why

### Requirement: The guide is written around the next run
The guide SHALL take the phases of the next run from the code to the report. They are `spec-backed-pilot`, then `spec-backed-control`, then `spec-backed`. It SHALL say which arms keep griddle's living specs and which start without them. It SHALL leave out nothing that the driver refuses a phase without, and SHALL name every other shipped phase with its state.

#### Scenario: The steps are in order
- **WHEN** the guide test reads the guide's command blocks
- **THEN** it finds, in this order: the bundles published on the owner's machine; the archive of old results; the fetch and reset; `sh setup.sh spec-backed`; the doctor; the probes; the run and the report of `spec-backed-pilot`; the run and the report of `spec-backed-control`; and the run, `bin/mutation.mjs`, the judge and the report of `spec-backed`

#### Scenario: The table says what the phase files say
- **WHEN** the guide test reads the table of the next run
- **THEN** each phase's row holds the arms, the arms that keep the living specs, the tasks, the number of runs and the ceiling of its phase file

#### Scenario: Every declared probe is there
- **WHEN** an arm of `spec-backed` declares a readiness probe
- **THEN** the guide runs it with `--phase spec-backed`, and a chain probe with the cap flags `--max-budget-usd 10 --max-turns 200 --timeout-minutes 45`

#### Scenario: The costs are marked as estimates
- **WHEN** a reader looks for what the phases cost
- **THEN** the guide gives about 140 USD for the pilot, 60 USD for the control, 420 USD for the comparison and 30 USD for its judge, and says that they are scaled from the griddle runs of `open-tasks-opus-5-6`, not measured, and that the packs are a guess

#### Scenario: A limit does not end the phase
- **WHEN** a reader looks for what to do when the phase stops at a limit
- **THEN** the guide says to run the same command again, gives a loop that repeats it while its exit code is 75, says to raise `ceilingUsd` after the phase ceiling, and says that a run stopped by a step cap is recorded as `capped` and is never retried

#### Scenario: Every other phase is named
- **WHEN** a phase file is added to `phases/` and is not one of the phases of the next run
- **THEN** the guide test fails until the closing section names it

### Requirement: The pilot is read before the comparison
The guide SHALL tell the operator to read every behaviour that an arm left unmet in `spec-backed-pilot`, in the run's own code, before going on, and to decide whether the run or the test is wrong. A test that refuses a sensible answer SHALL be corrected with `adopt.mjs --again <id>` before `spec-backed` has a row, by someone who is not told which arm gave the answer.

#### Scenario: The task was too easy
- **WHEN** every arm of the pilot met every behaviour of a task
- **THEN** the guide says to take the task out of `phases/spec-backed.json`, that a task leaves for no other reason, and that with one task left the main comparison can show nothing

#### Scenario: An arm could not run at all
- **WHEN** an arm could not run on griddle in the pilot, because the setup of a pack failed for example
- **THEN** the guide says to take the arm out of `phases/spec-backed.json` before its first row

#### Scenario: Nothing is tuned towards an arm
- **WHEN** a reader wants to change a test, a cap, a recipe or a task after `spec-backed` has rows
- **THEN** the guide says not to, because it would be fitted to the arms' answers

### Requirement: The guide adds the packs to the phase that has rows
The guide SHALL have a section that adds the three pack arms to `open-tasks-opus-5-6`. It SHALL say first that this is optional, because the packs other than `mattpocock` run in the next run, and then that `main` no longer runs that phase and why. It SHALL have the runner check out commit `a701718` and check that the sixteen rows are there before anything is paid for. It SHALL give the probes of the packs, the run, the judge and the report.

#### Scenario: The packs join the sixteen rows
- **WHEN** the guide test reads that section
- **THEN** it finds, in this order: the count of the rows, which must be 16; the probes; the run; the judge; and the report
- **AND** the section says that the judge scores every task again and that no other condition may change

#### Scenario: The packs need an earlier commit
- **WHEN** the guide test reads that section
- **THEN** it finds, in this order: that the section is optional; that `main` no longer runs the phase; the archive of old results; the checkout of `a701718`, the last commit whose `interlock` recipe is that of the sixteen rows; the count of the rows; the report; and the return to `main`
- **AND** the table of the other phases, the changelog entry and `README.md` name that commit wherever they send a reader to the 12 runs

### Requirement: The packs are prepared by their probes
The closing section SHALL give every probe the packs arms declare, the chains with the cap flags, and SHALL say that no phase ceiling covers a probe. It SHALL give the worst case at those flags: 200 USD for `spec-kit-chain`, 110 USD for `superpowers-chain` and 160 USD for `mattpocock-chain`.

#### Scenario: A probe answers no
- **WHEN** a pack's probe answers `no`
- **THEN** the guide says to take the arm out of both packs phase files before either has a row, to commit, and to note it in the arm's `NOTES.md`
- **AND** it says that `unobserved` and `not fired` are not a verdict on the arm

#### Scenario: A reader wants superpowers against openspec
- **WHEN** a reader looks for how to compare an arm of one phase with an arm of another
- **THEN** the guide says to compare their differences from `vibe`, each in its own phase, and that no p-value covers such a pair

### Requirement: The setup script is presented in the installing section
The installing section SHALL present `sh setup.sh` after the blocks that create the account, as the one way to install. It SHALL give the targets token on the script's command line only, never exported, in one block for zsh and one for bash. It SHALL say what the script asks, that a source is a bundle file or a folder and never a URL, that the script does not create the account, does not ask for the token and runs nothing that costs, and that its work takes effect in a new login window. `README.md` SHALL name the script and link to the guide for it.

#### Scenario: The script comes after the account
- **WHEN** the guide test reads the installing section
- **THEN** it finds a command block that runs `sh setup.sh` after the account-creation blocks

#### Scenario: The guide and the script name the same Node
- **WHEN** the Node version in `setup.sh` changes and the pins table is not updated
- **THEN** the guide test fails and names the version

#### Scenario: The script's Node meets every floor an arm sets
- **WHEN** an arm's setup raises its Node floor above the version in `setup.sh`
- **THEN** the guide test fails and names the arm and both versions

#### Scenario: The guide never hands the token to the script
- **WHEN** the guide test reads every command block that runs `setup.sh` or `bin/setup.mjs`
- **THEN** none of them sets or passes `CLAUDE_CODE_OAUTH_TOKEN`

#### Scenario: The README no longer denies an installer
- **WHEN** the guide test reads `README.md`
- **THEN** it names `setup.sh` with a link to the guide, carries no command block that runs it, and does not say that the repository ships no installer

### Requirement: The guide says how to undo the setup on a kept runner
For a runner account that is kept, the cleanup section SHALL name what the script leaves in it: the marked block in the login profile, the line that sources `~/.profile`, and each Node folder under `~/opt`. It SHALL say that the disposable marker in the block goes on declaring the account disposable until the block is deleted.

#### Scenario: A runner that is kept
- **WHEN** the guide test reads the uninstall steps for a kept runner
- **THEN** it finds both marker lines of the block, the disposable marker, `~/opt/node` and `~/opt/node26`, and every profile file the script may have written

### Requirement: The control is read before the comparison
The guide SHALL run and report `spec-backed-control` after the pilot is read, and SHALL tell the operator to read it before `spec-backed` starts: whether both runs of `openspec` and of `interlock` did their whole workflow from a copy without the `openspec/` folder. It SHALL name `workflow-complete` and `scope` as the criteria that show it, and SHALL say that the control is compared with the pilot by reading and not by a test.

#### Scenario: An arm cannot work without the folder
- **WHEN** a run of the control did not do its workflow
- **THEN** the guide says that this is a finding to settle before the comparison, and that the arm's recipe does not change once a phase has rows for it

#### Scenario: A run writes its own files under the folder
- **WHEN** a reader sees that a run of the control wrote files under `openspec/`
- **THEN** the guide says that `scope` counts them as the run's own files, so they do not fail it

### Requirement: The guide explains a report with unequal inputs
The reading section SHALL explain the `Inputs:` line, the `unequal inputs` label, and the section that compares the phase's `focusArm` with the arms under `focusAgainst`. It SHALL say how low a p-value the sign-flip tests and the main comparison can reach with the tasks and repetitions of `spec-backed`. It SHALL give the number of behaviours of `griddle-7-2`, and for `griddle-8` SHALL name the manifest in place of a number.

#### Scenario: A lead between the groups is explained
- **WHEN** a reader finds a difference between an arm that kept the living specs and one that did not
- **THEN** the guide says that the difference is the workflow and the specs together

#### Scenario: The main comparison is told apart from the other tables
- **WHEN** the guide test reads the line on the main comparison
- **THEN** the line names the arms that `phases/spec-backed.json` names, and says that the packs are not in it and are in every other table

#### Scenario: How little two tasks can show
- **WHEN** a reader sees `underpowered` in the report of `spec-backed`
- **THEN** the guide says that the sign-flip tests cannot go below p = 0.5 with two tasks, and that the main comparison can at best reach a corrected p of 0.03

### Requirement: The fair tasks do not wait for the next run
The guide SHALL say that `fair-tasks-pilot` and `fair-tasks` do not depend on the next run, may run before or after it, and need `main` as it does. It SHALL give the reason to run them first: the result with equal inputs stays apart from the one with unequal inputs.

#### Scenario: The fair tasks may run first
- **WHEN** a reader wants to run the fair tasks before the next run
- **THEN** the guide says that they may, and names no phase that has to finish first
