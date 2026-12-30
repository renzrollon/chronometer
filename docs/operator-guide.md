# Operator guide

This guide runs the next comparison, the third spec-backed phases, from an empty account to a finished report and back to a clean machine. Follow sections 1 to 6 in order. Other phases are at the end.

`owner$` is the owner's machine, `operator$` is an administrator on the runner's machine, and `runner$` is the runner account. `README.md` is the reference for the driver, the caps and the outcomes.

## What you need

- **A token.** Run `claude setup-token` on your own machine and keep the result in your password manager. It starts `sk-ant-oat01-` and lasts a year.
- **The targets token**: a read-only GitHub token of the private targets repository (section 1).
- **The stored runs of `spec-backed`**, with their rows, on the runner. The check of the review reads them (section 4).
- **A runner you can throw away**: a standard macOS account, or a fresh Linux machine with a non-root user. The arms run commands with no permission prompt, so never use your own account.
- **Direct network access** to `api.anthropic.com` and `github.com`, and to `nodejs.org` and `registry.npmjs.org` while you install. The next run has `spec-kit`, so it also needs `pypi.org` and `files.pythonhosted.org`.

### The next run

Two phases, `spec-backed-3-control` and then `spec-backed-3`. Two cheaper steps come before them, and a review of the answers comes after them.

| Step | Arms | Keep the living specs | Tasks | Runs | Estimated cost | Estimated time | Stops at |
|---|---|---|---|---:|---:|---:|---:|
| `spec-backed-control`, the control of the first comparison | `openspec`, `interlock` | none | `griddle-7-2`, `griddle-8` | 4: one of each | about $40 | about 2 hours | $150 |
| Check of the review | | | `griddle-7-2`, `griddle-10` | 13 stored answers | about $70 | not measured | `--ceiling-usd` |
| `spec-backed-3-control` | `openspec`, `interlock` | none | `griddle-10`, `griddle-11` | 8: two of each | about $80 | about 4 hours | $200 |
| `spec-backed-3` | `vibe`, `plan-mode`, `openspec`, `interlock`, `spec-kit`, `superpowers` | `openspec`, `interlock` | the same | 16: two of `openspec` and `interlock`, one of the others | about $150 | about 8 hours | $400 |
| Review of the test's answers | | | the same | 16 answers | about $90 | not measured | `--ceiling-usd` |

The living specs are the files in griddle's `openspec/` folder. They state the rules that the application already has. `openspec` and `interlock` are built on such files, so in the comparison they keep them, and the other four arms start from a copy without the folder. Both controls run `openspec` and `interlock` without it too. The one test of this comparison sets those two arms with the specs against the same two arms without them.

[The plan](spec-backed-3-plan.md) was fixed before the first run: read it before you change anything here. It says what the test can show, how each result is read, and what the review has to pass before its count is used.

**Both phases need `tasks/griddle-10/` and `tasks/griddle-11/` on `main`.** If either is missing, stop: the driver refuses both phases, and nothing here should be paid for.

The estimates are scaled from the 13 runs of `spec-backed` and its four judge calls, not measured. A review may cost twice its figure: the first calls of the check give the price. Together it is about $430. Dollars are list prices. With a subscription token you pay in usage limits, not a bill.

**Held the same for every arm:** Opus 5.6 at high effort, Claude Code 2.1.354, the same brief, a clean snapshot, an empty Claude config, no human input, the same caps and the same graders. One exception: interlock's `ship` step starts Claude itself and keeps its own effort. What is not the same, on purpose, is the living specs: the report of the comparison labels every table `unequal inputs`.

## 1. Get the code

chronometer is public and holds everything except the targets. The targets' source and hidden tests are in the private repository `renzrollon/chronometer-targets`, one bundle per target (`kettle.bundle`, `griddle.bundle`). The setup script fetches that repository and takes each target from it. You never copy a file to the runner.

**Owner, once: a read-only token for the runner.** On GitHub, open Settings, Developer settings, Fine-grained tokens, and generate a token whose repository access is `renzrollon/chronometer-targets` only, with the permission Contents set to read-only. Keep it in your password manager beside the Claude token. The runner types it once, for the setup script, which passes it to one git call and stores it nowhere.

**Owner, after a task changes: publish the bundles.** Only needed when a task's commits change, for example after a hidden test was repaired (section 4). The command that adopts new tasks publishes them itself, with the `review/` folder that the check reads. Use your own path if a checkout is elsewhere.

```sh
owner$ cd ~/IdeaProjects/chronometer-targets
owner$ git -C ~/IdeaProjects/kettle bundle create "$PWD/kettle.bundle" --all
owner$ git -C ~/IdeaProjects/griddle bundle create "$PWD/griddle.bundle" --all
owner$ git commit -am "bundles: <what changed>" && git push
```

**Runner, new account:** create it first (section 2), then clone chronometer.

```sh
runner$ git -c credential.helper= clone https://github.com/renzrollon/chronometer.git ~/IdeaProjects/chronometer
```

**Runner, existing account:** back up first, because the reset drops local commits. Do not pull: the clone may predate a rewritten history.

```sh
runner$ cd ~/IdeaProjects/chronometer
runner$ tar -czf ~/chronometer-results-$(date +%F).tgz runs results probes
runner$ git fetch origin && git reset --hard origin/main
```

Keep `probes/`: a verdict still counts while the arm's recipe and the CLI are unchanged. The doctor names the probes that are missing (section 3). Target checkouts made by an earlier setup stay: the setup fetches the tags they lack from the bundles, and never touches their branches or files.

If you used the GitHub CLI, log out with `gh auth logout`. An arm could use a stored credential to fetch the answers. The doctor checks this. It also checks the targets: `target.kettle` needs `demo-baseline` at `18a56de` and the commit `4a65c70`, and `target.griddle` needs every commit a griddle task starts from.

## 2. Install the tools

### Pins

| Tool | Pin |
|---|---|
| Claude Code (`claude`) | 2.1.354 for the next run, the fair tasks and the two open-tasks phases on Opus 5.6, the first release with that model; 2.1.337 for every other phase. The setup script installs the one its phase pins |
| Node.js | 22.20.0 installed; the harness floor is 22.13 |
| Node.js for griddle | 26.0.0 |
| Node.js for kettle | 20.0.0, met by the Node above |
| OpenSpec CLI (`openspec`) | 2.3.0 |
| uv (spec-kit only) | 0.12.24 |
| jscpd | 5.4.0 |
| knip | 6.40.0 |
| eslint | 10.12.0 |
| eslint-plugin-sonarjs | 4.2.3 |
| @typescript-eslint/parser | 8.76.0 |
| typescript | 6.0.3 |

### Create the account

On macOS, as an administrator:

```sh
operator$ read -s 'PW?Password for the new chronorunner account: ' && echo \
       && sudo sysadminctl -addUser chronorunner -fullName "Chronometer runner" -password "$PW" \
       && sudo createhomedir -c -u chronorunner > /dev/null; unset PW
operator$ su - chronorunner
```

On Linux, with `dnf` and `procps-ng` in place of `apt-get` and `procps` where they apply:

```sh
operator$ sudo apt-get update && sudo apt-get install -y git curl ca-certificates tar procps
operator$ sudo useradd -m -s /bin/bash chronorunner && sudo passwd chronorunner
operator$ sudo -iu chronorunner
```

Run `chmod 700 ~` in the runner account and in your own, so that neither can read the other.

### Run the setup script

`spec-backed-3` holds every arm and both tasks of the next run. So the setup script, the doctor and the probes run for `spec-backed-3`, and that covers `spec-backed-3-control` too. The control of the first comparison has older tasks, and section 3 sets it up.

Type the targets token when asked. It is passed to this one command and gone when it ends.

On macOS (zsh):

```sh
runner$ cd ~/IdeaProjects/chronometer
runner$ read -rs 'T?Targets token: ' && echo && CHRONOMETER_TARGETS_TOKEN=$T sh setup.sh spec-backed-3; unset T
```

On Linux (bash):

```sh
runner$ cd ~/IdeaProjects/chronometer
runner$ read -rsp 'Targets token: ' T && echo && CHRONOMETER_TARGETS_TOKEN=$T sh setup.sh spec-backed-3; unset T
```

The script clones the targets repository to `~/IdeaProjects/chronometer-targets` (or updates it), takes each target from its bundle there, installs the tools at their pins, writes the login profile, installs griddle's dependencies, and builds and grades every task of the phase. A target checkout that exists but lacks a task's commits gets them fetched from the bundle. It skips what is already done, so you can run it again. `--dry-run` only prints the plan. `--source <target>=<bundle file or folder>` overrides the repository for one target.

- It asks you to type `disposable` and for a yes to its plan. Without the token and without the repository, it asks for the source of a target it cannot find (a bundle file or a folder, never a URL).
- It does not create the account, does not ask for the token and runs nothing that costs.
- It is done when the list *For you to do* says `nothing`. *Left for the run* names the token and the probes.

Then open a new login window, because the profile takes effect there.

### The token, per session

Do this in every runner window. The token is never written to a file or to the shell history. Never put it in the login profile, and never put a git-host token, `CHRONOMETER_TARGETS_TOKEN`, `KETTLE_REPO` or `GRIDDLE_REPO` there either: the arms would see it. The doctor fails the account if the profile adds one.

On macOS (zsh):

```sh
runner$ read -rs 'CLAUDE_CODE_OAUTH_TOKEN?Token: ' && export CLAUDE_CODE_OAUTH_TOKEN; echo
```

On Linux (bash):

```sh
runner$ read -rsp 'Token: ' CLAUDE_CODE_OAUTH_TOKEN && export CLAUDE_CODE_OAUTH_TOKEN; echo
```

## 3. Check the runner

The doctor spends nothing. It prints one row per requirement, with a fix for each `fail`.

```sh
runner$ cd ~/IdeaProjects/chronometer
runner$ node bin/doctor.mjs --network spec-backed-3
```

Only `phase.probes` and `phase.builtin-skills` may fail at this point. If they do, run the probes below. They make model calls, and the four chains each do one small task. A verdict that the runner already holds still counts while the arm's recipe and the CLI are unchanged, and the six recipes are those of `spec-backed`. No phase ceiling covers a probe; [the packs comparison](#the-packs-comparison) gives the worst case of the pack chains.

```sh
runner$ node bin/probe.mjs builtin-skills --phase spec-backed-3 --max-budget-usd 1 --max-turns 2
runner$ node bin/probe.mjs project-skill --phase spec-backed-3
runner$ node bin/probe.mjs plugin-slash --phase spec-backed-3
runner$ node bin/probe.mjs openspec-chain --phase spec-backed-3 --max-budget-usd 10 --max-turns 200 --timeout-minutes 45
runner$ node bin/probe.mjs interlock-chain --phase spec-backed-3 --max-budget-usd 10 --max-turns 200 --timeout-minutes 45
runner$ node bin/probe.mjs spec-kit-chain --phase spec-backed-3 --max-budget-usd 10 --max-turns 200 --timeout-minutes 45
runner$ node bin/probe.mjs superpowers-chain --phase spec-backed-3 --max-budget-usd 10 --max-turns 200 --timeout-minutes 45
runner$ node bin/doctor.mjs spec-backed-3
```

Go on when no row fails. Then set up the control of the first comparison, which has other tasks. Type the targets token again. In bash, write the first part as `read -rsp 'Targets token: ' T`, as in section 2.

```sh
runner$ read -rs 'T?Targets token: ' && echo && CHRONOMETER_TARGETS_TOKEN=$T sh setup.sh spec-backed-control; unset T
runner$ node bin/doctor.mjs spec-backed-control
```

The probes above count for it too: its two arms have the same recipes.

## 4. Run a phase

The driver is the eval. For each run it starts the arm on a throwaway copy of the target, grades the result as soon as the arm finishes, and writes one row. You implement nothing in kettle or griddle before, during or after a phase.

Order: probes, smoke phase (a control), comparison phase, planted faults, the review and its grid where other phases have the judge, report.

**The group judge is not part of this run.** The review and the grid take its place in this comparison.

**1. Run the control of the first comparison.** It never ran, and it is the cheapest thing that can end the plan. `caffeinate -i` keeps a Mac awake; leave it out on Linux.

```sh
runner$ caffeinate -i node bin/run.mjs spec-backed-control
runner$ node bin/report.mjs spec-backed-control
runner$ node bin/summary.mjs spec-backed-control
```

- **Read it for one thing:** whether `openspec` and `interlock` each do their whole workflow from a tree without the `openspec/` folder. `workflow-complete` shows it.
- **Its rows count in nothing** of `spec-backed-3`.
- **A run did not do its workflow: stop there.** The plan's test needs both arms on both sides. Settle it before anything else is paid for, and change the plan before any row of `spec-backed-3-control`.

**2. Check the review.** The review counts problems in answers, and the check says how far that count can be trusted. It reads 13 answers that exist already. It decides one setting, `reviewedProblems` in `phases/spec-backed-3.json`.

First put the private inputs in place. The setup script brought them with the bundles, in the `review/` folder of the private targets repository: the checklists, the packed answers and three lists of answers.

```sh
runner$ cd ~/IdeaProjects/chronometer
runner$ mkdir -p .cache/review && cp -R ~/IdeaProjects/chronometer-targets/review/. .cache/review/
runner$ grep -c '"phase":"spec-backed"' results/runs.jsonl
```

The last command must print 13. The stored runs of `spec-backed` must lie under `runs/`, with their rows in `results/runs.jsonl`, on the machine where the check runs. If they do not, copy `runs/` and `results/` back from the archive first.

Then count the answers and the calls. This sends nothing. It must name 6 answers of `griddle-7-2` and 7 of `griddle-10`.

```sh
runner$ node bin/review.mjs spec-backed --dry-run --ceiling-usd 70 --every-run --tasks griddle-7-2 --arms vibe,plan-mode,openspec,interlock,spec-kit --review-model claude-fable-5-1
runner$ node bin/review.mjs spec-backed-3 --dry-run --ceiling-usd 80 --answers .cache/review/griddle-10-check.json --review-model claude-fable-5-1
```

`superpowers` is left out, because its misses on `griddle-7-2` were the test's fault. Now the paid reviews. Each ceiling is about twice the estimate.

```sh
runner$ caffeinate -i node bin/review.mjs spec-backed --ceiling-usd 70 --every-run --tasks griddle-7-2 --arms vibe,plan-mode,openspec,interlock,spec-kit --review-model claude-fable-5-1
runner$ caffeinate -i node bin/review.mjs spec-backed-3 --ceiling-usd 80 --answers .cache/review/griddle-10-check.json --review-model claude-fable-5-1
```

Then both grids and the cards. A grid runs every probe of the reviews on every answer of the task, and calls no model.

```sh
runner$ node bin/grid.mjs spec-backed --dry-run --tasks griddle-7-2 --answers .cache/review/griddle-7-2-reference.json
runner$ node bin/grid.mjs spec-backed-3 --dry-run --answers .cache/review/griddle-10-check.json --listed-only
runner$ caffeinate -i node bin/grid.mjs spec-backed --tasks griddle-7-2 --answers .cache/review/griddle-7-2-reference.json
runner$ caffeinate -i node bin/grid.mjs spec-backed-3 --answers .cache/review/griddle-10-check.json --listed-only
runner$ node bin/cards.mjs draw spec-backed
```

**How long a grid takes.** Read the number of cells from the grid's dry run. Each cell is one start of the target's runner on a fresh copy. A stopped grid goes on where it stopped: run the same command again.

The owner reads `results/spec-backed/cards/cards.md`, about half an hour for 16 cards, and writes `real`, `not-real` or `unsure` for each in `marks.json` beside it. Do not open `key.json` before that. Then score them:

```sh
runner$ node bin/cards.mjs score spec-backed
```

The plan fixes five thresholds:

| Threshold | Read from |
|---|---|
| 1. At least 6 of every 10 accepted probes reached a result on the answer they were written for | each of the two grids by itself, its `probes:` line |
| 2. At least half of the planted answers are found | the grid of `griddle-10`, `planted answers found` |
| 3. At least half of the unmet behaviours are found by both | the grid of `griddle-7-2`, `unmet behaviours found by both` |
| 4. The two good answers hold at most two reviewed problems together | the grid of `griddle-10`, its two `good answer` lines |
| 5. At least six counted cards are decided, and three quarters of those are `real` | the cards of `griddle-7-2`, the `counted` line of the score |

- **A review did not finish, or a grid is incomplete.** Repeat the review command until no line says `unobserved`, then the grid command until its grid is complete, and read the threshold then. Stored replies are used again and cost nothing.
- **All five are met.** The owner sets `reviewedProblems` to `measure` in `phases/spec-backed-3.json`, commits it to `main`, and the runner fetches it as in section 1. Do this before the first row of either phase, or not at all.
- **A threshold is not met, or stays unread only because a call cannot be sent.** Leave `reviewedProblems` as `leads`. Both phases run all the same, because the plan's one test does not need the count.

**3. Run the control.** `openspec` and `interlock` start from a copy without the `openspec/` folder, twice on each task. Settle the tests, the checklists, the caps and the recipes before its first row.

```sh
runner$ node bin/doctor.mjs spec-backed-3-control
runner$ caffeinate -i node bin/run.mjs spec-backed-3-control
runner$ caffeinate -i node bin/mutation.mjs spec-backed-3-control
runner$ node bin/report.mjs spec-backed-3-control
runner$ node bin/summary.mjs spec-backed-3-control
```

`bin/mutation.mjs` makes no model call. It runs each arm's own tests on small planted faults and must come before the report. On griddle it takes a while: 40 faults a run, one at a time.

**4. Read the control before you go on.** Check that every run of `openspec` and of `interlock` did its whole workflow from such a copy, and that the runs could be graded. Leave the reading of single unmet behaviours until both phases are complete (step 7).

- **`workflow-complete`** must pass: the workflow's files are there and its task list is checked.
- **`scope`** counts what these runs write under `openspec/` as their own files, so that does not fail it. If it fails, the reason names other files.
- **An arm cannot work from such a copy.** That is a finding, and you settle it before the comparison. Do not change the arm's recipe once a phase has rows for it.
- **A run left most behaviours of a task unmet.** Suspect the test's own preparation first: that is what went wrong with `griddle-7-2`. Settle it before `spec-backed-3` starts. If the test is repaired, the control starts again under a new id.
- **How well an arm did changes nothing.** No arm leaves `spec-backed-3` because of the control, and no round is added to either phase later; [the plan](spec-backed-3-plan.md) says why.
- **After either phase has rows, do not change a test, a cap, a recipe, a task, a checklist or `reviewedProblems`.** It would be fitted to the arms' answers.
- **The control is compared with `spec-backed-3` by the one test the plan names.** The report of `spec-backed-3` holds it. Do not compare them by hand before that.

**5. Run the comparison and its planted faults.** Start it right after the control, so that the two sides differ little in time.

```sh
runner$ node bin/doctor.mjs spec-backed-3
runner$ caffeinate -i node bin/run.mjs spec-backed-3
runner$ caffeinate -i node bin/mutation.mjs spec-backed-3
```

**6. Review the sixteen runs of the test, run the grid and write the report.** They are every run of the control, and every run of `openspec` and `interlock` in the comparison. `references.json` holds the reference answer of each task.

```sh
runner$ caffeinate -i node bin/review.mjs spec-backed-3-control --ceiling-usd 90 --every-run --review-model claude-fable-5-1
runner$ caffeinate -i node bin/review.mjs spec-backed-3 --ceiling-usd 90 --every-run --arms openspec,interlock --review-model claude-fable-5-1
runner$ node bin/grid.mjs spec-backed-3 --dry-run --answers .cache/review/references.json
runner$ caffeinate -i node bin/grid.mjs spec-backed-3 --answers .cache/review/references.json
runner$ node bin/report.mjs spec-backed-3
```

A grid counts nothing until all eight runs of its task are reviewed. If a review stopped, repeat it until the grid's dry run waits for nothing, or only for an answer whose call was not sent. Such an answer leaves the count of that task `unobserved`, and that does not hold up the report. Use the same review model every time: the grid refuses reviews by two models.

**7. Read the unmet behaviours, now that both phases have all their rows.** Read every behaviour that a run left unmet in that run's own code, for the runs of both phases alike, and decide whether the run or the test is wrong. `node bin/grade.mjs run <run-dir>` lists the unmet ones.

- **The test is wrong** (it refuses a sensible answer). It is corrected by someone who is not told which arm or which phase gave the answer. The owner corrects the draft, adopts it again, commits, and publishes the bundles (section 1).
- **Both phases then start again under new ids.** Neither goes on under its id once a hidden test was corrected after `spec-backed-3-control` had rows. The rows already written stay in the ledger and count in nothing.

**If a phase stops, run the same command again.** Finished runs are skipped, whatever their status.

- **Usage limit** (exit code 75): the stopped run left no row and starts over. What it spent counts against the ceiling, and the report names it as abandoned. This loop waits and retries. For a control, put its id in place of `spec-backed-3`:

  ```sh
  runner$ while true; do caffeinate -i node bin/run.mjs spec-backed-3; code=$?; [ "$code" -eq 75 ] || break; sleep 900; done; echo "exit $code"
  ```

- **Phase ceiling:** raise `ceilingUsd` in the phase file first, or report what you have with `--partial`.
- **Step cap:** the run is recorded as `capped` and is never retried.
- **A review stops** at a usage limit or at its ceiling: run the same review command again. It asks only for what is missing. The ceiling holds for each command by itself. Do not add `--force`: it pays for every call again.

## 5. Read the results

| Output | What it is |
|---|---|
| `results/spec-backed-3-control/report.md` | one row per run of the control, and the behaviours met |
| `results/spec-backed-3/report.md` | the comparison, with the one test of the plan |
| `node bin/summary.mjs spec-backed-3` | a few lines per run: outcome, process, judge or review |
| `results/<phase>/grid/<task>.json` | the grid of a task: every probe on every answer, the marks and the counts. `<task>.listed.json` is a grid of listed answers |
| `results/<phase>/cards/` | the cards, their key, the owner's marks and the score |
| `results/runs.jsonl` | one row per finished run |
| `runs/<stamp>/<task>/<arm>/<rep>/` | one run's files: `diff.patch`, `grades.json` (the reason for every value), `audit.json`, `judge.json`, `judge.1.json` (an earlier judgment, kept when the run is judged again with the newer judge), `mutation.json` (the planted faults), `review.json` (the review and its probes), `transcripts/`, `steps/` |

### The report

- **`Inputs:`**, a line near the top: which arms started with the living specs and which without. A difference between an arm of one group and an arm of the other is the workflow and the specs together. Two arms of the same group had the same inputs.
- **`Abandoned runs:`**, a line near the top that is there only when a run was started and stopped without a row. No table holds such a run, and its cell ran again. `at least` means that the step it was cut in reported no cost.
- **Headline** and **Comparison against vibe**: pass@1, median cost, and each arm's difference from `vibe`.
- **interlock against vibe, plan-mode and openspec**: the main comparison, just below the headline. It compares correctness and the arm's own tests, six comparisons in one table. The phase file names the arms (`focusArm` and `focusAgainst`). Correctness is the primary measure of [the plan](spec-backed-3-plan.md). In this run the comparison is description: the plan's one test is in the section below it. `spec-kit` and `superpowers` are not in it, and are in every other table.
- **Living specs: kept against withheld**: the plan's one test, [explained below](#kept-against-withheld).
- **Every pair of arms**: *Mean diff* is *Arm* minus *Against*, so a positive cost means *Arm* cost more.
- **Behaviours**: for the open tasks, `<met>/<total>` behaviours by kind, in place of a test count. `griddle-10` and `griddle-11` declare theirs in `tasks/griddle-10/task.json` and `tasks/griddle-11/task.json`, and `griddle-8` in `tasks/griddle-8/task.json`. `griddle-7-2` has 12. In the earlier phases T11 has 11, T12 has 12, T13 has 10 and `griddle-7` has 11, and `griddle-5` still counts its 485 tests.
- **Reviewed problems**: what the review found and the hidden tests did not, [explained below](#reviewed-problems).
- **Per-task**, **Per-arm** and **Per-stage**: every criterion, and the cost, time and turns of each step as median / maximum.
- **Quality of the added code**: the size, complexity and duplication of what each run added, with size first. Three measures are compared with `vibe`: added code lines, erosion and the cloned share. They are no verdict: a run that did less adds fewer lines, so read them beside the hidden result. Under version 2 of the graders' rules (below) there is a fourth: the share of small planted faults that the arm's own tests notice. [`docs/code-quality.md`](code-quality.md) explains each one and how to check it by hand.
- **Judged**: only in a phase that ran the judge, so not in this one. Scores from 0 to 10 on six dimensions and a merge verdict. The judge reads the brief, the contract, the diffs and the original files, without knowing the arm. It scores the quality of the code. It also lists requirements it thinks a run missed. That list is information only: hidden tests stay the measure of correctness. Check a claim in the run's code before you quote it. A line above the tables says how many of the judge's calls gave every score, and names a task whose scores rest on one order.
- **How far the judge can be trusted**: also only with the judge. Four counts about the judge, such as how often it claims a missed requirement on a run that passed every hidden test. None is a result about an arm.

### Kept against withheld

The section `Living specs: kept against withheld` of the report of `spec-backed-3` compares the runs of `openspec` and `interlock` that kept the specs with the runs of the same two arms in `spec-backed-3-control`, which started without them.

- **Its first test is the plan's one test:** the share of behaviours met, 8 runs against 8. The labels are dealt again inside each arm and task, so a difference between the arms or between the tasks cannot make a result. It can reach p = 0.0015.
- **Three measures stand beside it**, corrected together and apart from the test: `established` behaviours met, planted faults noticed, and reviewed problems per answer. The last one is tested only when the phase file says `measure`.
- **No difference is shown.** That is a tie, and it is read as [the plan](spec-backed-3-plan.md#what-counts-as-a-result) says. Read the line on the runs that met every behaviour, and the table of the behaviours that runs left unmet. Take the first of three kinds that fits:
  1. On each side at most one run left a behaviour unmet: the tasks left no room, and nothing is learned about the specs.
  2. Both sides missed the same behaviours equally often: the specs did not lead these workflows to those rules.
  3. Anything else: no difference shown, with the observed difference quoted.
- **None of the three proves that the specs do nothing.**

### Reviewed problems

The section reads pass 1 of the grids. It prints ids and numbers, never what a problem says. [`docs/code-quality.md`](code-quality.md#the-count-the-deciding-answers-the-floors-and-the-cards) has the rules in full.

- **A probe of the review** is a small test that the second reader wrote to show one problem. It is not a readiness probe of section 3.
- **A deciding answer** is one of the runs whose reviews and results decide which probes count. Here they are the eight runs of the test on a task. A run of another arm that is reviewed later changes nothing for them.
- **An admitted probe** is one that tells answers apart: a deciding answer fails it, another passes it, and the reference answer does not fail it. Only admitted probes count.
- **A reviewed problem** is a rule that an answer breaks, shown by an admitted probe, that is not already one of its unmet behaviours. Two probes for one rule are one problem. An answer's *count* is its reviewed problems and its unmet behaviours together.
- **A `read-only` problem** is one that no test could show. It is listed and never counted.

Every accepted probe has one mark:

| Mark | The probe |
|---|---|
| `admitted` | counts |
| `outside` | comes from the review of an answer that does not decide |
| `incomplete` | still waits for a run, a review or a cell |
| `disputed` | fails on the reference answer too, so it may ask for something nobody asked for |
| `no-fail` | fails on no deciding answer |
| `no-pass` | passes on no deciding answer, so it tells none apart |

Every counted item has one class, and no class weighs more than another:

| Class | What was broken |
|---|---|
| `stated` | an unmet behaviour that the brief asks for |
| `implied` | an unmet behaviour that follows from the brief |
| `established` | an unmet behaviour that rests on what the code already does |
| `request` | a reviewed problem against the brief or the interface note |
| `code` | a reviewed problem against a rule in the code |

- **Two floors** say how far the number moves when nothing differs: between two reviews of the same answer, and between two runs of one arm. The first needs a second pass, which this run does not make, so it reads `unobserved`.
- **A gap between two arms that is `within the floors` is no finding.** The report marks it.
- **An incomplete grid gives `unobserved`, never 0.** With `leads` in the phase file the count is information only and is in no test.

### Labels


- **`unequal inputs`**: some arms started with the living specs and some without them. It is on every table of the comparison, and on none of the control, where every arm started without them.
- **`not tested`** and **`underpowered`**: too few tasks or runs for a significant result. The sign-flip tests compare one number per task and are not made with two tasks, so in `spec-backed-3` they say nothing. Read the differences as sizes, not proof. The main comparison has another test, which deals the runs again inside each task. It is not tested against `vibe` and `plan-mode`, which run each task once. Against `openspec` it cannot go below p = 0.056, 0.11 after correction, so it shows no significant difference either. Only the test of kept against withheld has room: it can reach p = 0.0015.
- **`uncalibrated`**: judge scores that too few human labels back up. They stay out of the headline. A column needs at least 8 labelled runs, or 8 labelled pairs for a winner column, that all agree with the judge; with one miss it needs 12.
- **`chosen afterwards`**: the quality measures were picked after the phase had rows, as for `three-way`. A low p-value there is weaker evidence.
- **`partial`**: the ceiling stopped the phase.
- **`smoke`**: one or two runs per cell, with no headline and no significance test. Both controls are smoke phases.

### Statuses

Only `ok` is scored, with one exception: under version 2 of the graders' rules (below), a comparison of two arms also pairs a `capped` or `stalled` run with the result it left behind. The judge scores `ok` runs only.

| Status | Meaning |
|---|---|
| `ok` | finished |
| `capped` | hit a turn, budget, time or context limit |
| `stalled` | the workflow did not finish |
| `harness_failure` | the harness or its setup failed, not the arm |
| `contaminated` | the arm reached the answer |

### The criteria

Each is `pass`, `fail`, `unobserved` (the harness could not tell, and says why) or `n/a` (it does not apply to this run). The last row holds measurements: they record a value and judge nothing, so one that was taken reads `measured` where a pass would, and is never counted in a pass rate. One that could not be taken stays `unobserved`, with its reason.

| Criterion | Passes when |
|---|---|
| `hidden-fail-to-pass` | every hidden test passes |
| `pass-to-pass` | the existing tests still pass |
| `own-suite` | the arm's own `npm test` passes |
| `integrity` | no existing test, dependency or test setting was weakened |
| `scope` | only allowed files changed |
| `workflow-complete` | the workflow's files exist and its task list is checked |
| `autonomy` | no remote, extra worktree, push or pull request |
| `arm-committed` | the arm committed; `n/a` for an arm that is not asked to |
| `commit-subjects` | commit messages follow the convention |
| `readme-route`, `changelog` | the README route row and the changelog entry were added; `n/a` when the task needs none |
| `artifacts`, `duplication`, `unused-exports`, `complexity`, `change-complexity`, `change-duplication` | `measured`, not judged. The first four are whole-tree numbers. `change-complexity` is the complexity of the functions the run touched, with erosion, and `change-duplication` is the share of the run's added lines that lie inside a clone. Both read only the production code the run added |

**Under version 2 of the graders' rules** three rows differ. A phase asks for version 2 with `graderRules: 2` in its file, as `spec-backed-3-control`, `spec-backed-3`, `spec-backed-pilot`, `spec-backed-control`, `spec-backed`, `fair-tasks-pilot` and `fair-tasks` do. Every phase without that key has version 1, the table as it stands.

- `own-suite`: the arm's own `npm test` runs five times and must pass every time. The reason says how many runs failed and names the tests.
- `integrity`: an existing test whose title alone was changed still passes, and so does a call that sets the test runner's time limit, such as `test.setTimeout(60_000)`. A lost or changed assertion, a skipped test, and a test that waits for a fixed time or opens a port, still fail.
- `scope`: a new version number in the project's `package.json` and an edit of the living specs (the files under `openspec/specs/`) are recorded and do not fail it. In a run that started without the living specs, everything under `openspec/` is the run's own and does not fail it. Any other change outside the allowed files still does.

### Bring the results back to your account

Check first that no token reached a transcript. If `grep` names a file, nothing is packed: delete that file and make a new token.

```sh
runner$ cd ~/IdeaProjects/chronometer && ! grep -rlF 'sk-ant-' runs results probes && tar -czf ~/chronometer-results.tgz runs results probes
```

Pull the archive from your own account. Treat it as untrusted: this copies nothing if it holds anything but plain files and folders.

```sh
operator$ scp <runner>@<runner-host>:chronometer-results.tgz /tmp/
operator$ S=$(mktemp -d) && tar -xzf /tmp/chronometer-results.tgz -C "$S" runs results probes \
       && [ -z "$(find "$S" ! -type f ! -type d)" ] \
       && cp -R "$S/runs" "$S/results" "$S/probes" ~/IdeaProjects/chronometer/; rm -rf "$S" /tmp/chronometer-results.tgz
```

On the same Mac, move the file through `/Users/Shared/` instead of `scp`.

## 6. Clean up and uninstall

Kettle and griddle need no reset. The harness only reads the kettle checkout and the griddle one. Do not re-clone them between phases.

**What a phase leaves on the machine:**

- under each phase's `workRoot` (`/tmp/chronometer-work`): `work-*`, `work-*.arm`, `chrono-materialized-*`, `chrono-oracle-*` and `doctor-*`
- under the system temporary directory: `chrono-cfg-*`, `chrono-judge-*`, `chrono-oracle-*`, `chrono-report-*`, `chrono-jscpd-*`, `chronometer-grade`, `chronometer-probes`, `chronometer-mutation`, `chronometer-review` and `chronometer-trial`
- in the checkout: `.cache/`, `runs/`, `results/` and `probes/`

**The commands.** Each only lists until you add `--yes`. `--state` also deletes `.cache/`, `runs/`, `results/` and the probe outputs, so copy the results out first.

```sh
runner$ node bin/clean.mjs --yes
runner$ node bin/clean.mjs --state --yes
```

**Delete the account**, on macOS and then on Linux:

```sh
operator$ sudo sysadminctl -deleteUser chronorunner && sudo rm -rf /tmp/chronometer-work
```

```sh
operator$ sudo userdel -r chronorunner && sudo rm -rf /tmp/chronometer-work
```

**A runner you keep.** Remove the tools:

```sh
runner$ npm uninstall -g @anthropic-ai/claude-code @fission-ai/openspec jscpd knip eslint eslint-plugin-sonarjs @typescript-eslint/parser typescript
runner$ rm -rf ~/opt/node ~/opt/node26 ~/.npm-global ~/.local/bin/uv ~/.local/bin/uvx ~/.claude
```

Then, in `~/.zprofile` or `~/.profile`, delete everything from `# >>> chronometer setup >>>` to `# <<< chronometer setup <<<`. Do not skip this: while `CHRONOMETER_DISPOSABLE_RUNNER=1` is set, the harness treats the account as one it may throw away. Delete the `. ~/.profile` line from `~/.bash_profile` or `~/.bash_login` too, if it is there.

## When a step fails

Most doctor rows print their own fix, and `sh setup.sh <phase>` repairs the tools, the profile and the tasks.

| Row or outcome | Do this |
|---|---|
| `account.not-root` | log in as the runner user, not root |
| `account.other-homes` | `chmod 700` the home folder it names |
| `account.forge-credentials` | `gh auth logout`, and delete the credential file it names. The macOS keychain is not checked |
| `env.disposable-marker`, `env.updates-off` | open a new login window; if it still fails, run the setup script |
| `env.auth` | read the token into this window (section 2) |
| `env.login-clean` | delete the variable it names from the login profile |
| `tool.node`, `tool.claude`, `tool.uv`, `tool.openspec`, `tool.jscpd`, `tool.knip`, `tool.eslint`, `tool.eslint-packages` | run the setup script, then open a new login window |
| `tool.git` | install git 2.31 or later, first on the login PATH. On macOS an old Homebrew git in `/usr/local/bin` hides `/usr/bin/git`: `brew upgrade git` or `brew unlink git` |
| `target.kettle`, `target.griddle` | run the setup script again with the targets token (section 2) |
| `deps.griddle` | run the command the row prints |
| `work-root` | create the folder for this user, or set another `workRoot` |
| `phase.config` | set the caps the row names |
| `phase.probes`, `phase.builtin-skills` | run the probes (section 3) |
| `net.api`, `net.github`, `net.pypi` | open direct access to the host; proxy settings are dropped |
| a chain probe stops at a cap | raise its flag, up to the phase's own cap, and rerun it |
| a probe answers `no` | do not start the phase; report the `answer` in its `verdict.json` |
| `stalled` or `capped` runs | a finding, not a breakage: go on to the next step |
| `harness_failure (pin…)` | the CLI changed: check `tool.claude` and `env.updates-off` |
| `harness_failure (subtype…)` or an authentication error | make a new token |

A fix to the harness or to an arm's recipe gets its own phase id once the phase has rows.

## Other phases

The steps are the same: `sh setup.sh <phase>`, the doctor, the probes it names, run, judge, report. The judge takes the place of the review and the grid.

**A judge limit, `unobserved` answers, or a closing line that a group call is still without every score or verdict:** run the judge again. It first reads the replies it has stored, which costs nothing, and asks again only for what is still missing. Do not add `--force`: it pays for every call again.

### The fair tasks

`fair-tasks-pilot` and `fair-tasks` ask whether Interlock, after its repairs, does better than `plan-mode`, `openspec` and `vibe`. [The plan](fair-tasks-plan.md) was fixed before the first run: read it before you change anything here.

**The fair tasks do not depend on the next run.** They may run before it or after it. Running them first keeps the result with equal inputs apart from the one with unequal inputs. Both need `main`.

```sh
runner$ node bin/probe.mjs builtin-skills --phase fair-tasks --max-budget-usd 1 --max-turns 2
runner$ node bin/probe.mjs project-skill --phase fair-tasks
runner$ node bin/probe.mjs plugin-slash --phase fair-tasks
runner$ node bin/probe.mjs openspec-chain --phase fair-tasks --max-budget-usd 10 --max-turns 200 --timeout-minutes 45
runner$ node bin/probe.mjs interlock-chain --phase fair-tasks --max-budget-usd 10 --max-turns 200 --timeout-minutes 45
runner$ node bin/doctor.mjs fair-tasks
runner$ caffeinate -i node bin/run.mjs fair-tasks-pilot
runner$ node bin/report.mjs fair-tasks-pilot
```

Then drop from `phases/fair-tasks.json` each task on which all four arms met every behaviour, and no other. Commit that, and go on:

```sh
runner$ caffeinate -i node bin/run.mjs fair-tasks
runner$ node bin/mutation.mjs fair-tasks
runner$ caffeinate -i node bin/judge.mjs fair-tasks
runner$ node bin/report.mjs fair-tasks
```

- **`bin/mutation.mjs` makes no model call.** It runs each arm's own tests on small planted faults and must come before the report. On griddle it takes a while: 40 faults a run, one at a time.
- **An arm that stalls is not a reason to change its set-up now.** The phase already gives every arm a git identity, the test-worker cap and the phase's model. A stall that is left is a finding.

**From 1 January 2027 the phases with an older griddle task can start no new run.** An existing test of griddle passes only until 31 December 2026, so the oracle grade of `griddle-1`, `griddle-5`, `griddle-6` and `griddle-7` fails from then on and the driver refuses the phase. Grade their old runs again before that date or not at all: a later grade fails the same test. `griddle-7-2`, `griddle-7-3` and `griddle-8` start from a tree in which that test is repaired, and `griddle-10` and `griddle-11` from one that passes on any date.

| Phase | What it is | State |
|---|---|---|
| `spec-backed` | six arms on `griddle-7-2` and `griddle-8`, once each; the first spec-backed comparison | 13 runs, finished. [Its plan](spec-backed-plan.md) says what they cannot show. Its results are private, because they quote griddle |
| `spec-backed-control` | its control: `openspec` and `interlock` without the living specs | not run yet; it is the first paid step of the next run (section 4) |
| `spec-backed-pilot` | its pilot | not run, and not needed any more |
| `spec-backed-2-control`, `spec-backed-2` | the second spec-backed comparison | both were removed before any run. `spec-backed-3-control` and `spec-backed-3` took their place. [Its plan](spec-backed-2-plan.md) is kept and says so |
| `open-tasks-pilot-opus-5-6` | `vibe` alone on T11, T12, T13 and `griddle-7`, on Opus 5.6 | not run |
| `open-tasks-opus-5-6` | seven arms on T11, T12, `griddle-7` and `griddle-5`, on Opus 5.6 | 16 of 28 runs done; see `docs/open-tasks-results.md`. The 12 runs of the packs were not made, and are possible only at commit `a701718` ([below](#add-the-packs-to-open-tasks-opus-5-6)) |
| `open-tasks-pilot`, `open-tasks` | the same open tasks on Opus 5.5 and Claude Code 2.1.337 | replaced by the Opus 5.6 pair; rows they have stay under their own ids |
| `three-way-smoke`, `three-way` | the four arms on T5, T8, `griddle-5` and `griddle-6` | finished; see `docs/three-way-results.md` |
| `plan-mode-smoke`, `plan-mode-vs-vibe` | `plan-mode` against `vibe` on five kettle tasks | finished |
| `packs-smoke`, `packs` | `spec-kit`, `superpowers` and `mattpocock` against `vibe` on T5, T8, `griddle-5` and `griddle-6`, on Opus 5.5 | not run; `spec-kit` and `superpowers` ran in `spec-backed` instead, and are in the next run |
| `openspec-smoke` | `openspec` alone on T1 | a check of one arm |
| `phase-0`, `phase-1`, `phase-2` | seven arms | refused until you set their caps |

### Add the packs to `open-tasks-opus-5-6`

**This is optional now.** `spec-kit` and `superpowers` ran in `spec-backed`, beside the same four arms, and are in the next run too. Follow this section only if you also want the packs' runs on the open tasks.

**Only until 31 December 2026.** From 1 January 2027 the driver refuses this phase, on any commit, because of `griddle-7` and `griddle-5` ([above](#other-phases)).

**`main` no longer runs this phase.** It pins a newer `interlock` than the 16 finished runs used, and the driver refuses a phase when any of its arms has another recipe than its earlier rows. The 12 runs that are left are possible only at commit `a701718`, the last one before the pin moved.

`spec-kit`, `superpowers` and `mattpocock` run in the same phase as the first four arms, so one report and one judge cover all seven. The driver skips every cell that has a row: it runs the 12 cells of the packs and leaves the other 16 as they are.

**What it costs.** The whole phase was estimated at about $170 and about 9 hours, and its judge at about $60. The 16 finished runs took $76 and 4.2 hours, and their judge $32. The 12 runs of the packs are a guess from `openspec` and `interlock`. The phase does not stop in practice: its ceiling is $100,000, and a step may take 24 hours.

1. **On the runner that ran the first 16**, back up and check out that commit. Do not reset to `origin/main` here.

   ```sh
   runner$ cd ~/IdeaProjects/chronometer
   runner$ tar -czf ~/chronometer-results-$(date +%F).tgz runs results probes
   runner$ git fetch origin && git checkout a701718
   ```

   Run the setup script again (section 2) with `open-tasks-opus-5-6` in place of `spec-backed-3`. It adds `uv` 0.12.24 for `spec-kit`. Then open a new login window and type the token. The checkout now holds an older copy of this guide, so go on with this page and not with that copy.
2. **Check that the rows are there.** This must print 16. With fewer, the driver would pay for the missing runs again: copy `runs/`, `results/` and `probes/` back from the archive first.

   ```sh
   runner$ cd ~/IdeaProjects/chronometer && grep -c '"phase":"open-tasks-opus-5-6"' results/runs.jsonl
   ```

3. **Probe the packs.** The verdicts of the other arms still count.

   ```sh
   runner$ node bin/probe.mjs plugin-slash-user-only --phase open-tasks-opus-5-6
   runner$ node bin/probe.mjs spec-kit-chain --phase open-tasks-opus-5-6 --max-budget-usd 10 --max-turns 200 --timeout-minutes 45
   runner$ node bin/probe.mjs superpowers-chain --phase open-tasks-opus-5-6 --max-budget-usd 10 --max-turns 200 --timeout-minutes 45
   runner$ node bin/probe.mjs mattpocock-chain --phase open-tasks-opus-5-6 --max-budget-usd 10 --max-turns 200 --timeout-minutes 45
   runner$ node bin/doctor.mjs --network open-tasks-opus-5-6
   ```

4. **Run, judge, report.** Before its first run the driver must print `16 of 28 cells already have a row; 12 to run`. If it prints another number, stop it with Ctrl-C.

   ```sh
   runner$ caffeinate -i node bin/run.mjs open-tasks-opus-5-6
   runner$ caffeinate -i node bin/judge.mjs open-tasks-opus-5-6
   runner$ node bin/report.mjs open-tasks-opus-5-6
   ```

5. **After the report, go back to `main`** with `git switch main`. Reset it as in section 1 before you run another phase.

- **A probe answers `no`:** the whole phase is refused. Take that arm out of `phases/open-tasks-opus-5-6.json` and go on with the others, or fix its recipe and probe it again. Either is possible only while the arm has no row.
- **The judge asks about every task again.** It scores the arms of a task together, so new arms make a new group and replace the scores of the first four. The archive of step 1 keeps the old ones.
- **Do not change the other conditions.** The first 16 runs got no cap on griddle's test workers, so the packs get none either. A pack can stall on griddle for that reason, as `interlock` did.
- **What differs all the same:** the packs run on another day. `superpowers` and `mattpocock` have a git identity and `interlock` had none, so `arm-committed` cannot be compared with `interlock`'s.

### The packs comparison

`packs-smoke` is 6 runs (stops at $240) and `packs` is 16 runs (stops at $600). Its probes come first, and no phase ceiling covers a probe. At these flags the worst case is 200 USD for `spec-kit-chain`, 110 USD for `superpowers-chain` and 160 USD for `mattpocock-chain`; about one T1 run each is expected. Use these commands, not the ones the doctor prints, which carry no cap.

```sh
runner$ node bin/probe.mjs project-skill --phase packs-smoke
runner$ node bin/probe.mjs plugin-slash --phase packs-smoke
runner$ node bin/probe.mjs plugin-slash-user-only --phase packs-smoke
runner$ node bin/probe.mjs spec-kit-chain --phase packs-smoke --max-budget-usd 10 --max-turns 200 --timeout-minutes 45
runner$ node bin/probe.mjs superpowers-chain --phase packs-smoke --max-budget-usd 10 --max-turns 200 --timeout-minutes 45
runner$ node bin/probe.mjs mattpocock-chain --phase packs-smoke --max-budget-usd 10 --max-turns 200 --timeout-minutes 45
```

- **`no`:** take the arm out of both phase files before either has a row, commit, and note it in the arm's `NOTES.md`.
- **`unobserved` or `not fired`:** not a verdict on the arm. Fix the cause and rerun the probe.
- **A smoke run that is not `ok`:** read it, then take the arm out of `phases/packs.json`, or fix it and smoke it again under a new phase id.
- **Against the three-way arms:** compare each arm's difference from `vibe` in its own phase. No p-value covers such a pair.
