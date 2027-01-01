# chronometer

chronometer runs different Claude Code workflows on the same coding task, with nobody at the keyboard, and grades what each one produces. The main grade is a hidden test suite that the workflow never sees.

## Results

<!-- Figures come from docs/three-way-results.md sections 1 and 4 to 8. The small-task cost and time averages come from section 1 of its earlier revision (git show 7ea5898:docs/three-way-results.md); no T5 or T8 run was added since. Multiples are against vibe. -->

> **Phase complete, 2026-12-16: 27 runs, 4 tasks.** Evidence: [`docs/three-way-results.md`](docs/three-way-results.md).

**The plain prompt (vibe) was the only workflow to pass every hidden test on every task, and it was the cheapest. All four workflows wrote nearly the same design. With four tasks, no difference here is statistically significant.**

### Correctness

| Workflow | Runs passing all hidden tests | T5 (16 tests) | T8 (50 tests) | griddle-5 (485 tests) | griddle-6 (442 tests) | Integrity, griddle-5 / griddle-6 |
|---|---:|---:|---:|---:|---:|---|
| vibe (control) | **6 of 6** | 3 of 3 runs | **1 of 1 runs** | 485 | **442** | pass / fail |
| plan-mode | 6 of 7 | 3 of 3 runs | **2 of 2 runs** | 485 | 436 | **pass / pass** |
| openspec | 4 of 7 | 3 of 3 runs | 0 of 2 runs (47 each) | 485 | 436 | fail / pass |
| interlock | 4 of 6 scored | 3 of 3 runs | 0 of 2 runs (47 each) | 485 | stalled (440, not scored) | fail / pass |

Integrity fails when a run edits existing tests or the test setup. vibe (griddle-6) and interlock (griddle-5) both raised the frozen test timeouts. openspec's edits were harmless restructuring.

### Cost and time

| Workflow | Small tasks, average cost | Small tasks, average time | griddle-5 cost | griddle-5 time | griddle-6 cost | griddle-6 time |
|---|---:|---:|---:|---:|---:|---:|
| vibe (control) | **$0.85** | **3.0 min** | **$8.93** | 21.6 min | **$8.01** | **24.6 min** |
| plan-mode | $0.97 (1.1×) | 3.5 min (1.2×) | $9.05 (1.0×) | **21.2 min** (1.0×) | $9.13 (1.1×) | 28.9 min (1.2×) |
| openspec | $2.35 (2.8×) | 6.9 min (2.3×) | $19.29 (2.2×) | 54.4 min (2.5×) | $16.30 (2.0×) | 41.8 min (1.7×) |
| interlock | $4.42 (5.2×) | 12.8 min (4.3×) | $10.89 (1.2×) | 41.6 min (1.9×) | $12.76 (1.6×), stalled | 47.4 min (1.9×), stalled |

Small tasks are T5 and T8. vibe has one T8 run where the others have two, so the averages do not cover quite the same mix.

## Code quality review

**Same design, different edges.** Given a precise contract, all four workflows chose the same modules and patterns, and often the same names. The differences are in reuse, scope and tests.

### Blind review scores

Reviewers had the brief and the contract, but not the workflow names. griddle-6 had no blind review.

| Workflow | Small tasks, average (/25) | Small tasks, range | griddle-5 code (/20) | griddle-5 tests (/15) | griddle-5 total (/35) |
|---|---:|---:|---:|---:|---:|
| vibe (control) | 20.8 | 18 to 24 | 16 | **15** | **31** |
| plan-mode | **21.4** | 19 to 23 | 13 | 12 | 25 |
| openspec | 19.8 | 18 to 22 | 12 | 14 | 26 |
| interlock | 18.4 | 17 to 19 | **18** | 10 | 28 |

### What the reviewers found on griddle-5

| Area | vibe | plan-mode | openspec | interlock |
|---|---|---|---|---|
| Role types | derived from one table | **retyped by hand in six services** | derived | derived |
| Hard-coded roles left | payments, grant, revoke | same | same | none |
| Title length check | matches the database | **disagrees with the database on emoji** | matches | matches |
| Changes beyond the brief | comments in route files | comments in route files, seed timestamps | **seed rewritten**, core `route.ts` edited | almost none |
| New tests | full; compares migrated rows field by field | good; migrated rows not compared | full; two brittle tests | **no migration, wording or grant-payload test** |
| Existing tests | extended | several renamed, with no new check | kept, new cases added beside them | **rewritten; admin cases lost** |

Bold marks the main defects. None of the four departs from the contract.

### What the reviewers found on the small tasks

| Finding | Where |
|---|---|
| The receipt's layout helpers are copied instead of shared | T5: 4 of 12 runs (openspec 2, interlock 1, vibe 1) |
| An exact contract detail is lost (`sku: null`, or an argument's shape) | T8: every openspec and interlock run |
| The order time never reaches pricing, so happy hour cannot apply at the till. Possibly out of scope: the contract says the order book is "wired separately". | T8: one run each of plan-mode, openspec and interlock |

### Code size

| Workflow | Source lines, griddle-5 / griddle-6 | Comment share, griddle-5 / griddle-6 | Test cases, T5 / griddle-5 / griddle-6 |
|---|---:|---:|---:|
| vibe (control) | 309 / 764 | 30% / 27% | 31 / 66 / 94 |
| plan-mode | 281 / 746 | 27% / 26% | 31 / 64 / 104 |
| openspec | 304 / 728 | 25% / 30% | 47 / 71 / 124 |
| interlock | 192 / 569 | 10% / 15% | 51 / 56 / 89 |

### Model judge (/10)

`claude-fable-5-2` scored each workflow's latest run per task, without seeing the brief or the contract. ✓ means "merge", △ "merge after changes", and † a run that fails hidden tests.

| Workflow | T5 | T8 | griddle-5 | griddle-6 |
|---|---:|---:|---:|---:|
| vibe (control) | **8.7** ✓ | 7.9 ✓ | 8.0 ✓ | 5.8 △ |
| plan-mode | 7.7 ✓ | 5.5 △ | 6.3 △ | 7.8 ✓ † |
| openspec | 6.3 △ | **8.0** ✓ † | **8.1** ✓ | **8.0** ✓ † |
| interlock | 7.6 △ | 7.2 △ † | 5.8 △ | not judged (stalled) |

The judge would merge three of the four failing runs it saw. It also reverses the blind code review on griddle-5, where interlock came first and openspec last. Neither has been calibrated against human reviewers.

## What stands out

- **The spec workflows lose exact details.** The contract is rewritten as a spec, then as tasks, and the code follows the rewrite. This caused every openspec and interlock failure on T8, and at least one for each on griddle-6.
- **interlock wrote the leanest griddle code and, on griddle-5, the weakest tests.** It has 22 to 38% fewer source lines than the others on the two griddle tasks.
- **interlock's stall came from machine load.** Its final test run timed out under parallel load. The grader's own run of the same code passes the existing suite.
- **The review scores do not rank the workflows.** Runs of the same workflow differ as much as the workflows do.

## What was run

```mermaid
flowchart LR
  T["Same task<br/>clean snapshot"] --> V["vibe"]
  T --> P["plan-mode"]
  T --> O["openspec"]
  T --> I["interlock"]
  V --> G["Same graders<br/>hidden tests, existing tests,<br/>integrity, scope"]
  P --> G
  O --> G
  I --> G
  G --> R["Quality review of the diff<br/>blind review, model judge"]
```

| Workflow | Steps |
|---|---|
| vibe | the task as a plain prompt |
| plan-mode | plan, then implement the plan |
| openspec 2.3.0 | explore, propose, apply |
| interlock 1.26.0 | spec, resolve open questions, ship |

| Task | Codebase | Request | Brief | Runs per workflow |
|---|---|---|---:|---|
| T5 | kettle, a coffee-shop till (Node.js) | low-stock warnings and a delivery sheet | 335 words | 3 |
| T8 | kettle | stamp cards and a weekday happy hour | 508 words | 2 (vibe 1) |
| griddle-5 | griddle, a private web app (TypeScript, Postgres) | move officer permissions to a new duty table | 1,305 words | 1 |
| griddle-6 | griddle | run the app as a hosted test site | 2,370 words | 1 |
| T11 | kettle | low-stock warnings and a delivery sheet, asked as an owner would | open, up to 250 words | not run yet |
| T12 | kettle | stamp cards and a weekday happy hour, asked as an owner would | open, up to 250 words | not run yet |
| T13 | kettle | find and fix what is wrong in the finished till (the bug hunt) | open, up to 250 words | pilot only: `vibe` met all 10 behaviours, so it is not in `open-tasks` |
| griddle-7 | griddle | a hosted test site behind a passphrase, with a reset that cannot drop real members | open, up to 250 words | not run yet |
| T11-2, T12-2, griddle-7-2 | as T11, T12, griddle-7 | the same three requests, word for word, with new hidden tests | open, up to 250 words | griddle-7-2 once in `spec-backed`; the others not run yet |
| griddle-7-3 | griddle | the request of griddle-7-2, with a fairer preparation of its data | open, up to 250 words | not run yet |
| T14 | kettle | items that run out for the day | open, up to 250 words | not run yet |
| T15 | kettle | what the shop took today | open, up to 250 words | not run yet |
| T16 | kettle | a screen by the door for orders being made and ready | open, up to 250 words | not run yet |
| T17 | kettle, finished app | giving money back after an order was collected | open, up to 250 words | not run yet |
| T18 | kettle, finished app | changing an order before it is made | open, up to 250 words | not run yet |

T11, T12, T13 and griddle-7 are open tasks: a short request in the owner's words, a note of names only, and hidden tests that count behaviours, not tests. T5, T8 and griddle-6 stay in the catalog, because the published rows carry those ids and a regrade loads the current task, so editing them in place would grade old runs with new tests. No open task has a result yet. Their two phases are `open-tasks-pilot-opus-5-6` and `open-tasks-opus-5-6`; [the operator guide](docs/operator-guide.md#other-phases) gives their state. `open-tasks-pilot` and `open-tasks` are the same pair on Opus 5.5.

The tasks from T11-2 down belong to `fair-tasks-pilot` and `fair-tasks`, which ask whether Interlock does better after its repairs. [The plan](docs/fair-tasks-plan.md) was written before their first run. `griddle-7-2` ran in `spec-backed`, with `griddle-8`, a larger open task of griddle; that phase has [a plan of its own](docs/spec-backed-plan.md). `griddle-7-3` is the same request with a fairer preparation of its data, and the two fair-tasks phases run it. The next run, `spec-backed-4`, has `griddle-7-3` and `griddle-8`, and two tasks written for the spec-backed comparisons, `griddle-10` and `griddle-11`.

## What was held constant

| Variable | Control |
|---|---|
| Model | `claude-opus-5-5` at high effort, for every step the harness starts |
| Claude Code | 2.1.337, checked on every run |
| Prompt | the same brief, plus a contract naming what the hidden tests import |
| Starting state | a clean snapshot, an empty Claude config, no memory and no MCP servers |
| Human input | none: every workflow is told to take its own recommended answer and continue |
| Workflow setup | fixed before the runs; the driver refuses an edited recipe within a phase |
| Limits per step | the same for every workflow on a task, and raised before griddle-5 |

**Validity checks**

- **The tasks are solvable.** The reference solution has to pass the hidden tests before any run starts.
- **The answer stays hidden.** Every run is audited, and one that reached the answer is not scored.
- **The review is blind.** Reviewers saw diffs under random labels, without workflow names.
- **The judge is consistent.** It scored every diff in two presentation orders, which differ by 0.39 points on average.

**Known weaknesses**

- **The author of this evaluation also wrote interlock.**
- **The sample is small.** Four tasks with one to three runs each cannot give a p-value below 0.125.
- **The plan shrank, for time.** It went from nine tasks with three runs each to four tasks with one, mostly after the first T5 and T8 results were in.
- **griddle's own test suite times out under load.** That led to two integrity failures and interlock's stall.
- **interlock was handicapped on T5 and T8.** The harness gave it no test profile, so it skipped its own verification step.
- **interlock's effort is not fully controlled.** Its ship step starts Claude itself and keeps its own effort setting.
- **The blind reviewers were Claude agents, not people.** On griddle-5 they saw diffs without the base code. On T5 they marked down some openspec and interlock comments that cite design documents they were not shown.

## Environment and cleanup

- **Isolated:** runs execute without permission prompts, so they use a throwaway user account that holds nothing else. The token is entered per session and never saved.
- **After each run:** the work directory, the workflow's clone and the Claude config are deleted. The diff, transcripts and grades are kept.
- **After a phase:** copy the results out, run `node bin/clean.mjs --state --yes`, then delete the account. [Section 6 of the operator guide](docs/operator-guide.md#6-clean-up-and-uninstall) has the steps.

## Operator reference

Everything below is for the person who runs a phase.

A workflow eval harness. It runs eight Claude Code workflows (the arms) on the same kettle tasks, one headless run at a time, and grades what each run produced. It measures the process (time, tokens, list-price cost, friction) and the outcome (hidden tests, the existing suite, integrity, scope, conventions, static deltas and judged quality).

This README is the reference for the operator who runs a phase. To set up a runner and run one, follow [`docs/operator-guide.md`](docs/operator-guide.md) from an empty account to a deleted one. The design lives in `openspec/changes/archive/2026-12-10-build-workflow-eval-harness/` (`design.md`); the current specs are in `openspec/specs/`.

Nothing here spends money until you run a phase or a probe, and the driver will not start a phase until you have set its caps.

## The runner

### Contract (design D4, D24)

Arm runs use `--permission-mode bypassPermissions`: the arms run package scripts and shell commands with no permission prompt. Run them only on a machine you can throw away:

- a disposable Linux container, or a dedicated macOS user account that holds nothing else;
- network egress limited to the Anthropic API. The external arms' `setup.sh` also clones the arm's pinned source from `github.com`, and spec-kit's setup has `uv` fetch spec-kit and its Python dependencies. While those arms set up, the allowlist must also cover those hosts, or the run ends `harness_failure` with reason `setup: ...`;
- `CHRONOMETER_DISPOSABLE_RUNNER=1` exported in the environment. This marker declares the machine disposable. Without it the driver refuses every phase, and the graders that execute run code record `unobserved` (D29).

This repository ships no runner image and creates no account. Once the account exists, `setup.sh` installs the tools and the login profile and builds the tasks of one phase: see [Run the setup script](docs/operator-guide.md#run-the-setup-script) in the operator guide. `node bin/doctor.mjs` checks the result.

### Prerequisites and pins

| Tool | Pin | Used by |
|---|---|---|
| Claude Code | 2.1.354 for the Opus 5.6 phases, 2.1.337 for the rest | every arm run, probe and judge call. The driver refuses a phase when `claude --version` differs from the phase's `cli` pin, and every run asserts the pin again from `system/init`. The runner also sets `DISABLE_UPDATES=1`. |
| Node.js | ≥ 22.13 (`package.json` `engines.node`) | everything here. eslint 10.12.0 needs 22.13. The guide installs 22.20.0. |
| Node.js for griddle | 26.0.0 | the floor `targets/griddle/target.json` declares, for griddle's tests, install and self-test. Node for kettle: 20.0.0 (`targets/kettle/target.json`), met by the Node above. |
| git | any recent release | snapshots, work repositories, bundles and rebuilds |
| uv | 0.12.24 | spec-kit setup. It fails on any other version (`arms/spec-kit/arm.json` `pins.uv`). |
| OpenSpec CLI | 2.3.0 | the interlock and openspec arms. Each setup fails on any other version (`pins.openspec` in `arms/interlock/arm.json` and `arms/openspec/arm.json`), and the two arms pin one version because one binary serves both. OpenSpec 2.3.0 needs Node 22.20.0 or newer, the version the operator guide installs, and both setups refuse an older Node. |
| jscpd | 5.4.0 | the duplication delta |
| knip | 6.40.0 | the unused-exports delta |
| eslint | 10.12.0 | the complexity delta, with `graders/eslint.config.mjs` |
| eslint-plugin-sonarjs | 4.2.3 | the cognitive complexity of the per-change measures, loaded by `graders/eslint.config.mjs` from the eslint above |
| @typescript-eslint/parser | 8.76.0 | the parser of the TypeScript files, loaded the same way |
| typescript | 6.0.3 | the one copy that both of those load, beside eslint |

How to install them is in [section 2 of the operator guide](docs/operator-guide.md#2-install-the-tools). `node bin/doctor.mjs` checks every pin in the environments the runs use.

The static-tool pins live in `graders/static-tools.json`. A static tool that is missing, or that reports a version other than its pin, records `unobserved` with both versions. It never produces a number from the wrong version.

The harness itself has no dependencies. There is no `npm install` step.

### Environment variables

| Variable | Meaning |
|---|---|
| `CLAUDE_CODE_OAUTH_TOKEN` | The authentication token. The variable's name is the phase's `authVar`. The driver refuses a phase when it is unset or empty. Only this variable reaches a run: `ANTHROPIC_API_KEY`, `ANTHROPIC_BASE_URL`, model overrides and every other parent variable are dropped. |
| `CHRONOMETER_DISPOSABLE_RUNNER` | Must be `1` to run any phase, and to grade hidden fail-to-pass, pass-to-pass, own-suite and `knip`, because those execute run code. |
| `KETTLE_REPO` | The local kettle checkout. Default: `~/IdeaProjects/kettle`. It must hold `demo-baseline` (`18a56de`) and `4a65c70`. Kettle source is read from it into `.cache/` and is never committed here. |
| `GRIDDLE_REPO` | The local checkout of griddle, the codename of a private repository. Default: `~/IdeaProjects/griddle`. It is needed by `bin/targets.mjs` and by a griddle task; the setup clones it from the private targets repository. Like `KETTLE_REPO`, set it per session, never in the runner's login profile. |
| `CHRONOMETER_TARGETS` | The local clone of the private targets repository `renzrollon/chronometer-targets`, which holds `kettle.bundle` and `griddle.bundle`: the targets' source and hidden tests, kept out of this public repository. Default: `~/IdeaProjects/chronometer-targets`. The setup takes a missing or incomplete target from it. |
| `CHRONOMETER_TARGETS_TOKEN` | A read-only token of the targets repository. Give it to `setup.sh` alone, on its command line; the setup passes it to the one git call that clones or updates the repository and stores it nowhere. Never export it and never put it in a login profile: the doctor fails an account whose profile adds it. |
| `CHRONOMETER_ROOT` | The harness root holding `arms/`, `tasks/`, `phases/`, `probes/`, `.cache/`, `runs/` and `results/`. Default: this repository. The tests point it at a throwaway root. |
| `CHRONOMETER_WORK_ROOT` | Where `bin/grade.mjs` builds its checkouts when no phase names a work root. Default: `chronometer-grade` under the system temporary directory. |

Every run also gets `CLAUDE_CONFIG_DIR` (a new, empty directory under the system temporary directory), `CLAUDE_CODE_DISABLE_AUTO_MEMORY=1`, `DISABLE_UPDATES=1`, `SUPERPOWERS_DISABLE_TELEMETRY=1` and `OPENSPEC_TELEMETRY=0`. You do not set these.

## Commands

| Command | What it does |
|---|---|
| `node bin/doctor.mjs [--network] [phase id \| phase.json]` | Readiness report: one row per runner requirement (account, environment, tools, kettle, work root, phase, and with `--network` egress), each `pass`, `fail`, `unobserved` or `n/a`. It makes no model call and prints variable names, never values. Exit 1 when any row fails, 2 on a command line it cannot use. |
| `node bin/setup.mjs [phase] [--dry-run] [--yes] [--source <target>=<path>]` | Prepares this account for one phase (default `plan-mode-smoke`), short of the token and the probes. `setup.sh` installs Node and starts it. It asks you to type `disposable`; takes each missing or incomplete target from its bundle in the private targets repository, which it clones or updates first when `CHRONOMETER_TARGETS_TOKEN` is set, and otherwise asks for its source (a bundle file or a folder, never a URL); prints its plan and asks for a yes; then it writes the profile block, installs the tools at the pins the doctor checks, clones the targets (or fetches the tags an existing checkout lacks), prepares and grades the tasks, and prints the doctor's rows. `--dry-run` changes nothing. It never calls `sudo`, never reads the token and makes no model call. Exit 0 when only the rows left for the run fail, 2 on a command line it cannot use, 1 otherwise. |
| `node bin/summary.mjs <phase id \| phase.json>` | The per-run reading of one phase from `results/runs.jsonl`: status, hidden tests and criteria, cost and process, judge scores and friction events. Missing values print as `unobserved` with their reason. It writes nothing. |
| `node bin/clean.mjs [--state] [--yes] [phase id \| phase.json]` | Lists, then with `--yes` removes, the scratch a phase leaves behind (work roots, the system temporary directory's `chrono-*` folders). `--state` adds `.cache/`, `runs/`, `results/` and the probe outputs. It refuses while a harness command of yours runs. |
| `node bin/run.mjs <phase id \| phase.json>` | The driver (see below). |
| `node bin/compare.mjs <phase id \| phase.json> [--yes] [--dry-run]` | Runs a phase that names a `control`, and that control, from the readiness check to the report. It prints the runs, the ceilings and the caps of the probes and asks once for a `yes`. It starts the setup or the missing probes when the check needs them, then runs, measures and reports the control, reads it by a fixed rule, and only then runs, measures and reports the comparison. Each step is one of the commands here, it keeps no state, and it can be run again after any stop. `--dry-run` prints the commands and starts nothing. Its exit codes: 0 when all is done (it first names the runs that are not scored), 1 when a step failed, the runner is not ready or runs are missing, 2 when it refused or got no `yes`, 3 when the control does not let the comparison start, 75 at a usage limit, a server error of the API, no connection or a setup that failed. |
| `node bin/probe.mjs <probe \| all>`, `node bin/tasks.mjs <command>`, `node bin/grade.mjs <command>`, `node bin/judge.mjs <phase id>`, `node bin/report.mjs <phase id>` | Probes, task building and proving, regrading, judging and the report (see "After a phase"). |
| `node bin/targets.mjs list` | Each declared target, its checkout path and whether the checkout exists. It writes nothing. |
| `node bin/targets.mjs install <target> [--task <id>] [--online]` | Builds the dependency entry under `.cache/<target>/deps/<key>/` for the snapshot of the target's check commit, or of the named task, building that snapshot first when it comes from a commit. The install runs offline unless `--online`. An entry that exists is reported and nothing runs; a target that declares no install exits 0 and writes nothing; a failed install removes its partial work, prints the output tail and, when it ran offline, a line naming `--online`, and exits non-zero. |
| `node bin/targets.mjs selftest <target>` | Runs the target's own tests at its check commit through its runner, on a copy named `chrono-oracle-*` outside every protected root with the dependencies placed, and writes `.cache/<target>/selftest.json` (commit, dependency key, Node and runner version, counts, failing test names, duration). Exit 0 only when at least one test ran and all passed. A missing checkout, a Node below the floor or a missing dependency entry is written as `unobserved` with the reason and exits non-zero. The copy is removed afterwards. |

`node bin/review.mjs <phase id | phase.json> --ceiling-usd <n>` reviews the answers of a phase: for each arm's latest scored run of a task, one call lists problems against the task's checklist and a second tries to disprove them. It spends money only when run without `--dry-run`, which counts the calls and sends nothing. `--every-run` reviews every scored run, and `--answers <file>` also reviews answers that are no ledger runs. A review by itself counts nothing: it changes no grade, ledger row or judge file. [Reviewed problems](docs/code-quality.md#reviewed-problems) has the statuses and the checklists.

Three more commands go with it. None calls a model, and `--help` lists the arguments of each:

- `node bin/grid.mjs <phase id | phase.json>` runs every probe of the stored reviews on every answer of its task and [counts what each answer breaks](docs/code-quality.md#the-count-the-deciding-answers-the-floors-and-the-cards). It runs cells only on the runner.
- `node bin/cards.mjs draw|score <phase id | phase.json>` draws cards of those problems for a person to mark without knowing the arm, and scores the marks.
- `node bin/trial.mjs build|grade|pack` builds a tree for a trial answer to a task, grades the answer, and packs one in the shape of a stored run.

A target is a declaration under `targets/<name>/target.json`; adding one needs no change to the code. Task ids are any directory under `tasks/`, not only `T<n>`. Runs and grading never install dependencies: `install` is the one command that does, and a run or grade that finds no entry says which command to run. A self-test is not a smoke phase: it calls no model and says only that the target's own suite runs green here, at the check commit. A declaration may set `workers`, a positive whole number, to cap how many test workers its runner starts (`--maxWorkers` for vitest, `--test-concurrency` for `node --test`) in the oracle check, the precheck, the self-test and the hidden and pass-to-pass graders. griddle sets 1: each of its test files starts an in-memory Postgres, and on a 12-core, 16 GB runner parallel files time out in the suite's hooks and slower tests (one worker per core failed 22 files; 2 workers still failed a seed test in griddle-3's oracle check). One worker runs every test as it runs alone. The `own-suite` grader runs the arm's own `scripts.test` unchanged; for vitest the cap reaches it as `VITEST_MAX_WORKERS`, which vitest reads ahead of the config and the command line. `node --test` has no such variable, so an own suite on it is not capped.

## Run order

Setup, the next run, reading the results and cleanup are in [`docs/operator-guide.md`](docs/operator-guide.md). The order of the commands, without the install steps, is:

1. `node bin/doctor.mjs <phase>` (add `--network` once), until no row fails except `phase.builtin-skills` (and, for `phase-0` or a phase whose arm declares probes, `phase.probes`). Those rows clear once step 3 has written the probe outputs; rerun the doctor after step 3 and expect exit 0.
2. Build and prove the kettle inputs. No model call is made:

   ```sh
   node targets/kettle/snapshot.mjs baseline     # the stripped demo-baseline tree
   node targets/kettle/snapshot.mjs wiring       # T9 only
   node bin/tasks.mjs validate
   node bin/tasks.mjs materialize all            # hidden tests and oracle files, hash-verified
   node bin/tasks.mjs oracle all                 # each oracle passes its hidden tests on its snapshot
   node bin/grade.mjs oracle all                 # each synthetic oracle run passes hidden, pass-to-pass, integrity, scope and subjects
   ```

   The driver repeats both oracle checks for every task in a phase. A passed oracle check is cached by content, so the repeat is cheap.

   `node bin/tasks.mjs precheck <task|all>` shows what the oracle commands cannot: that the hidden tests fail on the snapshot without the oracle files, and that `contract.md` names every module and export the hidden tests import that the snapshot lacks. It makes no model call, writes nothing to the oracle cache and prints counts and paths, never test text. Every griddle task has to pass it; no phase waits for it.

3. `node bin/probe.mjs all` runs the four probes that are not readiness probes: `exit-plan-mode`, `superpowers-bootstrap`, `speckit-mktemp` and `builtin-skills`. It writes `probes/<probe>/<stamp>/verdict.json` and `probes/builtin-skills.json`, and prints the eight readiness probes it did not run. Read every verdict. `phase-0` also needs the readiness probes that its arms declare, run each by name, with the phase it is to vouch for (`node bin/probe.mjs <probe> --phase phase-0`): `plugin-slash` and `interlock-chain`, and, for the three pack arms, `project-skill` and `spec-kit-chain` (spec-kit), `plugin-slash-user-only` and `mattpocock-chain` (mattpocock) and `superpowers-chain` (superpowers; `plugin-slash` serves it too). A chain refuses to start while a cap of that phase is unset and no cap flag is given: run the three pack chains with `--max-budget-usd 10 --max-turns 200 --timeout-minutes 45`, whose worst cases are 200, 110 and 160 USD and which no phase ceiling bounds. If `plugin-slash` answers "no", change the affected arms' prompts now, before anything has run, so pre-registration still holds. The driver refuses `phase-0` while any verdict is missing or `unobserved`. It refuses every phase when `builtin-skills.json` was recorded on another CLI version. The probes of the openspec arm are `node bin/probe.mjs project-skill --phase openspec-smoke` and `node bin/probe.mjs openspec-chain --phase openspec-smoke`. The pack arms' probes, their worst cases and what to do for each answer are in [The packs comparison](docs/operator-guide.md#the-packs-comparison).
4. Set the caps in `phases/phase-0.json` (see [Caps](#caps)) and run it:

   ```sh
   CHRONOMETER_DISPOSABLE_RUNNER=1 node bin/run.mjs phases/phase-0.json
   ```

5. Read every phase-0 transcript. Phase 0 is one run per cell, labelled `smoke`. For each run, check `transcripts/`, the row's `outside_reads`, `gateQuestions` and `fired`, and `audit.json`, and run `node bin/summary.mjs phase-0`. This is the human check behind the leakage audit (design "Risks").
6. Run phase-1, then phase-2, the same way. Both list the same seven arms as phase-0, so the driver refuses each until the same probes have a passing newest verdict that fits its caps, as in step 3. The wait changes no prompt and no score: only the pack arms and interlock declare probes, and vibe, plan-mode and pstack declare none. Phase-1 has 4 tasks and is a pilot: its comparisons are labelled `underpowered`. Phase-2 has 8 tasks and carries the inferential claims (D32).
7. `node bin/judge.mjs <phase id>`, then `node bin/report.mjs <phase id>`.
8. Copy `runs/`, `results/` and `probes/` out, then `node bin/clean.mjs --state --yes`.

The next run is the fourth spec-backed comparison (`spec-backed-4-control`, then `spec-backed-4`): [the guide](docs/operator-guide.md#the-next-run) is written around it, and one command runs both, `node bin/compare.mjs spec-backed-4`. It asks whether a spec workflow leaves better code than plain prompting when nobody is given the specs: `openspec` and `interlock` from the control against `vibe` and `plan-mode`, 16 runs a side on four griddle tasks. The share of small planted faults that a run's own tests notice decides. Beside it stand the faults found in a review after the runs, erosion and the cloned share, and the second question: whether griddle's living specs add anything to the two spec workflows. `spec-kit` and `superpowers` run each task once and are only described. That is 56 runs, about $490 at list price. The control is skipped for now, on the owner's decision, so `spec-backed-4` runs alone by the guide's single steps, 40 runs and about $332, and answers neither question until the control has run. No group judge runs. [Its plan](docs/spec-backed-4-plan.md) was fixed before the first run. The third comparison was prepared and never ran, because every free trial answer to its two tasks, `griddle-10` and `griddle-11`, met every behaviour; [its plan](docs/spec-backed-3-plan.md) reports the trials. `spec-backed-2` was prepared and never ran either. The fair tasks (`fair-tasks-pilot`, then `fair-tasks`) do not depend on them; [their steps](docs/operator-guide.md#the-fair-tasks) are in the guide too. In `open-tasks-opus-5-6` the first four arms are done. `spec-kit` and `superpowers` ran in `spec-backed` and are in the next run, so it is optional to [add `spec-kit`, `superpowers` and `mattpocock` to that phase](docs/operator-guide.md#add-the-packs-to-open-tasks-opus-5-6), from commit `a701718`, because `main` pins a newer `interlock` and can no longer run it, and only until 31 December 2026, because a test of griddle that `griddle-5` and `griddle-7` run expires that day. The three-way comparison (`three-way-smoke`, then `three-way`) is finished; see `docs/three-way-results.md`. The packs comparison of `vibe`, `spec-kit`, `superpowers` and `mattpocock` (`packs-smoke`, then `packs`) is in [the guide's last section](docs/operator-guide.md#the-packs-comparison). Its probes come first.

The plan-mode pair (`phases/plan-mode-smoke.json`, then `phases/plan-mode-vs-vibe.json`) is finished too; its checks are in `docs/workflow-test-plan.md`.

## The driver

`node bin/run.mjs <phase.json | phase id>` checks every precondition before the first spawn, in this order. It exits 1, writing no ledger row, at the first one that fails:

1. The phase: its schema and caps, every named arm (its recipe files present and `arm.json` valid), every named task, and a `workRoot` that resolves outside the kettle checkout and this repository.
2. `claude` on the child `PATH`, reporting the phase's CLI pin.
3. The authentication variable.
4. The bypass guard (`CHRONOMETER_DISPOSABLE_RUNNER=1`, and `permissionMode` `bypassPermissions`).
5. The probe verdicts (phase-0 only), and `probes/builtin-skills.json` on the CLI pin. A phase that lists an arm declaring probes also needs each of those probes to have passed on the CLI pin and, for the chain probe, on the phase's model and within its limits.
6. Every task's oracle check and oracle grade.
7. The recipe freeze (see [Pre-registration and the recipe freeze](#pre-registration-and-the-recipe-freeze)).
8. The ledger resume.

It then runs the cells one at a time, task by task. Within a task it does one round per repetition, each round covering every arm and starting one arm later than the round before.

### One run

Each run:

1. Unpacks the task's snapshot into a new directory under `workRoot`, runs `git init`, and commits `baseline` with git's global and system config disabled. The work directory has no remote and shares no objects with any other repository.
2. Checks out the arm's work branch, if it declares one.
3. Runs `setup.sh`. A clone goes beside the work directory, never inside it.
4. Appends `CLAUDE.append.md` to `CLAUDE.md` and commits `scaffold: <arm>`. This commit is the grading base, so setup files and the autonomy block stay out of the graded diff.
5. Runs the steps:
   - A `claude` step is spawned as:

     ```
     claude -p --output-format stream-json --verbose --model <pin> --permission-mode <mode> --strict-mcp-config --max-budget-usd <step budget> --max-turns <turn cap>
     ```

     `<mode>` is the phase mode, or `plan` for a step that declares it.
   - A `shell` step gets the same clean environment and config directory.
   - `{brief}`, `{task}`, `{cfg}` and the arm's declared `discover` tokens are substituted. `{brief}` is the task's `brief.md` followed by its `contract.md`, so every arm sees the module paths and export names the hidden tests import. A token whose glob matches zero or several paths stalls the run.
6. Continues a successful `claude` step by one rule:
   - A step with `repeatUntil` resumes with its own `continuePrompt` until the predicate holds, at most `max` times.
   - Any other step resumes with the shared answer ("No human is available. Take your own recommended answer, record it, and continue.") only when the tree and `HEAD` are unchanged and the result's last paragraph asks a question. This happens at most `gateRepeatLimit` times.
7. At the end:
   - commits a dirty tree as `eval: end of run`;
   - writes `diff.patch`, `run.bundle` and `meta.json`;
   - checks the workflow evidence;
   - copies the transcripts;
   - deletes the work directory, the clone and the config directory.
8. Checks that the arm fired, audits leakage and autonomy, grades the run, appends the ledger row, and checks the phase ceiling.

A stored run lives in `runs/<stamp>/<task>/<arm>/<rep>/`:

| File | Content |
|---|---|
| `setup.log` | `setup.sh` output |
| `steps/<i>/stream.jsonl` | a `claude` step's stream-json, its resumes appended in order. For a `shell` step, its stdout. |
| `steps/<i>/result.json` | the step's last `result` event (`claude` steps) |
| `steps/<i>/turns.json` | one entry per invocation of the step: the first spawn, then each gate or repeat resume |
| `steps/<i>/shell.json`, `steps/<i>/stderr.log` | a `shell` step's exit and stderr |
| `transcripts/` | every transcript from the run's config directory, subagents included |
| `diff.patch` | `git diff <grading base>..HEAD` |
| `run.bundle` | every ref, with the `baseline` commit as its only prerequisite |
| `meta.json` | baseline, grading base and HEAD SHAs, every commit with its subject, remotes and worktrees |
| `evidence.json` | the `workflow-complete` criterion |
| `audit.json` | the fired check, the leakage audit (`outside_reads` included) and the `autonomy` criterion |
| `grades.json` | the graders' criteria |

`runs/`, `results/`, `.cache/` and `probes/*/` are gitignored. `diff.patch` and the bundle hold kettle-shaped code.

### Outcomes

Every run that finishes ends with exactly one status and gets exactly one row in `results/runs.jsonl`. A run stopped by a usage limit, another API error that stops the phase, or an interrupt gets none (see "Resume and interruption"). When several statuses apply, the run takes the first that applies, in this order: `contaminated`, `harness_failure`, `capped`, `stalled`, `ok`. Only `ok` runs are scored. The others are counted, and a capped or stalled run's hidden pass fraction is shown, but it is never a trial. Version 2 of the graders' rules makes one exception: a comparison of two arms also pairs a capped or stalled run with the result it left behind.

| Status | Reason prefixes |
|---|---|
| `ok` | none |
| `capped` | `cap`: `error_max_turns`, `error_max_budget_usd`, `wall-clock`, `shell budget`, or `context` (a full context window or an over-long output, which the CLI reports as a `success` result with `is_error`) |
| `stalled` | `gate`, `repeat`, `discover`, `shell` (a non-zero exit) |
| `harness_failure` | `spawn`, `setup`, `subtype`, `pin`, `fired`, `permission` |
| `contaminated` | `leakage` |

`workflow-complete` and `autonomy` are criteria, not statuses. A run that skipped its workflow, or tried to push, keeps its status. The report shows how often each happened. For an arm with a task list, `workflow-complete` needs every task in it checked. A file the run started with counts for neither.

### Resume and interruption

Rerun the same command to resume. Every cell that already has a row is skipped, whatever its status, so a cell that failed is never retried.

If you stop the driver with Ctrl-C or SIGTERM, or its terminal goes away (SIGHUP), it kills the running step's process group, removes that run's work and config directories, and writes no row. A second signal while it stops changes nothing. The next start reruns that cell in a new run directory. The interrupted run's directory is left as it was, with `abandoned.json` and what the run had spent.

A usage limit stops the phase the same way, with exit code 75 and the message `usage limit at <task>/<arm>/<rep> step <n>: …`. That happens when a `claude` step's result is the CLI's usage-limit or rate-limit error (`api_error_status` 429 or the limit wording, `apiStop` in `lib/claude-p.mjs`), or when a `shell` step exits non-zero and the last message of a transcript it wrote is the CLI's `<synthetic>` usage-limit error. Wait for the limit to reset and start the same command. The stopped run has no row, but `abandoned.json` in its run directory holds what it had spent, and the next start counts that against the phase ceiling. A server error (500 and above, no timeout) or no connection to the API does the same, with `server error at …` or `no connection at …`, and so does an arm's `setup.sh` that fails before any step, with `failed setup at …`.

A refused token (`refused token at …`) also leaves no row, but exits with code 1: set a new token and start the same command again. Two runs in a row that end as `harness_failure` stop the driver with exit code 1 as well, while cells are open. Those two keep their rows.

### Caps

Every shipped phase sets these caps to `null` (D8). The driver lists every cap that is still null, zero or negative and refuses to start:

| Key | Meaning |
|---|---|
| `ceilingUsd` | The phase ceiling. Before each run, the phase's spend so far is compared with it. Once the spend reaches the ceiling, no further run starts. The phase is then `partial`, and `results/<phase>.partial.json` records how many cells ran. Spend is the transcript recompute, with any model missing from the price table charged at the table's highest rates. |
| `stepBudgetUsd` | `--max-budget-usd` on every `claude` spawn. For a `shell` step, a watchdog recomputes the step's transcript cost at least every 15 seconds and kills the step's process group at this budget. |
| `stepMaxTurns` | `--max-turns` on every `claude` spawn. It does not apply to `shell` steps. |
| `stepWallClockMinutes` | Each spawn's wall-clock limit. At the limit, the process group is killed and the run ends `capped`. |

`gateRepeatLimit` (default 3) is the number of shared-answer resumes allowed per step. `workRoot` is where work directories and grading checkouts are built. It must resolve outside this repository and the kettle checkout.

Optional keys. A phase that already had rows when a key was added goes without it:

- `conditions`: a list of `git-identity`, `test-workers` and `shell-model` (`lib/conditions.mjs`). Each gives every arm something the driver or the graders have: a git identity in the work repository, the target's `armWorkers` cap, and the phase's model for a `shell` step.
- `graderRules`: `2` for the second version of the graders' rules (`openspec/specs/outcome-grading`, "Grader rules by version").
- `focusArm`: the arm the phase asks about. The report opens with it against each other arm.
- `focusAgainst`: the arms that comparison is made against, in place of every other arm. It needs `focusArm`. The arms it leaves out stay in every other table.
- `onceFor`: the arms that run each task once, whatever `repetitions` says.
- `control`: the id of the phase that holds some of the same arms without the living specs. The report then compares the two.
- `mainMeasure`: `behaviours` (the default) or `plantedFaults`, the measure of the report's one test of the two phases. It needs `control`.
- `plainArms`: the arms that work from a plain prompt. After the headline the report then sets the control's arms against them, reads the [faults found in review](docs/operator-guide.md#add-the-faults-found-in-review) from a frozen list, and tests no pair of arms on code quality. It needs `control`, `livingSpecsFor` and `mainMeasure` `plantedFaults`, and holds no arm of `livingSpecsFor` or `onceFor`.
- `everyFaultSite`: `true` plants a fault at every site of a run in place of at most 40. A phase and its control both hold it or both leave it out.
- `reviewedProblems`: `measure` or `leads`, whether the report may test the count of reviewed problems.
- `reviewChecklists`: the SHA-256 of each task's review checklist. A review with another file is refused.
- `livingSpecsFor`: the arms that start with the target's living specs, the directories its `target.json` names under `livingSpecDirs`. Every other arm starts without them, and an empty list withholds them from every arm. It needs `graderRules` 2. When a phase has both groups, the report labels it `unequal inputs`.

The ceiling only decides how many runs start, so you may raise it to finish a partial phase. The step caps shape every run. Change them only under a new phase id.

## After a phase

- **Regrade**: `node bin/grade.mjs phase <phase id>`. Every stored run is rebuilt from its snapshot and `run.bundle`, and every grader reruns. No `claude` process is spawned. A rebuilt `baseline` whose SHA differs from `meta.json` is refused, never graded against the wrong base. Off the runner, the graders that execute run code record `unobserved` with reason `executes run code: not a disposable runner`, and the diff-only graders still grade.
- **Try the tests**: `node bin/mutation.mjs <phase id | run-dir>`. It plants small faults in the lines each arm added, at most 40 a run or one at every site in a phase with `everyFaultSite`, and counts those the arm's own tests notice. It makes no `claude` call, runs only on the runner, and skips a run it has measured, but for one measured with a limit in such a phase, which it measures again.
- **Judge**: `node bin/judge.mjs <phase id>`.
  - For each task it takes each arm's latest scored run and scores them together, blind, in two presentation orders (one call each, every dimension and a merge verdict at once, the diffs as files the judge reads). The scores become pairwise wins and each run's 0–10 scores; earlier repetitions are set aside as `superseded`.
  - The diffs are stripped and scrubbed first, and so are the task's brief and contract and the original source files, which the judge reads as context.
  - The default judge model is `claude-fable-5-1`. A run whose `modelUsage` includes the judge model is left out as `judge-overlap`.
  - Judge cost comes from the judge's own result envelope and is kept apart from arm cost.
  - Pass `--friction` to send transcripts to the judge too. That is off by default.
- **Calibration labels**: add human labels to `judge/calibration/labels.jsonl`, in the format in `judge/calibration/README.md`. A judged column without labels, below 0.8 agreement, or with a lower bound of that agreement under 0.6 (it takes 8 agreeing labelled runs or pairs) is `uncalibrated` and stays out of the headline table.
- **Report**: `node bin/report.mjs <phase id>` writes `results/<phase id>/report.md` and one SVG per task. It includes:
  - per-task and per-arm tables, with N and every exclusion count;
  - static deltas keyed by tool version;
  - task-level sign-flip tests against `vibe`, with Holm-adjusted p-values and the seed printed;
  - the quality of the code each run added, and how far the judge can be trusted.

  The same ledger and seed always give a byte-identical report. A partial phase is labelled `partial`, `phase-0` and a phase file that sets `"smoke": true` are labelled `smoke`, and all of them are kept out of trends.

### Code quality

Each run's added code is measured on its own: added code lines, the complexity of the functions it touched, erosion (how much of the added complexity sits in functions above a complexity of 10) and copied lines. These are measurements, so they read `measured` and never `pass`. A model judge scores design and five other dimensions from the diffs, the task and the original files. [`docs/code-quality.md`](docs/code-quality.md) says what each measure means, how to check one by hand, the research behind the choice and the limits.

## Pre-registration and the recipe freeze

Each arm's recipe is three files: `arm.json`, `setup.sh` and `CLAUDE.append.md`. `arm.json` may declare `probes`, the readiness probes the arm needs before a phase runs it, and `taskList`, the glob of the task list whose checked items decide `workflow-complete`. It is committed before any run. That commit is the pre-registration. Each arm follows its own published instructions, and its `NOTES.md` records where the README and the eval plan disagree. `NOTES.md` is not part of the recipe.

- Every external arm pins a full 40-character commit, and its `setup.sh` fails unless the clone's `HEAD` is that commit.
- Every `CLAUDE.append.md` is the shared autonomy skeleton (`arms/_shared/autonomy.md`), followed by an arm-specific section that only pre-answers that arm's documented gates.
- Every ledger row carries the arm's recipe hash (`recipeHash` in `lib/catalog.mjs`). Once a phase has a row for an arm, the driver refuses to add more rows for that arm under the same phase id if any recipe file has changed. To run an edited recipe, start a new phase id.
- Recipe edits made because of a probe answer belong before phase-0, when nothing has run yet.
- The model and CLI pins are asserted on every run, and a mismatch is a `harness_failure` with prefix `pin`. Change them only under a new phase id.

## What is deliberately not built

From the design's non-goals:

- Running any phase or probe. That spends money and needs the runner.
- The runner itself: no container image, account creation or cron schedule (D24). `setup.sh` covers the tools, the login profile and the task builds in an account that exists.
- The strict Interlock arm (D7), the plan's second target, and the three calibration-only kettle tasks (D9). T9 and T10 are defined but are in no shipped phase.
- Phase 3 ablation switches: the same subagent model, Sonnet only, no `openspec/`, and a spec-phrased brief.
- An OpenTelemetry collector (D23), and ccusage or claude-code-log cross-checks.
- A judge from another vendor (D6).
- The plan's §10 side findings, which concern the Interlock repository.

## Tests

`npm test` runs `node --test "test/*.test.mjs"`. The driver end-to-end test puts a stub `claude` (`test/fixtures/bin/claude`) first on `PATH` and drives fixture phases with no model and no network. The kettle-dependent checks are skipped, with a reason, when `KETTLE_REPO` is absent.
