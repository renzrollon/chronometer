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

#### Scenario: The owner's checkout lacks a published tag
- **WHEN** the published griddle bundle holds tags that the owner's own checkout does not, because a task was adopted in a temporary clone
- **THEN** the owner's commands bring the targets repository up to date and fetch the tags of that bundle into the checkout before they make a new bundle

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
The guide SHALL take the phases of the next run from the code to the report. They are `spec-backed-4-control`, then `spec-backed-4`. It SHALL say which arms keep griddle's living specs and which start without them. It SHALL leave out nothing that the driver refuses a phase without, and SHALL name every other shipped phase with its state.

#### Scenario: The steps are in order
- **WHEN** the guide test reads the guide's command blocks
- **THEN** it finds, in this order: the bundles published on the owner's machine; the archive of old results; the fetch and reset; `sh setup.sh spec-backed-4`; the doctor; the probes; the one command with `--dry-run` and then without it; the run, `bin/mutation.mjs` and the report of `spec-backed-4-control`; and the run, `bin/mutation.mjs`, the report and the summary of `spec-backed-4`

#### Scenario: The table says what the phase files say
- **WHEN** the guide test reads the table of the next run
- **THEN** each phase's row holds the arms, the arms that keep the living specs, the tasks, the number of runs and the ceiling of its phase file

#### Scenario: Every declared probe is there
- **WHEN** an arm of `spec-backed-4` declares a readiness probe
- **THEN** the guide runs it with `--phase spec-backed-4`, under the caps the one command gives it, which are `--max-budget-usd 10 --max-turns 200 --timeout-minutes 45` for a chain probe

#### Scenario: An account without kettle
- **WHEN** the setup for `spec-backed-4` ran on an account that has no kettle checkout
- **THEN** the guide clones it from the bundle that the setup fetched, before the first probe, and says that the probes work on a copy of kettle's baseline and that the setup brings griddle alone

#### Scenario: The costs are marked as estimates
- **WHEN** a reader looks for what the next run costs
- **THEN** the guide gives about 158 USD for the control, 332 USD for the comparison and 490 USD in all, and about 26 hours, says that they are scaled from the runs of `spec-backed`, not measured, and that measuring the planted faults takes about 7 hours more and calls no model

#### Scenario: A limit does not end the phase
- **WHEN** a reader looks for what to do when the phase stops at a limit
- **THEN** the guide says to run the same command again, gives a loop that repeats it while its exit code is 75, says to raise `ceilingUsd` after the phase ceiling, and says that a run stopped by a step cap is recorded as `capped` and is never retried

#### Scenario: Every other phase is named
- **WHEN** a phase file is added to `phases/` and is not one of the phases of the next run
- **THEN** the guide test fails until the closing section names it

#### Scenario: The group judge is not part of the next run
- **WHEN** the guide test reads the commands of the next run
- **THEN** none of them is `bin/judge.mjs`, `bin/review.mjs`, `bin/grid.mjs` or `bin/cards.mjs`, and the guide says that nothing a model weighs enters the deciding test, and that the faults found in review come after the runs from a review made outside the harness

#### Scenario: The review covers the sixteen runs of the test
- **WHEN** a reader wants a phase with a control reviewed by the harness, which the next run is not
- **THEN** the closing section gives one review command for the control and one for the phase, both with `--every-run` and the second with the control's arms, and a grid command that names the list with the reference answer of each task, and says to repeat a review that stopped until the grid's dry run waits for nothing, or only for an answer whose call was not sent, which leaves the count of that task `unobserved` and does not hold up the report

#### Scenario: The phases that were prepared and never run
- **WHEN** a reader looks for `spec-backed-2`, `spec-backed-3` or the control of either
- **THEN** the closing section says that both comparisons were removed before any run, that `spec-backed-3` took the place of `spec-backed-2` and `spec-backed-4` that of `spec-backed-3`, and that the plan of each is kept

#### Scenario: The control of the first comparison is not needed
- **WHEN** a reader looks for `spec-backed-control`
- **THEN** the closing section says that it has not run and is not needed any more, because `spec-backed-4-control` is read for the same thing, and no command of the guide runs it

### Requirement: Nothing is tuned towards an arm
The guide SHALL tell the operator to read every behaviour that a run left unmet, in the run's own code, only when both phases have all their rows, for the runs of both alike, and to decide whether the run or the test is wrong. A test that refuses a sensible answer SHALL be corrected by someone who is not told which arm or which phase gave the answer. The stored answers of both phases SHALL then be graded again, and no run made again, because the hidden tests decide nothing in this comparison. The guide SHALL say that only a fault in the runs themselves needs new runs, under new ids. The guide SHALL say that no arm leaves `spec-backed-4` because of how an arm did in the control, its planted faults included, and that no round is added to either phase later.

#### Scenario: One cause fails most behaviours
- **WHEN** a run left most behaviours of a task unmet
- **THEN** the guide says to suspect the test's own preparation first, and that the one command does not stop for it

#### Scenario: A change after the first row
- **WHEN** a reader wants to change a test, a step cap, a recipe or a task after either phase has rows
- **THEN** the guide says not to, because it would be fitted to the arms' answers

#### Scenario: Unmet behaviours are read for both sides at once
- **WHEN** the control has all its rows and `spec-backed-4` has none
- **THEN** the guide says to read the control for whether its runs did their workflow and were scored, and to leave the reading of single unmet behaviours until both phases are complete

#### Scenario: A test repaired after the control ran
- **WHEN** a hidden test is corrected after both phases have all their rows
- **THEN** the guide gives the command that grades the stored answers of each phase again, and says that the rows in the ledger stay as they are and that the results give both counts

#### Scenario: A fault in the runs themselves
- **WHEN** a run had a wrong arm, a wrong input or a wrong start, or failed in the harness in a way that the same command cannot mend
- **THEN** the guide says that this is what needs new runs, and that they get new ids

### Requirement: The guide adds the packs to the phase that has rows
The guide SHALL have a section that adds the three pack arms to `open-tasks-opus-5-6`. It SHALL say first that this is optional, because `spec-kit` and `superpowers` ran in `spec-backed`, and then that `main` no longer runs that phase and why. It SHALL have the runner check out commit `a701718` and check that the sixteen rows are there before anything is paid for. It SHALL give the probes of the packs, the run, the judge and the report.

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
The guide SHALL run and report `spec-backed-4-control` first. It SHALL say that the one command reads it by the plan's rule before `spec-backed-4` starts, and SHALL tell an operator who runs the single commands to apply the same rule: whether the runs of `openspec` and of `interlock` did their whole workflow from a copy without the `openspec/` folder. It SHALL name `workflow-complete` and `scope` as the criteria that show it, and SHALL say that the control is compared with `spec-backed-4` by the tests the plan names, which the report of `spec-backed-4` holds.

#### Scenario: An arm cannot work without the folder
- **WHEN** an arm of the control does not pass the rule
- **THEN** the guide says to stop there, because both questions of the plan need both arms, that the plan is changed before anything else is paid for, and that the arm's recipe does not change once a phase has rows for it

#### Scenario: The control stopped at its ceiling
- **WHEN** runs of the control have no row
- **THEN** the guide says to raise `ceilingUsd` in the control's phase file and to run the same command again

#### Scenario: A run writes its own files under the folder
- **WHEN** a reader sees that a run of the control wrote files under `openspec/`
- **THEN** the guide says that `scope` counts them as the run's own files, so they do not fail it

### Requirement: The guide explains a report with unequal inputs
The reading section SHALL explain the `Inputs:` line and the `unequal inputs` label, and SHALL say that the main question does not suffer from it, because both of its sides start without the living specs. It SHALL say that the section of a phase's `focusArm` is not in the report of `spec-backed-4`, because the plan tests no pair of arms. It SHALL say how low a p-value the sign-flip tests can reach with the tasks of `spec-backed-4`. For each task of `spec-backed-4` it SHALL name the manifest in place of a number of behaviours.

#### Scenario: A lead between the groups is explained
- **WHEN** a reader finds a difference between an arm that kept the living specs and one that did not
- **THEN** the guide says that the difference is the workflow and the specs together

#### Scenario: The main comparison is told apart from the other tables
- **WHEN** the guide test reads the lines on the sections of the report
- **THEN** one names `Spec workflows against plain prompting` as the result, one names `Living specs: kept against withheld` as the second question, and the line on the quality section says that it tests no pair of arms in this run

#### Scenario: How much one task can show
- **WHEN** a reader sees `underpowered` in the report of `spec-backed-4`
- **THEN** the guide says that a sign-flip test over four tasks cannot go below p = 0.125 and decides nothing, and that the plan's five tests are of another kind, which deals the runs again inside each task

### Requirement: The fair tasks do not wait for the next run
The guide SHALL say that `fair-tasks-pilot` and `fair-tasks` do not depend on the next run, may run before or after it, and need `main` as it does. It SHALL give the reason to run them first: the result with equal inputs stays apart from the one with unequal inputs.

#### Scenario: The fair tasks may run first
- **WHEN** a reader wants to run the fair tasks before the next run
- **THEN** the guide says that they may, and names no phase that has to finish first

### Requirement: The guide explains the reviewed problems and the test of the specs
The reading section SHALL say on which measure the primary test of the comparison is made, what planted faults noticed is, what a run without a score means, how each outcome is read, and what a lead would not mean. It SHALL explain the section of kept against withheld as the second question: what is compared, that its test is one of the four secondary tests and gets its verdict in the section of the result, what the line of the runs that are not in the test shows, and that a tie does not prove that the specs do nothing. It SHALL explain the section of reviewed problems, and say that only a phase that the harness reviewed has it, and that it is another count than the faults found in review: what a probe of the review, an admitted probe, a deciding answer, a reviewed problem, a `read-only` problem and each class and mark are, what the two floors measure, and that a gap within them is no finding.

#### Scenario: Every class is explained
- **WHEN** the guide test collects the classes and the marks the grid can give
- **THEN** each appears in the reading section

#### Scenario: The measure of the one test is explained
- **WHEN** the `mainMeasure` of `phases/spec-backed-4.json` is `plantedFaults`
- **THEN** the guide says that the score is the share of small faults, planted in the production lines a run added, that made the run's own tests fail, and that a run whose own suite is red on its own code has no score, is never counted as 0, and is left out and named

#### Scenario: The result is read as the plan says
- **WHEN** a reader has the p-value and the difference of the primary test
- **THEN** the guide gives the four outcomes of the plan in the plan's order, each with its reading, and says that the first that fits is the reading

#### Scenario: A tie is read as the plan says
- **WHEN** the primary p-value is 0.05 or more
- **THEN** the guide says that this design could show no difference in test strength, gives how often it would show one of 10, 8, 5 and 3 points, claims no equality, and says that the tie is the result and that no further run follows

#### Scenario: What the result would not mean
- **WHEN** a reader finds that one side noticed more planted faults
- **THEN** the guide says that this is no count of mistakes, and sends the reader to the number of complete runs and the behaviours left unmet for correctness

#### Scenario: The second question
- **WHEN** a reader has the p-value of kept against withheld
- **THEN** the guide says that 16 runs with the specs stand against 16 of the same two arms without them, that the p-value is the same in both sections, and that the corrected one and the verdict stand in the section of the result

#### Scenario: Behaviours beside the second question
- **WHEN** a reader looks for the share of `established` behaviours met
- **THEN** the guide says that it stands there without a p-value, and names the tasks that declare such behaviours

### Requirement: The guide gives the one command first
The running section SHALL give `node bin/compare.mjs spec-backed-4` before the single commands it stands for, with its `--dry-run`. It SHALL say that the command asks once for a `yes`, what it does in which order, that it can be run again after any stop, and what each of its exit codes means and asks of the operator. It SHALL state the rule by which the command reads the control. The single commands SHALL follow, as what the command runs.

#### Scenario: The one command comes first
- **WHEN** the guide test reads the guide's command blocks
- **THEN** the one command stands after the setup, the doctor and the probes, and before every single command that `bin/compare.mjs` starts on a ready runner, each of which the guide gives in the same order
- **AND** no other command before it but a probe spends money

#### Scenario: Every exit code has an answer
- **WHEN** the guide test collects the exit codes of `bin/compare.mjs`
- **THEN** the guide's table holds each of them once and no other: 0 for done, 1 for a failed step, a runner that is not ready or missing runs, 2 for a refusal or no `yes`, 3 for a control that stopped it and 75 for a usage limit, each with what to do

#### Scenario: The rule is the command's
- **WHEN** the number of runs that may fail to pass changes in the code
- **THEN** the guide test fails until the guide's rule gives the same number

### Requirement: The guide keeps the review for a phase that wants one
The closing section SHALL hold the check of the review and the review of a phase's answers, and SHALL say first that they are no part of the next run. It SHALL give the command that puts each private input in place, the dry run, the paid reviews, both grids, the cards and their scoring, the five thresholds that the third plan fixed with the grid each is read from, and the review, the grid and the report of a phase and its control. No command of `bin/review.mjs`, `bin/grid.mjs` or `bin/cards.mjs` SHALL stand outside that section.

#### Scenario: The review is a section of its own
- **WHEN** the guide test reads the guide's command blocks
- **THEN** every command of the review stands in that section, the dry run before the paid reviews, and each review command carries `--ceiling-usd` and the review model that the third plan names

#### Scenario: The private inputs are put in place
- **WHEN** a reader looks for where the checklists and the listed answers come from
- **THEN** the guide copies them from the `review/` folder of the private targets repository into `.cache/review/`, says that nothing can be reviewed while the owner has not published that folder, and says that the stored runs of `spec-backed` must lie under `runs/`, with their rows in `results/runs.jsonl`, on the machine where the check runs

#### Scenario: A threshold that is not met
- **WHEN** a reader finds that one of the five thresholds is not met, or cannot be read because a review did not finish or a grid is incomplete
- **THEN** the guide says to repeat the review command for a review that did not finish, and the grid command until its grid is complete, and to read the threshold then; for one that is not met, or that stays unread only because a call cannot be sent, it says to leave `reviewedProblems` as `leads`

#### Scenario: The grid's time is given
- **WHEN** a reader looks for how long a grid takes
- **THEN** the guide says to read the number of cells from the grid's dry run, that each cell is one start of the target's runner on a fresh copy, and that a stopped grid goes on where it stopped

### Requirement: The guide explains the result of the next run
The reading section SHALL explain the section `Spec workflows against plain prompting` as the result of the comparison: which runs stand on each side and that neither side is given the living specs, when a test is not made, the four secondary tests and that they are corrected together, and what is description. It SHALL give the plan's figures on how large a difference the design would find, and say that they are simulated.

#### Scenario: The two sides of the main question
- **WHEN** the `plainArms` of `phases/spec-backed-4.json` are `vibe` and `plan-mode`
- **THEN** the guide sets the 16 runs of the control against the 16 runs of those two arms, and says that the difference is the workflow, because nobody on either side has the specs

#### Scenario: The tests beside the primary one
- **WHEN** a reader finds that the faults found in review read `unobserved`
- **THEN** the guide says that the review is not done yet and that its test keeps its place among the four secondary tests

### Requirement: The guide says how the faults found in review get into the report
The reading section SHALL say, after the results are back on the owner's machine, how the list of a review made outside the harness gets into `results/spec-backed-4/review-faults/`: `faults.json` first, then its hash in `faults.sha256`, and `key.json` only after that. It SHALL give the form of both files and what refuses the report. It SHALL then give the command that writes the report of `spec-backed-4` again, and say that the primary test is the same in both reports.

#### Scenario: The list is frozen before the key
- **WHEN** the guide test reads that subsection
- **THEN** it finds, in this order: `faults.json`, the command that writes `faults.sha256`, `key.json`, and `node bin/report.mjs spec-backed-4`
- **AND** every command there is for the owner's machine

#### Scenario: A list that is refused
- **WHEN** a reader changes a count after the hash was written
- **THEN** the guide says that the report is refused, and that no count changes after the key was opened

#### Scenario: The report is written again
- **WHEN** a reader compares the report written after the runs with the one written after the list
- **THEN** the guide says what can differ: the row of the faults found in review, the correction of the four secondary tests and the ranks
