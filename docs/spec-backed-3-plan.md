# The third spec-backed comparison: the plan, fixed before the first run

Written 2026-12-30, before any arm has run a task of `spec-backed-3-control` or `spec-backed-3`. It says what is compared, how it is counted and what would count as a result. A change after the first row of either phase is named in the results, with its reason. It takes the place of [the second plan](spec-backed-2-plan.md), whose phases never ran.

**The question.** Do griddle's living specs change what `openspec` and `interlock` deliver? Nothing below assumes that they do, or in which direction.

**Outcome, 2026-12-31: neither phase runs, and the trials are the result.** Every trial answer to both candidates met every behaviour, with the specs and without them, so neither task is adopted. No run was paid for. [The trials](#the-trials-and-what-they-showed) gives the scores. What follows is the plan as it was fixed; only the tables on the tasks were filled in afterwards.

**Its two phase files are removed.** [The fourth plan](spec-backed-4-plan.md) takes both tasks up, unchanged, in a comparison that decides on another measure: how much of a run's own code its tests check. This page stays for the trials, the audit and the account of the revision.

## What the first comparison could not answer

`spec-backed` ran on 2026-12-28, 13 runs. Its question stayed open, and so would that of the second plan.

| What was wrong | What this comparison does |
|---|---|
| The control never ran, so nothing says what the specs did | The specs are the question. The same two workflows run with them and without them |
| At most two runs per arm and task cannot separate two arms: the smallest p is 0.056 before any correction | One test over four strata, 8 runs against 8, which can reach 0.0015 |
| Every arm met 12 of 12 on `griddle-8`, and one implied behaviour did all the separating on `griddle-7-2` | Two new tasks with 14 to 20 behaviours, built so that the specs have work to do |
| Three ways of working gave the same score in every free trial | Trials with and without the specs, and a rule for leaving a task out that looks at no direction |
| The judge's two orders named the same winner in 31 of 90 judgments | No group judge. Problems are counted by tests that no model weighs, and that count is checked before it is used |

## The one test

The plan has **one test**. It compares the runs of `openspec` and `interlock` in `spec-backed-3`, where they keep the specs, with their runs in `spec-backed-3-control`, where they start without them: 8 runs against 8. The measure is the share of behaviours met.

- **How.** The labels "kept" and "withheld" are dealt again inside each stratum, an arm and a task. So a difference between the two workflows, or between the two tasks, cannot produce a result. The test is two-sided.
- **The p-value is exact.** Every one of the 1,296 arrangements is counted, so the report cannot print a p below the smallest one possible.
- **Which runs enter.** A run that finished, and a capped or stalled run with the result it left. A run of another status enters nothing.

**What the test can show.** A stratum is split when both runs with the specs beat both runs without them. The other strata are taken as level.

| Strata split the same way | p | Reading |
|---|---:|---|
| all four | 0.0015 | shown |
| three | 0.009 | shown |
| two | 0.056 | not shown |

A difference has to repeat in at least three of the four strata.

**Three measures stand beside it**, in one Holm family apart from the test:

1. the share of `established` behaviours met: those that rest on what the code already does and not on the brief;
2. the share of planted faults that the run's own tests notice;
3. reviewed problems per answer, only when the review has passed its check (below).

**No pair of arms can pass.** Two arms on two tasks with two runs each have 36 arrangements, so `interlock` against `openspec` cannot go below p = 0.056, or 0.11 after correction. `vibe` and `plan-mode` run each task once, so against them the report gives the difference and tests nothing. The tables of the six arms, and the comparison of `interlock` with `vibe`, `plan-mode` and `openspec`, are description.

## The tasks

Two new open tasks of griddle, `griddle-10` and `griddle-11`. How they are built was fixed before any candidate was written:

- 14 to 20 behaviours, at least four of them `implied` by the request and at least six `established`.
- At least four of the established ones must be kept by the answer itself: the rule lives in a file the answer does not change, a living spec states it, and the reference answer without the lines that keep it leaves the behaviour unmet.
- The request touches at least four capabilities of the living specs, the specs of the start do not describe the feature, and the start passes on any date.
- **No behaviour and no checklist item rests on the specs alone.** An arm that keeps them can only find sooner a rule that the code also keeps.

**The candidates**, in the order they are tried. A reader who saw no result ranked them by how many of the application's rules a right answer must keep that are far from the feature's own files and are not kept for free by calling what exists. The reserve is written only when one of the first two is left out.

| Candidate | Without the specs | With the specs | Decision |
|---|---|---|---|
| 1. An officer records a payment that a member made in person (`griddle-10`) | first trial 19, 19 and 19 of 19; after the revision 19, 19 and 19 of 19 | first trial 19, 19 and 19 of 19; after the revision 19, 19 and 19 of 19 | left out: complete before and after its one revision |
| 2. An officer corrects a member's contact details (`griddle-11`) | 19, 19 and 19 of 19 | 19, 19 and 19 of 19 | left out: complete, and the reviser found no revision that these rules allow |
| 3. Reserve: several awaiting payments are confirmed or flagged at once, with a download | not tried | not tried | not written: with the first two out, at most one task could be adopted |

**The trials.** Six fresh agents on the arms' model answer each candidate, in three ways of working, each with and without the specs. They are no arms, and their answers count in nothing.

- **A candidate leaves only when all six answers are complete.** It is never chosen, dropped or changed because one input did better: that would fit the tasks to the answer hoped for.
- A candidate that all six complete is revised once, by someone who sees the answers under letters, and tried again with new agents.
- A trial can show that a task separates nothing. It cannot show that a task separates the arms: in the last round three trial answers missed a behaviour that three runs of the arms met.
- **With fewer than two tasks adopted, neither phase runs**, and the trials are the result. On one task the test could not go below 0.056.

**The sizes**, as the manifests of the two drafts hold them. Neither draft is in the catalog:

| Task | Behaviours | Stated | Implied | Established | Capabilities |
|---|---:|---:|---:|---:|---:|
| `griddle-10` | 19 | 7 | 6 | 6 | 5 |
| `griddle-11` | 19 | 8 | 5 | 6 | 6 |

Five established behaviours of `griddle-10` and four of `griddle-11` must be kept by the reference answer itself. Other good answers keep four of those five by calling what exists, and none of those four.

**The audit.** A checker who knows no result reads each behaviour and each checklist item against the living specs of the start. One that the specs speak against is repaired or taken out before adoption, so that no answer is marked down for following a spec. The counts are of behaviours:

| Task | Agrees | Silent |
|---|---:|---:|
| `griddle-10` | 7 | 12 |
| `griddle-11` | 9 | 10 |

None is marked `contradicts`. No living spec of either start describes its feature. No checklist was written, so none was audited.

### The trials, and what they showed

Eighteen answers were graded: six to each first draft, and six more to `griddle-10` after its revision. All eighteen met every behaviour of the version they were graded on.

- **What it shows.** Two requests of this size, with rules of the application far from the feature's own files, left a fresh agent no room, whether it had the specs or not and in all three ways of working.
- **What it does not show.** Nothing about what the specs do for the arms: the trial agents are no arms, there are three answers to a side, and a table that is full on both sides cannot show a difference.
- **The reserve was not tried.** Whatever its result, fewer than two tasks would have been adopted.

**The revision of `griddle-10` was not blind.** The reviser should not have known which answers had the specs. Before it chose a behaviour, it read two answers that name an OpenSpec change, a sign that their tree had the specs. Nothing shows that it used this. On 2026-12-31, before the second trial, the owner decided to keep the revision and to say so here.

- A fresh checker, who was not told of the trial or its scores, then audited the three behaviours that the revision had brought in. The draft's notes, which it read last, name the six answers as the source of two of them; no mark changed after that. One was taken out, because a fair reviewer need not call its miss a bug. The tests of the other two refused some right answers and were repaired.
- The session that put this into the draft had seen the scores of the first trial. It followed the checker's verdicts as they were. The hidden tests were final before the first agent of the second trial started.
- The final tests do refuse real answers. Run afterwards on the six answers of the first trial, they give 19, 19 and 19 of 19 without the specs, and 19, 18 and 17 of 19 with them. This decided nothing: the rule asks for new agents.

## What runs

**`spec-backed-control` is the first paid step.** It is the control of the first comparison, which never ran: `openspec` and `interlock` once each on `griddle-7-2` and `griddle-8`, without the folder. It is read for one thing, whether each of the two can do its whole workflow there. If one cannot, the test loses half its strata and cannot go below 0.056, and this plan is changed before anything else is paid for. Its rows count in nothing here.

| Phase | Arms | Keep the specs | Tasks | Repetitions | Runs | Ceiling | Estimate |
|---|---|---|---|---:|---:|---:|---:|
| `spec-backed-control` | `openspec`, `interlock` | none | `griddle-7-2`, `griddle-8` | 1 | 4 | $150 | about $40 |
| `spec-backed-3-control` | `openspec`, `interlock` | none | `griddle-10`, `griddle-11` | 2 | 8 | $200 | about $80 |
| `spec-backed-3` | `vibe`, `plan-mode`, `openspec`, `interlock`, `spec-kit`, `superpowers` | `openspec`, `interlock` | the same | 2; 1 for the four other arms | 16 | $400 | about $150 |

Beside the phases, the check of the review costs about $70, and the review of the sixteen answers of the test about $90. That is about $430 in all, of which the test itself needs about $250. The figures are scaled from the 13 runs of `spec-backed` and its four judge calls, not measured. A review may cost twice its figure: the first calls of the check give the price, and every paid command has a ceiling.

The model, the effort, the CLI, the caps, the run conditions and version 2 of the graders' rules are those of `spec-backed`. The four arms outside the test run once, because a second run of theirs would buy description only.

**What is read, and when.** The control is read at once only for whether its runs did their workflow and could be graded. Single unmet behaviours are read when both phases are complete, for both alike. Otherwise a hidden test could be repaired on what only the runs without the specs had shown.

**Nothing is added or dropped.** No arm leaves `spec-backed-3` because of the control, and no round is added to either phase. A hidden test that is repaired after the control has rows ends both phases under their ids, because the control's runs are part of the test. The rows stay in the ledger and count in nothing.

## What is measured

1. **Correctness:** the share of behaviours met, the measure of the one test.
2. **Tests:** the share of planted faults that a run's own tests notice, and how often its suite is red on its own code.
3. **Reviewed problems:** a rule that an answer breaks, shown by a test, that is not already one of its unmet behaviours. A test from a review counts only when one of the deciding answers fails it, another passes it and the reference answer does not fail it. The deciding answers of a task are its eight runs of the one test, fixed here. No problem has a weight.
4. **Price:** cost and time. Runs that were abandoned are named with their spend.

**The review** covers the sixteen runs of the test and no others. The review model is `claude-fable-5-1`, for every review of both phases and of the check. The report marks a gap in reviewed problems between two arms that is not above the larger of two floors: how far the count moves when one answer is reviewed twice, and how far two runs of one arm differ.

The group judge is not run. The review takes its place.

## What counts as a result

The report prints how many runs of each side met every behaviour, and which behaviours runs left unmet. Only the runs that entered the test are read. The rows are tried in this order, and the first that fits is the reading:

| Outcome | Reading |
|---|---|
| p below 0.05, kept higher | On tasks built so that the specs could help, they helped these two workflows |
| p below 0.05, kept lower | The specs cost these workflows something here, and the results name the behaviours |
| not shown, and on each side at most one of the runs that entered left a behaviour unmet, so seven of a full eight met every one | The tasks left no room. Nothing is learned about the specs, and the table of the trials says why the tasks were kept |
| not shown otherwise, and of the behaviours that at least two runs of a side left unmet there is at least one, and each was left unmet by the same share of the runs of its task that entered on both sides | The specs did not lead these workflows to the rules both sides missed |
| not shown otherwise | No difference shown. The observed difference is quoted, and it is no proof of equality |

Example: two of four runs with the specs and all four without them leave `B9` unmet. Both sides missed it, but not equally often, so the last row is read and nothing is said against the specs.

A tie is the likely result, and it is reported as the result. Against `vibe`, `plan-mode`, `spec-kit` and `superpowers` a lead of the two spec workflows is the workflow and the specs together, and the report labels every table `unequal inputs`.

## The check of the review

It runs after `spec-backed-control` and before `spec-backed-3-control`. It says whether reviewed problems may be a measure of this comparison.

| Set | Answers | Gives |
|---|---:|---|
| The stored runs of `griddle-7-2` in `spec-backed`, without `superpowers`, whose graded misses the second plan ruled a fault of the test | 6 | whether the review finds again the unmet behaviours that the ledger holds; the cards that the owner reads; how far two runs of one arm differ |
| Listed answers of `griddle-10`, reviewed under `spec-backed-3`: two good answers, and five from which the lines that keep one rule were taken out | 7 | how many of the five are found; how many reviewed problems good answers get |

The reference answer of each task stands beside its set, is never reviewed, and can only dispute a test. Each set has a grid of its own.

**Five thresholds**, fixed here. They are defaults, and no stored figure sets them:

1. At least 6 of every 10 accepted probes reach a pass or an assertion failure on the answer they were written for, in each of the two grids by itself.
2. At least half of the planted answers are found (the listed answers).
3. At least half of the unmet behaviours that the ledger holds for the six stored runs are found by the review too (the runs of `griddle-7-2`).
4. The two good answers hold at most two reviewed problems together (the listed answers).
5. Of the counted cards the owner decides at least six, and marks at least three quarters of those `real` (the runs of `griddle-7-2`).

- With fewer than six counted cards the fifth threshold is not met, and the reason is the number of counted problems, not the owner's marks.
- A threshold is read only when every review of its set is finished and its grid is complete. One that cannot be read is not met.
- **When all five are met**, `reviewedProblems` is set to `measure` in `phases/spec-backed-3.json`, before the first row of either phase. Otherwise it stays `leads`: the count is printed as information and is in no test. Both phases run all the same, because the one test does not need the count.

## Kept apart, so that nothing is fitted to a winner

| Who | Knew | Did not know |
|---|---|---|
| Whoever ranked the candidates | the application's code and living specs | any result, any hidden test |
| Authors and checkers of tasks, checklists and planted answers | the request, the start, the rules of this plan | how any arm did on any task |
| Whoever wrote this plan, the phases and the harness | every result of `spec-backed` | nothing |

## Limits

- The control runs before the comparison, so the two sides differ in time as well as in input. The report prints the dates of both.
- What is withheld is the whole `openspec/` folder of griddle, its archived changes included, and not only the living specs.
- The tasks were built so that the specs could help. The result speaks for these two tasks and for no others.
- The audit takes out every check on which the specs and the code disagree, so a wrong spec can hardly cost a run anything here. A lower score with the specs would have to come from distraction.
- The code's comments and its `CLAUDE.md` carry many rules to a run without the specs.
- The reviewer, the second reader, the trial agents and the arms are models of one family.
- A hidden test that refuses a sensible answer is found only when both phases are complete, and then costs both phases again, about $230. The stored runs are not graded again with a corrected test.
- `openspec` and `interlock` are two of many workflows that use specs. Nothing here speaks for the others.

If the specs do nothing here, or cost something, that is the result, and the same tables say where.
