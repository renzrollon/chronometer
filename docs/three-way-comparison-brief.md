# Brief: finish the three-way comparison in one change

Written 2026-12-15 against `7911a08`. Hand the "The brief" section to `/interlock:spec`. It replaces changes 3, 4 and 5 of `docs/three-workflow-gaps.md` §7, which were never written.

## Why the baseline is measured again

The finished `plan-mode-vs-vibe` phase stays as it is and is never rerun. It cannot be the baseline on its own: it has five tasks, the graders change here, and most tasks below are new. So `vibe` and `plan-mode` run as two of the four arms in the new phase, on the same tasks, graders and dates as the other two. T5 and T8 are in both phases, so comparing their hidden results and cost with the pilot shows whether anything drifted.

## What was checked on 2026-12-15 (no model calls)

| Check | Result |
|---|---|
| `npm test` | 892 pass, 0 fail, 1 skipped |
| Griddle's own suite at its check commit, with a writable temporary folder | 59 of 59 files pass. The recorded self-test failure was the sandbox |
| Eight griddle commits as task candidates | all eight: the commit's tests fail on the parent and pass on the commit |
| Lockfile of the six chosen candidates | the same as the check commit. Corrected the same day: `hub/package.json` differs at the starting commits of `23ebd37` and `0497420`, so two dependency installs serve the six, not one |
| `interlock limits` | 8 capabilities and 32 tasks per change |

Two blockers found that no earlier document lists:

1. **`integrity` would fail five of the six griddle tasks on their own correct answer.** It flags every line removed from a baseline test file, and has no exception for test files the task's hidden tests replace. Those commits remove 1 to 140 such lines.
2. **The Interlock arm tells Interlock the wrong test command on griddle.** `arms/interlock/setup.sh` always writes kettle's `npm test` and `node --test` profile. Griddle uses vitest in `hub/`.

Still unobserved: any real run of the `openspec` or `interlock` arm, any arm on griddle, and what either costs.

## The brief

> **Change: three-way-comparison**
>
> Make chronometer able to run and report one comparison of OpenSpec, Interlock and plan mode, with `vibe` as the control, on nine tasks that can tell them apart.
>
> **What must be true when this is done**
>
> *Tasks*
>
> 1. Six griddle tasks exist, each with a brief, contract, allowed paths, manifest and passing oracle check and oracle grade:
>
>    | Commit | Task | Source lines added | Test files |
>    |---|---|---:|---:|
>    | `c9cc5c7` | confirm many payments at once | 192 | 1 |
>    | `719c935` | members mark the events they attended | 182 | 2 |
>    | `626d18f` | coverage gate and a restricted email list | 196 | 6 |
>    | `29d930a` | ask about past membership, approve many at once | 264 | 3 |
>    | `23ebd37` | remap officer roles to a duty table | 194 | 20 |
>    | `0497420` | run the app as a hosted test site | 602 | 20 |
>
>    Reserve: `222d723`. Each base is the commit's parent. Each task strips its own OpenSpec change from the snapshot where the parent holds it (`23ebd37` does).
> 2. Contracts name only what the hidden tests import or call. They do not restate behaviour, errors or edge cases, because the pilot's contracts did much of the planning.
> 3. T5's and T8's allowed lists include `src/server.mjs`, which their contracts require. T9 is used as it is.
>
> *Arms*
>
> 4. The Interlock arm's test profile comes from the task's target.
> 5. The Interlock arm's `workflow-complete` needs every task in `tasks.md` checked, as the `openspec` arm's does.
> 6. The Interlock arm declares its probes, so the doctor and the driver refuse it until they pass. `plugin-slash` and `interlock-chain` record a pass, the CLI, the recipe and the limits, as `openspec-chain` does.
> 7. Each arm names its stages: plan and implement; explore, propose and apply; spec, resolve and ship.
>
> *Grading*
>
> 8. `integrity` ignores removed lines in test files the task's hidden tests replace, and import lines that only gain names. It still flags every other removed line.
> 9. `scope` reports spec edits, version bumps and other source edits separately.
> 10. `arm-committed` is `n/a` when the arm was not asked to commit.
> 11. The judge accepts griddle runs, using griddle's own conventions and briefs. It judges every pair of arms in all three repetitions.
>
> *Phases and report*
>
> 12. `phases/three-way-smoke.json`: four arms, one kettle task (T1) and one griddle task (`c9cc5c7`), one run each, 8 runs, caps set, `smoke: true`.
> 13. `phases/three-way.json`: four arms, T5, T8, T9 and the six griddle tasks, three runs each, 108 runs. Its caps stay unset, so the driver refuses it until they are sized from the smoke phase.
> 14. The report compares every pair of arms on hidden pass fraction and cost, Holm-adjusted over all of them, and counts the pairs dropped for a missing cost. The table against `vibe` stays.
> 15. The report shows cost, time and turns per stage for each arm. A resumed step's cost includes the step before it, so subtract.
>
> *Guide*
>
> 16. The operator guide covers the three-way phase from an existing runner: backing up old results, Node 26 (griddle's floor), getting griddle onto the runner without leaving a git credential there, its dependency install and self-test, the probes, both phases, the judge and the report.
>
> **Out of scope**
>
> - Running any probe, phase or judge.
> - Any other arm or target.
> - New hidden tests for kettle, human judge labels, and the `outside_reads` noise.
>
> **Limits on the change**
>
> - Seven capabilities: task-catalog, arm-recipes, phase-zero-probes, outcome-grading, judged-grading, eval-report, operator-guide. At most 32 tasks.
> - If it must be cut, drop item 9 first, then item 15. Nothing else is optional.
> - This repository is public. No brief, contract, spec or commit message names griddle's real repository, its organisation or its people, and no griddle source is tracked.
>
> **Done when**
>
> - `node bin/tasks.mjs validate`, both `oracle all` commands and `npm test` pass.
> - A stub-driven test runs all four arms on a griddle-shaped task.
> - A fixture ledger gives a byte-identical report with the pairwise and per-stage tables.
> - The doctor on `three-way-smoke` names every missing probe, tool and dependency.

## Decisions

| # | Decision | Answer | Status |
|---|---|---|---|
| 1 | Task mix | 3 kettle and 6 griddle. Nine is the fewest tasks at which every pair of four arms can reach 0.05 (best adjusted p 0.047) | owner, 2026-12-15 |
| 2 | How much to judge | every pair in all three repetitions, for better quality evidence: 1,620 pairwise calls plus one score per run (108) | owner, 2026-12-15 |
| 3 | Griddle task descriptions in this public repository | allowed. The name, organisation, people and source still stay out | owner, 2026-12-15 |
| 4 | When is Interlock "complete"? | every task in `tasks.md` checked, the same rule as the `openspec` arm | owner, 2026-12-15 |
| 5 | Comparison caps | set after the smoke phase, because nobody knows yet what OpenSpec or Interlock costs per run. If the phase then reaches a limit, it is continued, not ended | owner, 2026-12-15 |
| 6 | Griddle's spec-first instructions | every arm may work in its own way. A note in the work tree tells all four arms that the workflow section does not apply | owner, 2026-12-15 |

The judge's cost is unmeasured. Scaling the operator guide's guess for the pilot ($10 to $40 for 150 pairwise calls) gives very roughly $110 to $430 at list price. It can stop at a usage limit: rerunning the same command asks only for what is missing.

Nine tasks is a floor. A pair of arms reaches 0.05 only if all nine tasks point the same way, so smaller differences will read as effect sizes.

## After the change ships

1. Run the griddle self-test in a plain terminal, not inside Claude Code.
2. On the runner: the doctor, the probes, then `three-way-smoke` (8 runs).
3. Read the smoke runs, set the caps in `phases/three-way.json` and commit them.
4. Run `three-way` (108 runs), then the judge and the report.
