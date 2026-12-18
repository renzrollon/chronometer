# Design

## Context

See `proposal.md` for the reasons. What shapes the approach:

- The manual recipe is `docs/operator-guide.md` sections 1 to 3. It makes no model call. The first paid step is a probe in section 4.
- `bin/doctor.mjs` already decides what a phase needs. `requirementsFor` lists the row ids, `collect` builds the rows with injectable dependencies, tool rows are scoped by the phase's arms and target rows by its tasks. Its spec forbids it to write (`openspec/specs/runner-lifecycle/spec.md` "Readiness report without a model call").
- Not everything a run needs is a row. Kettle declares no install, so it has no `deps.kettle` row, and a snapshot that is not built is a note, not a failing row. The driver refuses a phase whose task has no materialized files (`lib/grade-run.mjs` `loadTask`), no cached oracle pass that it can reproduce, or a failing oracle grade (`bin/run.mjs` `checkOracles`).
- The doctor's `tool.node` row judges the Node that runs the doctor (`process.version`) and the Node a login shell finds. Its login lookups start from the environment the doctor was given.
- `lib/target-readiness.mjs` names the command that fixes each missing snapshot and dependency entry, as text in `fix`. It resolves a task's starting commit and declared snapshot ref. The task source commit and the pinned-ref comparison are checked by the doctor alone (`observeTarget`, `targetRow`).
- Harness commands find a target's checkout and the harness root in their own environment (`KETTLE_REPO`, `GRIDDLE_REPO`, `CHRONOMETER_ROOT`).
- Every tool version is tracked: the phase's `cli`, `pins` in `arms/*/arm.json`, `graders/static-tools.json`, `node` in `targets/*/target.json`. Only the exact Node the guide installs, 22.20.0, is prose.
- The harness starts every child through a login shell, so the profile decides which tools a run finds. The profile may hold no token and no checkout variable.
- Nothing in `bin/` or `lib/` reads standard input today.

## Terms

- **Step:** something the setup does that changes the account: writing the profile block, an install, a clone, a snapshot build, a dependency install, materializing a task's files, an oracle check that is not yet cached.
- **Check:** something that reads or verifies and writes nothing under the home or the harness root: a readiness read, an oracle grade.
- **Prepared task:** its snapshot is built, its dependency entry exists where its target declares an install, its hidden and oracle files are in the cache and match their hashes, and its oracle check has a cached pass.
- **Starting environment:** the environment `bin/setup.mjs` was started in.
- **Login environment:** what a new login shell of this account prints, plus three kinds of variable from the starting environment (D22).

## Goals / Non-Goals

**Goals:**

- One command takes a fresh disposable account to a runner that is ready for one phase, short of the token and the probes.
- "Ready" means what the driver will find in the person's next window, not what the setup's own process sees.
- The setup holds no second copy of what a phase needs. A pin bump or a new doctor row reaches it with no edit, or fails a test.
- A run in the wrong account changes nothing that matters, and a run that stops can be run again.

**Non-Goals:**

- Creating the account, or anything that needs an administrator (D4).
- The token, the probes and the phase. They belong to `guided-run` (D5).
- Cloning from a URL (D26). Shipping target source, titling tasks, a container image, Windows. See D20 for the other three changes.
- An uninstall command. The guide's section 6 ends by deleting the account.
- Running `npm test` (D18).

## Decisions

### 1. Scope and shape

- **D1. An installer, against two archived designs.** `build-workflow-eval-harness` D24 and `replicable-eval-setup` D4 chose a guide and a doctor over an installer. The owner's request of 2026-12-18 reverses that for the tools, the profile and the task build. `README.md` is corrected where it states the old decision.
- **D20. One of four changes.** The request also asks for bundled targets, friendlier task names and a guided run. Each is its own change with its own gate. This one is first because the others build on its prompt helper and on a ready account. Until `bundled-target` lands, a person with no source for a target ends the setup with that target listed as theirs to provide; the proposal and the guide say so. Alternative: one change for all four. Rejected, because it would touch about seven capabilities and could not converge at review.
- **D2. A new command, not a doctor fix mode.** The doctor stays a reader. A checker that installs is harder to trust, and its spec forbids writes. `bin/setup.mjs` calls the doctor's `collect` in its own process.
- **D3. A shell bootstrap.** Node cannot install itself, so the entry is `setup.sh` in POSIX `sh`. It does only what must happen before Node exists, then `exec`s `node bin/setup.mjs "$@"`. The owner confirmed on 2026-12-18 that the `.mjs` rule allows this one file; `CLAUDE.md` gains a line that says so. Supported: macOS and Linux, x64 and arm64. Alternative: leave the Node block as one manual step. Rejected: it is the block newcomers get wrong.
- **D10. Default phase.** With no argument the setup prepares `plan-mode-smoke`, the guide's worked example and the cheapest phase with its caps set.

### 2. What decides the work

- **D7. Rows and task states.** Two things decide what the setup does: the doctor's rows for the phase, and the state of each task of the phase (D23). Each row id has one class:

  | Row | Class | What the setup does |
  |---|---|---|
  | `account.not-root`, `account.forge-credentials` | person | stops before any change (D17) |
  | `account.other-homes`, `env.login-clean`, `tool.git`, `work-root`, `phase.config`, `net.api`, `net.github`, `net.pypi` | person | prints the doctor's fix line |
  | `env.disposable-marker`, `env.updates-off` | setup | the profile block |
  | `tool.node` | setup | the profile block, or a newer Node for a target's floor (D8) |
  | `tool.claude`, `tool.openspec`, `tool.jscpd`, `tool.knip`, `tool.eslint` | setup | one npm install at the pins |
  | `tool.uv` | setup | the release archive |
  | `target.<name>` | setup | asks for a source and clones (D9, D15) |
  | `deps.<name>` | setup | covered by the task steps of D23 |
  | `env.auth`, `phase.probes`, `phase.builtin-skills` | run | names them as the next step |

  A row of class setup whose fixer may do nothing in this run is reported with the person rows for that run: no source given, a checkout variable set by the person, an existing checkout that is incomplete, the bootstrap skipped, a tool with no single pin, no login shell. A test compares the class table with the doctor's `ROW_IDS`, the way `test/operator-guide.test.mjs` already compares the guide's failure table with them.

- **D23. When a task is prepared, and what proves it.** The state of a task is read without writing: readiness's run findings give the snapshot and the dependency entry, `loadTask` with the snapshot check off gives the materialized files, and a new read-only `oracleCached` in `bin/tasks.mjs` gives the cached pass, with the key `oracleCheck` uses. For a task that is not prepared the steps are, in order and only where needed:

  1. the `argv` readiness gives for a declared snapshot that is not built (`targets/<name>/snapshot.mjs <id>`), in the order the target's declaration lists its snapshots;
  2. the `argv` it gives for a missing dependency entry, with `--online` added. `bin/targets.mjs install` builds the task's snapshot first when it is not built (`ensureSnapshot`), so a snapshot cut from a starting commit needs no step of its own;
  3. `bin/tasks.mjs materialize <task>`, only when the pass is cached and the files are missing;
  4. `bin/tasks.mjs oracle <task>`, when no pass is cached. It builds a missing snapshot and materializes as part of its run.

  Where readiness names the oracle check as a snapshot's builder, step 4 is that builder; it runs after the install, because the oracle check needs the dependency entry. Readiness is read again after each command, and a finding that is still there after its command ran is a failure.

  After the steps comes one check for every prepared task of the phase, prepared now or earlier: `bin/grade.mjs oracle <task>`. A task that is still not prepared, because its target was skipped, is named and not graded. The harness keeps no record of an oracle grade, and the driver runs it again before any model call, so the only honest way to call a phase ready is to run it each time. It writes only under the grading work root. Alternative: grade only the tasks prepared in this run. Rejected: a grade that failed once would be skipped on the next run, and the setup would report ready for a phase the driver refuses.

- **D13. One reader of scope.** `collect` returns one more key, `needs`, holding the facts its rows were built from:

  ```
  needs = {
    phase,                                        // id
    profile: { shell, file, sourceFrom },         // 'zsh' | 'bash' | null; home-relative paths or null
    node:  { floor, setBy },
    tools: { claude, openspec, uv, jscpd, knip, eslint },   // each { needed, pin }; pin is null when no single pin exists
    targets: [{ target, manifests, repo, fromVariable, checkout, run }]   // only targets a task in scope uses
  }
  ```

  `profile.sourceFrom` is the first of `~/.bash_profile` and `~/.bash_login` that exists when bash is the login shell, else `null`. `loginProfileOf` and the header line it feeds stay as they are. `fromVariable` says whether the checkout path came from the target's variable.

  The doctor also exports the check behind its `target.<name>` row as one function that takes a target, the manifests in scope and an environment and returns that row. `collect` takes one more option that makes the doctor-side part of `tool.node` the `node` first on the given `PATH`, looked up as the other tools are, in place of the running process. The doctor command leaves it off.

  Each readiness finding gains `argv`: the harness command that fixes it as an argument list, or `null` when a person must act. `fix` is built from `argv` where one exists, so the text and the list cannot differ. The setup never parses `fix`. Its readers today (`bin/doctor.mjs`, `bin/run.mjs`, `bin/targets.mjs`) read `message` and `fix` only and are not changed. Alternative: have the setup read the phase, the arms and the targets itself. Rejected: two scope readers drift.

  The npm package name of each tool moves to one map, `NPM_PACKAGES` in `lib/tool-packages.mjs`. Its readers: the doctor's three fix lines (`claudeRow`, `armToolRow`, `staticToolRow`, text unchanged), the guide test's expected map, and the setup. `arms/interlock/setup.sh` and `arms/openspec/setup.sh` keep the name as text in an error message: they are shell, and arm recipes are frozen once a phase has rows.

- **D8. Versions.** The setup takes every version from `needs`. The one version it owns is the bootstrap's Node, 22.20.0: the version the guide installs and the floor the interlock and openspec arms set (`arms/interlock/setup.sh` `NODE_FLOOR`). When `needs.node.floor` is above it, the setup installs exactly that floor (26.0.0 for griddle) under `~/opt/node<major>`, first on `PATH`, as the guide's three-way section does. A floor above the bootstrap's version that is not a full `x.y.z`, and a failing tool row whose `pin` is `null`, are reported for a person: no version is guessed.
- **D12. Where the Node version lives.** One line in `setup.sh`, `NODE_VERSION="22.20.0"`, read by the tests with a pattern, as `NODE_FLOOR` is in the arm setups. Alternative: a `.node-version` file. Rejected: version managers act on that file in a developer's checkout. A test keeps the line equal to the Node download lines of the guide's section 2 and at or above the harness floor and every arm's `NODE_FLOOR`.

### 3. The flow

```
sh setup.sh [args]
  --help: usage, exit 0
  refuse root, refuse other systems, name missing curl / tar / git / sha tool
  ~/opt/node exists at another version: name it, exit 1
  --dry-run: download nothing; go on only when ~/opt/node holds NODE_VERSION,
             else print the download it would make and exit 1
  ~/opt/node absent: download, check SHA-256, unpack into a new folder beside it, rename
  exec ~/opt/node/bin/node bin/setup.mjs [args]

node bin/setup.mjs [phase] [--dry-run] [--yes] [--source <target>=<path>]...
  1 parse arguments                            exit 2 on a bad command line
  2 read the login environment; read readiness in it (no egress checks); read task states
  3 plan                                       --dry-run: print, exit 0
  4 account.not-root or account.forge-credentials fails: print, exit 1
  5 declaration: type "disposable"             unless the marker is 1 in the starting or the login environment
  6 print the plan, ask for a yes              unless --yes, or the plan holds no step
  7 steps: profile block, then read the login environment again; newer Node; npm tools; uv;
    target clones; then per task: declared snapshot, dependency install, materialize, oracle check
  8 checks: the oracle grade of every prepared task of the phase
  9 read readiness again in the login environment, egress checks on
 10 print rows and the three lists             exit 0 or 1
```

- **D22. One environment for reads and commands.** The setup cannot change the shell that started it, and the driver will run in the person's next window. So both readiness reads, the task states and every command use the login environment: the output of `env` from the harness's login shell, started with only `HOME`, `USER`, `TERM` and `PATH=/usr/bin:/bin:/usr/sbin:/sbin`, plus `CHRONOMETER_ROOT` and each declared target's checkout variable from the starting environment. Nothing the bootstrap or the setup put on its own `PATH` is in the base, so a profile the shell does not read shows as failing tool rows. The profile block is the first step, and the login environment is read again after it; from then on no command needs a hand-built `PATH`. The Node that readiness judges is the `node` on that `PATH` (D13), which is what makes a target floor above the bootstrap's Node passable. A second run from the starting window reads the same environment as the first run's last read, so it asks nothing again and reinstalls nothing. Alternative: read in the setup's own environment. Rejected: it reports ready on an account whose next window is not, and judges Node 22 where the runs will use Node 26.
- **D14. What a command receives.** Every command gets the login environment passed through `gradingEnv`, which holds no authentication variable. Harness commands (`targets/<name>/snapshot.mjs`, `bin/tasks.mjs`, `bin/targets.mjs`, `bin/grade.mjs`) also get `CHRONOMETER_ROOT` and the declared checkout variables from the starting environment, because they read the checkout and the root from their own environment. `npm`, `git clone` and `tar` do not. Harness commands are started as the `node` on the login `PATH`, not the Node running the setup, because a target's dependency key and tests use the Node a run would find.
- **D17. Two rows stop the setup.** A root user and a stored git-host credential are the signs of a wrong or unsafe account. The setup changes nothing and prints the fix. The other person rows do not stop it: their fixes lie outside this account or outside the script. A dry run prints the plan with the stopping row first and exits 0, because it changes nothing either way.
- **D11. Credentials are named, never deleted.** Deleting a key or a login is destructive and may not be what the person wants. The doctor's row already names each file.
- **D6. The declaration.** `CHRONOMETER_DISPOSABLE_RUNNER=1` is the person's statement that the account can be thrown away. The setup writes it to the profile only after the person types `disposable`, or when the variable is already `1` in the starting or the login environment, which is the same statement made earlier. `--yes` does not cover it, and without a terminal the setup stops.
- **D19. One write comes before the declaration.** The bootstrap creates `~/opt/node` before `bin/setup.mjs` can ask anything, and only when that folder does not exist (D24). A folder that did not exist is on no `PATH` that works today. Alternative: ask in shell. Rejected: two implementations of the one question that matters.
- **D24. The bootstrap and what is already there.** With `--dry-run` it downloads nothing: it starts `bin/setup.mjs` only when `~/opt/node` holds the pinned version, and otherwise prints the download it would make, names `node bin/setup.mjs --dry-run` for a person who has a Node of their own, and exits 1. It does not fall back to a `node` on `PATH`, whose version it would have to judge in shell. When `~/opt/node` holds another version it changes nothing and says how to move the folder away, because a by-hand runner's profile may point at it. A later bump of `NODE_VERSION` therefore costs an existing runner one `mv`. The refusal comes before the dry-run branch, so a dry run never prints a download that a real run would refuse. `bin/setup.mjs` follows the same rule for a `~/opt/node<major>` that exists and does not meet a target's floor: it changes nothing there and lists the node row for a person. A pinned tool is different: the npm install and the uv install replace a copy of that tool at another version, because that is the row's fix. Alternative: replace the folder. Rejected: it is a destructive write before the declaration.
- **D4. No sudo.** The bootstrap names a missing system command and prints the package line for this system. Account creation stays in the guide as the one block an administrator runs.
- **D5. No token in setup.** Decided by the owner on 2026-12-18: the token is asked for only by the run command. Setup makes no model call, so it has no use for the token, and a child process cannot hand a variable back to the shell that started it.
- **D18. No `npm test`.** The guide's build chain ends with the harness's own tests. Neither a readiness row nor a task state needs them.
- **D25. `unobserved` at the end is not ready.** At the last read a row that is `unobserved`, other than a run row, is listed for a person with the doctor's reason and the setup exits 1. With no login shell at all, the login environment cannot be read: the setup writes no block and lists the rows the block would fix for a person. At the first read an `unobserved` row of class setup (a dependency row while its target has neither a snapshot nor a checkout) becomes steps listed under the clone they wait for. The same holds for what waits for a Node: on a fresh account the login `PATH` holds no `node`, so readiness returns `node-unreadable` and cannot key a dependency entry. Those findings, and `node-below-floor`, are covered by the `tool.node` row's fix. The plan lists the task steps they hide under that step, and lists none of them for a person. Their `argv` stays `null`, because no harness command fixes them.
- **Failure.** A step that fails stops the setup: no later step runs, the step, its command and the end of its output are printed, and the exit code is 1 with no readiness report. A step skipped for want of an answer is not a failure. End of input at a prompt is no answer. A failed oracle grade is reported after all grades have run, then the report is printed and the exit code is 1.

### 4. The steps

- **Downloads.** One helper saves an archive to a file, finds the line for it in the publisher's checksum file (`SHASUMS256.txt` for Node, `<archive>.sha256` for uv), compares, and only then unpacks with `tar` into a new folder beside the destination, which is renamed into place last. The line matcher is a pure function. The bootstrap does the same in shell for its one archive, into a `~/opt/node` that does not exist.
- **D16. npm tools.** `npm install --global --prefix ~/.npm-global <package>@<pin> ...`, one command for every npm tool whose row fails and whose `pin` is set, with the `npm` on the login `PATH`. No `npm config set`, so `~/.npmrc` is not written. The result is the layout the guide's block produces.
- **The profile block.** A pure function turns the profile's text into the new text: it replaces the lines between the two marker comments, or appends the block. A profile with one marker line and not the other is refused, and the step fails naming the file. The block is

  ```
  # >>> chronometer setup >>>
  export PATH="<newer Node folders, each followed by a colon>$HOME/.npm-global/bin:$HOME/opt/node/bin:$HOME/.local/bin:$PATH"
  export DISABLE_UPDATES=1
  export CHRONOMETER_DISPOSABLE_RUNNER=1
  # <<< chronometer setup <<<
  ```

  It is written when the marker row, the updates row or a tool row fails and the profile does not already hold exactly this text. The newer Node folders are those the plan installs plus those already under `~/opt/node<major>`, highest first. The file is `needs.profile.file`; when `needs.profile.sourceFrom` is set and that file does not source `~/.profile`, one line is added to it. Each file is written to a new file beside it and renamed over the old one, so a write that is cut off loses no line of the person's own; the mode is kept, and a link stays a link.
- **D9. A target's source.** The harness cannot fetch a target, and nothing is bundled by this change. When a target's checkout is missing and its variable is not set in the starting environment, the setup takes a source from `--source` or asks. When the variable is set, the person chose where the target lives: the setup clones nothing and lists the row for them.
- **D26. Sources are paths.** A source is a path that exists: a bundle file or a folder that holds a clone. A leading `~/` is expanded and a relative path is resolved against the starting folder. A URL is refused. An `https://` URL can carry a token that git would store in the clone's configuration, where code running as the same user can read it; the guide keeps any URL of griddle's host off the runner; and a clone by URL remains one by-hand line in the guide's section 1. At the prompt a refused value is explained and asked again, and an empty answer skips the target.
- **D15. The clone.** `git -c credential.helper= clone -- <source> <new folder>`, where the new folder sits beside the default path. The setup then runs the doctor's exported target check with the target's variable pointing at the new folder. That check covers what readiness alone does not: the pinned refs, and the task source commit of every task in scope. When the row passes, the folder is renamed to the default path. Otherwise it is removed, the step fails, and the message names what is missing and the bundle route (`git bundle create <file> --all` on the machine that has the repository). An existing checkout is never written to.

### 5. Modules and tests

| File | Holds |
|---|---|
| `setup.sh` | the bootstrap |
| `bin/setup.mjs` | arguments, the flow above, printing, exit code; exports `main(argv, { env, log, warn, input, output, spawn, fetch })` |
| `lib/setup-plan.mjs` | pure: the class table, `planSetup`, the profile block, the checksum line matcher, the platform mapping, source parsing |
| `lib/setup-steps.mjs` | the login environment reader, downloads, the npm install, the profile write; `spawn`, `fetch` and the home folder are parameters |
| `lib/setup-targets.mjs` | task states, the clone, the task steps, the oracle grades; `spawn` is a parameter |
| `lib/prompt.mjs` | `ask`, `confirm`, `acknowledge` over injectable streams; refuses to ask without a terminal |
| `lib/tool-packages.mjs` | `NPM_PACKAGES` |

`planSetup` takes the package map as an argument, so the pure module imports nothing that this change creates. No module under `lib/` imports from `bin/` in this repository, and these do not start: `bin/setup.mjs` passes the doctor's target check and `oracleCached` to the two step modules as parameters, the way it passes `spawn`.

- **D21. Compound note N1 is not repaired here.** The note says the living `runner-lifecycle` scenario "A target no task in scope uses is not applicable" no longer matches the shipped phases, and asks for a delta and a test over `phases/three-way.json`. That is a spec repair with no tie to setup. This change adds doctor cases over fixture phases and does not lean on that scenario, so the repair stays its own change.

No test uses the network, installs a package or needs a target checkout. The steps are tested with recorded `spawn` calls and a `fetch` that serves fixture bytes, under a temporary home. The command is tested end to end over a fixture harness root with the stub tools in `test/fixtures/bin`, including a fixture target whose Node floor is above the Node that runs the test. The bootstrap is tested by running `sh setup.sh` with stub `curl`, `uname`, `id` and a small archive the test builds.

## Risks / Trade-offs

- **A run in a personal account** → the declaration, the two stopping rows, and `--dry-run`. The bootstrap creates `~/opt/node` only where no such folder exists, and never replaces one.
- **A checksum from the same host as the archive** proves the download is the published file, not that the publisher is honest → the same trust the guide's blocks place today; npm adds its own integrity check.
- **npm lifecycle scripts run for the five tools**, as in the guide → versions are pinned, and the account is disposable by declaration.
- **Shell differences** (`dash`, `bash`, `zsh` as `sh`) → POSIX constructs only, and a test that runs the file under `/bin/sh`.
- **The class table can lag a new doctor row** → the coverage test fails by row id.
- **The oracle grade runs on every setup**, which takes minutes for a large target → it is the same grade the driver runs before any model call, and a dry run skips it.
- **A bump of `NODE_VERSION` stops the bootstrap on an existing runner** until the old folder is moved → one line, named in the message.
- **`needs`, the exported target check and `oracleCached` widen two modules' surfaces** → the doctor's and the task command's command lines, rows, output and exit codes are untouched, and their existing tests must pass unchanged.
- **The script cannot be rehearsed end to end in a sandboxed session** (downloads, home writes, target snapshots) → the owner rehearses it once on a fresh account before pointing anyone at it.

## Migration Plan

Nothing migrates. A runner built by hand keeps working: when its rows pass and its tasks are prepared the setup performs no step. A by-hand runner whose `~/opt/node` holds another Node version is not touched; the bootstrap stops and says so. Rolling back is deleting the new files and reverting the three edited modules and the documents; no recorded run, cache or phase depends on them.

## Open Questions

None. D5 was answered by the owner on 2026-12-18.
