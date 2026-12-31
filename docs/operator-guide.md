# Operator guide

This guide runs the next comparison, the fourth spec-backed phases, from an empty account to a finished report and back to a clean machine. Follow sections 1 to 6 in order. Once the runner is set up, [one command](#the-one-command) does the rest. Other phases are at the end.

`owner$` is the owner's machine, `operator$` is an administrator on the runner's machine, and `runner$` is the runner account. `README.md` is the reference for the driver, the caps and the outcomes.

## What you need

- **A token.** Run `claude setup-token` on your own machine and keep the result in your password manager. It starts `sk-ant-oat01-` and lasts a year.
- **The targets token**: a read-only GitHub token of the private targets repository (section 1).
- **A runner you can throw away**: a standard macOS account, or a fresh Linux machine with a non-root user. The arms run commands with no permission prompt, so never use your own account.
- **Direct network access** to `api.anthropic.com` and `github.com`, and to `nodejs.org` and `registry.npmjs.org` while you install. The next run has `spec-kit`, so it also needs `pypi.org` and `files.pythonhosted.org`.

### The next run

Two phases, `spec-backed-4-control` and then `spec-backed-4`. [One command](#the-one-command) runs both.

| Phase | Arms | Keep the living specs | Tasks | Runs | Estimated cost | Estimated time | Stops at |
|---|---|---|---|---:|---:|---:|---:|
| `spec-backed-4-control` | `openspec`, `interlock` | none | `griddle-10`, `griddle-11` | 8: two of each | about $80 | about 4 hours | $200 |
| `spec-backed-4` | `vibe`, `plan-mode`, `openspec`, `interlock`, `spec-kit`, `superpowers` | `openspec`, `interlock` | the same | 16: two of `openspec` and `interlock`, one of the others | about $150 | about 8 hours | $400 |

The living specs are the files in griddle's `openspec/` folder. They state the rules that the application already has. `openspec` and `interlock` are built on such files, so in the comparison they keep them, and the other four arms start from a copy without the folder. The control runs `openspec` and `interlock` without it too. The one test of this comparison sets those two arms with the specs against the same two arms without them.

**The one test is about the tests that a run wrote.** It compares the share of small planted faults that a run's own tests notice ([what that is](#kept-against-withheld)). The behaviours met, the older measure, stand beside it.

[The plan](spec-backed-4-plan.md) was fixed before the first run: read it before you change anything here. It says why the measure changed, what the test can show, and how each result is read.

**Both phases need `tasks/griddle-10/` and `tasks/griddle-11/` on `main`.** If either is missing, stop: the driver refuses both phases, and nothing here should be paid for.

The estimates are scaled from the 13 runs of `spec-backed`, not measured. Together it is about $230. Dollars are list prices. With a subscription token you pay in usage limits, not a bill.

Measuring the planted faults calls no model. On the machine where the tasks were written, one run took 3 to 6 minutes. That is about half an hour for the control and about an hour for the comparison. On a runner it is not measured.

**Held the same for every arm:** Opus 5.6 at high effort, Claude Code 2.1.354, the same brief, a clean snapshot, an empty Claude config, no human input, the same caps and the same graders. One exception: interlock's `ship` step starts Claude itself and keeps its own effort. What is not the same, on purpose, is the living specs: the report of the comparison labels every table `unequal inputs`.

## 1. Get the code

chronometer is public and holds everything except the targets. The targets' source and hidden tests are in the private repository `renzrollon/chronometer-targets`, one bundle per target (`kettle.bundle`, `griddle.bundle`). The setup script fetches that repository and takes each target from it. You never copy a file to the runner.

**Owner, once: a read-only token for the runner.** On GitHub, open Settings, Developer settings, Fine-grained tokens, and generate a token whose repository access is `renzrollon/chronometer-targets` only, with the permission Contents set to read-only. Keep it in your password manager beside the Claude token. The runner types it once, for the setup script, which passes it to one git call and stores it nowhere.

**Owner, after a task changes: publish the bundles.** Only needed when a task's commits change, for example after a hidden test was repaired (section 4). The two tasks of the next run are published already. Their tags were added in a temporary clone, so your own griddle checkout may lack them. The second and third lines bring them in. Without that, the new bundle would lose both tasks. Use your own path if a checkout is elsewhere.

```sh
owner$ cd ~/IdeaProjects/chronometer-targets
owner$ git fetch && git merge --ff-only
owner$ git -C ~/IdeaProjects/griddle fetch "$PWD/griddle.bundle" 'refs/tags/*:refs/tags/*'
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
| Claude Code (`claude`) | 2.1.354 for the next run, the first spec-backed comparison, the fair tasks and the two open-tasks phases on Opus 5.6, the first release with that model; 2.1.337 for every other phase. The setup script installs the one its phase pins |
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

`spec-backed-4` holds every arm and both tasks of the next run. So the setup script, the doctor and the probes run for `spec-backed-4`, and that covers `spec-backed-4-control` too. Node cannot install itself, so on an empty account this script comes before every `node` command.

Type the targets token when asked. It is passed to this one command and gone when it ends.

On macOS (zsh):

```sh
runner$ cd ~/IdeaProjects/chronometer
runner$ read -rs 'T?Targets token: ' && echo && CHRONOMETER_TARGETS_TOKEN=$T sh setup.sh spec-backed-4; unset T
```

On Linux (bash):

```sh
runner$ cd ~/IdeaProjects/chronometer
runner$ read -rsp 'Targets token: ' T && echo && CHRONOMETER_TARGETS_TOKEN=$T sh setup.sh spec-backed-4; unset T
```

The script clones the targets repository to `~/IdeaProjects/chronometer-targets` (or updates it), takes each target from its bundle there, installs the tools at their pins, writes the login profile, installs griddle's dependencies, and builds and grades every task of the phase. A target checkout that exists but lacks a task's commits gets them fetched from the bundle. It skips what is already done, so you can run it again. `--dry-run` only prints the plan. `--source <target>=<bundle file or folder>` overrides the repository for one target.

- It asks you to type `disposable` and for a yes to its plan. Without the token and without the repository, it asks for the source of a target it cannot find (a bundle file or a folder, never a URL).
- It does not create the account, does not ask for the token and runs nothing that costs.
- It is done when the list *For you to do* says `nothing`. *Left for the run* names the token and the probes.

**The probes need kettle too.** They work on a copy of kettle's `demo-baseline`. The setup brings only the targets that the phase's tasks use, and here that is griddle alone. So take kettle from the bundle that the setup fetched. This does nothing when the checkout is there already:

```sh
runner$ [ -d ~/IdeaProjects/kettle ] || git -c credential.helper= clone ~/IdeaProjects/chronometer-targets/kettle.bundle ~/IdeaProjects/kettle
```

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

The one command of section 4 makes this check itself, and runs each probe that has no passing verdict. Do it by hand to see what is still open before you spend anything.

The doctor spends nothing. It prints one row per requirement, with a fix for each `fail`.

```sh
runner$ cd ~/IdeaProjects/chronometer
runner$ node bin/doctor.mjs --network spec-backed-4
```

Only `phase.probes` and `phase.builtin-skills` may fail at this point. If they do, go on to section 4, where the command runs the probes that are missing, or run them here yourself. They make model calls, and the four chains each do one small task. A verdict that the runner already holds still counts while the arm's recipe and the CLI are unchanged, and the six recipes are those of `spec-backed`. No phase ceiling covers a probe; [the packs comparison](#the-packs-comparison) gives the worst case of the pack chains.

```sh
runner$ node bin/probe.mjs builtin-skills --phase spec-backed-4 --max-budget-usd 1 --max-turns 2
runner$ node bin/probe.mjs project-skill --phase spec-backed-4
runner$ node bin/probe.mjs plugin-slash --phase spec-backed-4
runner$ node bin/probe.mjs openspec-chain --phase spec-backed-4 --max-budget-usd 10 --max-turns 200 --timeout-minutes 45
runner$ node bin/probe.mjs interlock-chain --phase spec-backed-4 --max-budget-usd 10 --max-turns 200 --timeout-minutes 45
runner$ node bin/probe.mjs spec-kit-chain --phase spec-backed-4 --max-budget-usd 10 --max-turns 200 --timeout-minutes 45
runner$ node bin/probe.mjs superpowers-chain --phase spec-backed-4 --max-budget-usd 10 --max-turns 200 --timeout-minutes 45
runner$ node bin/doctor.mjs spec-backed-4
```

## 4. Run a phase

The driver is the eval. For each run it starts the arm on a throwaway copy of the target, grades the result as soon as the arm finishes, and writes one row. You implement nothing in kettle or griddle before, during or after a phase.

Order: probes, smoke phase (a control), comparison phase, the judge in a phase that has one, report. The planted faults of a phase are measured after its runs and before its report.

**The group judge is not part of this run, and no review is.** Nothing that a model weighs enters this comparison.

### The one command

The first command prints the plan and starts nothing. The second does all of it. `caffeinate -i` keeps a Mac awake; leave it out on Linux.

```sh
runner$ cd ~/IdeaProjects/chronometer
runner$ node bin/compare.mjs spec-backed-4 --dry-run
runner$ caffeinate -i node bin/compare.mjs spec-backed-4
```

It prints the runs and the ceiling of both phases and the probes it will run, and asks once for a `yes`. A probe's cap bounds each of its steps, and no ceiling covers a probe. Then it works on its own, in this order:

1. **It checks the runner**, as the doctor does with `--network`. When a row other than the probes' fails, it starts the setup once, which asks its own questions, and checks again. When only the probes' rows fail, it runs the probes without a passing verdict, under the caps of section 3, and checks again.
2. **It runs the control**, measures its planted faults and writes its report.
3. **It reads the control by a fixed rule**, before the comparison is paid for. A run passes when it was scored and completed its workflow. `openspec` and `interlock` each pass when at most one of their four runs does not, and each task has one that does.
4. **It runs the comparison**, measures its planted faults and writes its report and its summary.

**You can run it again after any stop.** A run that has a row is not made or paid for again, and planted faults that were measured are not measured again.

**It is not given the targets token.** When a target is missing or lacks a task's commits, run the setup script of section 2 yourself.

Its exit code says how it ended (`echo $?` prints it). After Ctrl-C it is the code of the step that was stopped.

**Keep its window open.** Ctrl-C, or a window that closes, stops the step under way with everything it started, so nothing goes on spending. The run under way gets no row and is made again at the next start.

| Exit code | What happened | Do this |
|---:|---|---|
| 0 | both phases are complete, and the reports are written | read the results (section 5) |
| 1 | a step failed, the runner is not ready, or the comparison ended with runs missing | the last lines name the step, the rows or the number of runs. Put that right and run the same command again. When runs are missing, raise `ceilingUsd` in `phases/spec-backed-4.json` first |
| 2 | refused: no `yes`, a wrong command line, a phase that is not valid, a task that is not in `tasks/`, or another harness command that is still running | nothing was started; do what the message says |
| 3 | the control stopped it, and no run of the comparison was started | the last lines name the arm and its runs. Settle that first ([step 2](#the-single-steps)) |
| 75 | a usage limit | run the same command again when the limit has passed |

This loop waits out a usage limit and tries again. `--yes` answers the question in advance, so read the plan with `--dry-run` first.

```sh
runner$ while true; do caffeinate -i node bin/compare.mjs spec-backed-4 --yes; code=$?; [ "$code" -eq 75 ] || break; sleep 900; done; echo "exit $code"
```

### The single steps

These are the commands that the one command runs after the check of section 3. Use them to do one step by hand or to repeat it. The rules in steps 2 and 4 hold however you run the phases.

**1. Run the control.** `openspec` and `interlock` start from a copy without the `openspec/` folder, twice on each task. Settle the tests, the caps and the recipes before its first row.

```sh
runner$ caffeinate -i node bin/run.mjs spec-backed-4-control
runner$ caffeinate -i node bin/mutation.mjs spec-backed-4-control
runner$ node bin/report.mjs spec-backed-4-control
runner$ node bin/summary.mjs spec-backed-4-control
```

`bin/mutation.mjs` makes no model call. It runs each arm's own tests on small planted faults, at most 40 a run and one at a time, and must come before the report. The summary of the control is for you: the one command leaves it out.

**2. Read the control before you go on.** The one command does this by the rule above. By hand nobody does it for you: check for each run of `openspec` and of `interlock` whether it did its whole workflow from such a copy and was scored, and apply the same rule. Leave the reading of single unmet behaviours until both phases are complete (step 4).

- **`workflow-complete`** must pass: the workflow's files are there and its task list is checked.
- **`scope`** counts what these runs write under `openspec/` as their own files, so that does not fail it. If it fails, the reason names other files.
- **An arm does not pass the rule: stop there.** The plan's test needs both arms on both sides. That is a finding, and you settle it before the comparison: change the plan before anything else is paid for. Do not change the arm's recipe once a phase has rows for it.
- **Runs of the control are missing.** It reached its ceiling. Raise `ceilingUsd` in `phases/spec-backed-4-control.json` and run the same command again.
- **How well an arm did changes nothing**, its planted faults included. No arm leaves `spec-backed-4` because of the control, and no round is added to either phase later. [The plan](spec-backed-4-plan.md) fixed that.
- **After either phase has rows, do not change a test, a step cap, a recipe or a task.** It would be fitted to the arms' answers.
- **The control is compared with `spec-backed-4` by the one test the plan names.** The report of `spec-backed-4` holds it. Do not compare them by hand before that.

**3. Run the comparison.** Start it right after the control, so that the two sides differ little in time.

```sh
runner$ caffeinate -i node bin/run.mjs spec-backed-4
runner$ caffeinate -i node bin/mutation.mjs spec-backed-4
runner$ node bin/report.mjs spec-backed-4
runner$ node bin/summary.mjs spec-backed-4
```

**4. Read the unmet behaviours, now that both phases have all their rows.** No command does this for you. Read every behaviour that a run left unmet in that run's own code, for the runs of both phases alike, and decide whether the run or the test is wrong. `node bin/grade.mjs run <run-dir>` lists the unmet ones.

- **A run left most behaviours of a task unmet.** Suspect the test's own preparation first: that is what went wrong with `griddle-7-2`. The one command does not stop for it.
- **The test is wrong** (it refuses a sensible answer). It is corrected by someone who is not told which arm or which phase gave the answer. The owner corrects the draft, adopts it again, commits, and publishes the bundles (section 1).
- **Both phases then start again under new ids.** Neither goes on under its id once a hidden test was corrected after `spec-backed-4-control` had rows. The rows already written stay in the ledger and count in nothing.

### If a phase stops

Run the same command again, the one command or the single one. Finished runs are skipped, whatever their status.

- **Usage limit** (exit code 75): the stopped run left no row and starts over. What it spent counts against the ceiling, and the report names it as abandoned. The same holds for a run that you stop with Ctrl-C. The loop above waits and retries. For a single phase, put `node bin/run.mjs <phase>` in place of `node bin/compare.mjs spec-backed-4 --yes`.
- **Phase ceiling:** raise `ceilingUsd` in the phase file first, or report what you have with `--partial`.
- **Step cap:** the run is recorded as `capped` and is never retried.

## 5. Read the results

| Output | What it is |
|---|---|
| `results/spec-backed-4-control/report.md` | one row per run of the control, and the behaviours met |
| `results/spec-backed-4/report.md` | the comparison, with the one test of the plan |
| `node bin/summary.mjs spec-backed-4` | a few lines per run: outcome, process, judge or review |
| `results/<phase>/grid/<task>.json` | only after [a review](#review-the-answers-of-a-phase): the grid of a task, with every probe on every answer, the marks and the counts. `<task>.listed.json` is a grid of listed answers |
| `results/<phase>/cards/` | only after a review: the cards, their key, the owner's marks and the score |
| `results/runs.jsonl` | one row per finished run |
| `runs/<stamp>/<task>/<arm>/<rep>/` | one run's files: `diff.patch`, `grades.json` (the reason for every value), `audit.json`, `judge.json`, `judge.1.json` (an earlier judgment, kept when the run is judged again with the newer judge), `mutation.json` (the planted faults), `review.json` (the review and its probes), `transcripts/`, `steps/` |

### The report

- **`Inputs:`**, a line near the top: which arms started with the living specs and which without. A difference between an arm of one group and an arm of the other is the workflow and the specs together. Two arms of the same group had the same inputs.
- **`Abandoned runs:`**, a line near the top that is there only when a run was started and stopped without a row. No table holds such a run, and its cell ran again. `at least` means that the step it was cut in reported no cost.
- **Headline** and **Comparison against vibe**: pass@1, median cost, and each arm's difference from `vibe`.
- **interlock against vibe, plan-mode and openspec**: the main comparison, just below the headline. It compares correctness and the arm's own tests, six comparisons in one table. The phase file names the arms (`focusArm` and `focusAgainst`). In this run the comparison is description: the one test of [the plan](spec-backed-4-plan.md) is in the section below it, and no pair of arms can pass here. `spec-kit` and `superpowers` are not in it, and are in every other table.
- **Living specs: kept against withheld**: the result of this comparison. It is the plan's one test, made on planted faults noticed, [explained below](#kept-against-withheld).
- **Strength of the arms' own tests**: for every arm and task, the planted faults that its runs' own tests noticed, the runs without a score, and how often a suite was red on its own code. The plan makes no test on this table: it is description.
- **Every pair of arms**: *Mean diff* is *Arm* minus *Against*, so a positive cost means *Arm* cost more.
- **Behaviours**: for the open tasks, `<met>/<total>` behaviours by kind, in place of a test count. `griddle-10` and `griddle-11` declare theirs in `tasks/griddle-10/task.json` and `tasks/griddle-11/task.json`, and `griddle-8` in `tasks/griddle-8/task.json`. `griddle-7-2` has 12. In the earlier phases T11 has 11, T12 has 12, T13 has 10 and `griddle-7` has 11, and `griddle-5` still counts its 485 tests.
- **Reviewed problems**: only in a phase that was reviewed, so not in this one. What the review found and the hidden tests did not, [explained below](#reviewed-problems).
- **Per-task**, **Per-arm** and **Per-stage**: every criterion, and the cost, time and turns of each step as median / maximum.
- **Quality of the added code**: the size, complexity and duplication of what each run added, with size first. Three measures are compared with `vibe`: added code lines, erosion and the cloned share. They are no verdict: a run that did less adds fewer lines, so read them beside the hidden result. Under version 2 of the graders' rules (below) there is a fourth: the share of small planted faults that the arm's own tests notice. [`docs/code-quality.md`](code-quality.md) explains each one and how to check it by hand.
- **Judged**: only in a phase that ran the judge, so not in this one. Scores from 0 to 10 on six dimensions and a merge verdict. The judge reads the brief, the contract, the diffs and the original files, without knowing the arm. It scores the quality of the code. It also lists requirements it thinks a run missed. That list is information only: hidden tests stay the measure of correctness. Check a claim in the run's code before you quote it. A line above the tables says how many of the judge's calls gave every score, and names a task whose scores rest on one order.
- **How far the judge can be trusted**: also only with the judge. Four counts about the judge, such as how often it claims a missed requirement on a run that passed every hidden test. None is a result about an arm.

### Kept against withheld

The section `Living specs: kept against withheld` of the report of `spec-backed-4` is the result of the comparison. It sets the runs of `openspec` and `interlock` that kept the specs against the runs of the same two arms in `spec-backed-4-control`, which started without them.

**The measure is planted faults noticed.** For each run the harness plants small faults, one at a time, in the production lines the run added: `&&` for `||`, or a comparison moved by one. It then runs the run's own tests. The score is the share of planted faults that made a test fail. No model reads or weighs anything.

- **Its first test is the plan's one test:** that share, 8 runs against 8. The labels are dealt again inside each arm and task, so a difference between the arms or between the tasks cannot make a result. It can reach p = 0.0015. To be shown, a difference has to repeat in at least three of the four pairs of an arm and a task.
- **A run without a score enters nothing.** Its own suite is red on its own code, so it would seem to notice every fault. It is never counted as 0. The line `Not in the test:` names each such run with its side and its reason. Compare how many there are on each side: specs that made a suite red more often would show there and not in the test.
- **Read a score only against other runs of the same task.** Some planted faults change nothing that a test could see.
- **Two measures stand beside it**, corrected together and apart from the test: the share of behaviours met, and the share of `established` behaviours met. Both are expected to be level. The table has a third row, reviewed problems. It reads `unobserved` here, because nothing is reviewed.

Try the rows in this order. The first that fits is the reading, as [the plan](spec-backed-4-plan.md#what-counts-as-a-result) fixed it:

| Outcome | Reading |
|---|---|
| p below 0.05, kept higher | with the specs, the tests of these two workflows noticed more of the faults planted in their own code, on these two tasks |
| p below 0.05, kept lower | with the specs, their tests noticed less, on these two tasks |
| not shown, and the difference is smaller than 0.10 either way | no difference shown, and the one observed is within what two runs of one arm differed by |
| not shown otherwise | no difference shown. Quote the observed difference; it is no proof of equality |

**What the result would not mean.** Tests that notice more planted faults check more of the code beside them. That is no count of mistakes: an answer can test well what it built and still have built the wrong thing. For correctness, read the line on the runs that met every behaviour, and the table of the behaviours that runs left unmet. A tie does not prove that the specs do nothing.

### Reviewed problems

Only a phase that [was reviewed](#review-the-answers-of-a-phase) has this section. The next run has none. The section reads pass 1 of the grids. It prints ids and numbers, never what a problem says. [`docs/code-quality.md`](code-quality.md#the-count-the-deciding-answers-the-floors-and-the-cards) has the rules in full.

- **A probe of the review** is a small test that the second reader wrote to show one problem. It is not a readiness probe of section 3.
- **A deciding answer** is one of the runs whose reviews and results decide which probes count. In a comparison of the specs kept against withheld they are the eight runs of its test on a task. A run of another arm that is reviewed later changes nothing for them.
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

- **Two floors** say how far the number moves when nothing differs: between two reviews of the same answer, and between two runs of one arm. The first needs a second pass; without one it reads `unobserved`.
- **A gap between two arms that is `within the floors` is no finding.** The report marks it.
- **An incomplete grid gives `unobserved`, never 0.** With `leads` in the phase file, or without the key, the count is information only and is in no test.

### Labels

- **`unequal inputs`**: some arms started with the living specs and some without them. It is on every table of the comparison, and on none of the control, where every arm started without them.
- **`not tested`** and **`underpowered`**: too few tasks or runs for a significant result. The sign-flip tests compare one number per task and are not made with two tasks, so in `spec-backed-4` they say nothing. Read the differences as sizes, not proof. The main comparison has another test, which deals the runs again inside each task. It is not tested against `vibe` and `plan-mode`, which run each task once. Against `openspec` it cannot go below p = 0.056, 0.11 after correction, so it shows no significant difference either. Only the test of kept against withheld has room: it can reach p = 0.0015.
- **`uncalibrated`**: judge scores that too few human labels back up. They stay out of the headline. A column needs at least 8 labelled runs, or 8 labelled pairs for a winner column, that all agree with the judge; with one miss it needs 12.
- **`chosen afterwards`**: the quality measures were picked after the phase had rows, as for `three-way`. A low p-value there is weaker evidence.
- **`partial`**: the ceiling stopped the phase.
- **`smoke`**: one or two runs per cell, with no headline and no significance test. A control is a smoke phase.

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

**Under version 2 of the graders' rules** three rows differ. A phase asks for version 2 with `graderRules: 2` in its file, as `spec-backed-4-control`, `spec-backed-4`, `spec-backed-pilot`, `spec-backed-control`, `spec-backed`, `fair-tasks-pilot` and `fair-tasks` do. Every phase without that key has version 1, the table as it stands.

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
| `phase.probes`, `phase.builtin-skills` | run the one command, which runs the missing probes, or run them by hand (section 3) |
| `net.api`, `net.github`, `net.pypi` | open direct access to the host; proxy settings are dropped |
| a chain probe stops at a cap | raise its flag, up to the phase's own cap, and rerun it |
| a probe answers `no` | do not start the phase; report the `answer` in its `verdict.json` |
| `stalled` or `capped` runs | a finding, not a breakage: go on to the next step |
| `harness_failure (pin…)` | the CLI changed: check `tool.claude` and `env.updates-off` |
| `harness_failure (subtype…)` or an authentication error | make a new token |

A fix to the harness or to an arm's recipe gets its own phase id once the phase has rows.

## Other phases

The steps are the same: `sh setup.sh <phase>`, the doctor, the probes it names, run, judge, report. The one command takes only a phase that names a `control`, and none of these does, so run their steps one by one.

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
| `spec-backed-control` | its control: `openspec` and `interlock` without the living specs | not run, and not needed any more: `spec-backed-4-control` is read for the same thing |
| `spec-backed-pilot` | its pilot | not run, and not needed any more |
| `spec-backed-2-control`, `spec-backed-2` | the second spec-backed comparison | both were removed before any run. `spec-backed-3-control` and `spec-backed-3` took their place. [Its plan](spec-backed-2-plan.md) is kept and says so |
| `spec-backed-3-control`, `spec-backed-3` | the third spec-backed comparison | both were removed before any run, because every free trial answer to both tasks met every behaviour. `spec-backed-4-control` and `spec-backed-4` took their place, with the same two tasks and another measure. [Its plan](spec-backed-3-plan.md) is kept as the record of the trials |
| `open-tasks-pilot-opus-5-6` | `vibe` alone on T11, T12, T13 and `griddle-7`, on Opus 5.6 | not run |
| `open-tasks-opus-5-6` | seven arms on T11, T12, `griddle-7` and `griddle-5`, on Opus 5.6 | 16 of 28 runs done; see `docs/open-tasks-results.md`. The 12 runs of the packs were not made, and are possible only at commit `a701718` ([below](#add-the-packs-to-open-tasks-opus-5-6)) |
| `open-tasks-pilot`, `open-tasks` | the same open tasks on Opus 5.5 and Claude Code 2.1.337 | replaced by the Opus 5.6 pair; rows they have stay under their own ids |
| `three-way-smoke`, `three-way` | the four arms on T5, T8, `griddle-5` and `griddle-6` | finished; see `docs/three-way-results.md` |
| `plan-mode-smoke`, `plan-mode-vs-vibe` | `plan-mode` against `vibe` on five kettle tasks | finished |
| `packs-smoke`, `packs` | `spec-kit`, `superpowers` and `mattpocock` against `vibe` on T5, T8, `griddle-5` and `griddle-6`, on Opus 5.5 | not run; `spec-kit` and `superpowers` ran in `spec-backed` instead, and are in the next run |
| `openspec-smoke` | `openspec` alone on T1 | a check of one arm |
| `phase-0`, `phase-1`, `phase-2` | seven arms | refused until you set their caps |

### Review the answers of a phase

**This is not part of the next run.** A review looks for problems in answers that the hidden tests did not find. It was prepared for the third comparison, which never ran. [The third plan](spec-backed-3-plan.md) has its rules. It put the check at about $70 and the review of sixteen answers at about $90, not measured. A review may cost twice its figure: the first calls of the check give the price.

In the commands below, `<phase>` is the phase you want reviewed and `<control>` is its control. The check also needs the stored runs of `spec-backed` on the runner. In the phase file, `reviewedProblems` says how the count is used, and `reviewChecklists` pins the checklists.

**First, check the review.** The review counts problems in answers, and the check says how far that count can be trusted. It reads 13 answers that exist already. It decides one setting, `reviewedProblems` in the phase file.

Put the private inputs in place. They are the `review/` folder of the private targets repository: the checklists, the packed answers and three lists of answers. The setup script brings it with the bundles. If it is not there, the owner has not published it, and nothing can be reviewed yet.

```sh
runner$ cd ~/IdeaProjects/chronometer
runner$ mkdir -p .cache/review && cp -R ~/IdeaProjects/chronometer-targets/review/. .cache/review/
runner$ grep -c '"phase":"spec-backed"' results/runs.jsonl
```

The last command must print 13. The stored runs of `spec-backed` must lie under `runs/`, with their rows in `results/runs.jsonl`, on the machine where the check runs. If they do not, copy `runs/` and `results/` back from the archive first.

Then count the answers and the calls. This sends nothing. It must name 6 answers of `griddle-7-2` and 7 of `griddle-10`.

```sh
runner$ node bin/review.mjs spec-backed --dry-run --ceiling-usd 70 --every-run --tasks griddle-7-2 --arms vibe,plan-mode,openspec,interlock,spec-kit --review-model claude-fable-5-1
runner$ node bin/review.mjs <phase> --dry-run --ceiling-usd 80 --answers .cache/review/griddle-10-check.json --review-model claude-fable-5-1
```

`superpowers` is left out, because its misses on `griddle-7-2` were the test's fault. Now the paid reviews. Each ceiling is about twice the estimate.

```sh
runner$ caffeinate -i node bin/review.mjs spec-backed --ceiling-usd 70 --every-run --tasks griddle-7-2 --arms vibe,plan-mode,openspec,interlock,spec-kit --review-model claude-fable-5-1
runner$ caffeinate -i node bin/review.mjs <phase> --ceiling-usd 80 --answers .cache/review/griddle-10-check.json --review-model claude-fable-5-1
```

Then both grids and the cards. A grid runs every probe of the reviews on every answer of the task, and calls no model.

```sh
runner$ node bin/grid.mjs spec-backed --dry-run --tasks griddle-7-2 --answers .cache/review/griddle-7-2-reference.json
runner$ node bin/grid.mjs <phase> --dry-run --answers .cache/review/griddle-10-check.json --listed-only
runner$ caffeinate -i node bin/grid.mjs spec-backed --tasks griddle-7-2 --answers .cache/review/griddle-7-2-reference.json
runner$ caffeinate -i node bin/grid.mjs <phase> --answers .cache/review/griddle-10-check.json --listed-only
runner$ node bin/cards.mjs draw spec-backed
```

**How long a grid takes.** Read the number of cells from the grid's dry run. Each cell is one start of the target's runner on a fresh copy. A stopped grid goes on where it stopped: run the same command again.

The owner reads `results/spec-backed/cards/cards.md`, about half an hour for 16 cards, and writes `real`, `not-real` or `unsure` for each in `marks.json` beside it. Do not open `key.json` before that. Then score them:

```sh
runner$ node bin/cards.mjs score spec-backed
```

The third plan fixed five thresholds:

| Threshold | Read from |
|---|---|
| 1. At least 6 of every 10 accepted probes reached a result on the answer they were written for | each of the two grids by itself, its `probes:` line |
| 2. At least half of the planted answers are found | the grid of `griddle-10`, `planted answers found` |
| 3. At least half of the unmet behaviours are found by both | the grid of `griddle-7-2`, `unmet behaviours found by both` |
| 4. The two good answers hold at most two reviewed problems together | the grid of `griddle-10`, its two `good answer` lines |
| 5. At least six counted cards are decided, and three quarters of those are `real` | the cards of `griddle-7-2`, the `counted` line of the score |

- **A review did not finish, or a grid is incomplete.** Repeat the review command until no line says `unobserved`, then the grid command until its grid is complete, and read the threshold then. Stored replies are used again and cost nothing.
- **All five are met.** The owner sets `reviewedProblems` to `measure` in the phase file, commits it to `main`, and the runner fetches it as in section 1. Do this before the first row of the phase or its control, or not at all.
- **A threshold is not met, or stays unread only because a call cannot be sent.** Leave `reviewedProblems` as `leads`. The phase can run all the same, as long as its own test does not need the count.

**Then review the runs, run the grid and write the report**, once the phase and its control have all their rows and their planted faults. In a comparison of the specs kept against withheld these are the sixteen runs of its test: every run of the control, and every run of `openspec` and `interlock` in the comparison. `references.json` holds the reference answer of each task.

```sh
runner$ caffeinate -i node bin/review.mjs <control> --ceiling-usd 90 --every-run --review-model claude-fable-5-1
runner$ caffeinate -i node bin/review.mjs <phase> --ceiling-usd 90 --every-run --arms openspec,interlock --review-model claude-fable-5-1
runner$ node bin/grid.mjs <phase> --dry-run --answers .cache/review/references.json
runner$ caffeinate -i node bin/grid.mjs <phase> --answers .cache/review/references.json
runner$ node bin/report.mjs <phase>
```

A grid counts nothing until all eight runs of its task are reviewed. If a review stopped, repeat it until the grid's dry run waits for nothing, or only for an answer whose call was not sent. Such an answer leaves the count of that task `unobserved`, and that does not hold up the report. Use the same review model every time: the grid refuses reviews by two models.

**A review stops** at a usage limit or at its ceiling: run the same review command again. It asks only for what is missing. The ceiling holds for each command by itself. Do not add `--force`: it pays for every call again.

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

   Run the setup script again (section 2) with `open-tasks-opus-5-6` in place of `spec-backed-4`. It adds `uv` 0.12.24 for `spec-kit`. Then open a new login window and type the token. The checkout now holds an older copy of this guide, so go on with this page and not with that copy.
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
