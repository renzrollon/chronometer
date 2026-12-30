# The second spec-backed comparison: the plan, fixed before the first run

**Superseded on 2026-12-30, before any run, by [the third comparison](spec-backed-3-plan.md).** Its two phase files are removed; this page stays for its trial record and its ruling on `griddle-7-2`.

Written 2026-12-30, before any arm has run a task of `spec-backed-2-control` or `spec-backed-2`. It says what is compared, how it is counted and what would count as a result. A change after the first row of `spec-backed-2` is named in the results, with its reason. What is not said here is as in [the first plan](spec-backed-plan.md).

**Changed on 2026-12-30, before the first row of either phase, on the owner's decision.** An earlier draft had six rounds of four arms, 24 runs. Now no arm runs a task more than twice, and `spec-kit` and `superpowers` stay in: 12 runs. The price is that no difference can be proven here. The section on results says what is left.

**The questions, in this order.**

1. On one request where the arms have differed before, which differences come back when each arm does it twice more, and at what price?
2. Do the living specs change what `openspec` and `interlock` deliver there?

**The hypothesis.** It is that of the first plan, and two runs per arm can speak for or against it but not settle it: `interlock`, which keeps the living specs, meets more behaviours and writes tests that notice more planted faults than `vibe` and `plan-mode`, which start without them. The first phase did not point that way on behaviours: `interlock` was level with `vibe` and one behaviour behind `plan-mode`. Nothing here assumes a winner.

## Why a second phase

`spec-backed` ran once per cell on 2026-12-28 and could not answer its questions.

| What was wrong | What this phase does |
|---|---|
| Every arm met every behaviour of `griddle-8` | It is left out. Its six runs stay as the floor: any of the arms can do a request of that kind |
| One run per cell, so nothing showed whether an arm does the same thing twice | Two runs per arm on the one task where the arms differed. That shows a difference that does not repeat; it proves none |
| The control never ran, so nothing says what the specs did | The control runs first, on the same task |
| The hidden test of `griddle-7-2` prepared its data with a command that no arm had been told to keep as it was. One sensible answer changed it and failed 11 of 12 behaviours, 9 of them for that reason alone | `griddle-7-3` is the same request with the same behaviours. Its interface note names the command and two more interfaces, and the test's preparation relies on less |
| One of four judge calls gave no scores, and the report did not say so | The judge asks again, and the report says how many calls it rests on |

**The ruling on `griddle-7-2`.** The fault is the test's, not the arm's, because the request never said that the command had to stay. The row of `superpowers` is quoted as "1 of 12 as graded, 10 of 12 with its own way of loading the data", never as the bare 1. The row itself does not change.

**What the repair moves.** The stored answers of the first phase were run against the repaired test. `vibe`, `plan-mode`, `openspec`, `interlock` and `spec-kit` met exactly the behaviours they had met before. The answer of `superpowers` still meets 1 of 12, because its command for loading the data still needs a setting that the test does not give. What protects a new run is the interface note: it now says that `npm run seed` needs nothing more than it does today. A run that breaks that line has broken something it was told.

This is a new phase and no extension of the old one. No row of `spec-backed` counts in it.

## Why one task

A second, harder task was wanted. Four candidates were tried on 2026-12-30, before anything was paid for. Fresh agents on the arms' model got the request and the starting tree, one told to start at once, one to plan first and one to write specs first. They are no arms, they ran none of the arms' workflows, and their answers count in nothing.

| Candidate | Behaviours met by the three answers | Decision |
|---|---|---|
| `T17` | 12, 12 and 12 of 12 | left out |
| `T18` | 12, 12 and 12 of 12 | left out |
| a new griddle task, first draft | 10, 10 and 10 of 12, the same two unmet each time | revised |
| the same task, revised | 11, 10 and 11 of 11, then 11, 11 and 11 of 11 | left out |
| `griddle-7-3` | 11, 11 and 11 of 12, the same one unmet each time | kept |

- **The rule** was that a new task leaves when all three answers meet everything, not when one style does. A rule that looked at one style would favour the others. `griddle-7-3` was to stay whatever its trial gave, because four of the seven runs of the arms had left something unmet on it. That was settled before its trial was graded.
- **Why the new task was revised.** A checker who knew no result found that the application's living specs spoke against five of its behaviours. An arm that keeps the specs would have been marked down for following them. Without the doubtful behaviours every answer was complete.
- **What the trial says about `griddle-7-3`.** There is room above the usual answer: all three missed the behaviour that four of the seven runs of the arms had missed. But the three ways of working did not differ on it. Only the arms have, `plan-mode` in two runs of two and `openspec` in one of one. Two more runs will show whether it comes back, and **a tie at 11 of 12 is a possible result**.
- **What the trials say beyond this phase.** On clear requests of this size the model does about the same whichever way it is told to work. That is a finding about these tasks and three answers each, not about the arms.
- **What one task costs.** The result speaks for one request in one application, and for nothing else.

## Kept apart, so that nothing is fitted to a winner

| Who | Knew | Did not know |
|---|---|---|
| Whoever repaired the test for `griddle-7-3` | the hidden test and the fault, as "a sensible answer that asks for more when data is loaded" | whether an arm gave such an answer, and which |
| Whoever wrote this plan, the phases and the harness changes | every result of the first phase, and what the behaviour is that the arms differed on | nothing |

Three limits:

- **The task was chosen because the arms differed on it.** Some of that difference may be luck that does not come back. Two more runs can show that it does not; they cannot show that it always will. It was not chosen for the direction: there `interlock`, the arm this phase asks about, was behind.
- `griddle-7-3` is not new: its request has run in three earlier phases. The six recipes are those of the first phase, unchanged.
- The agent that repaired the test, the trial agents, the writer of this plan and the arms are models of one family.

## What runs

| Phase | Arms | Keep the specs | Task | Repetitions | Runs | Estimate |
|---|---|---|---|---:|---:|---:|
| `spec-backed-2-control` | `openspec`, `interlock` | none | `griddle-7-3` | 2 | 4 | about $45 |
| `spec-backed-2` | `vibe`, `plan-mode`, `openspec`, `interlock`, `spec-kit`, `superpowers` | `openspec`, `interlock` | the same | 2 | 12 | about $130 |

The estimates are scaled from the rows of `spec-backed` on `griddle-7-2`, where one round of the six arms cost about $64, $34 of it for `spec-kit` and `superpowers`. The model, the effort, the CLI, the caps, the run conditions and version 2 of the graders' rules are those of `spec-backed`.

**The control is read before the comparison starts**, for one thing only: whether both workflows did their work from a tree without the folder, and whether the runs could be graded. How well an arm did in it changes nothing in `spec-backed-2`. If the hidden test turns out to refuse a sensible answer, it is repaired before the first row of `spec-backed-2`, by someone who is not told which arm gave the answer.

**No arm is dropped, and no round is added.** A third round under this id would be a sample extended after a look. More rounds need a new id and a new plan.

## What is measured

**The primary measure is correctness: the share of behaviours met.** A run that stalled or was capped counts with the tree it left. It is named here because the first phase had a dozen measures and no order among them.

Beside it, each reported whatever it says:

1. **Tests:** the share of planted faults that the arm's own tests notice, and how often its suite is red on its own code.
2. **Price:** cost and time. Runs that were abandoned are named with their spend.
3. **Code:** the judge's concrete claims, each to be checked by hand before it is quoted. Its scores are not used to rank the arms: on `griddle-8` its two orders named the same winner in 31 of 90 judgments. It reads one run per arm.

`workflow-complete` says that an arm finished its own plan. It is no measure of correctness and is not quoted as one.

## What counts as a result

- **The main comparison** is fixed in the phase file: `interlock` (`focusArm`) against `vibe`, `plan-mode` and `openspec` (`focusAgainst`), on correctness and on tests: six comparisons in one Holm family. `spec-kit` and `superpowers` are outside it and in every other table, as in the first phase.
- **"Better on this task" cannot be shown.** With two runs a side the labels can be dealt in 6 ways, so the smallest p is 0.33 and the smallest corrected p is 1. Every one of the six comparisons will read "not shown", whatever the arms do. That was known when two rounds were chosen. Five rounds are the fewest that could have passed 0.05, and only with a clean split.
- **What two runs do show.** The price and the time of each arm, a failure that needs a look, and whether an arm did the same thing twice. When both runs of one arm meet a behaviour and both runs of another miss it, that is reported as a pattern worth a larger test, not as a result.
- **A miss is counted, not told as a story.** For each behaviour the results say in how many of two runs each arm met it. The runs of `spec-backed` on `griddle-7-2` may be named beside them, as another phase with another test, and are never added to the count.
- **The specs.** The four runs of the control are set beside the four runs of the same two arms in `spec-backed-2`, and described. Two runs a side are too few to test.
- **Unequal inputs.** Against `vibe`, `plan-mode`, `spec-kit` and `superpowers` a lead is the workflow and the specs together, and the report labels every table `unequal inputs`. Against `openspec` the inputs are equal.
- **No claim about other tasks** will be made, and none about tasks in general.

If Interlock loses or ties, that is the result, and the same tables say where.
