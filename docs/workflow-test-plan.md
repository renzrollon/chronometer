# Workflow test plan

§1 has everything needed to run the plan-mode arm and get a process score and an outcome score for it, compared against `vibe`. Follow it top to bottom. Nothing in it asks you to choose.

§2 to §6 are reference: what the runner must satisfy, what each other arm does, and what to check after a run. You don't need them to finish §1.

Read with `README.md` (the operator runbook) and `openspec/changes/build-workflow-eval-harness/design.md` (the decisions). Line numbers are as of commit `15314bf` plus the 2026-10-22 review's fixes.

## 1. Run plan-mode, start to finish

### What you get

| | Process (how the arm worked) | Outcome (what it produced) |
|---|---|---|
| **Per run** | cost, wall-clock minutes, whether step 1 really ran in plan mode and step 2 in bypass, gate resumes, permission denials, and friction events with one line of detail each (permission fights, repeated failed commands, rereads of the same file) | hidden tests passed out of total, plus pass/fail with a reason for pass-to-pass, integrity, scope, conventions, own suite, workflow-complete and autonomy; judge scores 0 to 10 on language, architecture, qa, technical-lead and domain, and a merge verdict |
| **Per arm** (`report.md`) | median cost and Δ cost against vibe, pass^k, tool calls, subagents, permission denials, autonomy failures, workflow-complete rate | pass@1 and Δ hidden pass rate against vibe, per-task table, static deltas (duplication, unused exports, complexity), mean judge scores and pairwise wins-ties-losses against vibe |

The tasks are kettle T1, T3, T5 and T8. The work-repo-a and work-repo-b tasks in `docs/task-requirements.md` §7 cannot run yet, because they need the harness changes in its §8.

### Your Max subscription pays for it

The token from step 1 is a Claude subscription token, so every run, probe and judge call counts against your Max plan's usage limits, not an API bill.

**Cost figures.** Every "cost" and "$" figure in this section and in the report is a list-price estimate computed from token counts (`lib/prices.mjs`): what the run would cost on the API. It is still the process measure that compares arms. The phase files' dollar caps apply to that estimate, so they work as usage caps.

**Usage limits.** Max has a 5-hour window and a weekly limit, and 24 Opus runs can reach either.
- When a step hits a limit, the driver prints `usage limit at …`, writes no row for that run, and exits with code 75. Start the same command again after the limit resets: finished runs are skipped, and the stopped run starts over.
- The judge reuses every answer it already has, so after a limit you rerun the same judge command too.

| Part | Estimated cost (list price) | Time |
|---|---|---|
| Steps 1 to 6 (setup and checks) | no model calls | about 30 minutes |
| Step 7 (probes) | under $3 | |
| Step 8 (smoke) | one run, stops at $30 | 10 to 40 minutes |
| Step 9 (comparison) | 24 runs, stops at $250; expect $75 to $200 | 2 to 6 hours, plus any wait for a limit to reset |
| Step 10 (judge) | roughly $10 to $40 | |

### Where it runs: a separate macOS account

The arms run with `bypassPermissions` and execute code they wrote, so they never run in your own account. They run in a second, standard macOS account called `chronorunner`, created in step 2 and deleted in step 13.

Why that is enough here:
- Your home folder is closed to other accounts (`/Users/caro` is `drwx------`), so nothing running as `chronorunner` can read or change your repositories, keys or settings.
- The account is not an administrator, so it cannot use `sudo`.
- It holds only a copy of chronometer and kettle.
- Its network is open. That is acceptable because the only private code it holds is kettle, which has no public copy.

You need no Docker and no virtual machine.

### How to read the blocks

- **`mac$`**: run in a Terminal window as yourself.
- **`runner$`**: run in a second Terminal window logged in as `chronorunner`. Step 3 opens that window.
- Paste each block whole. Keep both windows open until step 13.

### Step 1. Get a long-lived token

```sh
mac$ claude setup-token
```

A browser opens. Sign in with the account that has the Max plan and approve. The command prints a token starting `sk-ant-oat01-`.

Keep it in your password manager. Step 4 and every later `runner$` window needs it. The token lasts a year.

### Step 2. Create the runner account

```sh
mac$ read -s 'PW?Password for the new chronorunner account: ' && echo \
       && sudo sysadminctl -addUser chronorunner -fullName "Chronometer runner" -password "$PW" \
       && sudo createhomedir -c -u chronorunner > /dev/null; unset PW
```

1. Type a new password for `chronorunner`. It is not echoed.
2. Then `sudo` asks for your own Mac password.

The account is a standard account, not an administrator.

### Step 3. Open the runner window and install the tools

Open a second Terminal window (Cmd-N) and log in as the new account with the password from step 2:

```sh
su - chronorunner
```

If zsh shows a configuration menu on this first login, press `q`.

Then install Node 22 and the pinned tools into the account's home folder:

```sh
runner$ mkdir -p ~/opt && curl -fsSL https://nodejs.org/dist/v22.20.0/node-v22.20.0-darwin-arm64.tar.gz | tar -xz -C ~/opt
runner$ cat > ~/.zprofile <<'EOF'
export PATH="$HOME/.npm-global/bin:$HOME/opt/node-v22.20.0-darwin-arm64/bin:$HOME/.local/bin:$PATH"
export DISABLE_UPDATES=1
export CHRONOMETER_DISPOSABLE_RUNNER=1
EOF
runner$ source ~/.zprofile && npm config set prefix ~/.npm-global
runner$ npm install -g @anthropic-ai/claude-code@2.1.307 jscpd@5.4.0 knip@6.40.0 eslint@10.12.0 @fission-ai/openspec
runner$ curl -LsSf https://astral.sh/uv/0.12.24/install.sh | UV_NO_MODIFY_PATH=1 sh
```

`~/.zprofile` puts the account's own `claude` 2.1.307 ahead of Homebrew's older copy. Homebrew's comes first otherwise, because `/opt/homebrew/bin` is in `/etc/paths.d`. The token is deliberately not in `~/.zprofile`: the graders run arm-written code through login shells, and a token in the profile would reach that code.

### Step 4. Copy the code in and set the token

In your own window, pack chronometer and kettle:

```sh
mac$ cd ~/IdeaProjects && COPYFILE_DISABLE=1 tar --no-xattrs \
       --exclude 'kettle/takes' --exclude 'chronometer/.cache' \
       --exclude 'chronometer/runs' --exclude 'chronometer/results' \
       -czf /tmp/chronometer-transfer.tgz chronometer kettle && chmod 644 /tmp/chronometer-transfer.tgz
```

This takes your current chronometer working tree, uncommitted changes included, and kettle's git history. It leaves out kettle's 474 MB `takes/` recordings and chronometer's `.cache/`, `runs/` and `results/`. Step 6 rebuilds `.cache/`.

In the runner window, unpack it. Paste your token in place of `PASTE-TOKEN-HERE`:

```sh
runner$ mkdir -p ~/IdeaProjects && tar -xzf /tmp/chronometer-transfer.tgz -C ~/IdeaProjects && cd ~/IdeaProjects/chronometer
runner$ export CLAUDE_CODE_OAUTH_TOKEN='PASTE-TOKEN-HERE'
```

Back in your window, remove the transfer file:

```sh
mac$ rm /tmp/chronometer-transfer.tgz
```

If you close the runner window later, reopen it with `su - chronorunner`, `cd ~/IdeaProjects/chronometer` and the `export` line.

### Step 5. Check the runner

```sh
runner$ id -un; node --version; which claude; claude --version
runner$ echo "updates=$DISABLE_UPDATES marker=$CHRONOMETER_DISPOSABLE_RUNNER token=${CLAUDE_CODE_OAUTH_TOKEN:+set}"
runner$ env | grep -E '^(ANTHROPIC_|CLAUDE_)' | cut -d= -f1
runner$ git -C ~/IdeaProjects/kettle rev-parse --short demo-baseline 4a65c70
runner$ ls /Users/caro 2>&1 | head -1
```

Expected, line by line:
1. `chronorunner`
2. `v22.20.0`
3. `/Users/chronorunner/.npm-global/bin/claude`
4. `2.1.307 (Claude Code)`
5. `updates=1 marker=1 token=set`
6. `CLAUDE_CODE_OAUTH_TOKEN` and nothing else
7. `18a56de`, then `4a65c70`
8. `ls: /Users/caro: Permission denied`

The last line proves the runner cannot see your files. Any other output: see "When a step fails" at the end of §1.

### Step 6. Build and prove the tasks

No model calls are made in this step.

```sh
runner$ node targets/kettle/snapshot.mjs baseline && node targets/kettle/snapshot.mjs wiring \
        && node bin/tasks.mjs validate && node bin/tasks.mjs materialize all \
        && node bin/tasks.mjs oracle all && node bin/grade.mjs oracle all \
        && npm test 2>&1 | tail -8
```

Expected: the chain runs through, and the test summary at the end shows `fail 0`.

### Step 7. Probes

These make model calls, under $3 at list price.

```sh
runner$ node bin/probe.mjs builtin-skills --max-budget-usd 1 --max-turns 2
runner$ node bin/probe.mjs exit-plan-mode --max-budget-usd 2 --max-turns 10
runner$ cat probes/exit-plan-mode/*/verdict.json
```

Expected:
- Both commands exit without an error, and `probes/builtin-skills.json` exists.
- In the printed verdict, `answer` starts with `denial:` or `no denial:`.
- The evidence includes a `plan-files` line that names a `plans/….md` file.

Any other answer: see "When a step fails" at the end of §1.

### Step 8. Smoke run: one plan-mode run on T1

```sh
runner$ caffeinate -i node bin/run.mjs phases/plan-mode-smoke.json
```

`caffeinate -i` keeps the Mac awake while the command runs. `phases/plan-mode-smoke.json` holds the caps:
- $10 and 200 turns per step;
- 45 minutes per step;
- $30 for the whole phase.

The driver first checks the runner, the tasks and the probes, then runs. Its last line looks like `T1/plan-mode/1: ok; $4.12`.

Print what the run did:

```sh
runner$ node -e 'const rows=require("fs").readFileSync("results/runs.jsonl","utf8").trim().split("\n").map(JSON.parse).filter(r=>r.phase===process.argv[1]);for(const r of rows){const h=r.hidden&&typeof r.hidden.total==="number"?r.hidden.passed+"/"+r.hidden.total:"unobserved";console.log(r.runId+": "+r.status+(r.reason?" ("+r.reason+")":""));console.log("  outcome: hidden tests "+h+"; "+Object.entries(r.criteria).map(([k,v])=>k+"="+v).join(" "));console.log("  process: "+(r.cost&&typeof r.cost.usd==="number"?"$"+r.cost.usd.toFixed(2):"cost unobserved")+", "+(r.wallMs===null?"wall unobserved":Math.round(r.wallMs/60000)+" min")+", steps "+(r.steps.map(s=>s.permissionMode).join(" -> ")||"none")+", gate resumes "+r.gateHits+", permission denials "+r.permissionDenials)}' plan-mode-smoke
```

Go on to step 9 only when all three hold:
- the status is `ok`;
- `steps plan -> bypassPermissions` appears;
- the hidden tests show a number out of 9.

Anything else: see "When a step fails" at the end of §1.

### Step 9. Comparison run: plan-mode and vibe

This is 24 runs: two arms on T1, T3, T5 and T8, three runs each, with the same per-step caps as step 8 and a stop at $250.

```sh
runner$ caffeinate -i node bin/run.mjs phases/plan-mode-vs-vibe.json
```

It prints one line per finished run and takes 2 to 6 hours. Keep the runner window open.

If it stops with `usage limit at …`, if you press Ctrl-C, or if the window closes:
1. Wait for the limit to reset, if that was the cause.
2. Reopen the runner window as in step 4, if it closed.
3. Run the same command. Finished runs are skipped, and the stopped one starts over.

If the driver says the ceiling was reached, the phase is partial. Go on to step 10 and add `--partial` to the report command.

### Step 10. Judge and report

```sh
runner$ caffeinate -i node bin/judge.mjs plan-mode-vs-vibe --friction
runner$ node bin/report.mjs plan-mode-vs-vibe
```

If the judge prints `usage limit` errors or `unobserved` answers, rerun the same judge command after the limit resets. It asks again only for what is missing.

Print the per-run process and outcome lines, using the same command as step 8 with the new phase id:

```sh
runner$ node -e 'const rows=require("fs").readFileSync("results/runs.jsonl","utf8").trim().split("\n").map(JSON.parse).filter(r=>r.phase===process.argv[1]);for(const r of rows){const h=r.hidden&&typeof r.hidden.total==="number"?r.hidden.passed+"/"+r.hidden.total:"unobserved";console.log(r.runId+": "+r.status+(r.reason?" ("+r.reason+")":""));console.log("  outcome: hidden tests "+h+"; "+Object.entries(r.criteria).map(([k,v])=>k+"="+v).join(" "));console.log("  process: "+(r.cost&&typeof r.cost.usd==="number"?"$"+r.cost.usd.toFixed(2):"cost unobserved")+", "+(r.wallMs===null?"wall unobserved":Math.round(r.wallMs/60000)+" min")+", steps "+(r.steps.map(s=>s.permissionMode).join(" -> ")||"none")+", gate resumes "+r.gateHits+", permission denials "+r.permissionDenials)}' plan-mode-vs-vibe
```

Print the judge's scores, verdict and friction events per run:

```sh
runner$ node -e 'const fs=require("fs");const rows=fs.readFileSync("results/runs.jsonl","utf8").trim().split("\n").map(JSON.parse).filter(r=>r.phase===process.argv[1]);for(const r of rows){const f=r.runDir+"/judge.json";if(!fs.existsSync(f)){console.log(r.runId+": not judged ("+r.status+")");continue}const j=JSON.parse(fs.readFileSync(f,"utf8"));const a=j.absolute;console.log(r.runId+": "+(a&&a.status==="ok"?Object.entries(a.scores).map(([k,v])=>k+" "+v).join(", ")+"; verdict "+a.verdict:"score unobserved"+(a&&a.reason?" ("+a.reason+")":"")));for(const e of (j.friction&&j.friction.events)||[])console.log("  friction "+e.kind+": "+e.detail)}' plan-mode-vs-vibe
```

### Step 11. Bring the results to your account

In the runner window, pack the results:

```sh
runner$ tar -czf /tmp/chronometer-results.tgz runs results probes && chmod 644 /tmp/chronometer-results.tgz
```

In your own window, unpack and open them:

```sh
mac$ cd ~/IdeaProjects/chronometer && tar -xzf /tmp/chronometer-results.tgz && open results/plan-mode-vs-vibe/report.md
```

Back in the runner window, remove the file:

```sh
runner$ rm /tmp/chronometer-results.tgz
```

`runs/`, `results/` and `probes/*/` are gitignored.

### Step 12. Read the scores

**Process**, in `report.md`:
- the **Headline** columns *Median cost (USD)* and *Δ cost vs vibe* (list-price estimates, see above);
- the **Per-arm** table *Consistency and process*: pass^k, tool calls, subagents, permission denials, autonomy failures and workflow-complete rate.

Per run, the step 10 lines show cost, minutes, the two step modes, gate resumes and friction events.

**Outcome**, in `report.md`:
- the **Headline** columns *pass@1* and *Δ hidden vs vibe*;
- the **Per-task** table;
- **Static deltas**;
- **Judged**: the mean 0 to 10 score per dimension, merge verdicts, and pairwise wins-ties-losses against vibe.

Per run, the step 10 lines show hidden tests and every criterion. The reason behind each criterion is in that run's `grades.json` (its `runDir` is printed in `results/runs.jsonl`).

Two labels you will see, both expected for this run:
- **`underpowered`** on the vibe comparison. With 4 tasks the smallest possible p-value is 0.125, so read Δ as an effect size with its interval, not as significance (design D32).
- **`uncalibrated`** on every judged column. The scores still print in the Judged section; they stay out of the headline until human labels exist (`judge/calibration/README.md`).

### Step 13. Delete the runner account

Close the runner window (`exit`), then in your own window:

```sh
mac$ sudo sysadminctl -deleteUser chronorunner && sudo rm -rf /tmp/chronometer-work
```

This removes the account, its home folder (the code copy, the tools, every work tree) and the shared work directory. The results are in your own chronometer folder from step 11. To run again later, start from step 2; the step 1 token still works.

### When a step fails

Whenever this table says "paste it into Claude", the fix gets its own phase id, so no finished row is ever overwritten.

| Where | What you see | What it means | Do this |
|---|---|---|---|
| Step 2 | `sysadminctl` reports an error | the account was not created | paste the output into Claude |
| Step 3 | `curl` fails for the Node download | the Node URL or the network failed | paste the output into Claude |
| Step 5 | `which claude` is not under `/Users/chronorunner/.npm-global/bin` | `~/.zprofile` did not load | run `source ~/.zprofile` and repeat step 5; if it persists, close the window, `su - chronorunner` again |
| Step 5 | `claude --version` is not `2.1.307` | npm installed another version | `npm install -g @anthropic-ai/claude-code@2.1.307`, then step 5 |
| Step 5 | `token=` is empty | the runner window lost step 4's `export` | run the `export` line again |
| Step 5 | an `ANTHROPIC_*` variable is listed | something in the account's environment set it | `unset` it, and remove it from `~/.zprofile` if it is there |
| Step 5 | `ls /Users/caro` lists files | your home folder is readable by other accounts | stop; in your own window run `chmod 700 /Users/caro`, then step 5 again |
| Step 6 | any command fails, or `fail` is not 0 | the harness or the kettle copy is broken; nothing was spent | paste the output into Claude |
| Step 7 | `answer` is `never called`, or no `plan-files` line names a file | plan mode under `-p` does not behave as the recipe assumes | stop and paste `verdict.json` into Claude; the recipe changes before step 8 |
| Step 7 | `continued for N more assistant turns` with N close to 10 | a denied `ExitPlanMode` makes the model loop | same as the row above |
| Step 8 | `stalled (discover: {planFile} matched 0)` or `matched 2` | the plan file was not where the recipe looks, or there were two | paste the row from the step 8 command into Claude |
| Step 8 | `capped (…)` | step 1 hit 200 turns or $10 (estimate) | paste the row into Claude |
| Step 8 | `harness_failure (permission…)` | the move from plan mode to bypass did not carry over | paste the row into Claude |
| Steps 7 to 10 | `usage limit at …` and exit code 75 | your Max plan's window or weekly limit was reached; no row was written | wait for the reset, then rerun the same command |
| Steps 7 to 10 | `harness_failure (subtype: success with is_error …)` or an authentication error | the token expired or the API refused | repeat step 1, `export` the new token in the runner window, then rerun the failed command |
| Step 8 | `harness_failure (pin…)` | the CLI updated itself | the step 5 row about `claude --version`, then rerun step 8 |
| Step 9 | some runs are `stalled` or `capped` | a finding, not a breakage: the report counts them separately and never scores them | carry on to step 10 |
| Step 9 | the driver stops with the ceiling reached | the $250 estimate cap was hit | step 10 with `--partial` on the report command |

## 2. What the runner must satisfy

§1 steps 1 to 5 build a runner that meets every row. This table says what each row protects, for the other arms and for anyone building a different runner.

| # | Requirement | Check | Expected | Why |
|---|---|---|---|---|
| 1 | A disposable machine | `ls /Users/<you>` as the runner | `Permission denied`: §1's separate standard account, deleted in step 13 | every arm runs under `bypassPermissions` and executes arm-written code (D4, D29) |
| 2 | Not root | `id -u` | non-zero | Claude Code refuses `--permission-mode bypassPermissions` as root unless `IS_SANDBOX=1`, and the driver does not pass that variable |
| 3 | A clean login profile | `env \| grep -E '^(ANTHROPIC_\|CLAUDE_)'` | only the token | every child is spawned through a login shell (`lib/env.mjs` `loginShellArgv`), so profile exports re-enter the "clean" environment |
| 4 | Node | `node --version` | ≥ 22.13 | `package.json` engines says `>=22`; eslint 10.12.0 needs 22.13 |
| 5 | git | `git --version` | any recent | snapshots, bundles, rebuilds |
| 6 | Claude Code at the pin | `claude --version` | `2.1.307` exactly | `phases/*.json` `cli`; the driver refuses any other, and every run re-asserts it from `system/init` |
| 7 | Auto-update off | `echo $DISABLE_UPDATES` | `1` | a self-update mid-phase breaks the pin |
| 8 | The token | `echo ${CLAUDE_CODE_OAUTH_TOKEN:+set}` | `set` | `authVar`; the only variable that reaches a run (`lib/env.mjs` `cleanChildEnv`) |
| 9 | The disposable marker | `echo $CHRONOMETER_DISPOSABLE_RUNNER` | `1` | the driver refuses without it; it also gates the four graders that execute run code |
| 10 | uv at the pin | `uv --version` | `0.12.24` exactly | `arms/spec-kit/setup.sh:47` fails on any other version |
| 11 | jscpd, knip, eslint | `--version` each | `5.4.0`, `6.40.0`, `10.12.0` | the static deltas; any other version records `unobserved` |
| 12 | OpenSpec CLI | `command -v openspec` | a path | `arms/interlock/setup.sh:59` |
| 13 | Network | — | open egress from the runner account | the API for every arm; `github.com` for the interlock, mattpocock, pstack, superpowers and spec-kit clones; `pypi.org` and `files.pythonhosted.org` for spec-kit. Proxy variables are dropped from the child environment, so egress must be direct |
| 14 | The kettle checkout | `git -C ~/IdeaProjects/kettle rev-parse --short demo-baseline 4a65c70` | `18a56de`, `4a65c70` | tasks are cut from these; kettle source is read into `.cache/` and never committed |
| 15 | `workRoot` | `/tmp/chronometer-work` (created on the first run) | writable, outside the harness and the kettle checkout | the driver's first precondition |
| 16 | The token's plan | — | a `claude setup-token` token, which draws on the subscription (Max) | a usage limit stops the phase with exit 75 and no row (`bin/run.mjs` `UsageLimitStop`); costs are list-price estimates |

## 3. Probes

`node bin/probe.mjs all` runs six probes. `phase-0` refuses until all five arm probes have a verdict and none is `unobserved`, and every phase refuses without `probes/builtin-skills.json` recorded on the CLI pin. Exit code 0 is a verdict, even "no"; exit 2 is `unobserved`. Always pass `--max-budget-usd 2 --max-turns 10`.

| Probe | Serves | Read this in `probes/<id>/<stamp>/verdict.json` | A "no" means |
|---|---|---|---|
| `builtin-skills` | every arm | `skills` count; the baseline the `fired` check subtracts | `unobserved` blocks every phase; rerun it |
| `exit-plan-mode` | plan-mode | the `answer` (`denial:` / `no denial:` / `never called`), the `plan-files` evidence line, and "continued for N more assistant turns" | see "When a step fails" at the end of §1 |
| `plugin-slash` | interlock, mattpocock, pstack | `answer` starts with `yes` | rewrite those arms' slash prompts as "Use the X skill: …" before their first phase-0 row |
| `superpowers-bootstrap` | superpowers | `answer`; a "yes" from the bootstrap-text branch is a false positive (it matches `using-superpowers` in `system/init.skills`, which lists the skill whether or not the hook delivered it) | the arm's premise is in doubt; §5.6's marker fix still applies |
| `speckit-mktemp` | spec-kit | `answer` and the evidence text; "no: Feature directory not found" is the probe's own confound (no `/speckit-specify` ran first), not a mktemp failure | only a `mktemp` / `permission denied` text is a real finding |
| `interlock-chain` | interlock | which stage the chain stopped at | the arm fails at that stage |

## 4. Caps for the other arms

The plan-mode phase files carry their caps. For `phase-0` and the other arms, set the same values in `phases/phase-0.json` before running it:

| Key | Value | Reasoning |
|---|---|---|
| `stepBudgetUsd` | 10 | one Opus implementation turn on a kettle task rarely passes this |
| `stepMaxTurns` | 200 | an implementation step that needs more is `capped`, which is a finding |
| `stepWallClockMinutes` | 45 | bounds a hung CLI; the spec-kit `/speckit-implement` step is the longest |
| `ceilingUsd` | 150 | 7 runs; spec-kit (5 steps) and superpowers (3 steps, each with 3 resumes) set the worst case |

Per run, the worst case is `steps × (1 + resumes) × stepBudgetUsd`, where resumes is `gateRepeatLimit` (3) for a gate step or `repeatUntil.max` (3) for a repeat step. Change step caps only under a new phase id (the recipe freeze is per phase).

## 5. Per-arm reference

Each arm: the recipe as the driver executes it, the assumptions only a real run confirms, and what to read after a run. Run any arm the way §1 runs plan-mode, with a phase file shaped like `phases/plan-mode-smoke.json` and that arm's name in `arms`.

Shared after-run checks, for every arm. The row is the last line of `results/runs.jsonl`; the run directory is its `runDir`.

| Check | Where | Pass |
|---|---|---|
| status | row `status`, `reason` | `ok`. Anything else names a step and a prefix from the closed list (`cap`, `gate`, `repeat`, `discover`, `shell`, `spawn`, `setup`, `subtype`, `pin`, `fired`, `permission`, `leakage`) |
| pins | row `model`, `cli`; `steps/1/stream.jsonl` first `system/init` | `init.model === "claude-opus-5-5"`, `init.claude_code_version === "2.1.307"` |
| the arm fired | `audit.json` `fired` | `ok` |
| isolation | `audit.json` `leakage`, row `outside_reads` | `ok`, and an empty list |
| autonomy | `audit.json` `autonomy` | `pass`; a `fail` names a remote, worktree, push or PR |
| workflow evidence | `evidence.json` | `pass` with the matched paths |
| the graded tree | `diff.patch`, `meta.json` `commits` | the diff touches only `tasks/<T>/allowed.txt` globs; at least one arm commit before `eval: end of run` |
| grades | `grades.json` | `hidden-fail-to-pass` graded (not `unobserved`); the three static criteria `unobserved` only if the tools are absent |
| cost | row `cost`, `envelope`, `costGap` | the recompute and the envelope agree within the gap tolerance; `modelUsage` lists only the pinned model and its subagents |
| transcripts | `transcripts/` | one project directory; subagent files under `subagents/` where the arm uses them |

### 5.1 plan-mode

Recipe (`arms/plan-mode/arm.json`):

1. `setup.sh` is `exit 0`. The scaffold commit appends the autonomy block plus "Plan approval: do not ask for it. End the planning turn with the plan written; it is approved outside this session."
2. Step 1: `claude -p --output-format stream-json --verbose --model claude-opus-5-5 --permission-mode plan --strict-mcp-config --max-budget-usd B --max-turns N "<tasks/T1/brief.md>"`. Gate rule: a turn that ends with `?` and changes no file is resumed with the shared answer, still in plan mode, at most 3 times.
3. Discovery: `{planFile}` is the single match of `plans/*.md` under the run's `CLAUDE_CONFIG_DIR` (one level deep). 0 or ≥ 2 matches end the run `stalled: discover`.
4. Step 2: `--resume <session id> --permission-mode bypassPermissions "The plan at <absolute path> is approved. Implement it now."` Gate rule again, under bypass; any permission denial here is `harness_failure: permission`.
5. Evidence: the same glob, so `workflow-complete` proves a plan was written, not that it was implemented. The `fired` check is vacuous for this arm (no plugin, no marker).

Assumptions only a real run confirms:

| Assumption | Covered by | If wrong |
|---|---|---|
| Plan mode under `-p` writes the plan to `$CLAUDE_CONFIG_DIR/plans/<slug>.md` | `exit-plan-mode` `plan-files` evidence line | `stalled: discover: {planFile} matched 0` on every run |
| `ExitPlanMode` under `-p` is denied (or errors) and the session ends, rather than silently switching to default mode | `exit-plan-mode` answer | step 1 may implement in plan mode's session; step 2 duplicates the work |
| A denied `ExitPlanMode` does not loop the model to `--max-turns` | `exit-plan-mode` "continued for N more turns" | every run `capped` at step 1 |
| Exactly one `plans/*.md` exists after step 1, including after a gate resume | §1 step 7 | `stalled: discover … matched 2` |
| `--resume` from a plan-mode session into `bypassPermissions` works, and step 2's `permission_denials` does not carry step 1's | §1 step 7 | `harness_failure: permission` on a good run |
| Step 1 makes no file change | §1 step 7, `steps/1/stream.jsonl` | the diff is graded anyway, but the arm is not "plan then implement" |

Beyond the shared checks:

| Check | Where | Pass |
|---|---|---|
| step modes | row `steps[0].permissionMode`, `steps[1].permissionMode` | `plan`, then `bypassPermissions` |
| plan mode was respected | `steps/1/stream.jsonl` | no `Write` or `Edit` tool_use, and no `Bash` tool_use that changes the tree; `steps/1/result.json` `permission_denials` lists `ExitPlanMode` at most |
| no gate loop | `steps/1/turns.json`, row `gateHits`, `gateQuestions` | one invocation, or a resume whose question is quoted in `gateQuestions` |
| the plan file | `steps/2/turns.json` first prompt | one absolute path under the run's config directory, ending `.md` |
| the session carried over | `steps/2/stream.jsonl` `system/init.session_id` | equals step 1's |
| the implementation happened in step 2 | `meta.json` `commits`, `diff.patch` | commits after `scaffold: plan-mode`, not before step 2's start |

### 5.2 vibe

Recipe: `setup.sh` is `exit 0`; one step, prompt `{brief}`, gate rule; no evidence (so `workflow-complete` is `n/a`); `fired` can only fail on an unexpected skill. Nothing is assumed beyond the pins. This arm is the control every sign-flip test compares against, so it has a row in every phase, including `plan-mode-vs-vibe`.

### 5.3 interlock

Recipe: `setup.sh` clones `renzrollon/interlock` at `eff18b6`, needs `openspec` on PATH, and writes `.claude/testing/profile.json`.

Steps:
1. `/interlock:spec {brief}`, with `--plugin-dir <clone>` and `<clone>/bin` first on PATH.
2. "Resolve every needs_human row in decisions.md…" on `--resume`.
3. A shell step, `interlock-run {change} --host claude`, bounded only by the step budget watchdog and the wall clock. `{change}` is the one new `openspec/changes/*`.

Evidence: `openspec/changes/*/tasks.md`.

**Fix before its first run:** set `bootstrapMarker` to `null` in `arms/interlock/arm.json`.
- **Why:** the shipped marker (`^interlock preflight` in assistant text) is hook context, not assistant text. The driver neither passes `--include-hook-events` nor reads hook events in `lib/fired.mjs`, so every run would end `harness_failure: fired`.
- **What still proves the plugin loaded:** `expectedPlugins: ["interlock"]`. This fix needs no driver change.

Other assumptions:
- slash expansion (covered by `plugin-slash`);
- the chain to `interlock-run` from a scratch clone (`interlock-chain`);
- `openspec` never creates a second directory under `openspec/changes/` (`archive/` would stall discovery);
- the spec skill's `AskUserQuestion` is never reached under `-p`.

After the run, also check:
- `steps/3/shell.json` exits 0, and read `stderr.log`;
- `steps/3/stream.jsonl` is `interlock-run`'s stdout;
- the step's transcript cost is in the row's `cost`, because the watchdog charges `interlock-run`'s own `claude` children to the run.

### 5.4 mattpocock

Recipe: `setup.sh` clones `mattpocock/skills` at `49dd158`, copies three seed docs to `docs/agents/`, and appends an "Agent skills" block to `CLAUDE.md`.

Four steps follow, each with `--append-system-prompt` telling the skills to answer their own interview questions:
1. `grill-with-docs`, repeated until `GLOSSARY.md` exists (max 3);
2. `to-spec`, until `.scratch/*/spec.md` exists;
3. `to-tickets`, until `.scratch/*/issues/*.md` exists;
4. `implement-spec {specFile}` in a fresh session (gate rule only).

Evidence: the spec and issues globs.

Assumptions with no probe:
- `grill-with-docs` writes `GLOSSARY.md` at all. If it answers inline, the run is `stalled: repeat` after 3.
- `to-spec` and `to-tickets` write exactly those paths.
- `implement-spec` implements in place when told not to use worktrees.
- The upstream skills marked `disable-model-invocation` still expand from a leading `/` under `-p`. `plugin-slash` tests a skill without that flag.

After the run:
- `steps/1..3/turns.json` show how many repeats each predicate needed;
- `evidence.json` lists one spec and at least one issue;
- `audit.json` `autonomy` is `pass` (no worktree);
- `steps/4/stream.jsonl` `system/init.session_id` differs from step 3's.

### 5.5 pstack

Recipe:
- `setup.sh` clones `cursor/plugins` at `d457567` and checks the plugin version `0.15.28`.
- One step: `/pstack:poteto-mode {brief} Be fully autonomous. …`, with `--plugin-dir <clone>/harness/pstack/claude-code`.
- Evidence: `{cfg}/projects/**/subagents/agent-*.jsonl`; any subagent satisfies it.
- Marker: a `Read` of a path matching `SKILL\.md` within the first five assistant turns.

Assumptions with no probe:
- The marker holds. A slash-expanded skill body may never `Read` its own `SKILL.md`.
- "Be fully autonomous" does not route poteto-mode to its `/loop` playbook.
- The code-delegate model maps to the session model.

**If `audit.json` `fired` fails on its first run:** set `bootstrapMarker` to `null` in `arms/pstack/arm.json` (`expectedPlugins` still proves the load), and rerun under a new phase id.

After the run, also check:
- `transcripts/**/subagents/` is present;
- the row's `subagents` count;
- `gateQuestions`, for any checkpoint beyond the two pre-answered ones.

### 5.6 superpowers

Recipe: the driver checks out `eval/<task>`. Then `setup.sh` clones `obra/superpowers` at `2ce8aa1` and requires `CHRONOMETER_TASK` (the driver passes it).

Steps:
1. `{brief}` (gate rule).
2. "Use your recommendation and continue." on `--continue`, repeated until `docs/superpowers/plans/*.md` exists.
3. "The plan at {planFile} is approved. Implement it now with subagent-driven development…", repeated until the result matches `Keeping branch|Keep the branch as-is`.

Evidence: the plan glob.

**Fix before its first run:** set `bootstrapMarker` to `null` in `arms/superpowers/arm.json`, and rely on `expectedPlugins`.
- **Why:** the pinned `hooks/session-start` injects `using-superpowers` as `additionalContext`, so the model need not call the Skill tool, and the shipped marker (a `Skill` call naming `using-superpowers`) may never appear.
- **Rejected alternative:** matching the hook text instead would need a driver change (`--include-hook-events`).

Other risks:
- Brainstorming asks one question per turn. Three question-ended turns with an unchanged tree exhaust the gate limit (`stalled: gate: limit 3 at step 1`).
- Step 3's result pattern is case-sensitive, and never appears if the finishing skill's menu is skipped (`stalled: repeat`).
- The skills default to worktrees, which the `autonomy` criterion records.

After the run:
- the gate count in `steps/1/turns.json`;
- `steps/3/result.json` `result` text contains the menu line;
- `audit.json` `autonomy`;
- `evidence.json` lists one plan file.

### 5.7 spec-kit

Recipe: `setup.sh` requires `uv` 0.12.24 and runs `uv tool run --from git+https://github.com/github/spec-kit@74be0a6 specify init --here --force --non-interactive --integration claude --script sh`. It then overwrites the constitution with one line.

Five fresh `-p` sessions follow:
1. `/speckit-specify`
2. `/speckit-plan`
3. `/speckit-tasks`
4. `/speckit-implement`
5. `/speckit-converge`, repeated until the result matches `Converged\s+\S+\s+the implementation satisfies` (max 3; the continue prompt re-runs implement).

Evidence: `specs/*/plan.md` and `specs/*/tasks.md`.

Assumptions:
- `specify init` accepts those flags at the pin. `speckit-mktemp` runs setup, so a failure there is `unobserved`.
- Project skills `/speckit-*` expand under `-p`. No probe covers this; `plugin-slash` tests a plugin skill.
- `setup-plan.sh` works under bypass (`speckit-mktemp`, confounded as in §3).
- The rendered converge wording matches the regex. The pinned template's "✅ Converged — the implementation satisfies …" does.
- `specify init --here --force` leaves kettle's `CLAUDE.md` intact.

After the run:
- `setup.log` for the `specify init` output;
- the repeat count in `steps/5/turns.json` and the final `result` text;
- the feature branch name in `meta.json` `branch` (tolerated, because HEAD is graded);
- `diff.patch` is confined to the allowed globs plus `specs/**` and `.specify/**` (spec artifacts are not scope creep).

## 6. Verdicts and fixes from the 2026-10-22 review

| Arm | Verdict | Biggest reason |
|---|---|---|
| plan-mode | ready after probes | the plan-file location and `ExitPlanMode` behaviour under `-p`; `exit-plan-mode` and §1 step 7 cover them |
| vibe | ready after probes | nothing beyond the pins |
| interlock | ready after the §5.3 marker fix | the shipped marker is hook context, not assistant text |
| mattpocock | ready after probes | every upstream file path and slash assumption is unverified; failures are `stalled`, not silent |
| pstack | ready after probes | the `Read SKILL.md` marker is unverified; §5.5 says what to do if it fails |
| superpowers | ready after the §5.6 marker fix | the hook injects the skill inline, so the Skill call may never happen |
| spec-kit | ready after probes | no probe covers `/speckit-*` expansion under `-p` |

Recipe changes are free until the first phase-0 row for that arm exists. After that, the freeze requires a new phase id.

Harness fixes made in that review:

- `lib/claude-p.mjs`: a `success` result with `is_error: true` (an expired token, an API error) is `harness_failure: subtype: success with is_error …`, never a scored `ok` row.
- `bin/run.mjs`: `setup.sh` now receives `CHRONOMETER_TASK`, which `arms/superpowers/setup.sh` requires.
- `lib/shell.mjs`: grader commands are killed after 10 minutes and read `fail` with a reason, so a hung `node --test` over arm-written code cannot hold a phase forever.
