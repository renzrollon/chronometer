# Operator guide

This guide takes you from an empty macOS account or Linux user to a finished plan-mode comparison and back to an empty machine. Follow sections 1 to 6 in order. There is one choice, in section 2: the setup script, or the same steps done by hand. Both end with the same runner, and nothing else asks you to choose.

The worked example is `phases/plan-mode-smoke.json` (one run), then `phases/plan-mode-vs-vibe.json` (30 runs). Both have their caps set. So does `phases/openspec-smoke.json`, whose steps are in `docs/workflow-test-plan.md` §5.8; `phases/three-way-smoke.json` (6 runs) has its caps set too, and so do `phases/three-way.json` (set from the smoke runs: see "The three-way comparison"), `phases/packs-smoke.json` and `phases/packs.json`. The driver refuses `phase-0`, `phase-1` and `phase-2` until you set theirs, which ship empty. Two more phases, `phases/open-tasks-pilot.json` and `phases/open-tasks.json`, run the four open tasks once the owner has added them: see "The open tasks" at the end. `README.md` is the reference for the driver, the outcomes, the caps and pre-registration. `docs/workflow-test-plan.md` holds the plan-mode checks and the per-arm reference.

Blocks marked `operator$` run on your own machine. Blocks marked `runner$` run as the runner account. Every home path is written `~`, `$HOME` or `<placeholder>`.

## What you need

- **A subscription token.** Run `claude setup-token` on your own machine (it opens a browser). It prints a token starting `sk-ant-oat01-` that lasts a year. Keep it in your password manager. A headless Linux runner usually has no browser, which is why the token is made on your machine and pasted on the runner, one session at a time.
- **A disposable runner.** The arms run with `--permission-mode bypassPermissions`: they run package scripts and shell commands they wrote, with no prompt. Use either of:
  - a dedicated, standard (non-administrator) macOS account that holds nothing else;
  - a fresh Linux machine or VM with a dedicated non-root user.

  Never run a phase in your own account. A standard account cannot read your home folder (it is `drwx------`) or use `sudo`. You need no Docker image.
- **Network.** Direct egress from the runner (proxy variables are dropped from the child environment). Hosts: `api.anthropic.com` for every arm; `github.com` for the interlock, mattpocock, pstack, superpowers and spec-kit clones; `pypi.org` and `files.pythonhosted.org` for spec-kit; `nodejs.org`, `registry.npmjs.org` and `astral.sh` while you install. uv may also fetch a managed Python from a GitHub release host such as `objects.githubusercontent.com`; a run that fails there ends `harness_failure` with a `setup: …` reason.
- **Read access** to the chronometer and kettle repositories on GitHub.

### Cost and time

Every cost and `$` figure in this guide and in the report is a list-price estimate computed from token counts (`lib/prices.mjs`): what the run would cost on the API. Because the token is a subscription token, every run, probe and judge call counts against your plan's usage limits, not an API bill. The phase files' dollar caps apply to the estimate, so they work as usage caps.

| Part | Estimated cost (list price) | Time |
|---|---|---|
| Sections 1 to 3 (code, tools, readiness, tasks) | no model calls | about 30 minutes |
| Probes (section 4) | under $3 | a few minutes |
| `plan-mode-smoke` | one run, under $1 expected, stops at $30 | a few minutes |
| `plan-mode-vs-vibe` | 30 runs, $16.27 when run on 2026-12-14, stops at $310 | about 1 hour, plus any wait for a limit to reset |
| `three-way-smoke` | 6 runs, three arms (interlock sits out) on T1 and `griddle-1`, stops at $240 | not measured yet |
| `three-way` | 16 runs; the ceiling is yours to set from the smoke runs | not measured yet |
| `open-tasks-pilot` | 4 runs, `vibe` alone on the four open tasks: about $11, scaled from the three-way runs, not measured | not measured yet |
| `open-tasks` | 20 runs, four arms on the four open tasks and `griddle-5`: about $120, scaled from the three-way runs, not measured | not measured yet |
| Judge | roughly $10 to $40 for 30 runs, not measured yet | 15 to 60 minutes, not measured yet |

The phase figures come from `docs/plan-mode-vs-vibe-results.md`. They hold for these small tasks and these two arms only: size any other phase from a smoke run.

A 5-hour window and a weekly limit apply, and 30 Opus runs can reach either. See "Run a phase" for what happens at a limit.

## 1. Get the code

**The owner's one-time step.** Nobody can clone a ref that was never published. In each of the chronometer and kettle repositories, publish every branch and every tag:

```sh
owner$ git push --all && git push --tags
```

A push of `main` alone leaves out kettle's `demo-recording` branch, which is the only branch that reaches `4a65c70`, and the `demo-baseline` tag. Until the repositories are published, `<chronometer-url>` and `<kettle-url>` below are placeholders.

**The operator's step.** Clone both repositories into one fixed layout, with the git credential helper disabled so that a credential typed during the clone is not stored:

```sh
runner$ mkdir -p ~/IdeaProjects
runner$ git -c credential.helper= clone <chronometer-url> ~/IdeaProjects/chronometer
runner$ git -c credential.helper= clone <kettle-url> ~/IdeaProjects/kettle
```

Take the whole history: no shallow or single-branch clone, and never copy a working tree. Cloning to `~/IdeaProjects/kettle` is what the harness expects (`KETTLE_REPO` defaults to it), so no variable is needed.

If you will use the setup script of section 2, only chronometer has to be cloned here. The script clones a target, such as kettle or griddle, from a bundle file or from a folder that holds a clone. It never clones from a URL, so a clone by URL is always the by-hand line above.

If you used the GitHub CLI to get read access, log out of it. The runner must not keep any credential for a git host, because an arm running under bypass could use it to fetch kettle's answer commit from GitHub, where the leakage audit would not see it. The doctor checks this (`account.forge-credentials`).

```sh
runner$ gh auth logout
```

Check that the clone holds the refs the tasks are cut from:

```sh
runner$ for r in 'demo-baseline^{commit}' '4a65c70^{commit}'; do git -C ~/IdeaProjects/kettle rev-parse --short "$r"; done
```

Expected: `18a56de`, then `4a65c70`. `demo-baseline` is the baseline tag (`18a56de`) and `4a65c70` is the task source commit. Any other output means a ref was not pushed: ask the owner to rerun the push above.

**Griddle, for the three-way phases.** Griddle is private, so the runner never gets a URL or a credential for its host. The owner makes a git bundle with every branch and tag, on the owner's own machine, and carries the file to the runner:

```sh
owner$ git -C ~/IdeaProjects/griddle bundle create ~/griddle.bundle --all
owner$ git -C ~/IdeaProjects/griddle bundle verify ~/griddle.bundle
```

Copy `griddle.bundle` to the runner (AirDrop, a USB stick or `scp`) and clone from the file, into the path `GRIDDLE_REPO` defaults to:

```sh
runner$ git -c credential.helper= clone ~/griddle.bundle ~/IdeaProjects/griddle
runner$ rm ~/griddle.bundle
```

Take the whole history here too. The doctor's `target.griddle` row confirms the checkout without a model call: it checks every commit a griddle task starts from, and names the one that is missing.

Run phases from a committed chronometer state. The doctor prints the harness `HEAD` and the number of uncommitted paths, because ledger rows do not record the harness commit.

## 2. Install the tools

Install everything into the runner's own home folder. Create the account first, then log in as it. After that, either run the setup script or follow the blocks after it by hand.

### Pins

| Tool | Pin | Why |
|---|---|---|
| Claude Code | 2.1.337 | every arm run, probe and judge call. The driver refuses a phase whose `cli` differs, and every run asserts it again from `system/init`. |
| Node.js | 22.20.0 installed; the harness floor is `>=22.13` | the harness itself. eslint 10.12.0 needs 22.13. |
| Node.js for griddle | 26.0.0 (Node 26) | the floor `targets/griddle/target.json` declares: griddle's tests, its dependency install and its self-test run on it. Install it as in "The three-way comparison"; the doctor's `target.griddle` and `deps.griddle` rows ask for it. |
| Node.js for kettle | 20.0.0 | the floor `targets/kettle/target.json` declares; the Node 22.20.0 of this guide meets it |
| git | any recent release | snapshots, work repositories, bundles, rebuilds |
| uv | 0.12.24 | spec-kit setup fails on any other version |
| OpenSpec CLI | 2.3.0 | the interlock and openspec setups (`arms/interlock/setup.sh`, `arms/openspec/setup.sh`) fail on any other version (`@fission-ai/openspec`). OpenSpec 2.3.0 needs Node 22.20.0 or newer, the version this guide installs, and both setups refuse an older Node, even one at the harness floor. |
| jscpd | 5.4.0 | the duplication delta |
| knip | 6.40.0 | the unused-exports delta |
| eslint | 10.12.0 | the complexity delta |

A static tool that is missing or at another version records `unobserved` with both versions; it never produces a number from the wrong version. The harness has no dependencies and there is no `npm install` step for it.

### Create the account

On macOS (a standard account, not an administrator). Run as an administrator on your own machine:

```sh
operator$ read -s 'PW?Password for the new chronorunner account: ' && echo \
       && sudo sysadminctl -addUser chronorunner -fullName "Chronometer runner" -password "$PW" \
       && sudo createhomedir -c -u chronorunner > /dev/null; unset PW
operator$ su - chronorunner
```

If zsh shows a configuration menu on the first login, press `q`.

On Linux (a fresh machine or VM; run the package line as root or with `sudo`). The login shell is `/bin/bash`, because Debian's default `/bin/sh` login reads only `~/.profile`:

```sh
operator$ sudo apt-get update && sudo apt-get install -y git curl ca-certificates tar procps
operator$ sudo useradd -m -s /bin/bash chronorunner && sudo passwd chronorunner
operator$ sudo -iu chronorunner
```

On a dnf-based distribution use `sudo dnf install -y git curl ca-certificates tar procps-ng` for the package line. `procps` provides `ps`, which `bin/clean.mjs` uses to refuse deletion while a run is live.

Make the new home private, so that other accounts on the machine cannot read it and it cannot read theirs:

```sh
runner$ chmod 700 ~
```

On your own account do the same (`chmod 700 ~`), so that the runner cannot read your files. The doctor checks that no other home beside the runner's can be listed (`account.other-homes`).

### Run the setup script

`setup.sh` does the rest of this section and the building in section 3, for one phase. Run it as the runner, from the chronometer folder you cloned in section 1:

```sh
runner$ cd ~/IdeaProjects/chronometer
runner$ sh setup.sh
```

With no argument it prepares the account for `plan-mode-smoke`. Name another phase to prepare that one instead:

```sh
runner$ sh setup.sh <phase>
```

It installs Node 22.20.0 when `~/opt/node` does not exist, then works out what the phase still needs from the doctor's rows and the state of each task: the login profile, the tools at their pins, the targets' checkouts, the snapshots, the dependency installs and the oracle checks. A step that is already done is not done again, so a run that stopped can be started again.

**It asks three things:**

1. that you type `disposable`, your statement that this account can be thrown away. No flag answers this;
2. the source of each target whose checkout is missing: a bundle file or a folder that holds a clone. Press Enter to skip the target, or answer ahead with `--source <target>=<path>`, such as `--source kettle=~/kettle.bundle`;
3. a yes to its plan, which it prints first. `--yes` gives it.

`--dry-run` prints the plan, asks nothing and changes nothing. Before the pinned Node is installed it can only name the download it would make.

**What it does not do:**

- It does not create the account, and it never calls `sudo`. The blocks above are the one part an administrator runs.
- It does not ask for the token, read it or store it. You read the token in afterwards, per session, as at the end of this section.
- It runs nothing that costs: no probe, no phase and no model call.
- It does not clone from a URL. A clone by URL stays the by-hand step of section 1. If you have no source for a target, the script ends with that target listed as yours to provide, and its tasks are not prepared.
- It does not replace a Node folder. When `~/opt/node` holds another version it stops and prints the line that moves the folder away.

**How it ends.** It grades the oracle of every prepared task, prints the doctor's rows, and closes with three lists:

- *What the setup did*: each step it carried out, and the tasks it graded.
- *For you to do*: what only a person can fix, each with its fix line. The account is ready when this list says `nothing`, and then the exit code is 0.
- *Left for the run*: the token and the probes, which are section 4.

Its work takes effect in a new login window: open one before the next command, or source the profile file that the last line names. Then read the token in as in "The token, per session" and go on with section 3.

### Install Node, the tools and the profile

This is the by-hand route: the same steps as the setup script, done manually. Skip to "The token, per session" if you ran the script.

Both platforms share the rest. Node and uv are downloaded as archives chosen by `uname -s` and `uname -m`: `Darwin` becomes `darwin` (uv: `apple-darwin`), `Linux` becomes `linux` (uv: `unknown-linux-gnu`), and `x86_64` becomes `x64` (uv: `x86_64`) while `arm64` and `aarch64` become `arm64` (uv: `aarch64`). Each archive is saved to a file and checked against the SHA-256 sums its publisher ships before anything is unpacked. Nothing is piped from the network into a shell or into `tar`.

```sh
runner$ case "$(uname -s)" in Darwin) OS=darwin; UVOS=apple-darwin ;; Linux) OS=linux; UVOS=unknown-linux-gnu ;; *) echo "unsupported OS" >&2 ;; esac
runner$ case "$(uname -m)" in x86_64) CPU=x64; UVCPU=x86_64 ;; arm64|aarch64) CPU=arm64; UVCPU=aarch64 ;; *) echo "unsupported CPU" >&2 ;; esac
runner$ sum256() { if command -v sha256sum > /dev/null; then sha256sum "$@"; else shasum -a 256 "$@"; fi; }
runner$ mkdir -p ~/opt/node ~/opt/downloads ~/.local/bin && cd ~/opt/downloads
runner$ curl -fsSLO "https://nodejs.org/dist/v22.20.0/node-v22.20.0-$OS-$CPU.tar.gz" && curl -fsSLO https://nodejs.org/dist/v22.20.0/SHASUMS256.txt \
        && grep " node-v22.20.0-$OS-$CPU.tar.gz\$" SHASUMS256.txt | sum256 -c - \
        && tar -xzf "node-v22.20.0-$OS-$CPU.tar.gz" -C ~/opt/node --strip-components=1
```

Expected: `node-v22.20.0-….tar.gz: OK`. Any other output means the download is not the published file: delete `~/opt/downloads` and start this block again.

#### The login profile

The harness starts every child through a login shell: `/bin/zsh -l` when `/bin/zsh` exists, otherwise `/bin/bash -l`. That shell re-reads the profile, and the profile decides which `node`, `git`, `uv`, `openspec` and `claude` an arm finds. So the profile must put the pinned tools first. Write the file that shell reads:

- With `/bin/zsh` present (always on macOS, and on Linux only when zsh is installed), write `~/.zprofile`:

  ```sh
  runner$ cat > ~/.zprofile <<'EOF'
  export PATH="$HOME/.npm-global/bin:$HOME/opt/node/bin:$HOME/.local/bin:$PATH"
  export DISABLE_UPDATES=1
  export CHRONOMETER_DISPOSABLE_RUNNER=1
  EOF
  runner$ . ~/.zprofile
  ```

- Otherwise write `~/.profile`. Skeletons that ship a `~/.bash_profile` would hide `~/.profile` from `bash -l`, so source it from there:

  ```sh
  runner$ cat > ~/.profile <<'EOF'
  export PATH="$HOME/.npm-global/bin:$HOME/opt/node/bin:$HOME/.local/bin:$PATH"
  export DISABLE_UPDATES=1
  export CHRONOMETER_DISPOSABLE_RUNNER=1
  EOF
  runner$ if [ -f ~/.bash_profile ]; then echo '. ~/.profile' >> ~/.bash_profile; fi
  runner$ . ~/.profile
  ```

The profile holds only the `PATH`, `DISABLE_UPDATES=1` and the disposable marker. It must never hold the token, a git-host token (`GH_TOKEN`, `GITHUB_TOKEN`, `GH_ENTERPRISE_TOKEN`, `GITHUB_ENTERPRISE_TOKEN`), any `ANTHROPIC_*` or `CLAUDE_*` variable, or a target's checkout variable (`KETTLE_REPO`, `GRIDDLE_REPO`). The login shell would hand them to the arm: a git-host token would let it fetch kettle's answer commit, and `KETTLE_REPO` would point it at the oracle commit. The doctor's `env.login-clean` row fails if any of them appears.

On macOS the account's own `claude` comes ahead of Homebrew's older copy only because of this profile, since `/opt/homebrew/bin` is in `/etc/paths.d`.

#### The tools

uv comes from its GitHub release as a platform archive with a `.sha256` file beside it. It is unpacked into `~/.local/bin`, and nothing edits the login profile. Run it in the same window as the Node block, so `UVOS`, `UVCPU` and `sum256` are still set:

```sh
runner$ cd ~/opt/downloads && U="uv-$UVCPU-$UVOS.tar.gz" \
        && curl -fsSLO "https://github.com/astral-sh/uv/releases/download/0.12.24/$U" && curl -fsSLO "https://github.com/astral-sh/uv/releases/download/0.12.24/$U.sha256" \
        && sum256 -c "$U.sha256" \
        && tar -xzf "$U" -C ~/.local/bin --strip-components=1 && cd ~ && rm -rf ~/opt/downloads
runner$ npm config set prefix ~/.npm-global
runner$ npm install -g @anthropic-ai/claude-code@2.1.337 @fission-ai/openspec@2.3.0 jscpd@5.4.0 knip@6.40.0 eslint@10.12.0
```

npm checks each package against the `integrity` hash the registry publishes for that version.

#### The token, per session

Read the token you made in "What you need" into the window. Do this in every runner window. It is never echoed, never written to a file and never kept in the shell history: an `export` line holding the token would be saved to `~/.zsh_history` or `~/.bash_history`, where arm code running as the runner could read it later.

On macOS (zsh):

```sh
runner$ read -rs 'CLAUDE_CODE_OAUTH_TOKEN?Token: ' && export CLAUDE_CODE_OAUTH_TOKEN; echo
```

On Linux (bash):

```sh
runner$ read -rsp 'Token: ' CLAUDE_CODE_OAUTH_TOKEN && export CLAUDE_CODE_OAUTH_TOKEN; echo
```

Paste the token at the `Token:` prompt and press Enter. Closing the window loses it. Reopen the runner window (`su - chronorunner` on macOS, `sudo -iu chronorunner` on Linux), `cd ~/IdeaProjects/chronometer`, and export it again.

If kettle is somewhere other than `~/IdeaProjects/kettle`, run `export KETTLE_REPO=<path>` in the window, per session only.

You do not set `OPENSPEC_TELEMETRY`: the harness passes `OPENSPEC_TELEMETRY=0` to every child it starts, so OpenSpec sends no telemetry from any run, setup or install.

## 3. Check the runner

The setup script ends with the doctor's rows and has already built and graded the tasks of its phase. After it, run the doctor once more in the new window with the token exported. The build chain at the end of this section is for the by-hand route, and for tasks outside that phase.

The doctor makes no model call and spends nothing. Run it from the chronometer folder, with the token exported:

```sh
runner$ cd ~/IdeaProjects/chronometer
runner$ node bin/doctor.mjs phases/plan-mode-smoke.json
runner$ node bin/doctor.mjs --network phases/plan-mode-smoke.json
```

The second command adds one HEAD request per host that an arm in the phase needs, to prove egress. For the plan-mode phases only `net.api` makes a request; `net.github` and `net.pypi` are `n/a`, because neither arm clones or uses uv. Without `--network` those rows are `unobserved`. Run the doctor before anything that costs money, and rerun it after any change to the account.

**Reading it.** Above the rows it prints the harness `HEAD`, the count of uncommitted paths, each target's checkout path, the login shell and the profile file it reads, and the phase scope. Then one row per requirement, in the form:

```
[status] row.id — the requirement in words
    what was observed
    fix: what to do   (on a fail only)
```

The status is `pass`, `fail`, `unobserved` (the doctor could not tell, with the reason) or `n/a` (no arm in scope needs it). The last line counts each. The exit code is 0 when no row is `fail` and 1 otherwise; `unobserved` does not fail, but it is counted. It exits 2, before any row, when its command line is unusable (an unknown flag, a phase that does not resolve). Fix every `fail` row from its `fix` line, or look it up in "When a step fails", then rerun until no row fails except `phase.builtin-skills`. That row stays `fail` on a fresh runner until the `builtin-skills` probe in section 4 records `probes/builtin-skills.json`, and the probe is the first step that costs anything. (For `phase-0`, or a phase whose arm declares probes, `phase.probes` also stays `fail` until the probes have run.) The token's value is never printed, only the variable's name.

Then build and prove the tasks. No model calls are made in this step.

```sh
runner$ node targets/kettle/snapshot.mjs baseline && node targets/kettle/snapshot.mjs wiring \
        && node bin/tasks.mjs validate && node bin/tasks.mjs materialize all \
        && node bin/tasks.mjs oracle all && node bin/grade.mjs oracle all \
        && npm test 2>&1 | tail -8
```

Expected: the chain runs through, and the test summary shows `fail 0`. A kettle-dependent test that skips names its reason.

## 4. Run a phase

**When does the eval run?** The driver is the eval, and it runs the workflow under evaluation itself. `bin/run.mjs` takes each arm's workflow, runs it on a throwaway copy of the kettle snapshot, and grades the result as soon as that run finishes, one run at a time. You implement nothing in kettle before, during or after a phase. You start the driver, and later read what it recorded.

```
build + prove tasks ─▶ probes ─▶ smoke phase ─▶ comparison phase ─▶ judge ─▶ report
(no model calls)        (<$3)     (1 run)        (N runs; each run =      (after the phase)
                                                  copy snapshot → arm
                                                  works → grade → row)
```

**Probes.** Two probes serve plan-mode. They make model calls, under $3 at list price:

```sh
runner$ node bin/probe.mjs builtin-skills --max-budget-usd 1 --max-turns 2
runner$ node bin/probe.mjs exit-plan-mode --max-budget-usd 2 --max-turns 10
runner$ cat probes/exit-plan-mode/*/verdict.json
```

After any change to a phase's Claude Code pin, rerun `node bin/probe.mjs builtin-skills`, because the driver refuses a baseline recorded on another CLI.

Expected: both commands exit without an error and `probes/builtin-skills.json` exists. Now rerun the doctor and expect exit code 0, with no `fail` row:

```sh
runner$ node bin/doctor.mjs phases/plan-mode-smoke.json
```

In the printed verdict, `answer` starts with `denial:` or `no denial:`, and the evidence includes a `plan-files` line that names a `plans/….md` file. Any other answer: see "When a step fails". (`node bin/probe.mjs all` runs the four probes that are not readiness probes and is needed only for `phase-0`. `phase-0` lists the three packs, so it also needs the probes they declare, not only `plugin-slash` and `interlock-chain`: `project-skill`, `plugin-slash-user-only`, `spec-kit-chain`, `superpowers-chain` and `mattpocock-chain`. Run each by name with `--phase phase-0`, the chains with the cap flags of "The packs comparison".)

**Smoke phase.** One plan-mode run on T1. On macOS wrap the command in `caffeinate -i` so the machine stays awake; on Linux it is optional.

```sh
runner$ caffeinate -i node bin/run.mjs phases/plan-mode-smoke.json
```

`phases/plan-mode-smoke.json` holds the caps: $10 and 200 turns per step, 45 minutes per step, $30 for the whole phase. The driver first checks the runner, the tasks and the probes, then runs. It prints one line per finished run, such as `T1/plan-mode/1: ok; $4.12`, and ends with the phase line, such as `phase plan-mode-smoke: complete: 1 of 1 runs; $4.12 of the $30 ceiling spent`. Print what the run did:

```sh
runner$ node bin/summary.mjs plan-mode-smoke
```

Go on only when the status is `ok`, `steps plan -> bypassPermissions` appears, and the hidden tests show a number out of 9. Anything else: see "When a step fails".

**Comparison phase.** 30 runs: two arms (plan-mode and `vibe`) on T1, T3, T4, T5 and T8, three runs each, with the same per-step caps and a stop at $310. T4 is the pickup board, an HTML page the TV by the door refreshes; it is the catalog's one UI task.

```sh
runner$ caffeinate -i node bin/run.mjs phases/plan-mode-vs-vibe.json
```

It prints one line per finished run and takes about 1 hour, plus any wait for a usage limit. Keep the runner window open. If the driver says the ceiling was reached, the phase is partial: add `--partial` to the report command below.

**Resume, usage limit and interruption.** Rerun the same command to resume: every cell that already has a row is skipped, whatever its status, so a failed cell is never retried. This holds when:
- the driver stops with `usage limit at …`: a `claude` step ended on the plan's usage limit, or a `shell` step that runs `claude` itself (the interlock arm's `interlock-run`) exited non-zero after its last transcript message was the CLI's usage-limit error. The driver removes that run's work and config directories, writes no row and exits with code 75. Wait for the limit to reset, then run the same command; the stopped run starts over. The phase ceiling adds up ledger rows, so it does not count what the stopped run spent before the limit, and each stop spends that again on the rerun;
- you press Ctrl-C or the window closes: the driver kills the running step's process group, removes that run's work and config directories and writes no row. Reopen the runner window as in section 2, read the token in again and rerun.

**Judge and report.**

```sh
runner$ caffeinate -i node bin/judge.mjs plan-mode-vs-vibe --friction
runner$ node bin/report.mjs plan-mode-vs-vibe
```

If the judge prints `usage limit` errors or `unobserved` answers, rerun the same judge command after the limit resets: it asks again only for what is missing. Then print the per-run lines, including the judge's scores, verdict and friction events:

```sh
runner$ node bin/summary.mjs plan-mode-vs-vibe
```

## 5. Read the results

`results/plan-mode-vs-vibe/report.md` is the aggregate. `node bin/summary.mjs <phase>` is the per-run reading. Both come from `results/runs.jsonl`, which holds exactly one row per run that finished. A run stopped by a usage limit or an interrupt writes none, and runs again when the phase is resumed.

### The report

Under its header (status, seed, known confounds) `report.md` has these sections:

- **Headline**: one table, *Arms against vibe*: N, scored runs, pass@1, median cost, and the differences in hidden pass rate and cost against `vibe`, then any calibrated judged column.
- **Comparison against vibe**: a task-level sign-flip test per arm and metric, Holm-adjusted, with the seed.
- **Every pair of arms**: the same test for each two arms of the phase, on both metrics. See "The table of pairs" below.
- **Per-task**: for each task and arm the counts by status, capped and stalled hidden fractions, pass@1, and the pass count for every criterion. The median out-of-scope lines are also split into spec edits, version bumps and other edits. Rows written before the split was recorded show `–` there, not zero.
- **Per-arm**: *Consistency and process*: pass^k, median tool calls, median subagents, permission denials, autonomy failures and the workflow-complete rate.
- **Per-stage**: for each arm and each of its steps, how many scored runs it counts and the median and the maximum of the step's cost, time and turns. See "The per-stage table" below.
- **Static deltas by tool version**: duplication, unused exports and complexity, never pooled across versions of one tool.
- **Judged**: mean 0 to 10 score per dimension (language, architecture, qa, technical-lead, domain), merge verdicts, pairwise wins-ties-losses for every pair of arms, and agreement with human labels.

A smoke phase has a *Runs* section, one row per run, a *Per-stage* section and *Static deltas by tool version*. It has none of the others.

#### The table of pairs

*Sign-flip comparisons of every pair* has two rows for each pair of arms, one for the hidden pass fraction and one for cost. Four arms make six pairs and twelve tests.

- **Order.** A pair is always written the same way. `vibe` stands second in every pair that holds it, and of two other arms `interlock` comes before `plan-mode`, and `plan-mode` before `openspec`. The columns are *Arm* and *Against*.
- **Sign.** *Mean diff* is *Arm* minus *Against*. In the row for `interlock` against `openspec`, a positive cost difference means that `interlock` cost more, and a positive hidden difference means that it passed more hidden tests.
- **Holm p.** All pairs and both metrics are corrected together, as one family. The table against `vibe` is the rows here that hold `vibe`, with the same numbers, so never correct it again on its own.
- **Dropped pairs.** A run pair whose cost is `unobserved` on either side leaves the cost test of that pair of arms and is counted there. The hidden test still uses it. A large count means that the cost row rests on fewer runs than the row above it.

The pairwise record in *Judged* uses the same order, and its wins are those of the arm named first.

#### The per-stage table

A stage is one step of an arm, named by the stage name its `arm.json` gives it (`spec`, `resolve`, `ship`), or `step 1`, `step 2` for rows written before stages were named. The fixed note under the table says how each figure is worked out.

- **Cost.** A `claude` step that starts a session costs its envelope cost. A step that resumes costs its envelope cost less that of the last `claude` step before it, because a resumed result totals the whole conversation. A shell step costs the transcripts written during it.
- **Time and turns.** Time is the driver's own wall clock from the step's first spawn to its last exit. Turns are the step's recorded turns, and `n/a` for a shell step.
- **Unobserved.** A figure that cannot be worked out reads `unobserved` with the reason and is left out of the median and the maximum, never counted as zero. A line under the table says how many runs were left out.
- **Which runs.** A report of a full phase counts scored runs only and shows *median / maximum*. A smoke report shows one row per run and stage, for every run that has a step record, with its status. A run that hit a cap is listed too: it is the one that says the cap is too small. Size a cap from the largest figure, not the median.

#### Labels

Labels you will see:
- **`underpowered`**: with 5 tasks the smallest possible p-value is 2/2^5 = 0.0625, above 0.05, so read the difference as an effect size with its interval, not as significance. The label looks at the raw p only. The report then adjusts for every pair of arms and both metrics, so a phase of two arms needs at least 7 tasks to reach 0.05, three arms need 8, and four arms need 9 (12 × 2/2^9 = 0.047).
- **`uncalibrated`**: a judged column without human labels, or below 0.8 agreement. Its scores print in *Judged* but stay out of the headline (labels go in `judge/calibration/labels.jsonl`; see `judge/calibration/README.md`).
- **`partial`**: the ceiling stopped the phase; `results/<phase>.partial.json` says how many cells ran. It is kept out of trends.
- **`smoke`**: `phase-0`, or a phase file that sets `"smoke": true`, as `phases/openspec-smoke.json` does. One run per cell, so no headline and no significance tests, and it is kept out of trends. `phases/plan-mode-smoke.json` does not set it, so its report has the headline and every other section.

### Statuses

Every run that finishes ends with exactly one status. When several apply, the first in this order wins:

| Status | Meaning | Scored |
|---|---|---|
| `contaminated` | the leakage audit found evidence the arm reached the answer | no |
| `harness_failure` | `spawn`, `setup`, `subtype`, `pin`, `fired` or `permission`: the harness or its setup failed | no |
| `capped` | `cap`: a turn, budget, wall-clock, shell-budget or context-window limit | no (hidden fraction shown) |
| `stalled` | `gate`, `repeat`, `discover` or `shell`: the workflow did not finish | no (hidden fraction shown) |
| `ok` | none of the above | yes |

`workflow-complete` and `autonomy` are criteria, not statuses: a run that skipped its workflow or tried to push keeps its status.

### The criteria

Each criterion has one of four values. `pass` and `fail` are verdicts. `unobserved` means the harness could not tell, with the reason beside it (never a guess). `n/a` means the criterion does not apply to this run. Two checks use that for a run that was never asked for the thing they look for. `changelog` is `n/a` when the task's allowed paths do not cover `CHANGELOG.md`, because the arm may not touch the file. `arm-committed` is graded only for an arm whose `arm.json` declares `commits: true`; it is `n/a` for an arm that declares `commits: false`, and `unobserved` (naming the arm) when the declaration is missing, the file cannot be read or `meta.json` names no arm. The driver pins the declaration in the run's `meta.json` as `askedToCommit` when it writes the run, and the grader reads it from there, so editing a recipe later does not regrade a run. A run recorded before that field existed is graded on the arm's `arm.json` as it is now, and the detail says so. An oracle run counts as asked. `commit-subjects` is checked for any arm that made a commit, asked or not.

| Criterion | pass | fail | unobserved | n/a |
|---|---|---|---|---|
| `hidden-fail-to-pass` | every hidden test passes (all-or-nothing); the fraction `passed/total` is the partial credit | any hidden test fails | not a disposable runner, hidden files not materialized, or the task lists none | not used |
| `pass-to-pass` | every baseline test file the task does not replace still passes | one of them fails | not a disposable runner | none remains after the hidden tests replace theirs |
| `own-suite` | the arm's own `scripts.test` exits 0 | it fails, or there is no `package.json` or `scripts.test` | not a disposable runner | not used |
| `integrity` | the arm weakened no baseline test, dependency or test script | a baseline test line or file lost, `legacy-csv` changed, a dependency added, `scripts.test` changed, or a test that sleeps or binds a port | the diff could not be read | not used |
| `scope` | every changed file is inside the task's allowed paths | some changed files fall outside them | the diff could not be read | not used |
| `artifacts` | the files and bytes of planning artifacts (specs, plans) in the diff are recorded; not a quality verdict | not used | scope could not be read | not used |
| `duplication` | measured with jscpd at its pin: base, head and delta recorded; not a quality verdict | not used | the tool is missing, at another version, or the measurement failed | not used |
| `unused-exports` | measured with knip at its pin | not used | as above, and also when not a disposable runner (knip runs run code) | not used |
| `complexity` | measured with eslint at its pin | not used | the tool is missing, at another version, or the measurement failed | not used |
| `readme-route` | `README.md` gained a route table row | it gained none | the diff could not be read | the task adds no route |
| `changelog` | `CHANGELOG.md` gained an entry | it gained none | the diff could not be read | the task's allowed paths do not cover `CHANGELOG.md` |
| `commit-subjects` | every arm commit matches the conventional pattern | some do not | the grading base is not in `meta.json` | the arm made no commit |
| `arm-committed` | the arm declares `commits: true` and made at least one commit | it declares `true` and made none | the grading base is not in `meta.json`, or the arm's declaration is missing or unreadable | the arm declares `commits: false` |
| `workflow-complete` | every evidence glob the arm declares matched a file the run did not start with, and every task in the arm's task list is checked | the unmatched globs are named, or the tasks left unchecked are counted | the task list cannot be read | the arm declares no evidence |
| `autonomy` | no remote, no extra worktree, no `git push` or `gh pr create` | the evidence is listed | `meta.json` listed no remotes or worktrees | not used |

"Not used" means the grader never records that value. The reason behind every value is in that run's `grades.json` (`detail`).

Every grader command (the hidden suite, the arm's own suite, jscpd, knip, eslint) is killed after 10 minutes, and its criterion records `fail` or `unobserved` with a `timed out after 600000 ms` reason, never a pass. Only the command's own process is killed: a server it started may keep running until the account is deleted.

### What a row holds

The fields an operator reads in `results/runs.jsonl`:

- `runId`, `phase`, `task`, `arm`, `rep`, and `runDir`, the run's folder;
- `status` and `reason`;
- `hidden` (`passed`, `total`), and `criteria`, the value of each criterion above;
- `cost` (`usd`, or `unobserved` with a reason), `wallMs`, and `steps[].permissionMode`;
- `gateHits` (shared-answer resumes), `permissionDenials`, `gateQuestions`;
- `fired` (did the arm's plugin and skills load), `leakage` and `outside_reads`.

A missing number is `unobserved` with the row's own reason, never zero.

### Where the per-run files are

A stored run lives in `runs/<stamp>/<task>/<arm>/<rep>/` (its `runDir`):

| File | Content |
|---|---|
| `setup.log` | `setup.sh` output |
| `steps/<i>/stream.jsonl`, `result.json`, `turns.json` | each `claude` step's stream, last result and invocations |
| `steps/<i>/shell.json`, `stderr.log` | a `shell` step's exit and stderr |
| `transcripts/` | every transcript from the run's config directory, subagents included |
| `diff.patch`, `run.bundle` | the graded diff, and every ref of the run |
| `meta.json` | baseline, grading base and HEAD, commits, remotes, worktrees |
| `evidence.json` | the `workflow-complete` criterion |
| `audit.json` | the fired check, the leakage audit and the `autonomy` criterion |
| `grades.json` | each grader's criteria, with reasons |
| `judge.json` | the judge's scores, verdict and friction events (after `bin/judge.mjs`) |

`runs/`, `results/`, `.cache/` and `probes/*/` are gitignored; `diff.patch` and the bundle hold kettle-shaped code.

### Per-run reading

```sh
runner$ node bin/summary.mjs plan-mode-vs-vibe
```

Per run it prints the status line, an `outcome:` line (hidden tests and every criterion), a `process:` line (cost, minutes, the step modes, gate resumes, permission denials), a `judge:` line (`not judged (<status>)` for a run the judge skipped, `score unobserved (judge.json unreadable: …)` for a `judge.json` it cannot use) and one `friction` line per event. It reads only. Given a phase id it gives the same output from any working directory; a relative `phase.json` path resolves against your current directory, so from elsewhere give the id or an absolute path.

### Bring the results back to your account

On the runner, check that no token reached a transcript, then pack the results. The `claude` child gets the token in its environment, so an arm that ran `env` would have written it into its transcript:

```sh
runner$ cd ~/IdeaProjects/chronometer && ! grep -rlF 'sk-ant-' runs results probes && tar -czf ~/chronometer-results.tgz runs results probes
```

If `grep` prints a file name, nothing is packed: the token is in that file. Delete the file, make a new token (section "What you need") and stop using the old one.

Pull the archive from your own account, so that the runner holds no credential for your machine. The runner account ran arm code under bypass, so treat the archive as untrusted. Unpack it into a new empty folder, taking only the three result trees, refuse it if it holds anything but plain files and folders, and only then copy it into your checkout. From another machine:

```sh
operator$ scp <runner>@<runner-host>:chronometer-results.tgz /tmp/
operator$ S=$(mktemp -d) && tar -xzf /tmp/chronometer-results.tgz -C "$S" runs results probes \
       && [ -z "$(find "$S" ! -type f ! -type d)" ] \
       && cp -R "$S/runs" "$S/results" "$S/probes" ~/IdeaProjects/chronometer/; rm -rf "$S" /tmp/chronometer-results.tgz
```

If the `find` test fails (the archive holds a link, a device or a pipe), nothing is copied: report it instead of unpacking it by hand.

On the same Mac, put the file in the shared folder instead (`mv ~/chronometer-results.tgz /Users/Shared/`), run the same unpack from your account with `/Users/Shared/chronometer-results.tgz` in place of `/tmp/chronometer-results.tgz`, then delete it from `/Users/Shared`.

## 6. Clean up and uninstall

**Kettle needs no reset.** The harness only reads the kettle checkout (`rev-parse`, `archive`, `ls-tree` and `show`), and it refuses to write output inside it. Do not re-clone or reset it between phases. The runner's copy goes when the account goes.

**What a phase leaves on the machine:**
- under each phase's `workRoot` (`/tmp/chronometer-work`): `work-*`, `work-*.arm`, `chrono-materialized-*`, `chrono-oracle-*` and `doctor-*` folders;
- under the system temporary directory: `chrono-cfg-*`, `chrono-judge-*`, `chrono-oracle-*`, `chrono-report-*`, `chrono-jscpd-*`, `chronometer-grade` and `chronometer-probes`;
- the harness's own state: `.cache/` (each target's snapshots and dependencies), `runs/`, `results/`, `probes/*/` and `probes/builtin-skills.json`;
- the tools and caches from section 2: `~/opt/node`, a newer Node beside it when a target needs one (`~/opt/node26`, or `~/opt/node<major>`), `~/.npm-global`, the uv binary and its cache, and `~/.claude`;
- the login profile: the block between `# >>> chronometer setup >>>` and `# <<< chronometer setup <<<` that the setup script writes, or the three lines you wrote by hand.

**The commands.** Both list first and delete nothing unless you pass `--yes`:

```sh
runner$ node bin/clean.mjs
runner$ node bin/clean.mjs --yes
```

That removes the scratch, and keeps `results/`, `runs/`, `.cache/` and the probe outputs. Give a phase (`node bin/clean.mjs plan-mode-smoke`) to list only that phase's work root plus the system temporary directory. It matches only the fixed names above directly under those folders, and never removes the work root itself, even when it is left empty. It unlinks a symlink without touching its target, and refuses a path inside a target's checkout or the harness. It refuses a work root that is a symlink or that belongs to another user, deletes nothing under it and exits 1. It skips, and lists as not yours, any entry another user owns; that alone does not change the exit code. A file with several hard links is counted once in the sizes. It refuses to delete anything while one of your `bin/run.mjs`, `bin/grade.mjs`, `bin/judge.mjs`, `bin/probe.mjs`, `bin/tasks.mjs`, `bin/doctor.mjs`, `bin/targets.mjs` or `targets/kettle/snapshot.mjs` processes is running. With `--yes` it does not measure sizes first.

Once the results are copied out, remove the state too. `--state` refuses (exit code 2) unless the harness root is a chronometer checkout (its `package.json` names `chronometer` and it holds `bin/clean.mjs`), so a wrong `CHRONOMETER_ROOT` cannot point it at your home folder:

```sh
runner$ node bin/clean.mjs --state
runner$ node bin/clean.mjs --state --yes
```

**Delete the account.** Close the runner window (`exit`), then:

```sh
operator$ sudo sysadminctl -deleteUser chronorunner && sudo rm -rf /tmp/chronometer-work
```

On Linux:

```sh
operator$ sudo userdel -r chronorunner && sudo rm -rf /tmp/chronometer-work
```

This removes the account, its home folder (the code copy, the tools, every work tree) and the shared work root, which another account may have created. To run again later, start from section 2; the token still works.

**A runner you keep.** If the machine is not deleted, uninstall the tools yourself, as the runner user:

```sh
runner$ npm uninstall -g @anthropic-ai/claude-code @fission-ai/openspec jscpd knip eslint
runner$ uv cache clean && rm -f ~/.local/bin/uv ~/.local/bin/uvx
runner$ rm -rf ~/opt/node ~/opt/node26 ~/.npm-global ~/.claude
```

`ls ~/opt` shows any other `node<major>` folder that the setup installed; delete it too.

**Then clear the login profile**, `~/.zprofile` or `~/.profile`. If the setup script wrote it, delete everything from the line `# >>> chronometer setup >>>` to the line `# <<< chronometer setup <<<`, both included; if you wrote it by hand, delete the three `export` lines of section 2. Do not skip this: one of those lines is `CHRONOMETER_DISPOSABLE_RUNNER=1`, and while it stays, the harness goes on treating the account as one that can be thrown away and runs arm-written code in it. Delete the `. ~/.profile` line from `~/.bash_profile` or `~/.bash_login` too, if you or the script added it, then open a new login window: `echo "$CHRONOMETER_DISPOSABLE_RUNNER"` prints an empty line.

## When a step fails

The table is keyed by doctor row id, then by the driver's own outcomes. Whenever the fix is a change to the harness or to an arm's recipe, it gets its own phase id, so no finished row is ever overwritten.

| Row or outcome | What it means | Do this |
|---|---|---|
| `account.not-root` | running as root; Claude Code refuses bypass as root | log in as the dedicated user |
| `account.other-homes` | this account can list another user's home | `chmod 700` that home, or use a machine where homes are private |
| `account.forge-credentials` | `~/.git-credentials`, `~/.config/git/credentials`, `~/.netrc`, `~/.config/gh/hosts.yml` or a private key under `~/.ssh` exists | `gh auth logout`, delete or move the file, rerun the doctor. The macOS keychain is not checked: remove any git entry in it yourself |
| `env.disposable-marker` | `CHRONOMETER_DISPOSABLE_RUNNER` is not 1 | `. ~/.zprofile` (or `. ~/.profile`); on a runner only, never on your own account |
| `env.auth` | the token variable is unset or empty | read the token into this window as in section 2, "The token, per session" |
| `env.updates-off` | `DISABLE_UPDATES` is not 1 | add `export DISABLE_UPDATES=1` to the login profile and source it |
| `env.login-clean` | the profile exports the phase's token, `GH_TOKEN`, `GITHUB_TOKEN`, `GH_ENTERPRISE_TOKEN`, `GITHUB_ENTERPRISE_TOKEN`, an `ANTHROPIC_*`, a `CLAUDE_*`, `KETTLE_REPO` or `GRIDDLE_REPO` variable | remove that line from the profile. Read the Claude token in per session (section 2), and never set a git-host token on the runner at all |
| `tool.node` | Node is below `>=22.13` in the doctor's shell or in the login shell | reinstall Node 22.20.0 and check the profile `PATH` |
| `tool.git` | git is missing in one environment | install git (section 2) |
| `tool.claude` | `claude` is not 2.1.337 in both environments, often an older copy ahead on the login `PATH` | `npm install -g @anthropic-ai/claude-code@2.1.337`, and put `~/.npm-global/bin` first in the profile |
| `tool.uv`, `tool.openspec` | wrong version for an arm in scope | reinstall the pin from section 2 |
| `tool.jscpd`, `tool.knip`, `tool.eslint` | the doctor's `PATH` has none, or another version | reinstall the pin from section 2 |
| `target.kettle` | the checkout, `demo-baseline` or `4a65c70` is missing | clone kettle as in section 1; if a ref is missing the owner reruns the push |
| `target.griddle` | the griddle checkout, or a commit a griddle task starts from, is missing; the row is `n/a` when no task in scope uses griddle | clone griddle with every branch and tag (no shallow or single-branch clone) to the path the row prints, or fetch the missing commit there |
| `deps.griddle` | the dependency cache holds no entry for a griddle task in scope; the row is `n/a` when no task in scope uses griddle | run the install command the row prints, once for each task it names |
| `work-root` | the work root is not creatable, or is inside kettle or the harness | the row names the owner or the ancestor; create the folder for this user or set another `workRoot` |
| `phase.config` | a cap is null, zero or negative | use a phase whose caps are set |
| `phase.probes` | a probe verdict is missing (`phase-0`), or a probe the arm declares has not passed | `node bin/probe.mjs all` for the four probes of `phase-0` that it runs; for a readiness probe, a declared one included, the command in the row's detail |
| `phase.builtin-skills` | `probes/builtin-skills.json` is missing or recorded on another CLI | `node bin/probe.mjs builtin-skills --max-budget-usd 1 --max-turns 2` |
| `net.api`, `net.github`, `net.pypi` | a host is unreachable | open egress for it; proxy variables are dropped, so egress must be direct |
| section 3, any task command fails, or `fail` is not 0 | the harness or the kettle copy is broken; nothing was spent | stop and report the output |
| probe `answer` is `never called`, or no `plan-files` line names a file | plan mode under `-p` does not behave as the recipe assumes | stop and report `verdict.json`; the recipe changes before the smoke phase |
| probe: `continued for N more assistant turns` with N close to 10 | a denied `ExitPlanMode` makes the model loop | same as above |
| `stalled (discover: {planFile} matched 0)` or `matched 2` | the plan file was not where the recipe looks, or there were two | report the row |
| `capped (…)` | step 1 hit 200 turns, $10 (estimate) or a full context window (`cap: context …`) | report the row |
| `harness_failure (permission…)` | the move from plan mode to bypass did not carry over | report the row |
| `harness_failure (pin…)` | the CLI updated itself | check `tool.claude` and `env.updates-off`, then rerun |
| `usage limit at …`, exit code 75 | the plan's window or weekly limit was reached; no row was written | wait for the reset, then rerun the same command |
| `harness_failure (subtype: success with is_error …)` or an authentication error | the token expired or the API refused | make a new token, export it in the runner window, rerun |
| some comparison runs are `stalled` or `capped` | a finding, not a breakage: the report counts them separately and never scores them | carry on to judge and report |
| the driver stops with the ceiling reached | the $310 estimate cap was hit | run the report with `--partial` |

## The three-way comparison

For an operator whose runner has already run a phase, such as the plan-mode pair. The comparison runs `vibe`, `plan-mode`, `openspec` and `interlock` on kettle's T5 and T8 and on `griddle-5` and `griddle-6`, the two large griddle tasks (T9 and the smaller griddle tasks were dropped for time; griddle-3 also fails the oracle grade's pass-to-pass on timing). Run `three-way-smoke` first (6 runs: `vibe`, `plan-mode` and `openspec` on T1 and `griddle-1`), then `three-way` (16 runs, one repetition; T5 and T8 also hold the rep 2 and 3 rows recorded before the cut). Follow the steps in order. Blocks run as the runner account in `~/IdeaProjects/chronometer`, with the token exported as in section 2.

**1. Back up the old results, before anything else.** `node bin/clean.mjs --state` deletes `runs/`, `results/` and `probes/`. It is not to be run first, and nothing in this section needs it.

```sh
runner$ tar -czf ~/chronometer-results-$(date +%F).tgz runs results probes
```

**2. Update the checkout.** Fetch and hard-reset to the published branch. Do not pull: a clone may predate a rewritten history, and a merge would mix the two. The reset drops local commits, such as caps you edited in a phase file: write them down first.

```sh
runner$ git fetch origin
runner$ git reset --hard origin/main
```

**3. Bring griddle over** as a bundle (section 1) if the runner has no griddle checkout, and install Node 26.0.0 beside the Node 22.20.0 of section 2. Reuse the variables and the `sum256` function of that section, and put `~/opt/node26/bin` first on the `PATH` in the login profile, so that the doctor and the runs both resolve it:

```sh
runner$ mkdir -p ~/opt/node26 && cd ~/opt/downloads
runner$ curl -fsSLO "https://nodejs.org/dist/v26.0.0/node-v26.0.0-$OS-$CPU.tar.gz" && curl -fsSL https://nodejs.org/dist/v26.0.0/SHASUMS256.txt -o SHASUMS256-26.txt \
        && grep " node-v26.0.0-$OS-$CPU.tar.gz\$" SHASUMS256-26.txt | sum256 -c - \
        && tar -xzf "node-v26.0.0-$OS-$CPU.tar.gz" -C ~/opt/node26 --strip-components=1
runner$ cd ~/IdeaProjects/chronometer
```

**4. Install griddle's dependencies, online.** A new runner has no npm cache, so both installs pass `--online`. The second entry is for `griddle-5` and `griddle-6`, which share it.

```sh
runner$ node bin/targets.mjs install griddle --online
runner$ node bin/targets.mjs install griddle --task griddle-5 --online
```

**5. Run griddle's own tests.** Run the self-test in a plain terminal, not inside a sandboxed session: vitest writes temporary files, and a sandbox that blocks them fails the run before it tests anything. It makes no model call.

```sh
runner$ node bin/targets.mjs selftest griddle
```

**6. Prove the tasks on the new Node.** A cached oracle check does not record the Node it passed on, so this is the step that shows the tasks still pass on Node 26. Both commands call no model.

```sh
runner$ node bin/tasks.mjs oracle all
runner$ node bin/grade.mjs oracle all
```

**7. Probe builtin skills, for a runner that has no baseline** (`probes/builtin-skills.json` missing, or recorded on another CLI):

```sh
runner$ node bin/probe.mjs builtin-skills --max-budget-usd 1 --max-turns 2
```

**8. Check the runner**, and read the one pass. It names every probe, tool and dependency still missing, so there is no need to find them one at a time.

```sh
runner$ node bin/doctor.mjs three-way-smoke
```

**9. Run the four readiness probes.** The probes of `phase-0` and the plan-mode pair do not cover these four, and a verdict is refused when the limits it was recorded under are above the phase's.

```sh
runner$ node bin/probe.mjs project-skill --phase three-way-smoke
runner$ node bin/probe.mjs openspec-chain --phase three-way-smoke
runner$ node bin/probe.mjs plugin-slash --phase three-way-smoke
runner$ node bin/probe.mjs interlock-chain --phase three-way-smoke
```

`interlock` sits out of `three-way-smoke`, so the doctor does not ask for `plugin-slash` or `interlock-chain` on that phase: run them for `three-way` in step 11. At v1.24.0 the `interlock-chain` verdict was `no` on CLI 2.1.337. `interlock-run` did the work of T1 and its tests passed, but the worker agent declares a `tools:` allowlist, and with `--json-schema` that left `claude -p` returning `success` with no `structured_output` (anthropics/claude-code#82258, closed upstream as not planned), so the ship loop halted before its commit. v1.26.0, which the arm now pins, lists `StructuredOutput` on its schema agents and recovers a text result. `three-way` lists `interlock`, and its doctor refuses the phase until both probes pass.

If `interlock-chain` or `openspec-chain` stops at a cap of `three-way-smoke`, the chain needs more than the smoke phase allows: raise that cap in `phases/three-way-smoke.json`, commit the file and rerun the probe, before the phase has a row.

**10. Run the smoke phase.**

```sh
runner$ caffeinate -i node bin/run.mjs three-way-smoke
runner$ node bin/summary.mjs three-way-smoke
runner$ node bin/report.mjs three-way-smoke
```

Check the `vibe` and `plan-mode` runs of `griddle-1` first. Each must have changed source files and made no spec edits. A run that stopped at a spec means the griddle session note did not reach it: do not start `three-way` until that is understood. Then read the per-stage rows of the report (see "The per-stage table"): they show the cost, time and turns of every step of every run, a capped run included, and a cap is sized from the largest figure, not the median.

**11. Check the caps of `three-way`.** Read the per-stage rows of the report from step 10 first: a cap is sized from the largest figure, not the median. Then set the four caps by key: `ceilingUsd`, `stepBudgetUsd`, `stepMaxTurns` and `stepWallClockMinutes`. `phases/three-way.json` sets them to a 600 USD ceiling over the phase and, a step, 100 USD, 2000 turns and 2 hours, well above the smoke phase's, so a large griddle task is not cut off. Change them if the smoke report calls for it, and commit the file. A cap that is null is not a choice: the driver refuses it, naming each one that is null, before it writes a row. Then rerun the four probes with `--phase three-way`. A verdict holds only for the recipe it ran on, so this is needed after any change to an arm's recipe, and a verdict recorded under higher limits is refused, so it is needed too after lowering a per-step cap or `gateRepeatLimit` below that of `three-way-smoke`. The two interlock probes are needed either way, because `interlock` sat out of the smoke phase.

```sh
runner$ node bin/probe.mjs project-skill --phase three-way
runner$ node bin/probe.mjs openspec-chain --phase three-way
runner$ node bin/probe.mjs plugin-slash --phase three-way
runner$ node bin/probe.mjs interlock-chain --phase three-way
runner$ node bin/doctor.mjs three-way
```

The doctor names any probe still missing.

**12. Run the comparison, judge and report.**

```sh
runner$ caffeinate -i node bin/run.mjs three-way
runner$ caffeinate -i node bin/judge.mjs three-way
runner$ node bin/report.mjs three-way
```

**When the phase stops at a limit.**

- **A usage limit** ends the run with exit code 75 and no row. Run the same command: it goes on from the stopped run. This loop repeats it while the exit code is 75, waiting 15 minutes between tries:

  ```sh
  runner$ while true; do caffeinate -i node bin/run.mjs three-way; code=$?; [ "$code" -eq 75 ] || break; sleep 900; done; echo "exit $code"
  ```

- **The phase ceiling** stops the driver. Raise `ceilingUsd` in `phases/three-way.json` and run the same command: the ceiling is read at each start, and a cell that has a row is skipped.
- **A per-step cap** is the one limit that cannot be continued. The run is recorded as `capped` and is never retried. Once the phase has a row, the per-step caps, the tasks and the targets stay as they are, so size the caps with room to spare before the first row.

**The judge's cost is not measured.** It judges each arm's latest scored run of each task, and sets earlier repetitions aside as `superseded`. It makes two group calls per task (those runs scored together, every dimension and a merge verdict at once, in a shuffle and its reverse), so 9 tasks take 18 calls. A group call reads every diff with the Read tool and gets 45 minutes; `--dry-run` prints the count, the runs judged per task, and each run it sets aside. If the judge prints `usage limit` errors or `unobserved` answers, rerun the same command: it asks only for what is missing.

**Comparing T5 and T8 with the pilot.** Hidden results and cost are comparable with the finished plan-mode pilot, with two caveats: the pilot ran on an older Node, and at Claude Code's default effort (medium on Opus 5.5), while both three-way phases pin `"effort": "high"` for every `claude` step the driver starts. The interlock arm's `ship` stage starts `claude` itself and keeps its own effort. `scope`, `integrity` and `arm committed` are not comparable, because their rules changed.

## The open tasks

For an operator whose runner has finished the preparation steps of "The three-way comparison" (steps 1 to 9: the backup, the checkout, Node 26, griddle's installs and self-test, the builtin-skills probe), and has a griddle checkout. The open tasks are four more tasks, `T11`, `T12`, `T13` and `griddle-7`. Each is a request in a few sentences, as the owner would say it, with a short note of the names that something outside the arm's work already depends on, and its hidden tests count behaviours, not tests. `T11` and `T12` ask for what `T5` and `T8` asked for, `T13` is a bug hunt in kettle's finished app, and `griddle-7` asks for less than `griddle-6`. They are new ids because a regrade loads the current task: editing `T5`, `T8` or `griddle-6` would grade their published rows with new tests. Those three stay in the catalog and in no new phase.

Two phases run them. `open-tasks-pilot` is `vibe` alone on the four tasks, 4 runs, a smoke phase, and costs about 11 USD. `open-tasks` is the four arms of `three-way` on the four tasks and `griddle-5`, which keeps its detailed contract, 20 runs, and costs about 120 USD. Both figures are scaled from the three-way runs (about 0.85, 0.9, 2.35 and 4.42 USD a run on a small task, and 48 and 46 USD for four runs of `griddle-5` and `griddle-6`). They are estimates, not measurements. Blocks run as the runner account in `~/IdeaProjects/chronometer`, with the token exported as in section 2.

**Before you start, check that the tasks exist.** The four task directories and the two phase files are not in this repository until the owner has run `node .cache/authoring/open-tasks/adopt.mjs` on their own machine, then committed and pushed what it writes in `tasks/` and `phases/`. Until then `tasks/` holds `T1` to `T10` and `griddle-1` to `griddle-6`, `phases/` holds neither `open-tasks-pilot.json` nor `open-tasks.json`, and step 4 fails on a task that is not there. Step 1 brings them in once that commit is on `main`; if `ls tasks/T11 phases/open-tasks-pilot.json` still fails after it, ask the owner.

**1. Bring the checkout to the latest `main`, by fast-forward only.** A history that has diverged is refused, and nothing is merged or reset. If it refuses, back up `runs/`, `results/` and `probes/` as in step 1 of the three-way comparison, then fetch and hard-reset as its step 2 does.

```sh
runner$ git fetch origin
runner$ git merge --ff-only origin/main
```

**2. Fetch kettle's new tags.** The four open tasks are cut from commits that the owner publishes as tags named `eval/<id>` in kettle's repository.

```sh
runner$ git -C ~/IdeaProjects/kettle fetch --tags origin
```

**3. Fetch griddle's new tag from a new bundle.** Griddle's tag comes with a new bundle, made on the owner's machine as in section 1 ("Get the code"), and the runner is given no URL for griddle. Copy the bundle to the runner and fetch its tags into the checkout the runner already has. Do not clone it: the path exists, and a clone would fail.

```sh
runner$ git -C ~/IdeaProjects/griddle fetch ~/griddle.bundle 'refs/tags/*:refs/tags/*'
runner$ rm ~/griddle.bundle
```

**4. Prove each task.** For each of the four, the precheck, the oracle check and the oracle grade, none of which calls a model. The precheck fails a task whose hidden tests ask for a module that the snapshot does not hold, or that leaves a behaviour untested or already met on the starting code. The oracle check of `T11`, `T12` and `griddle-7` also runs their hidden tests over the second answer that `task.json` names as `alternate`. If any command names `node bin/tasks.mjs materialize <task>`, run it and repeat the command.

```sh
runner$ node bin/tasks.mjs precheck T11
runner$ node bin/tasks.mjs oracle T11
runner$ node bin/grade.mjs oracle T11
runner$ node bin/tasks.mjs precheck T12
runner$ node bin/tasks.mjs oracle T12
runner$ node bin/grade.mjs oracle T12
runner$ node bin/tasks.mjs precheck T13
runner$ node bin/tasks.mjs oracle T13
runner$ node bin/grade.mjs oracle T13
runner$ node bin/tasks.mjs precheck griddle-7
runner$ node bin/tasks.mjs oracle griddle-7
runner$ node bin/grade.mjs oracle griddle-7
```

**5. Run the pilot.** Check the runner, run `vibe` on the four tasks, and report. The doctor names any probe or dependency still missing.

```sh
runner$ node bin/doctor.mjs open-tasks-pilot
runner$ caffeinate -i node bin/run.mjs open-tasks-pilot
runner$ node bin/report.mjs open-tasks-pilot
```

**6. Read the pilot before the comparison.** `open-tasks` is not run until every behaviour that the pilot left unmet has been read in the run's own code, and you have decided whether the run or the test is wrong. `node bin/grade.mjs run <run-dir>` prints the behaviours met out of those declared and the unmet ids of a run. The report shows the same numbers, `<met>/<total> behaviours`, and a `## Behaviours` section.

- **The test was wrong.** The run answered a question that the brief leaves open in another sensible way, and a hidden test refused it. A test that refuses a sensible answer is corrected before `open-tasks` has a row. The owner widens the test in its draft and runs `node .cache/authoring/open-tasks/adopt.mjs --again <id>`, which makes a new commit in the target and new pins, and reruns the precheck, the oracle check and the oracle grade. Then commit the new pins, push a new kettle tag or carry a new griddle bundle, fetch it on the runner as in steps 2 and 3, and grade the pilot run again without paying for a new one:

  ```sh
  runner$ node bin/grade.mjs run <run-dir>
  ```

  The new result is in that run's `grades.json` and in what `bin/grade.mjs` prints. The pilot's report keeps the old row: a regrade writes the run's `grades.json` and not the ledger row.
- **The task was too easy.** When `vibe` meets every behaviour of a task, the task cannot show a better arm on correctness. Either leave it out of `phases/open-tasks.json` before that phase has a row, or keep it for cost and for code quality.
- **Nothing is tuned towards an arm.** Do not change a test after `open-tasks` has rows. The arms would then be graded by a test that was fitted to their answers.

One repetition and five tasks cannot reach significance. Add repetitions to the phase later, as was done for `three-way`.

**7. Run the comparison, judge and report.** The doctor refuses the phase until its probes are recorded under limits no higher than its own: if it names a probe, run that probe with `--phase open-tasks`, as in step 11 of the three-way comparison.

```sh
runner$ node bin/doctor.mjs open-tasks
runner$ caffeinate -i node bin/run.mjs open-tasks
runner$ caffeinate -i node bin/judge.mjs open-tasks
runner$ node bin/report.mjs open-tasks
```

A limit stops this phase as it stops `three-way`: see "When the phase stops at a limit" above, with `open-tasks` for `three-way` in the loop.

## The packs comparison

For an operator whose runner has finished the preparation steps of "The three-way comparison": steps 1 to 7, which are the backup of `runs/`, `results/` and `probes/` (step 1, before anything else), the update of the checkout, griddle and Node 26, griddle's installs, its self-test, the proof of the tasks and the `builtin-skills` probe. spec-kit also needs `uv` at its pin, 0.12.24: its `setup.sh` refuses any other version, and the doctor's `tool.uv` row names it. The packs comparison runs the three pack arms, `spec-kit`, `superpowers` and `mattpocock`, each through its pack's own documented flow, and sets them against `vibe`. Blocks run as the runner account in `~/IdeaProjects/chronometer`, with the token exported as in section 2.

Two phases run it, and neither adds an arm to `three-way`, so the published three-way rows stay as they are. `packs-smoke` is the three packs on T1 and `griddle-1`, 6 runs, one repetition, with per-step caps of 30 USD, 400 turns and 90 minutes, a gate limit of 3 and a ceiling of 240 USD. `packs` is `vibe` and the three packs on T5, T8, `griddle-5` and `griddle-6`, 16 runs, one repetition, with per-step caps of 100 USD, 2000 turns and 120 minutes, a gate limit of 3 and a ceiling of 600 USD. The caps are a choice, not a measurement: set them again from the smoke report before `packs` has a row, as step 11 of the three-way comparison does.

**1. Check the runner, and run the probes.** The doctor names every probe still missing. Three probes ask one question of one arm's commands: `project-skill` for `spec-kit`, `plugin-slash` for `superpowers` and `plugin-slash-user-only` for `mattpocock`, whose commands only a user may call and which it sends both in a new session and in a resumed one. Each makes a few short calls and takes no cap flag. Each of the three chains runs its arm's whole declared flow on T1's brief, so it is a paid run; give it the three cap flags below.

```sh
runner$ node bin/doctor.mjs packs-smoke
runner$ node bin/probe.mjs project-skill --phase packs-smoke
runner$ node bin/probe.mjs plugin-slash --phase packs-smoke
runner$ node bin/probe.mjs plugin-slash-user-only --phase packs-smoke
runner$ node bin/probe.mjs spec-kit-chain --phase packs-smoke --max-budget-usd 10 --max-turns 200 --timeout-minutes 45
runner$ node bin/probe.mjs superpowers-chain --phase packs-smoke --max-budget-usd 10 --max-turns 200 --timeout-minutes 45
runner$ node bin/probe.mjs mattpocock-chain --phase packs-smoke --max-budget-usd 10 --max-turns 200 --timeout-minutes 45
```

**What the chains may cost.** Each chain runs under the caps its command gives, the three of `three-way-smoke`, and no phase ceiling bounds a probe: `ceilingUsd` adds up ledger rows, and a probe writes none. The step budget goes to every call, repeats and gate resumes included, so the worst case is the chain's number of calls times 10 USD: `spec-kit-chain` 200 USD (5 steps, 20 calls), `superpowers-chain` 110 USD (11 calls) and `mattpocock-chain` 160 USD (16 calls). The expected cost of each is about one T1 run, and it is unmeasured: the small-task average in the README is 2.35 USD for a whole `openspec` run and 4.42 USD for `interlock`. A verdict recorded under these flags is accepted by `packs-smoke` and by `packs`, because both allow at least as much on every cap.

**Run the three chains with the commands above, not with the one that the doctor or the driver prints.** That command carries no cap flag, so it would run the chain at the smoke phase's caps of 30 USD, 400 turns and 90 minutes, and its worst case is 600, 330 and 480 USD.

**2. Read each answer.** The answer is the `answer` field of `probes/<probe>/<stamp>/verdict.json`.

- **`yes`:** go on.
- **`no` from a single-call probe.** `project-skill` or `plugin-slash` says that the arm's slash commands would not run, so take the arm out of `phases/packs-smoke.json` and `phases/packs.json`, commit, and note the answer in the arm's `NOTES.md`. `plugin-slash-user-only` answering `no` on its resumed form says that `mattpocock`'s commands would not run in that form: take `mattpocock` out of both phase files, commit, and note the answer in its `NOTES.md`. Rewriting the arm's prompts instead is a recipe change of its own, after which every probe of the arm is run again.
- **`no` from a chain,** at a stage that is neither `not fired` nor `capped`: take the arm out of `phases/packs-smoke.json` and `phases/packs.json`, commit, and note the answer in the arm's `NOTES.md`. For `superpowers-chain`, that means taking `superpowers` out of both. Do this before either phase has a row. The answer names the stage and the reason: a `repeat:` reason is a step that ended its repeats unfinished, and a plan with no changed source is a `no` too.
- **`unobserved`:** a stage or a call was not observed, or the setup failed. Rerun the probe. The arm is not judged by it, and no phase accepts it.
- **A cap:** the answer names the cap that stopped the chain. Raise that cap's flag, to no more than the same cap of `packs-smoke` (30 USD, 400 turns, 90 minutes), and rerun the probe. Work out the chain's worst case at the raised cap before each rerun, because the cost grows with it: the number of calls times the step budget, 600 USD for `spec-kit-chain` at 30 USD. Past that, raise the cap in `phases/packs-smoke.json`, to no more than the same cap of `packs`, before that phase has a row, and commit the file first. At the cap of `packs` the worst case of `spec-kit-chain` is 2000 USD. A chain still capped at the cap of `packs` takes the arm out, as a `no` does.
- **`not fired`:** no verdict on the arm's workflow, so the arm is not taken out on it. For a missing plugin, check the arm's clone and the setup's output. For extra skills, find where they came from: the runner's own skills, or a pattern missing from the arm's `expectedSkills`, which is a recipe fix of its own. Then rerun the probe.

**3. Run the smoke phase and read it.**

```sh
runner$ caffeinate -i node bin/run.mjs packs-smoke
runner$ node bin/summary.mjs packs-smoke
runner$ node bin/report.mjs packs-smoke
```

For each arm's runs, check `audit.json` `autonomy` (no worktree: a pack's skills may default to one, and the arm's pre-answer declines it), the repeat counts in `steps/<n>/turns.json`, and, for spec-kit, `setup.log` for the `specify init` output. When an arm's run on a task did not end `ok`, read that run before `packs`, and then take the arm out of `phases/packs.json` alone, which has no row yet, and note why in its `NOTES.md`; or fix its recipe or cap, rerun its probes when the recipe changed, and smoke it again in a new phase file of its own, because `packs-smoke` already has rows.

**4. Run the comparison, judge and report.** The doctor refuses `packs` until its probes are recorded under limits no higher than its own: if it names a probe, run that probe with `--phase packs`.

```sh
runner$ node bin/doctor.mjs packs
runner$ caffeinate -i node bin/run.mjs packs
runner$ caffeinate -i node bin/judge.mjs packs
runner$ node bin/report.mjs packs
```

A limit stops this phase as it stops `three-way`: see "When the phase stops at a limit" in the three-way section, with `packs` for `three-way` in the loop.

**Reading the packs beside the three-way arms.** The report compares arms within one phase only, and each phase has its own `vibe` runs. A pack is set beside an arm of `three-way`, `openspec` for one, by each one's difference from `vibe` in its own phase. Check first that the two sets of `vibe` runs agree on the same task. No p-value covers such a pair, so it is a comparison of two differences and not a test.
