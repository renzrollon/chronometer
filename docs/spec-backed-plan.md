# Spec-backed tasks: the plan, fixed before the first run

Written 2026-12-24, before any arm has run a task of `spec-backed-pilot`, `spec-backed-control` or `spec-backed`. It says what is compared, how it is counted and what would count as a result. A change after the first row of `spec-backed` is named in the results, with its reason.

Changed on 2026-12-28, before any row of the three phases: `mattpocock` was taken out of the pilot and of the comparison, on the owner's decision, and `interlock` moved from commit `2bfb930` to its release v1.28.0, because that commit is on no branch or tag any more and a clone no longer holds it. The main comparison is as it was.

Changed again on 2026-12-28, before any row: **the pilot is not run**, on the owner's decision. The control runs first and then the comparison. Where the text below relies on the pilot, this holds instead:

- Both tasks and all six arms stay in `spec-backed`. A task on which every arm met every behaviour is reported as one that could not separate the arms, and an arm that could not run is reported as that.
- No arm has tried the hidden tests of either task before the comparison. If one turns out to refuse a sensible answer, the results name it, and a repaired test needs a new phase id.
- The four runs of the control are set beside the runs of the same arms and tasks in `spec-backed`, three a cell, and described.

**Changed after the first rows of `spec-backed`, on 2026-12-28, on the owner's decision: `griddle-8` runs once per arm, not three times.** The rows of `griddle-7-2` existed by then, from a phase planned with three repetitions, and all of them count. The phase file now says `repetitions: 1`, so the driver skips every cell that has a row and runs one round of `griddle-8`: six runs. The arms, recipes, caps, tests and tasks do not change. Where the text below says three repetitions, 36 runs or six runs an arm, this holds instead:

- **Corrected on 2026-12-30.** This note first said that three rounds of `griddle-7-2` had run. One had, and a second run of `plan-mode`. So each arm has two runs, `plan-mode` three, and the phase 13. A second run of `openspec` was cut in its third step and has no row; it spent at least $3.50.
- **The main comparison cannot be tested at all.** Its test needs two runs of both arms on a task, and no task has them. The report prints no p for any of the six comparisons. The results are described as sizes.
- Both tasks still weigh the same in the mean over tasks, so the one `griddle-8` run of an arm weighs as much as its `griddle-7-2` runs together. Each task is reported alone beside it.
- No round is added to this phase. [The second comparison](spec-backed-2-plan.md) has its own id, tasks and plan, written after these results were read, and it says so. It was superseded before any run by [the third comparison](spec-backed-3-plan.md).

**The question.** When the arms that are built on OpenSpec start with the application's living specs and the other arms do not, do they give better code and better tests on a request that meets many rules the application already has, and at what price? Nothing below assumes that they do.

**The hypothesis, as one the run can refute.** On these two tasks `interlock`, which keeps the living specs, meets more behaviours and writes tests that notice more planted faults than `vibe` and `plan-mode`, which start without them. It is refuted when the difference is zero or negative. It is "not shown" when the difference is positive and its corrected p is 0.05 or more.

## Why the inputs are unequal, and what that costs

Until now every arm got the same tree, and for griddle that tree holds the living specs. So the arms that are not built on specs had the reference too. The owner's view is that real use differs: a team that works with OpenSpec has those specs, and a team that does not work with it has none. In these phases `openspec` and `interlock` keep the `openspec/` folder, and every other arm starts from a tree that never held it.

The cost is that a lead of those two arms is the workflow and the specs together. The report says so in its header (`Inputs: unequal.`) and on every table (`unequal inputs`). Four things keep the comparison honest all the same:

- **No hidden test of `griddle-8` rests on the specs.** Every behaviour rests on the brief or on the tree that every arm starts with: its code, its tests and the documents that stay. The author wrote down the basis of each. The specs can save an arm the work of finding a rule. They are never the only place a rule lives.
- **`griddle-7-2` was checked against the same rule.** It was written when every arm had the specs. Before the first run, a checker who knows no arm's result went through its hidden test against the tree without the specs. Of its twelve behaviours, eleven rest on the brief or on a file outside the folder, and none rests on the specs alone. One, `B12`, is harder to establish, and not because of the folder: every fact it uses stands outside it, so its footing is the same for both groups.
- **The control.** `spec-backed-control` runs `openspec` and `interlock` once on each task from the tree without the specs. It shows whether the two workflows still work there, and gives a first look at how much the specs carry.
- **One test of the application is skipped without the folder.** It reads a file under `openspec/`, so it runs only for the two arms that keep the specs, and only there can it fail. It counts for no group, and neither task's answer needs to change it.

## Kept apart, so that nothing is fitted to a winner

| Who | Knew | Did not know |
|---|---|---|
| The author of `griddle-8`, its hidden tests and its proof | the application and its history, the catalog's rules, the rule that no test may rest on the specs | any arm's result on any task |
| The checker of the draft and of `griddle-7-2` | the same, and the draft | any arm's result on any task |
| Whoever wrote this plan, the phases and the harness change | the results of the earlier phases | what the hidden tests of `griddle-8` check: ids and counts only |

Three limits. The author, the checker, the writer of this plan and the arms are models of one family. `griddle-7-2` is not new to the four arms: its request ran as `griddle-7` in two earlier phases, with other hidden tests. And `griddle-8` was chosen because the specs should matter on it: that is the hypothesis, written here before the run, and not a result.

## What runs

| Phase | Arms | Keep the specs | Tasks | Repetitions | Runs | Estimate |
|---|---|---|---|---:|---:|---:|
| `spec-backed-pilot` | `vibe`, `plan-mode`, `openspec`, `interlock`, `spec-kit`, `superpowers` | `openspec`, `interlock` | `griddle-7-2`, `griddle-8` | 1 | 12 | about $140 |
| `spec-backed-control` | `openspec`, `interlock` | none | the same | 1 | 4 | about $60 |
| `spec-backed` | the six of the pilot | `openspec`, `interlock` | the same, less what the pilot drops | 3 | 36 | about $420 |

The estimates are scaled from the griddle runs of `open-tasks-opus-5-6`, not measured, and the two packs are a guess from `openspec` and `interlock`. All three phases switch on the three run conditions and version 2 of the graders' rules (`openspec/specs/run-driver`, `openspec/specs/outcome-grading`), the same for every arm.

**`griddle-8`.** It is taken from the application's own history. Its answer lists 61 source files; the largest griddle task before it, `griddle-5`, lists 21. Its behaviours fall under 6 capabilities of the living specs. The request is short and in the owner's words. What makes it large is how many rules that already exist it meets.

**One test of the starting tree was repaired, on 2026-12-27.** An existing test of the application passed only until 31 December 2026, and it has nothing to do with either task. From 1 January 2027 every arm would have started with a red suite, and the driver would have refused the phases. So both tasks start from a new commit, which is the old one with one line of that test changed: the test now sets its date, as the tests beside it do. Every arm gets the same line. The requests, the hidden tests and the answer of `griddle-7-2` did not change, and no arm had run either task.

**The packs.** `spec-kit` and `superpowers` have run on no task yet: their runs of `open-tasks-opus-5-6` were not made. They start without the living specs, because neither of them is built on OpenSpec. They are in every table of the report and outside the main comparison.

**The control is read before the comparison starts.** It is the first time `openspec` and `interlock` start from a tree without the folder. If one of them cannot do its workflow there, that is settled before `spec-backed` has a row.

**Dropping a task.** After the pilot a task leaves `spec-backed` only when every arm of the pilot met every behaviour of it. With one task left the main comparison can show nothing (see below), so the results then say that, and nothing is claimed. Rows of the pilot and of the control count in nothing else. A hidden test that refuses a sensible answer in the pilot is repaired before `spec-backed` starts, by someone who is not told which arm gave the answer.

**Dropping an arm.** An arm that cannot run on griddle at all in the pilot, because its setup fails or its workflow cannot start, is taken out of `phases/spec-backed.json` before the first row, and the results name it. A run that worked and then stalled or was capped is a finding, not a reason.

## What is measured

1. **Correctness:** the share of behaviours met. A run that stalled or was capped counts with the tree it left.
2. **Tests:** the share of planted faults the arm's own tests notice, and how often its suite is red on its own code in five runs.
3. **Code:** the blind judge's scores, with `.claude/` folders and a withheld run's own spec folder stripped. It reads one repetition per task, so it is described and not tested.
4. **Price:** cost and time.

Added lines, complexity, erosion and duplication are described beside them.

## What counts as a result

- **The main comparison** is fixed in the phase file: `interlock` (`focusArm`) against `vibe`, `plan-mode` and `openspec` (`focusAgainst`), on correctness and on tests. That is six comparisons in one Holm family. Inside each task the runs of both arms are dealt again at random, so its p says whether a difference on these tasks is more than run-to-run luck.
- **What each of the six means.** Against `vibe` and `plan-mode` it is a workflow with the specs against a workflow without them. Against `openspec` both arms keep the specs, so it is the two workflows on equal inputs.
- **"Interlock is better than X at correctness (or at tests) on these tasks"** needs a positive mean difference and a corrected p below 0.05. Anything else is reported as "not shown", with the difference.
- **How little this can show.** Each arm has six runs. With three runs a side on two tasks the arm labels can be dealt in 400 ways, so the smallest p is 0.005 and the smallest corrected p is 0.03. Only a difference in which every run of one arm beats every run of the other, on both tasks, reaches it. A real but smaller difference will show as "not shown". With one task left the smallest p is 0.1, and nothing can be shown.
- **Other tasks** are another question, and two tasks cannot answer it: the report's sign-flip test over task means cannot go below 0.5. No claim about tasks in general will be made from this phase.
- **The packs** are described beside the four arms: behaviours met, tests, cost. No claim about a pack rests on a p of this phase.
- **The specs alone.** The four runs of the control are set beside the pilot's runs of the same arms and tasks, and described. If the two arms do as well without the specs as with them, the results say that the specs were not what made a difference here. If they do worse, the results say that a lead in the comparison is at least partly the specs. Both are descriptions of two runs a cell, and neither is a test.
- **Each task is also reported alone.** If a lead rests on one task, the results say so in the first paragraph.
- The price is printed beside every lead. A lead of a few points at three times the cost is reported as that.

If Interlock loses or ties, that is the result, and the same tables say where.

## Beside the fair tasks

`fair-tasks-pilot` and `fair-tasks` ask about the same four arms on equal inputs ([their plan](fair-tasks-plan.md)), and nothing here changes them. The two do not depend on each other and may run in either order. Running the fair tasks first keeps the equal-input result apart from this one.
