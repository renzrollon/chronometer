# Design

## Context

`prepare-spec-backed-3` built a comparison of `openspec` and `interlock` with and without griddle's living specs, 8 runs against 8, decided on the share of behaviours met. Its two tasks were tried free before any paid run and every trial answer was complete, so by its own rule no phase started. Its plan reports the trials as the result.

The first comparison (`spec-backed`, 13 runs) recorded one figure that was not at its ceiling: planted faults noticed, from 0.72 to 1.00. Two runs of one arm on one task differed by 0.10.

## Decisions

**D1. The measure changes, the tasks do not.** A harder task is another round of authoring against a model that has completed every candidate so far. The owner ruled out a weaker model. So the fourth comparison keeps the two tasks and decides on planted faults noticed. Correctness is reported beside it and is expected to be level.

**D2. The measure is a key of the phase, not of the report's command line.** A plan fixes it before the first run; the phase file is where the driver and the report read what a phase is. The key is `mainMeasure`, with the values `behaviours` and `plantedFaults`. It is valid only with a `control`, because the only test it governs is the one of the specs kept against withheld. The comparison of the `focusArm` with other arms is unchanged: with these numbers of runs it can pass for no pair, on any measure.

**D3. The control's file need not hold the key.** A control is a smoke phase and its report holds no such section. Asking for the key in both files would only add a way for them to differ.

**D4. A run without a score leaves the test, and is named.** A run whose own suite is red on its own code has no score for planted faults, and one that was never measured has none either. Neither is counted as 0: a red suite notices every fault and none. It is counted beside the table with its reason and enters no secondary measure, so that every row of the section rests on the same runs.

**D5. The room of a task is read before it is adopted, by a rule that reads no label.** At least four of every six trial answers have an observed score; the scores span at least 0.10, the gap of two runs of one arm; at most half reach 0.95. The rule was written to `.cache/authoring/spec-backed-4/progress.md` before the first answer was measured. A task without room is replaced by `griddle-8`, then by `griddle-7-3`, whose room is read from the stored runs of `spec-backed` by the same rule.

**D6. The trial answers are measured as they were saved.** They were written on 2026-12-30 and 2026-12-31 for a trial on behaviours. No trial agent was told that its tests would be measured, and none was written after this change was thought of. The base of each answer's diff is the tree its agent started from.

**D7. The tasks are adopted unchanged.** Request, interface note, allowed files, start, reference answer and hidden tests are the drafts' final ones, with the hashes their last proof recorded. The third plan's note that one revision of `griddle-10` was not blind goes into the fourth plan too.

**D8. Adoption is done in a temporary clone.** The commits and tags are made in a mirror of the target checkout under the system temporary directory, the bundle is written from that mirror with every ref the published bundle holds, and it is pushed to the targets repository. The setup is then rehearsed from the published bundle in a scratch home. The owner's own checkout gets the two tags when it next fetches from the bundle.

**D9. One command, made of the commands that exist.** `bin/compare.mjs` starts `bin/run.mjs`, `bin/mutation.mjs`, `bin/report.mjs` and `bin/summary.mjs` as children and keeps no state: every one of them already skips what is done. The readiness check is the doctor's own function, so the command and `node bin/doctor.mjs` cannot disagree. Node cannot install itself, so on an empty account `sh setup.sh spec-backed-4` still comes first, once.

**D10. The gate is the old first control's job.** The third plan paid for `spec-backed-control` first, to learn whether both spec workflows can work without the folder. The fourth comparison's own control answers that with runs that also count. The command reads it before the comparison starts: an arm passes when at most one of its control runs did not finish its workflow or could not be scored, and each task has one that did. Otherwise it stops with exit 3, because the test would have lost a stratum.

**D11. The command asks once.** It prints the runs and ceilings of both phases and the caps of the probes, and wants a `yes`. After that it runs for hours without a question, apart from the setup's own when the runner is not ready.

**D12. Nothing of the review is removed.** `bin/review.mjs`, `bin/grid.mjs` and `bin/cards.mjs` stay with their tests. The fourth comparison does not run them, so its phase holds no `reviewedProblems` and no `reviewChecklists`.

**D13. A signal ends what was started, however often it comes.** The command is meant to run for half a day, and an independent review found that a paid step could outlive an interrupt: the driver's handler came off after its first call, a closed terminal was not handled, and the probes had no handler. The driver, the probes and the planted faults now keep their handler on, take SIGHUP too, and kill the groups of the steps they track themselves before they ask the process table. The command passes every such signal on, so that one sent to it alone stops its child.

**D14. A run that is interrupted while it is graded gets no row.** Grading runs its test commands in the driver's own process group. A signal of the terminal ends them, they read as failed, and the driver's handler cannot run until grading returns. The driver now lets a pending signal be handled before it writes the row. Without this a Ctrl-C at the wrong moment left a failed row that was never made again, and the control's gate could still pass it.

**D15. A second start is refused by ancestry, not by name.** The command lists the harness commands of its user and leaves out itself and the processes it was started from. Leaving out every line that names it would have let a second start through, and counting every such line would have refused `caffeinate -i node bin/compare.mjs`.

## Risks

- **The measure was chosen after results were seen.** The session that chose it knew every result of `spec-backed` and the trial scores. The plan says so, fixes one test and its readings before any run, and reports the old measure beside the new one.
- **A tie is likely.** With a spread between two runs of one arm of about 0.10, a difference of that size between the sides will often not reach p below 0.05 with two runs a side. The plan gives the chance for a few sizes.
- **The score depends on what a run wrote.** Faults are planted only in the production lines a run added. A run that adds little code has fewer places for a fault, and its score moves in larger steps.
- **A red suite takes a run out.** If the specs made a workflow's suite red more often, those runs would leave the test. The report counts them on each side.
- **A member of a step's group can outlive the step when its leader exits and it does not hold the step's pipes.** This is older than this change, and both reviews of it named it. Killing the whole group at the end of every step would close it, and would also change what an arm may leave running from one step to the next, which is a run condition held equal to `spec-backed`. It is left as it is and named here for the owner.
- **The rehearsal covered the targets, not the whole setup.** From the published bundle, in a scratch home: the clone the setup makes, the doctor's check of the target for every griddle task, and precheck, oracle check and oracle grade of both tasks. The setup's own questions and its tool installs were not run.
