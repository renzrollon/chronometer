# Fair tasks: the plan, fixed before the first run

Written 2026-12-22, before any arm has run a task of `fair-tasks-pilot` or `fair-tasks`. It says what is compared, how it is counted and what would count as a result. A change after the first row of `fair-tasks` is named in the results, with its reason.

**The question.** Does Interlock, after its repairs, give better code and better tests than `plan-mode`, `openspec` and `vibe`, and at what price? Nothing below assumes that it does.

## Why the last comparison could not answer it

`open-tasks-opus-5-6` compared the arms on four tasks, once each. Three of its faults decided more than the arms did:

- **One disputed test made the ranking.** On T11 and T12, rewritten to accept every reading the brief allows, all four Opus 5.6 answers pass everything. No arm leads there.
- **The set-up stopped one arm.** `interlock` was the only arm asked to commit, in a repository where git had no identity. It was also the only one that halts when the whole suite fails, on a machine where 24 of 25 whole-suite runs at the default parallelism failed.
- **Tests were counted, not tried.** Planted faults now measure them. On the kettle answers of that phase the arms' own suites notice 88 to 100% of the faults, and writing twice as many tests noticed no more.

## Kept apart, so that nothing is fitted to a winner

| Who | Knew | Did not know |
|---|---|---|
| Authors of the tasks and hidden tests | the briefs, the repositories' documents, the fairness rules | any arm's result, or that one arm was being changed because of them |
| Whoever changed Interlock | how its runs went as a process: halts, a false success line, cost shares, kinds of mistake in general words | the tasks, the hidden tests, any answer |

Two limits. The kinds of mistake came from T12 and `griddle-7`, so `griddle-7-2` is not new to Interlock, while T14 to T18 are. The authors, the engineer and the arms are models of one family.

## What runs

| Phase | Arms | Tasks | Repetitions | Runs | Estimate |
|---|---|---|---:|---:|---:|
| `fair-tasks-pilot` | `vibe`, `plan-mode`, `openspec`, `interlock` | T14 to T18, `griddle-7-3` | 1 | 24 | about $60 |
| `fair-tasks` | the same | the same, less what the pilot drops | 3 | 72 | about $180 |

The estimates are scaled from `open-tasks-opus-5-6`, not measured. T14 to T16 are of the size of T11 and T12, which every arm solved, so they may well fall to the rule below. T17 and T18 start from the finished app, where one request meets many rules that already exist, and `griddle-7-2` is a real application. Both phases switch on the three run conditions and version 2 of the graders' rules (`openspec/specs/run-driver`, `openspec/specs/outcome-grading`), the same for every arm.

**A new start for `griddle-7-2`, on 2026-12-27, before the first run.** An existing test of the application, unrelated to the task, passed only until 31 December 2026. The task now starts from a commit that repairs one line of it, the same for every arm. The request, the hidden test and the answer did not change.

**`griddle-7-3` for `griddle-7-2`, on 2026-12-30, before the first run.** Another phase showed that the hidden test of `griddle-7-2` could fail a sensible answer through the way it prepared its data. `griddle-7-3` is the same request with the same behaviours: its interface note names what the test relies on, and the test's preparation relies on less. What this plan says of `griddle-7-2` holds for it.

**Dropping a task.** After the pilot a task leaves `fair-tasks` only when all four arms met every behaviour of it. The earlier rule looked at `vibe` alone, which favours the others. Pilot rows count in nothing else. A hidden test that refuses a sensible answer in the pilot is repaired before `fair-tasks` starts, by someone who is not told which arm gave the answer.

## What is measured

1. **Correctness:** the share of behaviours met. A run that stalled or was capped counts with the tree it left.
2. **Tests:** the share of planted faults the arm's own tests notice, and how often its suite is red on its own code in five runs.
3. **Code:** the blind judge's scores, `.claude/` folders stripped. It reads one repetition per task, so it is described and not tested.
4. **Price:** cost and time.

Added lines, complexity, erosion and duplication are described beside them.

## What counts as a result

- **The main comparison** is fixed in the phase file (`focusArm`): `interlock` against each other arm, on correctness and on tests, six comparisons in one Holm family. Inside each task the runs of both arms are dealt again at random, so its p says whether a difference on these tasks is more than run-to-run luck.
- **"Interlock is better than X at correctness (or at tests) on these tasks"** needs a positive mean difference and a corrected p below 0.05. Anything else is reported as "not shown", with the difference.
- **Other tasks** are another question. The report's sign-flip test over task means asks it, and six tasks cannot answer it: its smallest p is 0.031 before a correction over twelve comparisons. So no claim about tasks in general will be made from this phase.
- With 18 runs an arm, a real but small difference will most likely show as "not shown".
- The price is printed beside every lead. A lead of a few points at three times the cost is reported as that.
- T14 to T18 are also reported without `griddle-7-3`. If a lead rests on `griddle-7-3` alone, the results say so in the first paragraph.

If Interlock loses or ties, that is the result, and the same tables say where.
