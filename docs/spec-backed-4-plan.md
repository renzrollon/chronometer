# The fourth spec-backed comparison: the plan, fixed before the first run

Rewritten 2026-12-31. No row of `spec-backed-4-control` or `spec-backed-4` existed then, so the ids stay. An earlier plan under the same ids compared the living specs alone, on two tasks and in 24 runs; it never ran. This page says what is compared, how it is counted and what would count as a result. A change after the first row of either phase is named in the results, with its reason. [The third plan](spec-backed-3-plan.md) came before it, and its phases never ran either.

**In short.** 56 runs on four tasks, about $490, one command. Correctness is a gate and is not tested. One test decides, on how strong the tests are that each answer brings. Four more tests stand beside it.

**Changed on 2027-01-01, on the owner's decision, with no row of either phase known: the control is skipped for now, and the ceiling of `spec-backed-4` is $10,000 in place of $480.** Where the text below says otherwise, this holds instead:

- `spec-backed-4` runs alone: 40 runs, about $332. The ceiling no longer bounds it in practice. The caps of a single step stay as they were.
- **The primary test and the test of the living specs are not made**, and neither are the other three secondary tests. The control holds the spec side of the main question and the withheld side of the second. Without its 16 runs there is no reading of either question: the phase is description.
- **Nothing is checked before the comparison is paid for.** The control was also read for whether the two workflows can do their work without the folder.
- `node bin/compare.mjs` is not used, because it runs the control first. [The guide](operator-guide.md#the-next-run) names the single commands.
- The control can still be run later, and the report then makes the tests. Its runs are then made after those of the comparison, and the results say so, and whether the comparison had been read by then.

## The questions

1. **The main question: does a spec workflow leave better code than plain prompting, when nobody is given the specs?** `openspec` and `interlock`, from the control, against `vibe` and `plan-mode`: 16 runs a side.
2. **Do the living specs add anything?** `openspec` and `interlock` with the specs kept against the same two with the specs withheld: 16 runs a side.
3. **Described only:** all six arms, ranked on every measure. `spec-kit` and `superpowers` run each task once, so they are ranked and never tested.

The living specs are the files in griddle's `openspec/` folder. Nothing below assumes a winner.

## Why the plan changed

Opus 5.6 meets nearly every hidden behaviour in every arm, and all eighteen trial answers to `griddle-10` and `griddle-11` met every one. So the owner ruled, before any run, that a comparison has to rank answers that are all correct by their quality.

| What the earlier plan had | What this one does |
|---|---|
| One narrow question, the living specs | The workflow is the main question, and the specs are the second |
| Two tasks, 24 runs | Four tasks, 56 runs |
| At most 40 planted faults a run, drawn by a hash | A fault at every site. An answer holds up to four times as many sites, and the draw is noise of its own |
| `vibe` and `plan-mode` once per task | Twice, because they are a side of the main test |
| No review | The faults that a review finds are a secondary measure, read from a frozen list |

**The measures were chosen after the results of `spec-backed` were seen.** Whoever chose them had read all 13 runs of that phase, the trial scores, and a pilot of the review on the 13 stored answers. In those runs the tests of `openspec` and `interlock` noticed 11 points more on `griddle-8`, and 12 points more on `griddle-7-2`, than those of `vibe` and `plan-mode`. Measured again with a fault at every site, the same runs are 11 and 8 points apart. That was about one run an arm, with the specs kept. It is a hint and no result. That is why the tests, the rule for the tasks and the readings are fixed here, before the first run.

## The measures

**The gate** is correctness: the behaviours met by the hidden tests, and whether the answer's whole suite is green. It is reported for every arm and never tested.

| Measure | What it is | Made by | Better |
|---|---|---|---|
| Test strength | The share of planted faults that the answer's own tests notice, with a fault at every site | The harness, no model | Higher |
| Faults found in review | Distinct faults in an answer, each shown by a test that fails on it and ruled fair by a judge | Blind reviewers, after the runs | Lower |
| Erosion | The share of the added complexity that sits in functions above a complexity of 10 after the run, new ones included | The harness, no model | Lower |
| Cloned share | The share of the added lines that copy other code | The harness, no model | Lower |

Price, time, added code lines and lines outside the task's scope are reported beside them. [`docs/code-quality.md`](code-quality.md) says how erosion and clones are counted.

**How a fault is planted.** The harness plants small faults, one at a time, in the production lines the run added: a comparison moved by one, `&&` for `||`, a flipped boolean, a guard that never fires. There is one at every site, and the same code always gets the same faults. It then runs the run's own tests. The score is the share of planted faults that made a test fail.

- **It is mechanical.** No model reads or weighs anything.
- **The answer's own tests are all the tests in its tree that reach the changed file**, those it wrote and those the start already had. The start is the same for every arm, so a difference comes from what an arm wrote or changed.
- **Tests that are red on the answer's own code judge nothing.** They would seem to notice every fault. When that is so for one changed file, the faults in it are not judged and the score rests on the others. A run with fewer than half of its faults judged has no score, leaves the test and is named.
- **A fault that makes the tests run past their time limit counts as noticed**, because a fault can make a loop never end. The limit is three times the slowest green run and ten seconds.
- **The report names every run in the tests with faults that could not be judged, or with more than one fault in twenty decided by the time limit.** Such a run stays in.
- **Every score is taken with a fault at every site.** One taken with a limit does not count, and its run is named.
- **Some faults change nothing a test could see.** They weigh on every run alike, so a score is read against other runs of the same task and never alone.

**Why the limit of 40 is lifted.** The rule, written down before it was read: every answer measured at every site has a score, no measurement takes more than 30 minutes, and at most one fault in twenty is decided by the time limit. An answer that fails one of these is measured once more alone, and both records are named. It was read on the 31 answers of [the tasks](#the-tasks). The rule was met. The longest measurement took 17.3 minutes, and the time limit decided none of an answer's faults. The answers hold 46 to 166 sites, and every one could be judged.

**The first record counts.** No score of the 56 runs is made again because of what it says. If one has to be, because the harness that made it was at fault, the scores of all 56 are made again and the results give both.

**Why test strength is the primary measure.** It is the only quality measure here with a known scatter and a spread on every task. In the stored runs erosion and clones are zero for most answers of `griddle-7-2`, and the pilot of the review found no fault in any answer of `griddle-8`.

## The tests

There are five, and they are fixed here:

| Test | Question | Measure | Passes when |
|---|---|---|---|
| Primary | 1 | Test strength | p below 0.05 |
| Secondary | 1 | Faults found in review | p below 0.05 after Holm over the four secondary tests |
| Secondary | 1 | Erosion | the same |
| Secondary | 1 | Cloned share | the same |
| Secondary | 2 | Test strength | the same |

- **How.** Each is a two-sided permutation test, with 100,000 samples and the seed 20261022, the report's default, or every arrangement when there are no more than that. For question 1 the labels of the two sides are dealt again inside each task. For question 2 they are dealt again inside each arm and task. So a difference between two tasks cannot make a result, and for question 2 neither can one between the two arms. The arms of a side are pooled: a test asks about the sides and not about an arm.
- **Which runs enter.** Every scored run, and a capped or stalled run with the result it left, when it has a value of the measure. An answer that misses a behaviour is not dropped. The number of complete answers a side is printed beside the primary test, and the same comparison over those alone as description.
- **What a run that is left out does.** A planned run without a value leaves that one test and is named with its reason: a red suite, another status, no row. When more than two of a side's 16 are left out, that test is not made. In the test of question 2 a run whose arm and task has no run on the other side says nothing: it is left out too, named, and counted among those two.
- **A secondary test that is not made keeps its place in the family**, as if its p were 1, and prints no p. The family has four places before the review is done and after it, so the other three cannot look better in between.

**Everything else is description**, whatever p-value stands beside it. The report's usual tables hold some for pairs of arms, on hidden tests and on price. They compare one number a task, so with four tasks they cannot go below 0.125. The comparison over the complete answers alone has one too. None of these decides anything. Description are also: question 2 on the other three measures; every pair of arms; the six arms, ranked inside each task on each measure, with the mean of their ranks; and the better of `vibe`'s two runs of a task against the mean of the spec side, because two runs of `vibe` cost less than one run of a spec workflow.

**How large a difference the design would find**, in tries out of 100:

| True difference in test strength | Primary test | Living specs, at the hardest step of Holm |
|---|---:|---:|
| 10 points | 99 | 97 |
| 8 points | 95 | 84 |
| 5 points | 62 | 38 |
| 3 points | 29 | not simulated |

These figures are simulated, not measured. They take a scatter of 0.06 between two runs of one task. That is the standard deviation of the scores of one task's trial answers: 0.052 on `griddle-10` and 0.068 on `griddle-11`, with a fault at every site. Trial agents are no arms, and runs of an arm may scatter more or less. At 0.07 the primary test would show 10, 8, 5 and 3 points 97, 88, 50 and 21 times. The scatter of the other three measures is not known, so no such figure is given for them. A single pair of arms would show 8 points 68 times in 100. That is why no pair is tested.

## The tasks

`griddle-10`, `griddle-11`, `griddle-7-3` and `griddle-8`, all open tasks of griddle.

- **`griddle-10` and `griddle-11`** were written for the third comparison and are adopted as they were. [The third plan](spec-backed-3-plan.md#the-tasks) says how they were built, checked and audited. It left both out, because every trial answer met every behaviour. That rule was about behaviours. No arm has run either of them.
- **`griddle-7-3`** is the request of `griddle-7-2`, word for word, with three more lines in its interface note. The arms have run that request before, in `spec-backed` and in earlier phases. Three trial answers met 11 of its 12 behaviours each.
- **`griddle-8`** ran once per arm in `spec-backed`, and every arm met all 12 behaviours.
- **The last two are not new, and the hint above comes from them.** They were the reserves of the earlier plan. They join because four tasks can show a difference that two cannot.

**The rule for room**, written down on 2026-12-31 before the first trial answer was measured. For `griddle-7-3` and `griddle-8` it came after the fact: the scores of their stored runs, at 40 faults, were known, and the 0.10 of the second condition is taken from them. A task has room when, over its answers:

1. at least four of every six have a score;
2. the scores span at least 0.10 from the lowest to the highest, the gap between two runs of `plan-mode` on one task of `spec-backed`;
3. at most half of those with a score reach 0.95.

**The rule reads no label**: not which arm gave an answer, which answers had the specs, or how an agent was told to work. A task without room leaves both phases before the first run, and this plan changes with it. No other task is in reserve.

These are the scores with a fault at every site:

| Task | Answers | With a score | Lowest | Highest | At 0.95 or more | Decision |
|---|---:|---:|---:|---:|---:|---|
| `griddle-10` | 12 | 12 | 0.712 | 0.877 | 0 | kept: the scores span 0.165 |
| `griddle-11` | 6 | 6 | 0.760 | 0.939 | 0 | kept: the scores span 0.179 |
| `griddle-7-3` | 7 | 7 | 0.820 | 0.955 | 1 | kept: the scores span 0.136 |
| `griddle-8` | 6 | 6 | 0.691 | 0.859 | 0 | kept: the scores span 0.168 |

**Where the answers come from.** For `griddle-10` they are the twelve of its two trials; its request did not change between them. For `griddle-11` they are the six of its trial. For `griddle-7-3` they are the seven stored runs of `spec-backed` on `griddle-7-2`, because its own trial answers were not kept. For `griddle-8` they are the six stored runs of `spec-backed`. No trial agent was told that its tests would be measured.

**What the trials showed by side**, as description and no result. Trial agents are no arms, there are few of them, and the rule does not read the sides. These scores were taken earlier, with at most 40 faults an answer, and both tasks had room on them too:

| Task | With the specs | Without the specs |
|---|---|---|
| `griddle-10` | 0.775 over six answers, from 0.650 to 0.875 | 0.804 over six answers, from 0.750 to 0.850 |
| `griddle-11` | 0.833 over three answers, from 0.750 to 0.925 | 0.842 over three answers, from 0.775 to 0.900 |

**The sizes**, as the manifests hold them:

| Task | Behaviours | Stated | Implied | Established | Capabilities |
|---|---:|---:|---:|---:|---:|
| `griddle-10` | 19 | 7 | 6 | 6 | 5 |
| `griddle-11` | 19 | 8 | 5 | 6 | 6 |
| `griddle-7-3` | 12 | 5 | 7 | 0 | 0 |
| `griddle-8` | 12 | 7 | 5 | 0 | 6 |

An `established` behaviour rests on what the code already does and not on the brief. The two older tasks were written before that kind was counted, and the request of `griddle-7-3` before a task named its capabilities.

**The audit of the two newer tasks**, from the third plan. A checker who knew no result read each behaviour against the living specs of the start:

| Task | Agrees | Silent |
|---|---:|---:|
| `griddle-10` | 7 | 12 |
| `griddle-11` | 9 | 10 |

None is marked `contradicts`. No living spec of either start describes its feature. The two older requests were checked before `spec-backed`: none of their behaviours rests on the specs alone ([the first plan](spec-backed-plan.md)).

**One revision of `griddle-10` was not blind.** Its reviser read two answers that showed which input they had, before it chose a behaviour. The owner decided on 2026-12-31 to keep the revision, and a fresh checker then audited what it had brought in. The third plan gives the whole account. It concerns the hidden tests, which decide nothing here.

## What runs

| Phase | Arms | Keep the specs | Tasks | Repetitions | Runs | Ceiling | Estimate |
|---|---|---|---|---:|---:|---:|---:|
| `spec-backed-4-control` | `openspec`, `interlock` | none | `griddle-10`, `griddle-11`, `griddle-7-3`, `griddle-8` | 2 | 16 | $240 | about $158 |
| `spec-backed-4` | `vibe`, `plan-mode`, `openspec`, `interlock`, `spec-kit`, `superpowers` | `openspec`, `interlock` | the same | 2; 1 for `spec-kit` and `superpowers` | 40 | $10000 | about $332 |

That is about $490 at list price. The runs take about 26 hours, and measuring the planted faults about 7 more. That calls no model. The price and the hours of the runs come from the mean run of each arm in `spec-backed`; those of the planted faults come from the answers measured at every site. They are estimates, not measured.

The model, the effort, the CLI, the caps, the run conditions and version 2 of the graders' rules are those of `spec-backed`.

**One command runs all of it**: `node bin/compare.mjs spec-backed-4`. It checks the runner, runs the control, measures its planted faults, reads the control, runs the comparison, measures it and writes the reports. After a usage limit the same command goes on where it stopped. [The guide](operator-guide.md) has it and the single commands.

**The control is read before the comparison is paid for**, for one thing: whether each of the two workflows can do its work without the folder. A run passes when it finished, was scored and completed its workflow. A workflow passes when at most one of its eight runs of the control does not, and each task has one that does. If a workflow does not pass, the command stops, because both questions need it, and this plan is changed before anything else is paid for.

**Nothing is added or dropped.** No arm leaves `spec-backed-4` because of the control's scores, and no round is added to either phase. The control's planted faults are measured before the comparison runs, and nothing is changed on what they show. From the first row of either phase until both are complete, no hidden test, recipe, step cap or task changes. Only the ceiling of a phase may be raised, so that its missing runs can be made.

## The review, after the runs

The harness does not make the review. The group judge, `bin/review.mjs` and `bin/grid.mjs` are not used for this result. The review costs tokens of the owner's plan and no part of the $490. At the rate of the pilot, 4.3 million tokens for 13 answers, that is about 19 million for 56.

**Before the first run** each task has a checklist, written by an agent that is told what not to read. `griddle-8` has the one of the pilot. A second fresh agent audited all four: an item stays only when the task's text or the starting code's own behaviour backs it. Of 159 items it dropped 2 and loosened 17. It kept one that a living spec contradicts, because the request asks to change that very rule. Four more went out because their author had doubted them and the auditor was least sure of them. The session that prepared this run took those out. It knew every result, and it read only the two reports for this.

The lists say what a right answer does, so they are not in this repository. They are fixed by their hashes:

| Task | Items | SHA-256 of the checklist |
|---|---:|---|
| `griddle-10` | 37 | `409a457c0cbba68528ddf07b34e8aae03879bc7fd5061fd28f5a5b790e414172` |
| `griddle-11` | 38 | `a8688d0ca8fb53aaf49fd4d94c95624cbd6f067fa15cb294649ba938ec110717` |
| `griddle-7-3` | 38 | `9ec9026383c1776c6509267db4f742194b0ef31c88ed7d19ae0cd82a06bacad8` |
| `griddle-8` | 40 | `4148075f0cf5c4618a4c0ceb25e10aa8baa58bd9df39800e5f790c845a270025` |

**After the runs:**

1. The rows and the answers are copied back from the runner.
2. Each answer is copied under a random id, without the arm's name, the living specs or the workflow's folder.
3. One reviewer reads each answer with the task's checklist. Every finding comes with a test that fails on that answer.
4. Every such test runs twice on every answer of its task and on the reference answer. One that needs a database gets a server, not the in-process one.
5. A fresh judge, who sees the reference answer and the task's text, rules each test fair or unfair. A test that the reference answer fails is not thrown out for that alone.
6. Each task has one control answer: a clean one with planted bugs. It shows how much the reviewers find, and it counts in nothing.

**How a fault is counted.** Fixed here, so that no choice is left for after the runs:

- **One fault is what one fix ends.** Two tests that one fix would satisfy show one fault. The judge merges them, by blind id.
- **An answer is charged with a fault when a fair test of it fails on that answer by an assertion, both times it runs.** Which reviewer wrote the test does not matter.
- **The judge may overrule one cell**, with the reason written down: a test that tripped over something else on that answer, or one that passed without reaching the rule.
- **A test whose two runs disagree, or that cannot run on an answer, charges nothing by itself.** The judge reads the code and decides. When that does not settle it, the answer is not charged.
- **A fault counts also when a hidden test found it already.** Correctness is tested nowhere else here.
- **A finding that no test can show is listed apart and not counted.**
- **A review that gives no usable list is made once more by a fresh reviewer.** When that fails too, the answer has no count and leaves the test.
- **When the reviewers find fewer than half of all planted bugs in the control answers, the test on faults found in review is not made.** It keeps its place in the family.

**How the list is frozen.** The counts are written to one file, by blind id, with the number of planted bugs and how many of them were found. A second file, the key, says which run each id is. It is made with the blind copies and stays closed. The hashes of both are committed to this repository, and only then is the key opened. The report reads the list, refuses it when a hash does not match, prints both hashes, and never counts a fault itself. So the report is written twice: after the runs, when the faults are `unobserved`, and again with the list. The primary test is the same in both.

## How the result is read

The rows are tried in this order, and the first that fits is the reading of the main question:

| Outcome | Reading |
|---|---|
| the primary test is not made | No reading. The runs that were left out are named, and the question stays open |
| p below 0.05, spec workflows higher | The spec workflows leave stronger tests than plain prompting on these tasks, with the size and the price ratio |
| p below 0.05, plain prompting higher | Plain prompting leaves stronger tests than the spec workflows on these tasks, with the size and the price ratio |
| p of 0.05 or more | No difference in test strength that this design could show, with the figures on what it would find. That is no proof of equality |

- **The means of the four arms stand beside the reading.** The test asks about two sides, and each side is two arms. One arm that is far off can carry a lead. They are taken over the tasks in which all four have a run, and the reading says so when that is fewer than four tasks. When the two arms of the leading side do not both stand above both arms of the other, the reading says so, and the lead is not called one of spec workflows or of plain prompting in general.
- **Each secondary test is named as supported or not, after Holm.** None of them changes the reading of the primary test.
- **A tie is a possible result, and it is reported as the result.** No further run follows from it.
- **A lead is no count of mistakes.** Tests that notice more planted faults check more of the code beside them. An answer can test well what it built and still have built the wrong thing.
- For question 2 a lead is the specs alone, because the arms are the same. Between an arm that keeps the specs and one that does not, it is the workflow and the specs together, and the report labels its tables `unequal inputs`.

## What could still force another paid run

Only a fault in the 56 runs themselves: a wrong arm, a wrong input, a wrong start of a task, or a failure of the harness that the same command cannot mend. The control is the first paid step and is read for that.

Every measure above is made from the stored answers and can be made again without a run. So a hidden test that turns out to refuse a sensible answer costs no run. It is corrected by someone who is not told which arm or phase gave the answer, after both phases are complete. The stored answers of both are then graded again, and the results give both counts.

## Kept apart, so that nothing is fitted to a winner

| Who | Knew | Did not know |
|---|---|---|
| Authors and checkers of `griddle-10` and `griddle-11` | the request, the start, the rules of the third plan | how any arm did on any task; that tests would be measured |
| The trial agents | the request and the tree they were given | that others answered it, which input they had, that hidden tests followed, that their own tests would be measured |
| Authors of the checklists and their auditor | the task's text, the starting code, and by oversight the hint above: their starting context held a summary of this plan | which arm, answer or task did what; any fault that was found |
| The reviewers | the blind copy of an answer and the checklist | they are not told the arm, the phase or whether the specs were kept; the style of the code may give a hint |
| The judge of the review | the task's text, the starting code, the reference answer, the tests and the blind copies | the same |
| Whoever chose the measures and wrote this plan, the phases and the harness, and runs the review and holds its key | every result of `spec-backed`, its planted faults among them, the trial scores and the pilot of the review | nothing |

[The first plan](spec-backed-plan.md) and [the second](spec-backed-2-plan.md) say the same for `griddle-8` and `griddle-7-3`.

## Limits

- **The measures were chosen after results were seen.** Five tests, one of them primary, one rule for the tasks and the readings were fixed before any run to bound that.
- Four tasks of one target, and one model. The result speaks for these and for no others.
- **A side is two arms.** Runs of one arm are more alike than runs of two, and the test does not know that. If each arm had a level of its own that has nothing to do with its side, with a standard deviation of 3 points, the primary test would pass about 22 times in 100 instead of 5. That figure is simulated. The means of the four arms say whether a lead is shared.
- **Both questions use the same 16 runs of the control.** If those came out high by luck, question 1 would look better and question 2 worse. The two are not independent evidence.
- On two of the four tasks the arms had run before, and the spec side was higher there. The report gives each task alone. A lead that rests on those two is weaker evidence.
- Test strength measures the tests an answer brings, not its production code. The three secondary measures of the main question cover that code, and each may be flat on a task.
- Faults are planted only in the production lines a run added. A run that adds little code has few sites, and its score moves in larger steps.
- A run whose suite is red has no score. If one side's suites were red more often, those runs would leave the test; the report names them.
- The reviewers and the judge are the model that wrote the answers. A fault counts only when a test shows it.
- An arm runs a task twice in a phase, and `spec-kit` and `superpowers` once. Those two are ranked and never tested.
- The control runs before the comparison, so both questions compare runs made hours apart, or days after a usage limit. The report prints the dates of both.
- What is withheld is the whole `openspec/` folder of griddle, its archived changes included, and not only the living specs.
- `griddle-10` and `griddle-11` were built so that the specs could help with the application's rules, and `griddle-8` was chosen because they should matter on it.
- One test of every start fails on a single day, 1 April 2027, because it sets the clock to that date and expects another. No run is started on that day. The starts were run on four or more dates each and are green on the others.
- The code's comments and its `CLAUDE.md` carry many rules to a run without the specs.
- The trial agents and the arms are models of one family.
- `openspec` and `interlock` are two of many workflows that use specs. Nothing here speaks for the others.
- **Not in this run: a next change made on top of each answer**, the best measure of how easy code is to change. The stored answers allow it later without running an arm again.

If the spec workflows do nothing here, or cost something, that is the result, and the same tables say where.
