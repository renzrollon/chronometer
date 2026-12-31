# Proposal

## Why

The first spec-backed comparison ran 13 times and could not rank the arms. Every arm met everything on one task, one behaviour did all the separating on the other, each arm had one run per task, the control never ran, and the judge's scores moved with the reading order. The second comparison was prepared and not run; its own plan says that no difference can be shown with two runs a side on one task.

Two runs per arm are the owner's limit. Under it, one question can still be tested: do the living specs change what `openspec` and `interlock` deliver? The same two workflows, with the specs and without, on two tasks, give 8 runs against 8 in four strata. No pair of arms can reach that. This change builds what that test needs: tasks on which the specs have work to do, a count of problems that a challenge did not remove, and a plan that names the one test before the first run.

It builds on `add-answer-review`, which reviews one answer at a time and stores problems, refutations and probes. That change counts nothing.

## What Changes

**Counting**

- **A new command, `node bin/grid.mjs <phase>`**, runs every stored probe on every reviewed answer of its task. It makes no model call. A probe is admitted when, among a set of answers fixed in advance, one fails it by assertion, another passes it, and the task's reference answer does not fail it. In the comparison that set is the eight runs of the test on that task, sixteen over both tasks, with the reference answer as a guard, so the count does not move with how many other answers were reviewed, and nothing is counted before each of the eight is made and reviewed.
- **An answer's count is its unmet behaviours plus its reviewed problems**: the rules it breaks that the hidden tests did not already count, each once. No model sets a severity; a problem's class comes from its basis.
- **Two floors stand beside every gap**: the same answer reviewed twice, and two runs of one arm in one phase.
- **The review is checked before it is used.** It reads stored answers whose misses the ledger already holds, and answers from which the lines of one rule were taken out. The owner marks 16 problem cards without seeing arm, run or verdict. The plan fixes five thresholds; if one fails, the count is printed as leads and is in no test.
- **`node bin/review.mjs` reviews every scored run when asked**, and answers from a list that are no ledger runs. A phase may pin its checklists.

**Tasks**

- **Two new griddle tasks, `griddle-10` and `griddle-11`.** Each has 14 to 20 behaviours, at least four of them implied. At least six rest on a rule the application's code already keeps, and at least four of those live outside the files the answer changes, are stated by a living spec, and are kept only by code the answer itself writes.
- **A third kind of behaviour, `established`**, for spec-backed tasks, so the report shows those behaviours apart.
- **An audit of the living specs**: every behaviour is marked as stated by them, not mentioned, or spoken against. One they speak against is repaired or removed.
- **Free trials with and without the specs**, built and graded by a tracked command, `node bin/trial.mjs`. A candidate leaves only when every trial answer is complete, never because one input did better. Three candidates are tried, in an order fixed here; with fewer than two adopted, no paid run starts.

**The plan**

- **The control of the first comparison runs first.** It never ran. Four runs, about $40, show whether both spec workflows can work without the folder; if one cannot, the test below loses half its strata.
- **`spec-backed-3-control` and `spec-backed-3`** replace the two prepared phases of `spec-backed-2`, which have no rows. The control runs the two spec workflows without the specs; the comparison runs all six arms. The two spec workflows run every task twice, in both phases; the four other arms run it once: 8 and 16 runs. A phase key, `onceFor`, names the arms that run once.
- **One test is named in advance**: kept against withheld, on the share of behaviours met, two-sided and exact. Three more measures are named beside it. The six-arm tables are description, and the plan says that no pair of arms can pass at this size. What is written when no difference is shown is fixed too.
- **The report gains two sections**: reviewed problems, and the living specs kept against withheld, which reads the rows of the phase's control.
- **`docs/spec-backed-3-plan.md`** fixes all of this before the first run, with who knew what and the limits. `docs/spec-backed-2-plan.md` stays and says that it was superseded. The operator guide is rewritten around the new phases.

Not in this change: a new arm, a reviewer between spec and code, plan-mode with the specs, head-to-head pairs, a repair round for probes that do not load, a review of the four arms that are not part of the test. No paid command is run by this change.

## Capabilities

### New Capabilities
- `problem-count`: the grid of probes by answers, the answers that decide, the rule for admitting a probe, the count of an answer, the two floors, answers from a list, the check on planted answers, and the cards for a blind reading.

### Modified Capabilities
- `answer-review` (added by `add-answer-review`, not yet archived): every scored run can be reviewed, an answer can come from a list, and a phase's pinned checklist is the one used. Two of that change's requirements are widened with every scenario kept, and two are added.
- `task-catalog`: the third kind and the larger count of behaviours for spec-backed tasks, the two new tasks, the record of where an established rule lives, the audit of the living specs, the trial with and without the specs, and the command that builds, grades and packs a trial answer.
- `eval-report`: the section of reviewed problems, the section of kept against withheld with its exact test, and two phase keys the report reads.
- `operator-guide`: the guide is written around `spec-backed-3-control` and `spec-backed-3`, with the control of the first comparison and the check of the review before them.
- `run-driver`: a phase may name arms that run each task once, whatever its repetitions.
- `runner-lifecycle`: the cleanup refuses while the grid, a trial or the cards command is running, and knows the scratch a pack leaves.

## Impact

- **New:** `bin/grid.mjs`, `bin/trial.mjs`, `bin/cards.mjs`; `lib/review-grid.mjs`, `lib/grid-file.mjs`, `lib/answers-list.mjs`, `lib/trial.mjs`, `lib/cards.mjs`, `lib/report-review.mjs`, `lib/report-specs.mjs`; `phases/spec-backed-3.json`, `phases/spec-backed-3-control.json`; `docs/spec-backed-3-plan.md`; tests for each.
- **Changed:** `bin/review.mjs` (a file of `add-answer-review`, which is built first; its `lib/probe.mjs` and `lib/review-file.mjs` are called, not edited); `lib/catalog.mjs`; `lib/phase.mjs`; `bin/run.mjs` (the driver checks a phase's control and runs the arms of `onceFor` once); `lib/stats.mjs` (an exact test over strata the caller names); `bin/report.mjs`; `bin/clean.mjs`; `docs/operator-guide.md`, `README.md`, `docs/code-quality.md`, `CHANGELOG.md`, `docs/spec-backed-2-plan.md`, `docs/spec-backed-plan.md`; the tests that name the next run.
- **Removed:** `phases/spec-backed-2.json`, `phases/spec-backed-2-control.json`, and the phase and plan assertions of `test/spec-backed-2.test.mjs`. `griddle-7-3` stays in the catalog; the `fair-tasks` phases run it.
- **Money:** nothing is spent by building this. The plan's estimates, scaled from the rows of `spec-backed`: the control of the first comparison about $40, the check about $70, the control about $80, the comparison about $150, the review of the sixteen answers of the test about $90. About $430, of which the test itself needs about $250. The price of a review call is not measured yet and may be twice its figure.
- **Run code:** the grid and the trial grading execute answers' code, under the gate and the token-free environment of the hidden tests. A packed answer is never exempt from that gate.
- **Private data:** drafts, hidden tests, basis records, audits, proofs, trial answers, checklists, grids and cards hold a target's source. They live under ignored paths (`.cache/`, `runs/`, `results/`), in the target's own repository and in the private targets repository. No tracked file says what a behaviour of the new tasks is.
- **What a ship run leaves open:** one box, 6.1, the authoring of the two tasks. It needs one fresh agent per draft, check and trial answer, which a ship run does not start.
- **The owner's steps:** adopting the two tasks signs commits and publishes the target's bundle and the review's private inputs. They are one command in the ignored authoring area, as before.
- **Dependencies:** none. Node standard library only.
