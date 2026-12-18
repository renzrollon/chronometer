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

### Requirement: Getting the code
The guide SHALL show how to clone chronometer and the target repository from GitHub into one fixed layout. It uses placeholder URLs until the owner publishes the repositories. It SHALL name the kettle refs a clone must hold, and the owner's step to push every branch and tag. It SHALL use no command that drops branches or history (`--single-branch`, `--depth`), and SHALL NOT copy a working tree.

For griddle, which is private, the guide SHALL show how to bring the checkout to the runner as a git bundle that the owner makes with every branch and tag, so that the runner never holds a credential or a URL for griddle's host. The guide SHALL NOT name griddle's real repository, its organisation or its people.

#### Scenario: The kettle refs are named
- **WHEN** the guide test reads the getting-the-code section
- **THEN** it finds `demo-baseline`, the pinned baseline commit and the task source commit

#### Scenario: No shallow or single-branch clone
- **WHEN** the guide test scans every command block in the guide
- **THEN** none contains `--single-branch` or `--depth`

#### Scenario: Griddle arrives as a bundle
- **WHEN** the guide test reads the steps that bring griddle to the runner
- **THEN** it finds a `git bundle create` with `--all` on the owner's machine and a clone from the bundle file on the runner, into the path `GRIDDLE_REPO` defaults to
- **AND** no command gives the runner a URL of a git host for griddle

#### Scenario: The checkout is confirmed without a model call
- **WHEN** a reader looks for how to know the griddle checkout is complete
- **THEN** the guide names the doctor's `target.griddle` row, which checks every commit a griddle task starts from

### Requirement: Clones leave no credential behind
Every clone command in the guide SHALL run with the git credential helper disabled, so a credential typed during the clone is not stored. The guide SHALL tell the operator to log out of any git host before running a phase, and to rerun the doctor to confirm.

#### Scenario: Clone commands store nothing
- **WHEN** the guide test finds each `git clone` in a command block
- **THEN** each one carries `-c credential.helper=`

### Requirement: Two runner shapes
The installing section SHALL give a complete block for a dedicated standard macOS account and one for a fresh Linux machine or non-root user. The Linux block includes the OS packages it needs. Each block installs every pinned tool into that user's home, with the Node download chosen by OS and CPU. The guide SHALL name the login-profile file each block writes and say why the harness reads it.

#### Scenario: Both platforms have a Node download
- **WHEN** the guide test reads the installing section
- **THEN** it finds `uname` mapped to both `darwin` and `linux`, and no Node download URL in the guide hard-codes one OS-architecture pair such as `darwin-arm64`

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
- each report section;
- the run statuses and which are scored;
- every criterion and what pass, fail, unobserved and n/a mean for it;
- the `underpowered`, `uncalibrated`, `partial` and `smoke` labels;
- where each per-run file lives.

It SHALL show `bin/summary.mjs` as the per-run reading.

#### Scenario: Every criterion is explained
- **WHEN** the guide test collects the criterion ids the graders can emit, plus `workflow-complete` and `autonomy`
- **THEN** each id appears in the reading section

### Requirement: Cleanup says what kettle needs
The cleanup section SHALL state that the harness never writes to the target checkout, so the checkout needs no reset or fresh clone. It SHALL list what the harness and its tools leave on the machine, give the `bin/clean.mjs` commands, and give the account-removal command for each runner shape.

#### Scenario: The kettle question has an answer
- **WHEN** a reader asks whether to re-clone kettle after a phase
- **THEN** the cleanup section says no and says why

### Requirement: Three-way comparison from an existing runner
The guide SHALL hold a section, `The three-way comparison`, for an operator whose runner has already run a phase. Its steps SHALL run from a backup of the old results to the report, in the order the first scenario gives, and SHALL leave out nothing that the driver refuses a phase without.

#### Scenario: The steps are in order
- **WHEN** the guide test reads that section's command blocks
- **THEN** it finds, in this order: an archive of `runs`, `results` and `probes`; a `git fetch` and a `git reset --hard` of the chronometer checkout; `node bin/targets.mjs install griddle` and the same command with `--task griddle-5`; `node bin/targets.mjs selftest griddle`; `node bin/tasks.mjs oracle all`; `node bin/grade.mjs oracle all`; `node bin/probe.mjs builtin-skills`, for a runner that has no baseline; `node bin/doctor.mjs three-way-smoke`; the four readiness probes, each with `--phase three-way-smoke`; `node bin/run.mjs three-way-smoke`; `node bin/run.mjs three-way`; `node bin/judge.mjs three-way`; and `node bin/report.mjs three-way`

#### Scenario: Old results are backed up before anything else
- **WHEN** a reader starts the section
- **THEN** its first step archives `runs/`, `results/` and `probes/`, and says that `node bin/clean.mjs --state` deletes them and is not to be run first

#### Scenario: The checkout is updated without a merge
- **WHEN** a reader reaches the step that updates the checkout
- **THEN** the guide gives a fetch and a hard reset to the published branch, says not to pull because a clone may predate a rewritten history, and says that the reset drops local commits such as edited caps
- **AND** the step comes after the backup

#### Scenario: The tasks are proved on the new Node
- **WHEN** a reader has moved the runner to Node 26 and installed griddle's dependencies
- **THEN** the guide has them run `node bin/grade.mjs oracle all`, and says that a cached oracle check does not record the Node it passed on

#### Scenario: The installs are online
- **WHEN** a reader reaches griddle's dependency install
- **THEN** the guide passes `--online`, because a new runner has no npm cache, and says that `griddle-5` and `griddle-6` share the second entry

#### Scenario: The self-test runs in a plain terminal
- **WHEN** a reader reaches the griddle self-test
- **THEN** the guide says to run it in a plain terminal and not inside a sandboxed session, and says why

#### Scenario: The caps step sits between the two phases
- **WHEN** a reader has run `three-way-smoke`
- **THEN** the guide tells them to read the per-stage rows of its report, set the four caps in `phases/three-way.json` and commit the file, and says the driver refuses the phase until they do

#### Scenario: Lower caps need new probe verdicts
- **WHEN** a reader sets a per-step cap or the gate limit of `three-way` below that of `three-way-smoke`
- **THEN** the guide tells them to rerun `project-skill`, `openspec-chain`, `plugin-slash` and `interlock-chain` with `--phase three-way`, because a verdict recorded under higher limits is refused

#### Scenario: The smoke caps are too small for the chain
- **WHEN** a reader's `interlock-chain` or `openspec-chain` probe stops at a cap under `three-way-smoke`
- **THEN** the guide tells them to raise that cap in `phases/three-way-smoke.json`, commit the file and rerun the probe, before the phase has a row

#### Scenario: The arms without a spec step are checked first
- **WHEN** a reader has run `three-way-smoke`
- **THEN** the guide tells them to check that the `vibe` and `plan-mode` runs of `griddle-1` changed source files and made no spec edits, and not to start `three-way` when one of them stopped at a spec

#### Scenario: A limit does not end the phase
- **WHEN** a reader looks for what to do when `three-way` stops at a limit
- **THEN** the guide says that after a usage limit the same command goes on from the stopped run, and gives a loop that repeats the command while its exit code is 75
- **AND** it says that after the phase ceiling the reader raises `ceilingUsd` and runs the same command
- **AND** it says that a run stopped by a per-step cap is recorded as `capped` and is not retried, and that the per-step caps, the tasks and the targets stay as they are once the phase has a row

#### Scenario: What cannot be compared with the pilot
- **WHEN** a reader looks for how the T5 and T8 results compare with the finished pilot
- **THEN** the guide says that hidden results and cost are comparable, with the caveat that the pilot ran on an older Node, and that `scope`, `integrity` and "arm committed" are not, because their rules changed

#### Scenario: The judge's cost is stated as unmeasured
- **WHEN** a reader reaches the judge step
- **THEN** the guide gives a cost range, says it is scaled from a guess and not measured, and says that rerunning the same command asks only for what is missing

#### Scenario: The new report tables are explained
- **WHEN** the guide test reads the reading section
- **THEN** it finds the table of every pair of arms and the per-stage table, each with what its figures mean

#### Scenario: The guide no longer says griddle is not ready
- **WHEN** the guide test scans the guide
- **THEN** it finds no statement that no task or phase uses griddle, and none that the judge scores kettle runs only

### Requirement: The open tasks from an existing runner
The guide SHALL hold a section, `The open tasks`, after the three-way one, for an operator whose runner has finished that section's preparation steps. Its steps SHALL run from fetching the new refs to the report, in the order the first scenario gives, and SHALL leave out nothing that the driver refuses a phase without.

#### Scenario: The steps are in order
- **WHEN** the guide test reads that section's command blocks
- **THEN** it finds, in this order: an update of the chronometer checkout to the latest `main` that refuses a diverged history; a fetch of kettle's tags; a fetch of griddle's tags from the new bundle into the existing griddle checkout; a `node bin/tasks.mjs precheck`, a `node bin/tasks.mjs oracle` and a `node bin/grade.mjs oracle` for each of the four open tasks; `node bin/doctor.mjs open-tasks-pilot`; `node bin/run.mjs open-tasks-pilot`; `node bin/report.mjs open-tasks-pilot`; `node bin/doctor.mjs open-tasks`; `node bin/run.mjs open-tasks`; `node bin/judge.mjs open-tasks`; and `node bin/report.mjs open-tasks`

#### Scenario: Griddle's new tag arrives as a bundle
- **WHEN** a reader reaches the step that brings the new refs
- **THEN** the guide says that griddle's tag comes with a new bundle, made as in the getting-the-code section, and gives the runner no URL for griddle
- **AND** it gives the command that fetches the bundle's tags into the griddle checkout the runner already has, not a clone, which would fail on the existing path

#### Scenario: The costs are marked as estimates
- **WHEN** a reader looks for what the phases cost
- **THEN** the guide gives about 11 USD for the pilot and about 120 USD for the comparison, and says both are scaled from the three-way runs and not measured

### Requirement: The pilot is read before the comparison
The guide SHALL tell the operator to read every behaviour that the pilot left unmet, in the run's own code, before starting `open-tasks`, and to decide whether the run or the test is wrong. A test that refuses a sensible answer SHALL be corrected, with a new commit in the target and new pins, before `open-tasks` has a row.

#### Scenario: The test was wrong
- **WHEN** the pilot's run answered a question the brief leaves open in another sensible way, and a hidden test refused it
- **THEN** the guide says that the owner widens the test in its draft and runs `adopt.mjs --again <id>`, which makes the new commit and pins and reruns the precheck, the oracle check and the oracle grade; then to commit the new pins, push a new kettle tag or carry a new griddle bundle, fetch it on the runner, and grade the pilot run again without paying for a new one
- **AND** it says that the new result is in that run's `grades.json` and in what `bin/grade.mjs` prints, and that the pilot's report keeps the old row

#### Scenario: The task was too easy
- **WHEN** `vibe` meets every behaviour of a task in the pilot
- **THEN** the guide says that the task cannot show a better arm on correctness, and gives the choice: leave it out of `phases/open-tasks.json` before that phase has a row, or keep it for cost and for code quality

#### Scenario: Nothing is tuned towards an arm
- **WHEN** a reader wants to change a test after `open-tasks` has rows
- **THEN** the guide says not to, because the arms would then be graded by a test that was fitted to their answers

### Requirement: Packs comparison from an existing runner
The guide SHALL hold a section, `The packs comparison`, after the three-way one, for an operator whose runner has finished the preparation steps of the three-way section. Its steps SHALL run from the doctor to the report, in the order the first scenario gives, and SHALL leave out nothing that the driver refuses a phase without.

#### Scenario: The steps are in order
- **WHEN** the guide test reads that section's command blocks
- **THEN** it finds, in this order: `node bin/doctor.mjs packs-smoke`; the probes `project-skill`, `plugin-slash`, `plugin-slash-user-only`, `spec-kit-chain`, `superpowers-chain` and `mattpocock-chain`, each with `--phase packs-smoke`, and the three chains also with `--max-budget-usd 10 --max-turns 200 --timeout-minutes 45`; `node bin/run.mjs packs-smoke`; `node bin/doctor.mjs packs`; `node bin/run.mjs packs`; `node bin/judge.mjs packs`; and `node bin/report.mjs packs`

#### Scenario: The section says what it builds on
- **WHEN** a reader starts the section
- **THEN** it names the steps of the three-way section that have to be done first, the backup among them, and says that spec-kit needs `uv` at its pin

#### Scenario: The probe step states what the chains may cost
- **WHEN** a reader reaches the chain probes
- **THEN** the guide says that each runs under the caps its command gives, that no phase ceiling bounds a probe, and that the worst case is the chain's number of calls times the step budget: 200 USD for `spec-kit-chain`, 110 USD for `superpowers-chain` and 160 USD for `mattpocock-chain` at 10 USD a call
- **AND** it says that the expected cost of each is about one T1 run, and that it is unmeasured
- **AND** it says to run the three chains with the flags it gives, not with the command that the doctor or the driver prints, which carries no cap flag and so runs at the smoke phase's caps

### Requirement: An arm that cannot finish is taken out
The guide SHALL tell the operator what to do with each answer of a pack's readiness probes, and with a pack whose probes passed and whose run in `packs-smoke` did not end `ok`. A `no` from a single-call probe, or from a chain stopped at a stage that is neither `not fired` nor `capped`, takes the arm out of both packs phase files before either has a row. A cap does so only at the cap of `packs`. No other answer takes an arm out.

#### Scenario: A chain answers no
- **WHEN** a reader looks for what to do after `superpowers-chain` answers `no`, and the stage it stopped at is neither `not fired` nor `capped`
- **THEN** the guide says to take `superpowers` out of `phases/packs-smoke.json` and `phases/packs.json`, to commit, and to note the answer in the arm's `NOTES.md`

#### Scenario: A single-call probe answers no
- **WHEN** `plugin-slash-user-only` answers `no` on its resumed form
- **THEN** the guide says that mattpocock's commands would not run in that form, to take `mattpocock` out of both packs phase files, to commit, and to note the answer in its `NOTES.md`
- **AND** it says that rewriting the arm's prompts instead is a recipe change of its own, after which every probe of the arm is run again

#### Scenario: A chain was not observed
- **WHEN** the answer begins `unobserved`
- **THEN** the guide says to rerun the probe, and that the arm is not judged by it

#### Scenario: A cap stopped the chain
- **WHEN** the answer names a cap
- **THEN** the guide says to raise that cap's flag, to no more than the same cap of `packs-smoke`, and rerun the probe; and, past that, to raise the cap in `phases/packs-smoke.json`, to no more than the same cap of `packs`, before that phase has a row, and commit the file first
- **AND** it says that a chain still capped at the cap of `packs` takes the arm out, as a `no` does
- **AND** it says to work out the chain's worst case at the raised cap before each rerun, because the cost grows with it: at the cap of `packs`, 2000 USD for `spec-kit-chain`

#### Scenario: The arm did not fire
- **WHEN** the answer names `not fired`
- **THEN** the guide says that this is no verdict on the arm's workflow and that the arm is not taken out on it
- **AND** for a missing plugin it says to check the arm's clone and the setup's output; for extra skills, to find where they came from, the runner's own skills or a pattern missing from the arm's `expectedSkills`, which is a recipe fix of its own; and then to rerun the probe

#### Scenario: A pack fails in the smoke phase
- **WHEN** `packs-smoke` has run and an arm's run on a task did not end `ok`
- **THEN** the guide says to read that run before `packs`, and then either to take the arm out of `phases/packs.json` alone, which has no row yet, and note why in its `NOTES.md`, or to fix its recipe or cap, rerun its probes when the recipe changed, and smoke it again in a new phase file of its own, because `packs-smoke` already has rows

### Requirement: The packs results are read through vibe
The guide SHALL say how the results of `packs` relate to those of `three-way`: the report compares arms within one phase only, each phase has its own `vibe` runs, and a pack is set beside an arm of `three-way` by each one's difference from `vibe` in its own phase. It SHALL say that no p-value covers such a pair.

#### Scenario: A reader wants superpowers against openspec
- **WHEN** a reader looks for how to compare an arm of one phase with an arm of the other
- **THEN** the guide says to compare their differences from `vibe`, and to check first that the two sets of `vibe` runs agree

### Requirement: The setup script is presented in the installing section
The installing section SHALL present `sh setup.sh` after the blocks that create the account and before the by-hand install blocks. It SHALL say what the script asks, and that it does not create the account, does not take the token and runs nothing that costs. The by-hand blocks SHALL stay, as the same steps done manually. `README.md` SHALL name the script and link to the guide for it.

#### Scenario: The script comes before the by-hand blocks
- **WHEN** the guide test reads the installing section
- **THEN** it finds a command block that runs `sh setup.sh` after the account-creation blocks and before the first Node download block

#### Scenario: The guide and the script install the same Node
- **WHEN** the Node version in `setup.sh` changes and the Node download lines of the installing section are not updated
- **THEN** the guide test fails and names both versions

#### Scenario: The script's Node meets every floor an arm sets
- **WHEN** an arm's setup raises its Node floor above the version in `setup.sh`
- **THEN** the guide test fails and names the arm and both versions

#### Scenario: The guide never hands the token to the script
- **WHEN** the guide test reads every command block that runs `setup.sh` or `bin/setup.mjs`
- **THEN** none of them sets or passes `CLAUDE_CODE_OAUTH_TOKEN`

#### Scenario: The README no longer denies an installer
- **WHEN** the guide test reads `README.md`
- **THEN** it names `setup.sh` with a link to the guide, carries no command block that runs it, and does not say that the repository ships no installer

### Requirement: The guide states what the script cannot do
The script's subsection SHALL say that the script takes a target's source as a bundle file or a folder and never from a URL, so that a clone by URL stays the by-hand step of the getting-the-code section. It SHALL say that a person with no source for a target ends the script with that target listed as theirs to provide, and that the script's work takes effect in a new login window.

#### Scenario: The limits are in the subsection
- **WHEN** the guide test reads the script's subsection
- **THEN** it finds `--source`, the bundle and folder forms, a sentence that the script does not clone from a URL, and a sentence about opening a new login window

### Requirement: The guide says how to undo the setup on a kept runner
For a runner account that is kept, the cleanup section SHALL name what the script leaves in it: the marked block in the login profile, the line that sources `~/.profile`, and each Node folder under `~/opt`. It SHALL say that the disposable marker in the block goes on declaring the account disposable until the block is deleted.

#### Scenario: A runner that is kept
- **WHEN** the guide test reads the uninstall steps for a kept runner
- **THEN** it finds both marker lines of the block, the disposable marker, `~/opt/node` and `~/opt/node26`, and every profile file the script may have written
