# The fourth spec-backed comparison: the plan, fixed before the first run

Written 2026-12-31, before any arm has run a task of `spec-backed-4-control` or `spec-backed-4`. It says what is compared, how it is counted and what would count as a result. A change after the first row of either phase is named in the results, with its reason. It follows [the third plan](spec-backed-3-plan.md), whose phases never ran.

**The question.** Do griddle's living specs change how much of their own code the tests of `openspec` and `interlock` check? Nothing below assumes that they do, or in which direction.

## Why the measure changed

The third comparison asked whether the specs change how many behaviours the two workflows get right. Its two tasks were tried free first, and all eighteen trial answers met every behaviour, with the specs and without them. A paid run could only have shown a tie.

One figure of the first comparison did move while correctness stood still: the share of small planted faults that a run's own tests notice. Over the 13 runs of `spec-backed` it went from 0.72 to 1.00.

| What the third plan had | What this one does |
|---|---|
| One test on the share of behaviours met, which every trial answer reached in full | The same test, made on the share of planted faults that a run's own tests notice |
| Two tasks left out because every trial answer was complete | The same two tasks, kept because the scores of the same trial answers leave room |
| `spec-backed-control` as a first paid step, about $40 | The control of this comparison runs first and is read for the same thing |
| A paid review with its check and its checklists, about $160 | No review. Nothing a model weighs enters this comparison |

**This choice was made on results.** Whoever chose the measure had seen every result of `spec-backed` and the trial scores. That is why the test, the rule for the tasks and the readings below were fixed before any answer was measured and before any run.

## The measure

For each run the harness plants small faults, one at a time, in the production lines the run added: a comparison moved by one, `&&` for `||`, a flipped boolean, a guard that never fires. At most 40 per run, the same for the same code. It then runs the run's own tests. The score is the share of planted faults that made a test fail.

- **It is mechanical.** No model reads or weighs anything.
- **A run whose own suite is red on its own code has no score.** It would seem to notice every fault. It leaves the test and is named beside the table, on each side.
- **Some faults change nothing a test could see.** They weigh on every run alike, so a score is read against other runs of the same task and never alone.

## The one test

The plan has **one test**. It compares the runs of `openspec` and `interlock` in `spec-backed-4`, where they keep the specs, with their runs in `spec-backed-4-control`, where they start without them: 8 runs against 8. The measure is the share of planted faults noticed. The phase file says so: `"mainMeasure": "plantedFaults"`.

- **How.** The labels "kept" and "withheld" are dealt again inside each stratum, an arm and a task. So a difference between the two workflows, or between the two tasks, cannot produce a result. The test is two-sided.
- **The p-value is exact.** Every one of the 1,296 arrangements is counted, so the report cannot print a p below the smallest one possible.
- **Which runs enter.** A run that finished, and a capped or stalled run with the result it left, when it has a score. A run of another status, or without a score, enters nothing.

**What the test can show.** A stratum is split when both runs with the specs beat both runs without them. The other strata are taken as level.

| Strata split the same way | p | Reading |
|---|---:|---|
| all four | 0.0015 | shown |
| three | 0.009 | shown |
| two | 0.056 | not shown |

A difference has to repeat in at least three of the four strata.

**How large a difference it would find.** Two runs of `plan-mode` on one task of `spec-backed` scored 0.78 and 0.88. If two runs of one arm scatter like that, the test finds a true difference of 0.05 about one time in five, of 0.10 about two times in three, and of 0.15 nearly always. The trial answers scatter as much: the scores of one task's answers have a standard deviation of 0.07, for both tasks. These figures are simulated, not measured.

**Two measures stand beside it**, in one Holm family apart from the test:

1. the share of behaviours met, the measure of the third plan;
2. the share of `established` behaviours met: those that rest on what the code already does and not on the brief.

**No pair of arms can pass.** Two arms on two tasks with two runs each have 36 arrangements, so `interlock` against `openspec` cannot go below p = 0.056, or 0.11 after correction. `vibe`, `plan-mode`, `spec-kit` and `superpowers` run each task once, so against them the report gives the difference and tests nothing. The tables of the six arms are description.

## The tasks

`griddle-10` and `griddle-11`, the two open tasks of griddle that were written for the third comparison. They are adopted as they were: the request, the start, the reference answer and the hidden tests of each are those of [the third plan](spec-backed-3-plan.md#the-tasks), which says how they were built, checked and audited.

**The third comparison left both out**, because every trial answer met every behaviour. That rule was about the share of behaviours met. For a comparison that decides on planted faults, a task is left out when the scores of its trial answers leave no room.

**The rule**, written down on 2026-12-31 before the first answer was measured. A task has room when, over its trial answers:

1. at least four of every six have a score;
2. the scores span at least 0.10 from the lowest to the highest, the gap of the two `plan-mode` runs above;
3. at most half of them reach 0.95.

- **The rule reads no label.** Not which answers had the specs, not their way of working. The figures by side below were written down afterwards.
- A task without room would have been replaced by `griddle-8`, then by `griddle-7-3`, both in the catalog.
- **The answers were not written for this.** They are the eighteen answers of the third plan's trials, saved on 2026-12-30 and 2026-12-31. No trial agent was told that its tests would be measured.

| Task | Answers | With a score | Lowest | Highest | At 0.95 or more | Decision |
|---|---:|---:|---:|---:|---:|---|
| `griddle-10` | 12 | 12 | 0.650 | 0.875 | 0 | kept: the scores span 0.225 |
| `griddle-11` | 6 | 6 | 0.750 | 0.925 | 0 | kept: the scores span 0.175 |

The twelve answers of `griddle-10` are those of its two trials; its request did not change between them. Every answer got 40 planted faults, and no fault was counted as noticed only because a test ran out of time.

**What the trial showed by side**, as description and no result. Trial agents are no arms, there are few of them, and the sides were not what the rule read.

| Task | With the specs | Without the specs |
|---|---|---|
| `griddle-10` | 0.775 over six answers, from 0.650 to 0.875 | 0.804 over six answers, from 0.750 to 0.850 |
| `griddle-11` | 0.833 over three answers, from 0.750 to 0.925 | 0.842 over three answers, from 0.775 to 0.900 |

How an agent was told to work moved the score more than its input did: 0.750 for the six answers that were built straight on, 0.825 for the six that planned first, and 0.842 for the six that wrote requirements and tests first.

**The sizes**, as the manifests hold them:

| Task | Behaviours | Stated | Implied | Established | Capabilities |
|---|---:|---:|---:|---:|---:|
| `griddle-10` | 19 | 7 | 6 | 6 | 5 |
| `griddle-11` | 19 | 8 | 5 | 6 | 6 |

**The audit**, from the third plan. A checker who knew no result read each behaviour against the living specs of the start:

| Task | Agrees | Silent |
|---|---:|---:|
| `griddle-10` | 7 | 12 |
| `griddle-11` | 9 | 10 |

None is marked `contradicts`. No living spec of either start describes its feature.

**One revision of `griddle-10` was not blind.** Its reviser read two answers that showed which input they had, before it chose a behaviour. The owner decided on 2026-12-31 to keep the revision, and a fresh checker then audited what it had brought in. The third plan gives the whole account. It concerns the hidden tests, which decide nothing here.

## What runs

| Phase | Arms | Keep the specs | Tasks | Repetitions | Runs | Ceiling | Estimate |
|---|---|---|---|---:|---:|---:|---:|
| `spec-backed-4-control` | `openspec`, `interlock` | none | `griddle-10`, `griddle-11` | 2 | 8 | $200 | about $80 |
| `spec-backed-4` | `vibe`, `plan-mode`, `openspec`, `interlock`, `spec-kit`, `superpowers` | `openspec`, `interlock` | the same | 2; 1 for the four other arms | 16 | $400 | about $150 |

That is about $230 in all. The figures are scaled from the 13 runs of `spec-backed`, not measured. Measuring the planted faults calls no model.

The model, the effort, the CLI, the caps, the run conditions and version 2 of the graders' rules are those of `spec-backed`. The four arms outside the test run once, because a second run of theirs would buy description only.

**One command runs all of it**: `node bin/compare.mjs spec-backed-4`. It checks the runner, runs the control, measures its planted faults, reads the control, runs the comparison, measures it and writes the reports. [The guide](operator-guide.md) has it and the single commands.

**The control is read before the comparison is paid for**, for one thing: whether each of the two workflows can do its work without the folder. A run passes when it finished, was scored and completed its workflow. A workflow passes when at most one of its four runs of the control does not, and each task has one that does. If a workflow does not pass, the command stops, the test would have lost a stratum, and this plan is changed before anything else is paid for.

**Nothing is added or dropped.** No arm leaves `spec-backed-4` because of the control's scores, and no round is added to either phase. The control's planted faults are measured before the comparison runs, and nothing is changed on what they show. A hidden test that is repaired after the control has rows ends both phases under their ids. The rows stay in the ledger and count in nothing.

## What is measured

1. **Tests:** the share of planted faults that a run's own tests notice, the measure of the one test. Beside it, how often a run's suite is red on its own code.
2. **Correctness:** the share of behaviours met, and of `established` behaviours met.
3. **Price:** cost and time. Runs that were abandoned are named with their spend.

The group judge and the review are not run.

## What counts as a result

The rows are tried in this order, and the first that fits is the reading:

| Outcome | Reading |
|---|---|
| p below 0.05, kept higher | With the specs, the tests of these two workflows noticed more of the faults planted in their own code, on these two tasks |
| p below 0.05, kept lower | With the specs, their tests noticed less, on these two tasks |
| not shown, and the difference observed is smaller than 0.10 either way | No difference shown, and the one observed is within what two runs of one arm differed by |
| not shown otherwise | No difference shown. The observed difference is quoted, and it is no proof of equality |

A tie is a likely result, and it is reported as the result. Against `vibe`, `plan-mode`, `spec-kit` and `superpowers` a lead of the two spec workflows is the workflow and the specs together, and the report labels every table `unequal inputs`.

**What a result would not mean.** Tests that notice more planted faults check more of the code beside them. That is no count of mistakes: an answer can test well what it built and still have built the wrong thing. Correctness is reported beside the test for that reason, and it is expected to be level.

## Kept apart, so that nothing is fitted to a winner

| Who | Knew | Did not know |
|---|---|---|
| Authors and checkers of the two tasks | the request, the start, the rules of the third plan | how any arm did on any task; that tests would be measured |
| The trial agents | the request and the tree they were given | that others answered it, which input they had, that hidden tests followed, that their own tests would be measured |
| Whoever chose the measure and wrote this plan, the phases and the harness | every result of `spec-backed`, its planted faults among them, and the trial scores | nothing |

## Limits

- **The measure was chosen after correctness had shown no room.** One test, one rule and the readings were fixed before any run to bound that, and the old measure is reported beside the new one.
- This shows whether the specs lead to tests that notice more. It does not show whether they lead to fewer mistakes.
- Faults are planted only in the production lines a run added. A run that adds little code has few places for one, and its score moves in larger steps.
- A run whose suite is red has no score. If the specs made a suite red more often, those runs would leave the test; the report counts them on each side.
- The control runs before the comparison, so the two sides differ in time as well as in input. The report prints the dates of both.
- What is withheld is the whole `openspec/` folder of griddle, its archived changes included, and not only the living specs.
- The tasks were built so that the specs could help with the application's rules. The result speaks for these two tasks and for no others.
- The code's comments and its `CLAUDE.md` carry many rules to a run without the specs.
- The trial agents and the arms are models of one family.
- `openspec` and `interlock` are two of many workflows that use specs. Nothing here speaks for the others.

If the specs do nothing here, or cost something, that is the result, and the same tables say where.
