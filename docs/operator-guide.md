# Operator guide

This guide takes you from an empty macOS account or Linux user to a finished plan-mode comparison and back to an empty machine. Follow sections 1 to 6 in order. Nothing in it asks you to choose.

The worked example is `phases/plan-mode-smoke.json` (one run), then `phases/plan-mode-vs-vibe.json` (30 runs). They are the only shipped phases whose caps are set. `README.md` is the reference for the driver, the outcomes, the caps and pre-registration. `docs/workflow-test-plan.md` holds the plan-mode checks and the per-arm reference.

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
| `plan-mode-smoke` | one run, stops at $30 | 10 to 40 minutes |
| `plan-mode-vs-vibe` | 30 runs, stops at $310; expect $95 to $250 | 3 to 8 hours, plus any wait for a limit to reset |
| Judge | roughly $10 to $40 | 15 to 60 minutes |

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

If you used the GitHub CLI to get read access, log out of it. The runner must not keep any credential for a git host, because an arm running under bypass could use it to fetch kettle's answer commit from GitHub, where the leakage audit would not see it. The doctor checks this (`account.forge-credentials`).

```sh
runner$ gh auth logout
```

Check that the clone holds the refs the tasks are cut from:

```sh
runner$ git -C ~/IdeaProjects/kettle rev-parse --short 'demo-baseline^{commit}' 4a65c70
```

Expected: `18a56de`, then `4a65c70`. `demo-baseline` is the baseline tag (`18a56de`) and `4a65c70` is the task source commit. Any other output means a ref was not pushed: ask the owner to rerun the push above.

Run phases from a committed chronometer state. The doctor prints the harness `HEAD` and the number of uncommitted paths, because ledger rows do not record the harness commit.

## 2. Install the tools

Install everything into the runner's own home folder. Create the account first, then log in as it.

### Pins

| Tool | Pin | Why |
|---|---|---|
| Claude Code | 2.1.337 | every arm run, probe and judge call. The driver refuses a phase whose `cli` differs, and every run asserts it again from `system/init`. |
| Node.js | 22.20.0 installed; the harness floor is `>=22.13` | the harness itself. eslint 10.12.0 needs 22.13. |
| git | any recent release | snapshots, work repositories, bundles, rebuilds |
| uv | 0.12.24 | spec-kit setup fails on any other version |
| OpenSpec CLI | 2.3.0 | interlock setup fails on any other version (`@fission-ai/openspec`). OpenSpec 2.3.0 needs Node 22.20.0 or newer, the version this guide installs, and interlock setup refuses an older Node. |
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

### Install Node, the tools and the profile

Both platforms share the rest. Node is downloaded as a tarball chosen by `uname -s` and `uname -m`: `Darwin` becomes `darwin`, `Linux` becomes `linux`, and `x86_64` becomes `x64` while `arm64` and `aarch64` become `arm64`.

```sh
runner$ case "$(uname -s)" in Darwin) OS=darwin ;; Linux) OS=linux ;; *) echo "unsupported OS" >&2 ;; esac
runner$ case "$(uname -m)" in x86_64) CPU=x64 ;; arm64|aarch64) CPU=arm64 ;; *) echo "unsupported CPU" >&2 ;; esac
runner$ mkdir -p ~/opt/node && curl -fsSL "https://nodejs.org/dist/v22.20.0/node-v22.20.0-$OS-$CPU.tar.gz" | tar -xz -C ~/opt/node --strip-components=1
```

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

The profile holds only the `PATH`, `DISABLE_UPDATES=1` and the disposable marker. It must never hold the token, any `ANTHROPIC_*` variable or `KETTLE_REPO`: the login shell would hand them to the arm, and `KETTLE_REPO` would point the arm at the oracle commit. The doctor's `env.login-clean` row fails if any of them appears.

On macOS the account's own `claude` comes ahead of Homebrew's older copy only because of this profile, since `/opt/homebrew/bin` is in `/etc/paths.d`.

#### The tools

```sh
runner$ npm config set prefix ~/.npm-global
runner$ npm install -g @anthropic-ai/claude-code@2.1.337 @fission-ai/openspec@2.3.0 jscpd@5.4.0 knip@6.40.0 eslint@10.12.0
runner$ curl -LsSf https://astral.sh/uv/0.12.24/install.sh | UV_NO_MODIFY_PATH=1 sh
```

#### The token, per session

Paste the token you made in "What you need". Do this in every runner window, and never write it to a file:

```sh
runner$ export CLAUDE_CODE_OAUTH_TOKEN='<token>'
```

Closing the window loses it. Reopen the runner window (`su - chronorunner` on macOS, `sudo -iu chronorunner` on Linux), `cd ~/IdeaProjects/chronometer`, and export it again.

If kettle is somewhere other than `~/IdeaProjects/kettle`, export `KETTLE_REPO` the same way, per session only.

## 3. Check the runner

The doctor makes no model call and spends nothing. Run it from the chronometer folder, with the token exported:

```sh
runner$ cd ~/IdeaProjects/chronometer
runner$ node bin/doctor.mjs phases/plan-mode-smoke.json
runner$ node bin/doctor.mjs --network phases/plan-mode-smoke.json
```

The second command adds three requests (`net.api`, `net.github`, `net.pypi`) to prove egress; without `--network` those rows are `unobserved`. Run the doctor before anything that costs money, and rerun it after any change to the account.

**Reading it.** Above the rows it prints the harness `HEAD`, the count of uncommitted paths, the kettle path, the login shell and the profile file it reads, and the phase scope. Then one row per requirement, in the form:

```
[status] row.id — the requirement in words
    what was observed
    fix: what to do   (on a fail only)
```

The status is `pass`, `fail`, `unobserved` (the doctor could not tell, with the reason) or `n/a` (no arm in scope needs it). The last line counts each. The exit code is 0 when no row is `fail` and 1 otherwise; `unobserved` does not fail, but it is counted. It exits 2, before any row, when its command line is unusable (an unknown flag, a phase that does not resolve). Fix every `fail` row from its `fix` line, or look it up in "When a step fails", then rerun until the exit code is 0. The token's value is never printed, only the variable's name.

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

Expected: both commands exit without an error and `probes/builtin-skills.json` exists. In the printed verdict, `answer` starts with `denial:` or `no denial:`, and the evidence includes a `plan-files` line that names a `plans/….md` file. Any other answer: see "When a step fails". (`node bin/probe.mjs all` runs the full set and is needed only for `phase-0`.)

**Smoke phase.** One plan-mode run on T1. On macOS wrap the command in `caffeinate -i` so the machine stays awake; on Linux it is optional.

```sh
runner$ caffeinate -i node bin/run.mjs phases/plan-mode-smoke.json
```

`phases/plan-mode-smoke.json` holds the caps: $10 and 200 turns per step, 45 minutes per step, $30 for the whole phase. The driver first checks the runner, the tasks and the probes, then runs. Its last line looks like `T1/plan-mode/1: ok; $4.12`. Print what the run did:

```sh
runner$ node bin/summary.mjs plan-mode-smoke
```

Go on only when the status is `ok`, `steps plan -> bypassPermissions` appears, and the hidden tests show a number out of 9. Anything else: see "When a step fails".

**Comparison phase.** 30 runs: two arms (plan-mode and `vibe`) on T1, T3, T4, T5 and T8, three runs each, with the same per-step caps and a stop at $310. T4 is the pickup board, an HTML page the TV by the door refreshes; it is the catalog's one UI task.

```sh
runner$ caffeinate -i node bin/run.mjs phases/plan-mode-vs-vibe.json
```

It prints one line per finished run and takes 3 to 8 hours. Keep the runner window open. If the driver says the ceiling was reached, the phase is partial: add `--partial` to the report command below.

**Resume, usage limit and interruption.** Rerun the same command to resume: every cell that already has a row is skipped, whatever its status, so a failed cell is never retried. This holds when:
- the driver stops with `usage limit at …`: it writes no row for that run and exits with code 75. Wait for the limit to reset, then run the same command; the stopped run starts over;
- you press Ctrl-C or the window closes: the driver kills the running step's process group, removes that run's work and config directories and writes no row. Reopen the runner window as in section 2, export the token and rerun.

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

`results/plan-mode-vs-vibe/report.md` is the aggregate. `node bin/summary.mjs <phase>` is the per-run reading. Both come from `results/runs.jsonl`, which holds exactly one row per run that started.

### The report

Under its header (status, seed, known confounds) `report.md` has these sections:

- **Headline**: one table, *Arms against vibe*: N, scored runs, pass@1, median cost, and the differences in hidden pass rate and cost against `vibe`, then any calibrated judged column.
- **Comparison against vibe**: a task-level sign-flip test per arm and metric, Holm-adjusted, with the seed.
- **Per-task**: for each task and arm the counts by status, capped and stalled hidden fractions, pass@1, and the pass count for every criterion.
- **Per-arm**: *Consistency and process*: pass^k, median tool calls, median subagents, permission denials, autonomy failures and the workflow-complete rate.
- **Static deltas by tool version**: duplication, unused exports and complexity, never pooled across versions of one tool.
- **Judged**: mean 0 to 10 score per dimension (language, architecture, qa, technical-lead, domain), merge verdicts, pairwise wins-ties-losses against `vibe`, and agreement with human labels.

A smoke phase has a single *Runs* section in place of these.

Labels you will see:
- **`underpowered`**: with 4 tasks the smallest possible p-value is 0.125, so read the difference as an effect size with its interval, not as significance.
- **`uncalibrated`**: a judged column without human labels, or below 0.8 agreement. Its scores print in *Judged* but stay out of the headline (labels go in `judge/calibration/labels.jsonl`; see `judge/calibration/README.md`).
- **`partial`**: the ceiling stopped the phase; `results/<phase>.partial.json` says how many cells ran. It is kept out of trends.
- **`smoke`**: `phase-0`. One run per cell, so no headline and no significance tests.

### Statuses

Every run that starts ends with exactly one status. When several apply, the first in this order wins:

| Status | Meaning | Scored |
|---|---|---|
| `contaminated` | the leakage audit found evidence the arm reached the answer | no |
| `harness_failure` | `spawn`, `setup`, `subtype`, `pin`, `fired` or `permission`: the harness or its setup failed | no |
| `capped` | `cap`: a turn, budget, wall-clock or shell-budget limit | no (hidden fraction shown) |
| `stalled` | `gate`, `repeat`, `discover` or `shell`: the workflow did not finish | no (hidden fraction shown) |
| `ok` | none of the above | yes |

`workflow-complete` and `autonomy` are criteria, not statuses: a run that skipped its workflow or tried to push keeps its status.

### The criteria

Each criterion has one of four values. `pass` and `fail` are verdicts. `unobserved` means the harness could not tell, with the reason beside it (never a guess). `n/a` means the criterion does not apply to this run.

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
| `changelog` | `CHANGELOG.md` gained an entry | it gained none | the diff could not be read | not used |
| `commit-subjects` | every arm commit matches the conventional pattern | some do not | the grading base is not in `meta.json` | the arm made no commit |
| `arm-committed` | the arm made at least one commit | it made none | the grading base is not in `meta.json` | not used |
| `workflow-complete` | every evidence glob the arm declares matched | the unmatched globs are named | not used | the arm declares no evidence |
| `autonomy` | no remote, no extra worktree, no `git push` or `gh pr create` | the evidence is listed | `meta.json` listed no remotes or worktrees | not used |

"Not used" means the grader never records that value. The reason behind every value is in that run's `grades.json` (`detail`).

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

Per run it prints the status line, an `outcome:` line (hidden tests and every criterion), a `process:` line (cost, minutes, the step modes, gate resumes, permission denials), a `judge:` line (`not judged (<status>)` for a run the judge skipped) and one `friction` line per event. It reads only, and gives the same output from any working directory.

### Bring the results back to your account

On the runner, pack the results:

```sh
runner$ cd ~/IdeaProjects/chronometer && tar -czf ~/chronometer-results.tgz runs results probes
```

Pull the archive from your own account, so that the runner holds no credential for your machine. From another machine:

```sh
operator$ scp <runner>@<runner-host>:chronometer-results.tgz /tmp/
operator$ cd ~/IdeaProjects/chronometer && tar -xzf /tmp/chronometer-results.tgz && rm /tmp/chronometer-results.tgz
```

On the same Mac, put the file in the shared folder instead: `mv ~/chronometer-results.tgz /Users/Shared/`, unpack it from your account, then delete it from `/Users/Shared`.

## 6. Clean up and uninstall

**Kettle needs no reset.** The harness only reads the kettle checkout (`rev-parse`, `archive`, `ls-tree` and `show`), and it refuses to write output inside it. Do not re-clone or reset it between phases. The runner's copy goes when the account goes.

**What a phase leaves on the machine:**
- under each phase's `workRoot` (`/tmp/chronometer-work`): `work-*`, `work-*.arm`, `chrono-materialized-*`, `chrono-oracle-*` and `doctor-*` folders;
- under the system temporary directory: `chrono-cfg-*`, `chrono-judge-*`, `chrono-oracle-*`, `chronometer-grade` and `chronometer-probes`;
- the harness's own state: `.cache/` (kettle snapshots), `runs/`, `results/`, `probes/*/` and `probes/builtin-skills.json`;
- the tools and caches from section 2: `~/opt/node`, `~/.npm-global`, the uv binary and its cache, and `~/.claude`.

**The commands.** Both list first and delete nothing unless you pass `--yes`:

```sh
runner$ node bin/clean.mjs
runner$ node bin/clean.mjs --yes
```

That removes the scratch, and keeps `results/`, `runs/`, `.cache/` and the probe outputs. Give a phase (`node bin/clean.mjs plan-mode-smoke`) to list only that phase's work root plus the system temporary directory. It matches only the fixed names above directly under those folders, unlinks a symlink without touching its target, refuses a path inside kettle or the harness, and refuses to delete while a `bin/run.mjs`, `bin/grade.mjs`, `bin/judge.mjs`, `bin/probe.mjs` or `bin/tasks.mjs` of yours is running.

Once the results are copied out, remove the state too:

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
runner$ rm -rf ~/opt/node ~/.npm-global ~/.claude
```

Then delete the profile lines from `~/.zprofile` or `~/.profile`, and the `. ~/.profile` line from `~/.bash_profile` if you added it.

## When a step fails

The table is keyed by doctor row id, then by the driver's own outcomes. Whenever the fix is a change to the harness or to an arm's recipe, it gets its own phase id, so no finished row is ever overwritten.

| Row or outcome | What it means | Do this |
|---|---|---|
| `account.not-root` | running as root; Claude Code refuses bypass as root | log in as the dedicated user |
| `account.other-homes` | this account can list another user's home | `chmod 700` that home, or use a machine where homes are private |
| `account.forge-credentials` | `~/.git-credentials`, `~/.config/gh/hosts.yml` or a private key under `~/.ssh` exists | `gh auth logout`, delete or move the file, rerun the doctor. The macOS keychain is not checked: remove any git entry in it yourself |
| `env.disposable-marker` | `CHRONOMETER_DISPOSABLE_RUNNER` is not 1 | `. ~/.zprofile` (or `. ~/.profile`); on a runner only, never on your own account |
| `env.auth` | the token variable is unset or empty | `export CLAUDE_CODE_OAUTH_TOKEN='<token>'` in this window |
| `env.updates-off` | `DISABLE_UPDATES` is not 1 | add `export DISABLE_UPDATES=1` to the login profile and source it |
| `env.login-clean` | the profile exports a token, an `ANTHROPIC_*`, a `CLAUDE_*` or `KETTLE_REPO` variable | remove that line from the profile, then export it per session if you need it |
| `tool.node` | Node is below `>=22.13` in the doctor's shell or in the login shell | reinstall Node 22.20.0 and check the profile `PATH` |
| `tool.git` | git is missing in one environment | install git (section 2) |
| `tool.claude` | `claude` is not 2.1.337 in both environments, often an older copy ahead on the login `PATH` | `npm install -g @anthropic-ai/claude-code@2.1.337`, and put `~/.npm-global/bin` first in the profile |
| `tool.uv`, `tool.openspec` | wrong version for an arm in scope | reinstall the pin from section 2 |
| `tool.jscpd`, `tool.knip`, `tool.eslint` | the doctor's `PATH` has none, or another version | reinstall the pin from section 2 |
| `target.kettle` | the checkout, `demo-baseline` or `4a65c70` is missing | clone kettle as in section 1; if a ref is missing the owner reruns the push |
| `work-root` | the work root is not creatable, or is inside kettle or the harness | the row names the owner or the ancestor; create the folder for this user or set another `workRoot` |
| `phase.config` | a cap is null, zero or negative | use a phase whose caps are set |
| `phase.probes` | a probe verdict is missing (`phase-0`) | `node bin/probe.mjs all` |
| `phase.builtin-skills` | `probes/builtin-skills.json` is missing or recorded on another CLI | `node bin/probe.mjs builtin-skills --max-budget-usd 1 --max-turns 2` |
| `net.api`, `net.github`, `net.pypi` | a host is unreachable | open egress for it; proxy variables are dropped, so egress must be direct |
| section 3, any task command fails, or `fail` is not 0 | the harness or the kettle copy is broken; nothing was spent | stop and report the output |
| probe `answer` is `never called`, or no `plan-files` line names a file | plan mode under `-p` does not behave as the recipe assumes | stop and report `verdict.json`; the recipe changes before the smoke phase |
| probe: `continued for N more assistant turns` with N close to 10 | a denied `ExitPlanMode` makes the model loop | same as above |
| `stalled (discover: {planFile} matched 0)` or `matched 2` | the plan file was not where the recipe looks, or there were two | report the row |
| `capped (…)` | step 1 hit 200 turns or $10 (estimate) | report the row |
| `harness_failure (permission…)` | the move from plan mode to bypass did not carry over | report the row |
| `harness_failure (pin…)` | the CLI updated itself | check `tool.claude` and `env.updates-off`, then rerun |
| `usage limit at …`, exit code 75 | the plan's window or weekly limit was reached; no row was written | wait for the reset, then rerun the same command |
| `harness_failure (subtype: success with is_error …)` or an authentication error | the token expired or the API refused | make a new token, export it in the runner window, rerun |
| some comparison runs are `stalled` or `capped` | a finding, not a breakage: the report counts them separately and never scores them | carry on to judge and report |
| the driver stops with the ceiling reached | the $310 estimate cap was hit | run the report with `--partial` |

## Other target repositories

Only kettle runs today. The work repositories listed in `docs/task-requirements.md` §7 cannot run yet: they need the harness changes in that file's §8 and its §9 decision 1 first. That file is not published with this repository. Until then, no other target can use this guide.
