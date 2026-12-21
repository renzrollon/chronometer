# guided-setup Specification

## Purpose
Takes a fresh disposable account to a runner that is ready for one phase, with one script in place of the operator guide's manual install steps, and says plainly what it did, what a person must still do and what is left for the run.

## Requirements

### Requirement: Bootstrap works without Node
`sh setup.sh` SHALL run on an account that has no Node. When `~/opt/node` does not exist, it SHALL install the Node version it pins there, and then start `node bin/setup.mjs` with the same arguments. It SHALL refuse to run as root, and on any system other than macOS or Linux on x64 or arm64.

#### Scenario: A fresh account
- **WHEN** `sh setup.sh three-way-smoke` runs on an account with no `node` on `PATH` and no `~/opt/node`
- **THEN** the pinned Node is unpacked under `~/opt/node`
- **AND** that Node starts `bin/setup.mjs` with the argument `three-way-smoke`

#### Scenario: The pinned Node is already there
- **WHEN** `~/opt/node/bin/node --version` prints the pinned version
- **THEN** the bootstrap downloads nothing and starts `bin/setup.mjs`

#### Scenario: Root is refused
- **WHEN** `sh setup.sh` runs with effective user id 0
- **THEN** it exits 1, says that it does not run as root, and writes nothing

#### Scenario: An unsupported system is refused
- **WHEN** `uname -s` prints `SunOS`
- **THEN** the bootstrap exits 1, names the system, and downloads nothing

### Requirement: Bootstrap never replaces a Node folder
When `~/opt/node` exists and does not hold the pinned version, the bootstrap SHALL change nothing, name the folder and the version it found, say how to move the folder away, and exit 1.

#### Scenario: Another version is there
- **WHEN** `~/opt/node/bin/node --version` prints a version other than the pinned one
- **THEN** the bootstrap exits 1 and names both versions
- **AND** every file under `~/opt/node` is as it was

#### Scenario: A dry run with another version there
- **WHEN** `sh setup.sh --dry-run` runs and `~/opt/node` holds a version other than the pinned one
- **THEN** the bootstrap exits 1, names both versions, and prints no download

### Requirement: Bootstrap downloads nothing for a dry run
With `--help` or `--dry-run` among its arguments, the bootstrap SHALL download nothing. `--help` prints the usage. For `--dry-run` it SHALL start `bin/setup.mjs` only when `~/opt/node` holds the pinned version. Otherwise it SHALL print the download it would make, say that `node bin/setup.mjs --dry-run` runs under a Node of the person's own, and exit 1.

#### Scenario: A dry run with the pinned Node in place
- **WHEN** `sh setup.sh --dry-run` runs and `~/opt/node` holds the pinned version
- **THEN** that Node starts `bin/setup.mjs --dry-run`, and nothing is downloaded

#### Scenario: A dry run before any Node is installed
- **WHEN** `sh setup.sh --dry-run` runs with no `~/opt/node`
- **THEN** it prints the archive it would download and where it would unpack it, names `node bin/setup.mjs --dry-run`, exits 1, and creates nothing under the account's home

### Requirement: Downloads are checked before they are unpacked
Every archive the setup downloads SHALL be saved to a file, and its SHA-256 compared with the value its publisher ships, before anything is unpacked. On a mismatch, or when the publisher's list has no line for the file or gives it two different sums, the setup SHALL delete the download, unpack nothing and stop. It SHALL NOT pipe a download into a shell or into `tar`.

#### Scenario: A checksum that does not match
- **WHEN** the Node archive's SHA-256 differs from the line for it in the publisher's `SHASUMS256.txt`
- **THEN** the bootstrap exits 1, the downloaded file is gone, and `~/opt/node` does not exist

#### Scenario: A list with no line for the file
- **WHEN** the checksum file fetched for the uv archive holds no line naming that archive
- **THEN** the setup stops, names the archive, and `~/.local/bin/uv` does not exist

#### Scenario: A list with two sums for the file
- **WHEN** the publisher's `SHASUMS256.txt` holds two lines for the Node archive with different sums
- **THEN** the bootstrap exits 1, names the archive, and `~/opt/node` does not exist

### Requirement: Missing system commands are named, not installed
When `curl`, `tar`, `git` or a SHA-256 tool is missing, the bootstrap SHALL name each missing command, print the line that installs it on this system, and stop. Neither the bootstrap nor `bin/setup.mjs` SHALL invoke `sudo`, and neither SHALL create or change an operating-system account.

#### Scenario: git is missing on Linux
- **WHEN** `sh setup.sh` runs on Linux with no `git` on `PATH`
- **THEN** it exits 1, names `git`, and prints the package line an administrator runs

#### Scenario: sudo is never called
- **WHEN** a full setup runs with a stub `sudo` first on `PATH` that records each call
- **THEN** the stub's record is empty

### Requirement: Readiness is read in the login environment
`bin/setup.mjs` SHALL read readiness with the doctor's checks, for the given phase or `plan-mode-smoke`, in the login environment: what a new login shell prints when started with only `HOME`, `USER`, `TERM` and the system's default `PATH`, plus `CHRONOMETER_ROOT` and each declared target's checkout variable from the environment the setup was started in. The Node that readiness judges SHALL be the `node` first on that `PATH`, not the Node running the setup.

#### Scenario: No phase is given
- **WHEN** `node bin/setup.mjs` runs with no phase argument
- **THEN** it prepares the account for `plan-mode-smoke` and says so in its first lines

#### Scenario: A rerun from the window that ran the setup
- **WHEN** a setup has finished, and `sh setup.sh` runs again in the same window, whose own environment still has no marker and no pinned tool on `PATH`
- **THEN** the declaration is not asked for again, and no step is performed

#### Scenario: A newer Node than the one running the setup
- **WHEN** Node 26.0.0 is first on the login `PATH`, the setup itself runs under Node 22.20.0, and the phase lists a task of a target whose floor is `26.0.0`
- **THEN** `tool.node` passes

#### Scenario: A profile the login shell does not read
- **WHEN** the setup's block sits in a file that the account's login shell does not read
- **THEN** the tool rows fail, because the login `PATH` does not hold the pinned tools, and the setup does not report the account as ready

### Requirement: Setup acts on failing rows and unprepared tasks
For each failing row the setup SHALL perform that row's fix or print the doctor's fix line. For each task of the phase that is not prepared, it SHALL perform the steps that prepare it. A task is prepared when its snapshot is built, its dependency entry exists where its target declares an install, its hidden and oracle files are in the cache and match their hashes, and its oracle check has a cached pass. It SHALL perform no step for a row that is `pass` or `n/a`, or for a prepared task.

#### Scenario: A tool the phase does not need is not installed
- **WHEN** the phase's arms are `plan-mode` only
- **THEN** the setup installs neither uv nor OpenSpec, because their rows are `n/a`

#### Scenario: Every row passes and a snapshot is not built
- **WHEN** the kettle checkout is complete, so that every kettle row passes, and the baseline snapshot is not built
- **THEN** the plan holds the step that builds it, although no row fails

#### Scenario: A ready account is left alone
- **WHEN** no row fails except the rows left for the run, and every task of the phase is prepared
- **THEN** the setup performs no step, and no file under the account's home or the harness root is created or changed

### Requirement: Every row has a setup class
Each row id the doctor can emit SHALL have exactly one class: fixed by setup, needs a person, or left for the run. `env.auth`, `phase.probes` and `phase.builtin-skills` SHALL be left for the run. A test SHALL fail when a row id has no class.

#### Scenario: A new doctor row without a class
- **WHEN** the doctor gains a row id that the setup gives no class
- **THEN** the test fails and names that row id

#### Scenario: Rows of any declared target have a class
- **WHEN** a harness root declares one more target
- **THEN** its `target.<name>` and `deps.<name>` rows are classed as fixed by setup, with no edit to the setup

### Requirement: Setup stops on a failing account check
When `account.not-root` or `account.forge-credentials` fails, `bin/setup.mjs` SHALL change nothing, print that row with the doctor's fix line, and exit 1. It SHALL NOT delete a stored credential.

#### Scenario: A stored git-host login
- **WHEN** `~/.config/gh/hosts.yml` exists in the account
- **THEN** the setup installs nothing, writes no profile block, names that file, and exits 1
- **AND** the file is still there afterwards

### Requirement: The person declares the account disposable
Before `bin/setup.mjs` changes anything, it SHALL ask the person to type `disposable`, unless `CHRONOMETER_DISPOSABLE_RUNNER` is already `1` in the environment it was started in or in the login environment. Any other answer SHALL end the setup with nothing changed. No flag SHALL stand in for the answer. When it must ask and its input is not a terminal, it SHALL stop with nothing changed. The Node the bootstrap unpacks into a new `~/opt/node` comes before the question.

#### Scenario: Another answer
- **WHEN** the person answers the question with `yes`
- **THEN** the setup exits 1 and has installed nothing and written no profile block

#### Scenario: The yes flag is not the declaration
- **WHEN** the setup runs with `--yes`, the variable unset in both environments and a terminal for input
- **THEN** it still asks the person to type `disposable`

#### Scenario: Already declared
- **WHEN** `CHRONOMETER_DISPOSABLE_RUNNER` is `1` in the login environment
- **THEN** the question is not asked

#### Scenario: No terminal
- **WHEN** the variable is unset in both environments and the setup's input is not a terminal
- **THEN** the setup exits 1, says that the declaration needs a person, and has changed nothing

### Requirement: The plan is shown before it is carried out
After the declaration, `bin/setup.mjs` SHALL print its plan: each step with the command it runs, each row that needs a person with the doctor's fix line, and each row left for the run. A step that can only be worked out after an earlier step SHALL be listed under that step, by what it will do. It SHALL then ask for a yes, which `--yes` gives. Without a yes, or when it cannot ask because its input is not a terminal, it SHALL change nothing and exit 1.

#### Scenario: The person says no
- **WHEN** the person answers the plan with `n`
- **THEN** the setup exits 1 and has performed no step

#### Scenario: The yes flag
- **WHEN** the setup runs with `--yes` on an account that has already been declared disposable
- **THEN** it prints the plan and performs it without asking

#### Scenario: Steps behind a clone
- **WHEN** a target's checkout is missing and a source is given for it
- **THEN** the plan lists, under the clone step, the steps that prepare each task of that target, by kind

#### Scenario: Steps behind the Node
- **WHEN** the login `PATH` holds no `node` at the first read, so that readiness cannot read a Node version or key a dependency entry
- **THEN** the plan lists the task steps under the profile step that puts a Node on the `PATH`, and lists none of those readiness findings for a person

#### Scenario: No terminal and no yes flag
- **WHEN** the account is already declared disposable, the plan holds a step, `--yes` is not given, and the input is not a terminal
- **THEN** the setup exits 1, names `--yes`, and has performed no step

### Requirement: A plan with no step needs no yes
When the plan holds no step, `bin/setup.mjs` SHALL ask for no yes and go on to its checks.

#### Scenario: A ready account without a terminal
- **WHEN** no row fails except the rows left for the run, every task is prepared, `--yes` is not given, and the input is not a terminal
- **THEN** the setup asks nothing, runs the oracle grades and the last readiness read, and exits 0

### Requirement: A prompt without an answer
End of input at a prompt SHALL count as no answer: the declaration is not made, the plan is not approved, and a target's source is skipped.

#### Scenario: Input ends at the plan
- **WHEN** the input ends while the setup waits for the yes to its plan
- **THEN** the setup exits 1 and has performed no step

### Requirement: Dry run
With `--dry-run`, `bin/setup.mjs` SHALL print the same plan, ask nothing, perform no step and no oracle grade, and exit 0 whenever the plan could be printed.

#### Scenario: Nothing is written
- **WHEN** `node bin/setup.mjs --dry-run` runs on an account that needs every step
- **THEN** the plan lists every step, and no file under the account's home or the harness root is created or changed

#### Scenario: A dry run on an account that would be refused
- **WHEN** `node bin/setup.mjs --dry-run` runs on an account where `account.forge-credentials` fails
- **THEN** the plan names that row first as the one that stops the setup, and the exit code is 0

### Requirement: Tools are installed at the pins the doctor checks
The setup SHALL install Claude Code at the phase's CLI pin, OpenSpec and uv at the pin the arms in scope declare, and jscpd, knip and eslint at the grader pins, each only when its row fails. It SHALL take each version from the source the doctor reads, and SHALL hold no version of its own except the Node version in `setup.sh`. The npm tools go under `~/.npm-global` and uv under `~/.local/bin`, and npm's configuration is not edited. A failing tool row with no single pin is listed for a person.

#### Scenario: A pin bump is followed
- **WHEN** a phase file's `cli` changes to another version and the setup runs for that phase
- **THEN** the npm command it runs names that version, with no edit to the setup

#### Scenario: A tool already at its pin
- **WHEN** `eslint` on the account already reports the grader pin in both environments the doctor checks
- **THEN** the plan holds no step for eslint

#### Scenario: npm's configuration is untouched
- **WHEN** the setup has installed the npm tools on an account with no `~/.npmrc`
- **THEN** `~/.npmrc` still does not exist

#### Scenario: Two arms pin different versions
- **WHEN** the arms in scope pin two different versions of OpenSpec, so that `tool.openspec` fails
- **THEN** the setup installs no OpenSpec and lists that row for a person

#### Scenario: A tool at another version
- **WHEN** `~/.local/bin/uv` reports a version other than the pin an arm in scope declares
- **THEN** the setup installs the pinned uv in its place, and `~/.local/bin/uv` reports the pin afterwards

### Requirement: A target's Node floor is met
When the node row fails because a target in scope needs a Node above the one the bootstrap installs, the setup SHALL install exactly that floor version under `~/opt/node<major>`. When the row fails for a floor the bootstrap's version meets and `~/opt/node` does not hold that version, it SHALL tell the person to start from `sh setup.sh` and install no Node itself.

#### Scenario: A target that needs Node 26
- **WHEN** the setup runs under the bootstrap's Node for a phase that lists a task of a target whose floor is `26.0.0`
- **THEN** Node 26.0.0 is unpacked under `~/opt/node26`, the profile block's `PATH` begins with `$HOME/opt/node26/bin`, and `tool.node` passes at the last readiness read

#### Scenario: Started without the bootstrap
- **WHEN** `node bin/setup.mjs` is started by a system Node, no `node` on the login `PATH` meets the phase's floor, and `~/opt/node` does not exist
- **THEN** the node row is listed as needing a person, with `sh setup.sh` as the fix

### Requirement: A newer Node folder is never replaced
When `~/opt/node<major>` already exists and the Node in it does not meet the floor, the setup SHALL change nothing in that folder and list the node row for a person, naming the folder and the version it found.

#### Scenario: An older Node in the folder
- **WHEN** a target's floor is `26.2.0` and `~/opt/node26/bin/node --version` prints `v26.0.0`
- **THEN** the setup downloads no Node, every file under `~/opt/node26` is as it was, and the node row is listed for a person with that folder named

### Requirement: One marked block in the login profile
The setup SHALL write its settings as one marked block in the profile file the harness's login shell reads: `~/.zprofile` when `/bin/zsh` exists, otherwise `~/.profile`. A later run SHALL replace that block and leave every other line as it was. A write that fails SHALL leave the file as it was. When bash is the login shell and `~/.bash_profile` or `~/.bash_login` exists without sourcing `~/.profile`, it SHALL add one line that does to the first of them that exists.

#### Scenario: A second run
- **WHEN** the setup writes the block twice
- **THEN** the profile holds one block, and the file is byte-identical after the second write

#### Scenario: Lines of the person's own
- **WHEN** the profile already holds an `alias` line and a comment
- **THEN** both are still there, unchanged and in place, after the block is written

#### Scenario: bash with a bash profile
- **WHEN** `/bin/zsh` does not exist and `~/.bash_profile` exists
- **THEN** the block is written to `~/.profile`, and `~/.bash_profile` gains one line that sources it

#### Scenario: bash with a bash login file only
- **WHEN** `/bin/zsh` does not exist, `~/.bash_profile` does not exist and `~/.bash_login` exists
- **THEN** `~/.bash_login` gains one line that sources `~/.profile`

#### Scenario: A write that fails
- **WHEN** the profile holds an `alias` line and the new text cannot be written
- **THEN** the step fails, the profile is as it was, and no temporary file is left beside it

#### Scenario: Half a block
- **WHEN** the profile holds the block's opening marker line and not its closing one
- **THEN** the setup stops, names the file, and leaves it as it was

#### Scenario: No login shell
- **WHEN** neither `/bin/zsh` nor `/bin/bash` exists
- **THEN** the setup writes no block, and lists the rows the block would fix for a person

### Requirement: The profile block holds only three settings
The block SHALL hold only a `PATH` line, `DISABLE_UPDATES=1` and `CHRONOMETER_DISPOSABLE_RUNNER=1`. The `PATH` line lists the folder of each newer Node the setup installs, then `$HOME/.npm-global/bin`, `$HOME/opt/node/bin`, `$HOME/.local/bin` and `$PATH`, with no empty element. It SHALL NOT hold the authentication variable, an `ANTHROPIC_*` variable, a git-host token variable or a target's checkout variable.

#### Scenario: The block is clean
- **WHEN** a test builds the block for every set of Node folders the setup can install, the empty set included
- **THEN** no block contains `CLAUDE_CODE_OAUTH_TOKEN`, `ANTHROPIC_`, `GH_TOKEN`, `GITHUB_TOKEN`, `KETTLE_REPO` or `GRIDDLE_REPO`, and no `PATH` line holds `::` or begins with `:`

### Requirement: The block is written only when it is needed
The setup SHALL write the block only when the marker row, the updates row or a tool row fails, and the profile does not already hold exactly the block it would write.

#### Scenario: A runner built by hand
- **WHEN** the profile already exports the three settings without the marked block, and neither the marker row, the updates row nor a tool row fails
- **THEN** the setup does not write to the profile

#### Scenario: A second phase raises the Node floor
- **WHEN** the block is in place, the marker and updates rows pass, and the node row fails because the new phase's target needs Node 26
- **THEN** the block is written again, with `$HOME/opt/node26/bin` first on its `PATH`

#### Scenario: The block is already right
- **WHEN** the profile holds exactly the block the setup would write, and `tool.claude` fails because an earlier npm step failed
- **THEN** the setup does not write to the profile

### Requirement: The token never enters setup
The setup SHALL NOT ask for, read, print or store the phase's authentication variable. Every command it starts SHALL run without that variable and without `ANTHROPIC_API_KEY`, even when the setup's own environment holds them. It SHALL make no model call: its only `claude` invocation is `claude --version`.

#### Scenario: A token in the environment stays there
- **WHEN** the setup runs with `CLAUDE_CODE_OAUTH_TOKEN` set to a marker value and stub tools that record their environment
- **THEN** no stub's record holds the variable, and the setup's output and every file it wrote do not contain the marker value

#### Scenario: No model is called
- **WHEN** a full setup runs with a stub `claude` first on `PATH` that records its arguments
- **THEN** the record holds only `--version` invocations

### Requirement: Commands run in the login environment
The profile block, when the plan holds one, SHALL be the first step. Every command the setup starts SHALL run in the login environment as read after that step. Harness commands SHALL also receive `CHRONOMETER_ROOT` and each declared target's checkout variable from the environment the setup was started in. `npm`, `git clone` and `tar` SHALL NOT receive them.

#### Scenario: A checkout variable reaches the build
- **WHEN** `KETTLE_REPO` is set in the starting window to a complete checkout that is not at the default path, and the baseline snapshot is not built
- **THEN** the snapshot builder the setup starts has `KETTLE_REPO` in its environment, and the snapshot is built from that checkout

#### Scenario: The harness root is passed on
- **WHEN** the setup is started with `CHRONOMETER_ROOT` naming another root
- **THEN** every harness command it starts has that value in its environment

#### Scenario: npm gets no checkout variable
- **WHEN** `KETTLE_REPO` is set in the starting window and the setup installs the npm tools
- **THEN** the environment of the `npm` it starts does not hold `KETTLE_REPO`

### Requirement: The private targets repository is the default source
chronometer is public, so the targets' source and hidden tests ship as `<target>.bundle` files in the private repository `renzrollon/chronometer-targets`. For each target that a task in scope uses, whose checkout is missing or lacks only commits, and that no `--source` names, the setup SHALL take `<target>.bundle` in that repository's clone as the source: the folder `CHRONOMETER_TARGETS` names, else `~/IdeaProjects/chronometer-targets`. When `CHRONOMETER_TARGETS_TOKEN` is set, the plan SHALL first clone that repository into a new folder renamed into place, or fast-forward the clone that is there, ahead of every target step. Without the token, a clone that is there is used as it is, and a target with no bundle falls back to the question.

#### Scenario: The repository in place
- **WHEN** `~/IdeaProjects/chronometer-targets/kettle.bundle` exists, kettle's checkout is missing and no `--source` is given
- **THEN** the setup clones kettle from that bundle and asks no question for it

#### Scenario: The token brings the repository first
- **WHEN** the token is set and the clone is missing
- **THEN** the first target step clones `https://github.com/renzrollon/chronometer-targets.git`, and the target clones after it read their bundles from it

#### Scenario: --source wins
- **WHEN** the token is set and `--source kettle=<path>` is given
- **THEN** kettle is cloned from that path and the targets repository is not fetched for it

### Requirement: The targets token reaches one git call only
The setup SHALL pass `CHRONOMETER_TARGETS_TOKEN` only to the git call that clones or updates the targets repository, as an `Authorization` header for `https://github.com/` set through `GIT_CONFIG_*` variables, with the credential helper off and terminal prompts off. The token SHALL NOT appear on any command line, in the plan, in the output, in any file, or in the environment of any other command. The doctor's `env.login-clean` SHALL fail a login profile that adds it.

#### Scenario: Nothing stores the token
- **WHEN** a setup runs with the token set and clones the targets repository
- **THEN** only that call's environment holds the header, no command line or output holds the token or the header, and no file under the home folder, the harness root or the logs holds either

### Requirement: A missing target checkout is asked for
For each target that a task in scope uses and whose checkout does not exist, the setup SHALL take a source from `--source <target>=<path>`, from the targets repository, or by asking the person. A source SHALL be a path that exists: a bundle file or a folder that holds a clone. A leading `~/` is expanded, and a relative path is resolved against the folder the setup was started in. Any other value, a URL included, SHALL be refused with the reason. The setup SHALL NOT write a checkout variable to any file.

#### Scenario: A bundle file
- **WHEN** the person answers the question for a target with `~/kettle.bundle`, a bundle made with every branch and tag
- **THEN** the target is cloned from that file into the path its checkout variable defaults to

#### Scenario: A URL and other forms are refused
- **WHEN** the person answers with `https://host/repo`, `ssh://host/repo`, `ext::sh -c id` or `--upload-pack=x`
- **THEN** the setup says that it takes a bundle file or a folder, runs no `git` command with the value, and asks again

#### Scenario: An empty answer
- **WHEN** the person presses Enter at the question for a target
- **THEN** that target is skipped, its row is listed for a person, and the setup goes on with the other steps

#### Scenario: Nobody to ask
- **WHEN** a target's checkout is missing, no `--source` names it and the input is not a terminal
- **THEN** the target's row is listed for a person, and the setup goes on with the other steps

### Requirement: A checkout variable the person set is left to the person
When a target's checkout variable is set in the environment the setup was started in, the setup SHALL NOT clone that target. When the path it names does not exist, or the checkout there fails the target's row, the row is listed for a person with the variable named.

#### Scenario: The variable names a path that does not exist
- **WHEN** `KETTLE_REPO` is set to a path that does not exist and `--source kettle=<path>` is given
- **THEN** the setup clones nothing, says that `KETTLE_REPO` decides where kettle is read from, and lists `target.kettle` for a person

### Requirement: A target clone is complete before it is put in place
The setup SHALL clone a target with the git credential helper disabled and with its full history, into a new folder beside the default path. It SHALL move that folder to the default path only when the doctor's `target.<name>` check passes against it, which covers the pinned refs, each starting commit and each task source commit. Otherwise it SHALL remove the new folder and name what is missing and the bundle route. It SHALL NOT clone over an existing checkout.

An existing checkout that lacks only commits (a ref or starting commit a task names, or a task source commit) and that has a source SHALL get that source's tags fetched into it without force, and its branches under `refs/remotes/chronometer/`, with the credential helper off; the step passes only when the `target.<name>` check passes afterwards. Its branch, HEAD, index and files SHALL stay as they were. A tag of the checkout on another commit SHALL NOT be moved, and a declared ref on another commit, a checkout the person's variable names, or a checkout with no source is listed for a person and not written to.

#### Scenario: The clone stores no credential
- **WHEN** the setup clones a target
- **THEN** the `git clone` it runs carries `-c credential.helper=`, puts `--` before the source, and carries neither `--depth` nor `--single-branch`

#### Scenario: A source without the task source commit
- **WHEN** the source is a folder whose repository holds the baseline tag and its commit but not the task source commit
- **THEN** the default path does not exist afterwards, the new folder is gone, the output names the missing commit and `git bundle create` with `--all`, and the setup exits 1

#### Scenario: An existing checkout gets the commits it lacks
- **WHEN** the default path holds a checkout that lacks a task source commit, and a source holds it
- **THEN** the setup fetches the source's refs into it, the commit resolves, its branch, HEAD, index and files are unchanged, and the task is prepared and graded

#### Scenario: An existing checkout with no source is left alone
- **WHEN** the default path holds a checkout that lacks a commit a task needs, and there is no source for it
- **THEN** the setup runs no command that writes to it, and lists the target's row for a person with the targets token and `--source` named

#### Scenario: A moved tag is not moved back
- **WHEN** the checkout's tag points at another commit than the source's tag of the same name
- **THEN** the fetch fails, the tag is unchanged, and the setup stops with the step's error

### Requirement: Tasks in scope are prepared
For each task of the phase that is not prepared, the setup SHALL run, in this order and only where needed: the builder readiness names for a declared snapshot that is not built; the install it names for a missing dependency entry, with `--online` added; the materialize command, when the oracle pass is cached and the files are missing; and the oracle check, when no pass is cached. A snapshot cut from a starting commit is built by that install or by the oracle check.

#### Scenario: A kettle phase
- **WHEN** the setup runs for `plan-mode-smoke` on an account with a complete kettle checkout and an empty cache
- **THEN** it runs the baseline snapshot builder and then the oracle check of T1, in that order, and T1 is prepared afterwards

#### Scenario: A second phase on a snapshot that exists
- **WHEN** the baseline snapshot is built, T1 is prepared, and the setup runs for a phase that also lists T3
- **THEN** it runs the oracle check of T3 and no snapshot builder, and T3's hidden and oracle files are in the cache afterwards

#### Scenario: Dependency installs are online
- **WHEN** a task in scope belongs to a target that declares an install and has no dependency entry
- **THEN** the install command the setup runs carries `--online`

#### Scenario: A task cut from a starting commit
- **WHEN** a task names a starting commit, its target declares an install, and neither its snapshot nor its dependency entry exists
- **THEN** the setup runs the install with `--task` for it before its oracle check, and runs no separate snapshot builder

#### Scenario: An oracle check that failed before
- **WHEN** a task's oracle check failed in an earlier run, so that no pass is cached
- **THEN** the next run runs that oracle check again

### Requirement: Every task in scope is graded before the report
After its steps, the setup SHALL run the oracle grade of every prepared task of the phase, whether it prepared the task in this run or found it prepared. The grade writes only under the grading work root. A grade that fails SHALL be reported with the task and the criteria that failed, and the setup SHALL exit 1. A task that is still not prepared is not graded.

#### Scenario: A grade that fails
- **WHEN** the oracle grade of a task in scope fails
- **THEN** the setup names the task and the failing criteria, and exits 1

#### Scenario: A task left unprepared
- **WHEN** a target was skipped because no source was given for it
- **THEN** no oracle grade runs for its tasks, they are named as not prepared, and the setup exits 1

#### Scenario: The grade is run every time
- **WHEN** a task's oracle grade failed in one run and the setup is run again with nothing else changed
- **THEN** the second run performs no step, runs that oracle grade again, and exits 1 again

### Requirement: A failed step stops the setup
When a step fails, the setup SHALL perform no later step, print the step, its command and the end of its output, and exit 1 without the readiness report. A step that is skipped for want of an answer is not a failure.

#### Scenario: The npm install fails
- **WHEN** the npm step exits non-zero
- **THEN** no later step is started, the output names the npm step and ends with the end of npm's output, and the exit code is 1

#### Scenario: An unpack that fails part-way
- **WHEN** `tar` exits non-zero while unpacking the uv archive
- **THEN** `~/.local/bin/uv` does not exist, and the setup exits 1 naming the step

### Requirement: Setup ends with a readiness report
After the steps and the grades, the setup SHALL read readiness again with the egress checks on, and print every row, then three lists: what it did, what a person must still do with each fix line, and what is left for the run. It SHALL tell the person to open a new login window, or to source the profile file it names, before the next command.

#### Scenario: The next window
- **WHEN** a setup that wrote the profile block finishes
- **THEN** its last lines name the profile file and say to open a new login window or source that file before the next command

#### Scenario: A checkout variable from this window
- **WHEN** `KETTLE_REPO` is set in the window the setup was started from, to a complete checkout
- **THEN** `target.kettle` passes in the report, and the setup says that the variable must be set again in each new window

### Requirement: An unobserved row is not ready
A row that is `unobserved` at the last readiness read, other than a row left for the run, SHALL be listed for a person with the doctor's reason, and the setup SHALL exit 1.

#### Scenario: A check that could not run
- **WHEN** at the last read `account.other-homes` is `unobserved` because the folder beside the home could not be listed
- **THEN** the setup lists that row with the doctor's reason and exits 1

### Requirement: Setup exit codes
`bin/setup.mjs` SHALL exit 0 when, at the last read, no row is `fail` or `unobserved` other than the rows left for the run, every task of the phase is prepared, and every oracle grade passed. It SHALL exit 2 when its command line cannot be used. Any other end is exit 1.

#### Scenario: Ready
- **WHEN** the last readiness read fails only `env.auth`, `phase.probes` and `phase.builtin-skills`, every task is prepared and every grade passed
- **THEN** the setup exits 0 and names those three rows as left for the run

#### Scenario: A row for a person
- **WHEN** the last readiness read fails `account.other-homes`
- **THEN** the setup exits 1 and lists that row with its fix line

### Requirement: The command line is checked before any change
Before it asks or changes anything, `bin/setup.mjs` SHALL refuse a command line it cannot use and exit 2: an unknown flag, a phase that does not resolve, or a `--source` that is not `<target>=<path>` for a declared target with a path that exists. A `--source` for a target whose checkout exists, or that no task in scope uses, is said in one line and ignored.

#### Scenario: An unknown phase
- **WHEN** `node bin/setup.mjs no-such-phase` runs
- **THEN** it exits 2, names `no-such-phase`, and has asked nothing and changed nothing

#### Scenario: A source path that does not exist
- **WHEN** `node bin/setup.mjs --source kettle=/no/such/file` runs
- **THEN** it exits 2, names the path, and has asked nothing and changed nothing

#### Scenario: A source for a checkout that exists
- **WHEN** `--source kettle=<bundle>` is given and the kettle checkout already exists
- **THEN** the setup says in one line that the source is not used, and does not clone

### Requirement: A stopped setup can be run again
A run after a failed step SHALL perform only the steps that are still needed. An archive that failed to unpack and a clone that failed SHALL leave nothing at the final location.

#### Scenario: After a failed npm install
- **WHEN** the npm step failed in one run and the setup is run again
- **THEN** the second run downloads no Node, writes no profile block, and starts at the npm step

### Requirement: Lint packages are installed with eslint
When the doctor's `tool.eslint-packages` row fails, and whenever the setup installs `eslint` itself, the setup SHALL install `eslint-plugin-sonarjs`, `@typescript-eslint/parser` and `typescript` at their grader pins, in the npm step and under the prefix it uses for the other npm tools. It SHALL take each version from the grader pin file and hold none of its own. The row SHALL be classed as fixed by setup. The second case covers an account with no `eslint`, where the row is `unobserved` and not failing. When the row passes and `eslint` needs no install, the plan SHALL hold no step for these packages.

#### Scenario: A runner set up before the packages were pinned
- **WHEN** the setup runs on an account where `eslint` is at its pin and none of the three packages is installed
- **THEN** the plan holds one npm step that names the three packages at their pins and no `eslint`, and after it the `tool.eslint-packages` row passes
- **AND** the plan does not list that row among those left for a person

#### Scenario: Private copies of typescript are replaced
- **WHEN** the parser and the plugin each hold a `typescript` of their own at another version, because an earlier install did not name it
- **THEN** the same npm step leaves one `typescript`, at its pin, which both load, and the `tool.eslint-packages` row passes

#### Scenario: A fresh account
- **WHEN** the setup runs on an account with no npm tool installed
- **THEN** one npm command installs `eslint` and the three packages together, each at its pin, under `~/.npm-global`

#### Scenario: A pin bump is followed without an edit
- **WHEN** the pin of `typescript` in the grader pin file changes and the setup runs
- **THEN** the npm command names the new version, with no edit to the setup

#### Scenario: Packages already at their pins
- **WHEN** the `tool.eslint` and `tool.eslint-packages` rows pass
- **THEN** the plan holds no step that names any of the three packages
