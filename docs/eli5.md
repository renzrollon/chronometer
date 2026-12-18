# Chronometer in plain language

This page is for readers who are not engineers. It explains what chronometer does, how to set it up on a new machine, what to run and how to read the result. The exact, complete steps are in [`operator-guide.md`](operator-guide.md); this page tells you which part of the guide to use and why.

## What it is

Chronometer is a fair taste-test for ways of getting an AI to write code.

People have different "recipes" for using Claude Code. Chronometer calls them **arms** and has eight:

- **vibe**: just ask Claude to do the job.
- **plan-mode**: make Claude write a plan before it starts.
- **openspec**: use OpenSpec's own skills to explore the job, write a change, then build it.
- **superpowers, spec-kit, mattpocock, pstack, interlock**: install a published workflow plugin and follow its steps.

Each arm gets the same job on the same practice app, and every result is graded the same way. Chronometer then reports which arm did better and what it cost.

- **The practice app** is *kettle*, the till software for a made-up coffee shop called Bramble Roasters.
- **The jobs** (T1 to T8, in `tasks/`) are feature requests written the way the shop owner would write them. For example, T1 is "one sold-out list for both counters" and T3 is "stop double-taps from making duplicate orders".
- **One run** starts from a fresh copy of the app. Claude works on its own, with nobody to answer its questions, and its work is graded as soon as it finishes.
- **The grading:**
  - Secret tests that Claude never sees check whether it actually did the job.
  - Other checks confirm that it didn't break existing features, didn't cheat by weakening tests, and only touched the files it should have.
  - Time and cost are recorded.
  - Afterwards, a separate Claude "judge" scores code quality without knowing which arm wrote the code.
- **The output** is one scoreboard that compares every arm with plain vibe.

A group of runs is called a **phase**, and each phase is a file in `phases/`. One comparison is ready to run: **plan-mode against vibe**, 30 runs (`phases/plan-mode-vs-vibe.json`). The packs comparison (spec-kit, superpowers and mattpocock against vibe) is the next one in line, and its probes come first: test runs that show each of the three can finish a small job, which the operator guide's last section describes. Phases 0, 1 and 2 won't start until someone gives them budgets (their caps are empty on purpose); the other phases already have theirs.

## 1. Set up a new machine

### Before anyone can set up: publish kettle (owner, once)

A new machine downloads chronometer and kettle from GitHub. As of 2026-12-11, kettle has never been put on GitHub, so this has to happen first. The owner creates a GitHub repository for kettle (private is fine), adds it as the remote, and pushes every branch and tag:

```sh
git push --all && git push --tags
```

Pushing only `main` is not enough: the jobs are cut from the `demo-baseline` tag and the `demo-recording` branch. See [section 1 of the guide](operator-guide.md#1-get-the-code).

### Why there is a separate account

While it works, Claude runs commands without asking permission. So it runs inside a throwaway user account that can't see your files, and you delete that account at the end. Never run a phase from your own account.

### The steps

When you copy a command from the guide, **leave out the `operator$` or `runner$` at the start of the line**. `operator$` means "type this in your own account", `runner$` means "type this in the throwaway account".

| Step | Where | What you do | Guide section |
|---|---|---|---|
| A | your own account | Run `claude setup-token`. It opens a browser and prints a key starting `sk-ant-oat01-`. Save it in your password manager; it lasts a year. Then run `chmod 700 ~` so your home folder is private. | [What you need](operator-guide.md#what-you-need) |
| B | your own account | Create the throwaway account and switch into it. You need admin rights for this. | [Create the account](operator-guide.md#create-the-account) |
| C | throwaway account | Download chronometer and kettle into `~/IdeaProjects/`, then sign out of GitHub with `gh auth logout`. Otherwise Claude could fetch the answer key from GitHub. If you were given kettle as a file (a "bundle") or a folder, skip its download: the setup script in step D takes it from there. | [1. Get the code](operator-guide.md#1-get-the-code) |
| D | throwaway account | From the chronometer folder, run the setup script: `sh setup.sh`. It installs the tools at the exact versions the guide lists and builds the practice copies. It asks you to type `disposable`, asks where kettle is if it can't find it, and asks for a yes to its plan. Open a new window when it is done. The guide also has the same steps by hand. | [Run the setup script](operator-guide.md#run-the-setup-script) |
| E | throwaway account, every new window | Paste the token. It is never saved to disk, so you do this again whenever you open a new window. | [The token, per session](operator-guide.md#the-token-per-session) |

## 2. What to run

**You need:** a Mac or Linux machine, a Claude subscription, the tools from step D, and an afternoon.

**About cost:** a subscription doesn't send you a bill. The dollar amounts below are estimates of what the same work would cost at API prices, and the budget caps use them. Runs still count against your plan's 5-hour and weekly usage limits.

Run these from the chronometer folder, in this order:

| # | Command | What it does | Cost | Time |
|---|---|---|---|---|
| 1 | `node bin/doctor.mjs --network phases/plan-mode-smoke.json` | Health check. One line per requirement, each marked `pass` or `fail`, with how to fix each `fail`. Only `phase.builtin-skills` should fail at this point. | free | seconds |
| 2 | the task chain below | Builds the practice copies of kettle and proves each job's answer key passes its own secret tests. The last line should say `fail 0`. | free | about 5 minutes |
| 3 | `node bin/probe.mjs builtin-skills --max-budget-usd 1 --max-turns 2`, then `node bin/probe.mjs exit-plan-mode --max-budget-usd 2 --max-turns 10` | Two tiny test calls that confirm plan mode behaves as expected. Afterwards run step 1 again; it should report no failures. | under $3 | minutes |
| 4 | `caffeinate -i node bin/run.mjs phases/plan-mode-smoke.json` | **Smoke test:** a single real run, to check the whole pipeline works. | under $1 expected; it stops at $30 | a few minutes |
| 5 | `node bin/summary.mjs plan-mode-smoke` | Shows what that run did. Only continue if it says `ok` and shows the hidden tests as a number out of 9. | free | instant |
| 6 | `caffeinate -i node bin/run.mjs phases/plan-mode-vs-vibe.json` | **The real comparison:** 30 runs (2 arms × 5 jobs × 3 tries each). | about $16 when we ran it; it stops at $310 | about 1 hour |
| 7 | `caffeinate -i node bin/judge.mjs plan-mode-vs-vibe --friction`, then `node bin/report.mjs plan-mode-vs-vibe` | Scores code quality, then writes the scoreboard. | roughly $10 to $40 | 15 to 60 minutes |

The task chain for step 2 (copy all four lines at once):

```sh
node targets/kettle/snapshot.mjs baseline && node targets/kettle/snapshot.mjs wiring \
  && node bin/tasks.mjs validate && node bin/tasks.mjs materialize all \
  && node bin/tasks.mjs oracle all && node bin/grade.mjs oracle all \
  && npm test 2>&1 | tail -8
```

`caffeinate -i` stops a Mac from going to sleep while it runs. On Linux, leave it out.

**If step 6 stops with `usage limit at …`:** you hit your plan's limit. Wait for it to reset, then run the same command again. It skips the runs that already finished and carries on. Pressing Ctrl-C or closing the window works the same way: open the throwaway account again, paste the token again (step E) and rerun the command.

**If anything else goes wrong:** look up the name the doctor or the driver printed in [When a step fails](operator-guide.md#when-a-step-fails).

**Afterwards:** copy the results back to your own account ([Bring the results back to your account](operator-guide.md#bring-the-results-back-to-your-account)). That step first checks that your token didn't end up in any file. Then delete the throwaway account ([6. Clean up and uninstall](operator-guide.md#6-clean-up-and-uninstall)).

## 3. What you get and how to read it

You get two things:

- **`results/plan-mode-vs-vibe/report.md`**: the scoreboard, plus one chart per job.
- **`node bin/summary.mjs plan-mode-vs-vibe`**: a few lines per run, saying what happened, what it cost and what the judge said.

### Each run ends with exactly one status

| Status | Plain meaning | Counted in the score? |
|---|---|---|
| `ok` | finished normally | yes |
| `capped` | ran out of budget, turns or time | no, but counted separately |
| `stalled` | got stuck, for example kept asking a question nobody answered | no, but counted separately |
| `harness_failure` | the test equipment broke, not Claude | no |
| `contaminated` | Claude peeked at the answer | no |

### The checks most worth knowing

- **`hidden-fail-to-pass`**: the secret test. Did it actually do the job? Shown as "passed out of total".
- **`pass-to-pass`**: did it avoid breaking things that already worked?
- **`integrity`**: did it avoid cheating, for example by deleting or weakening tests?
- **`scope`**: did it only touch the files it was supposed to?
- **`autonomy`**: did it stay off GitHub, as instructed?

Each check shows `pass`, `fail`, `n/a` (doesn't apply) or `unobserved`. `unobserved` means the harness couldn't tell, and the reason is written next to it. Chronometer never guesses.

### Reading the scoreboard in four steps

1. **Headline table:** look at **pass@1** (how often a run did the whole job right on its own) and the **difference in cost compared with vibe**. A plus sign means better, or more expensive, than just asking.
2. **Runs that didn't count:** look at how many runs were `capped` or `stalled`. Many of them means that arm struggles to finish without a human.
3. **`underpowered`:** with only 5 jobs, the numbers show which way the difference points and roughly how big it is, but they are not proof.
4. **`uncalibrated`:** judge scores that no human has spot-checked. They're printed, but keep them out of decisions.

What the driver prints looks like this (an example, not a real result): one line per run, such as `T1/plan-mode/1: ok; $4.12`, and at the end `phase plan-mode-smoke: complete: 1 of 1 runs; $4.12 of the $30 ceiling spent`.

The full reference for every section of the report, every check and every file a run leaves behind is [5. Read the results](operator-guide.md#5-read-the-results).
