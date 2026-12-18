# Proposal

## Why

Setting up a runner takes about eighteen manual steps today. `docs/operator-guide.md` sections 1 to 3 are copy-paste blocks: map the OS and CPU to a Node archive, check its checksum, write a login profile, download uv, install five pinned npm tools, clone the target, build the tasks. `bin/doctor.mjs` checks every one of them and fixes none. A person who has never run an eval gets one of the blocks wrong and reads a failing doctor row with no idea what it means.

The owner asked for the repository to be usable by anyone, and for the manual installs on the runner account to become a script that asks only for what it cannot know. This change is that script. It covers the free part of setup, the part with no model call.

It is the first of four changes. The others are `task-titles` (a readable title beside each task id), `bundled-target` (a small sample target written for this repository, so that something runs with no target checkout) and `guided-run` (one command that asks for the token and runs a comparison). They share no code with this one except the prompt helper it adds.

It also reverses a recorded decision. Two archived designs chose documentation over an installer (`build-workflow-eval-harness` D24, `replicable-eval-setup` D4). The owner's request of 2026-12-18 overturns that for the tools and the profile. The account itself is still made by hand.

## What Changes

**One command from a fresh account to a ready one, for a person who has the target's source**

- `sh setup.sh` works on an account that has no Node. It installs the pinned Node after checking the archive against the publisher's checksum list, then hands over to `node bin/setup.mjs`.
- `node bin/setup.mjs [phase]` reads the doctor's own rows for the phase (default `plan-mode-smoke`) and the state of each of the phase's tasks. It fixes each failing row it can, prepares each task that is not prepared, and prints the doctor's fix line for each row that needs a person. It ends by reading the rows again and saying what it did, what a person must still do, and what is left for the run.
- It installs only what that phase needs: Claude Code at the phase's pin, the static tools at the grader pins, OpenSpec and uv only when an arm in the phase needs them, a newer Node only when a target in the phase needs one.
- It writes one marked block into the login profile, holding the `PATH`, `DISABLE_UPDATES=1` and the disposable marker. A second run replaces that block and leaves every other line alone.
- When a target's checkout is missing it asks where the source is: a bundle file or a folder that holds a clone. It clones with the credential helper off, runs the doctor's own target check against the clone, and only then moves it into place.
- It prepares the tasks of the phase (snapshots, dependency installs, the hidden and oracle files, the oracle check) and then runs the oracle grade of each, with no model call.
- Readiness is judged in the environment a new login window will have, not in the window the script ran in. The script says so, and tells the person to open a new window before the next command.

**The limit until `bundled-target` lands**

- The script cannot produce a target's source. A person with neither a bundle nor a clone of the target ends the script with that target listed as theirs to provide. It does not clone from a URL; that stays one by-hand line in the guide.

**What it asks**

- A typed word that declares the account disposable, once, before it changes anything. No flag stands in for it.
- A yes to the plan it prints.
- The source of each target that is missing.

**What it never does**

- It never calls `sudo` and never creates the account. It prints the line for anything that needs an administrator.
- It never asks for, reads, prints or stores the token, and no command it starts receives the token.
- It never makes a model call. The probes and the phase stay with the run.
- It never deletes a stored git credential, edits an existing target checkout, or replaces a `~/opt/node` that holds another Node. It names what it found and stops.

**Supporting changes**

- The doctor's `collect` also returns the facts its rows were built from, the check behind its target row is exported, and `collect` can be told to judge the `node` on a given `PATH`. Each readiness finding carries its fixing command as an argument list. `bin/tasks.mjs` exports a read-only answer to "is this task's oracle pass cached". The command lines, rows, output and exit codes of the doctor and the task command do not change.
- `node bin/setup.mjs --dry-run` prints the plan and changes nothing. `sh setup.sh --dry-run` downloads nothing: it prints the plan only when the pinned Node is already installed. A rerun on a ready account performs no step; it runs the oracle grades again, as the driver will.
- The operator guide's installing section presents the script after the account is made, and keeps the by-hand blocks as the same steps done manually. `README.md` stops saying that there is no installer. `CLAUDE.md` names `setup.sh` as the one shell file beside the `.mjs` rule.

## Capabilities

### New Capabilities

- `guided-setup`: taking a fresh disposable account to a ready runner for one phase with a script: the bootstrap, the steps it performs, what it asks, what it refuses, and how it reports what is left.

### Modified Capabilities

- `operator-guide`: the installing section gains two requirements: to present the setup script, with a test that keeps the Node version the guide names equal to the one the script installs, and to state what the script cannot do.

## Impact

- **New files:** `setup.sh`, `bin/setup.mjs`, `lib/setup-plan.mjs`, `lib/setup-steps.mjs`, `lib/setup-targets.mjs`, `lib/prompt.mjs`, `lib/tool-packages.mjs`, and their tests under `test/`.
- **Changed code:** `bin/doctor.mjs` (`collect` returns one more key and takes one more option; the target check is exported; the npm package names move to a shared map, with the fix text unchanged), `lib/target-readiness.mjs` (findings gain `argv`), `bin/tasks.mjs` (one read-only export).
- **Changed documents:** `docs/operator-guide.md`, `README.md`, `CLAUDE.md`, `docs/eli5.md`, `CHANGELOG.md`.
- **Dependencies:** none added. The script uses the Node standard library, and `curl`, `tar`, `git` and a SHA-256 tool from the operating system.
- **Network:** the script downloads from `nodejs.org`, `registry.npmjs.org` and, for uv, `github.com`. These are the hosts the guide already names.
- **Not affected:** the driver, the graders, the task catalog, the phases, the probes and every recorded run.
- **Not covered:** Windows, a container image, account creation, the token, the probes, a clone by URL, and an uninstall command (the guide's section 6 still ends by deleting the account).
