# Proposal

## Why

The fourth spec-backed comparison was prepared to decide one narrow question on one measure: whether the living specs change how much of their own code the tests of `openspec` and `interlock` check. Before it was run its owner ruled that a comparison has to rank answers that are all correct by their quality. Opus 5.6 meets nearly every hidden behaviour in every arm, so correctness is a gate and not a result.

Two things in the harness stand in the way. The report tests the static quality measures with a sign-flip over tasks, which cannot go below p = 0.125 with four tasks, so quality was printed and could never be shown. And a score of test strength rests on at most 40 fault sites drawn by a hash, although an answer holds up to four times as many. That draw is noise of its own.

No row of either phase exists, so the phase ids stay.

## What Changes

- **A phase names its plain side.** `plainArms` lists the arms that work from a plain prompt. The report then holds a section that sets the control's arms, which start without the living specs, against them: nobody is given the specs, so the difference is the workflow.
- **One primary test and four secondary ones.** The primary test is on test strength. The secondary ones, corrected together, are the same question on faults found in review, erosion and cloned share, and the living specs kept against withheld on test strength. Every test deals the labels again inside a task, 100,000 times, so four tasks can show a difference.
- **A phase may plant a fault at every site.** `everyFaultSite` lifts the limit of 40.
- **Faults found in review are read from a frozen list**, by blind id, whose hash is checked before the key is applied. The report never counts them itself.
- **The static measures of such a phase are described in the quality section and tested in the new one.** All arms are ranked, and nothing beyond the five tests has a p-value that decides.
- **The fourth comparison grows** to four tasks (`griddle-10`, `griddle-11`, `griddle-7-3`, `griddle-8`) with `vibe` and `plan-mode` twice: 16 runs of the control and 40 of the comparison, about $490. It names no `focusArm`, because no pair of arms is tested.
- **The plan is rewritten**, and the guide and README with it.

## Capabilities

### Modified Capabilities
- `eval-report`: the plain side, the section of the two questions, the frozen list of faults, the family of four.
- `outcome-grading`: a phase may plant a fault at every site.
- `task-catalog`: the four tasks of the comparison and how their room was read.
- `operator-guide`: the guide around the new shape of the comparison.
- `run-driver`: an API error that would end every run stops the phase without a row, as a usage limit does.
- `comparison-run`: the command names the runs that are not scored before it exits 0.

## Impact

- `lib/phase.mjs`, `lib/mutation-run.mjs`, `lib/report-runs.mjs`, `bin/mutation.mjs`: the two keys and the limit.
- `lib/report-workflows.mjs`, `lib/review-faults.mjs`: new. `lib/report-specs.mjs`, `bin/report.mjs`: the section and its wiring.
- `phases/spec-backed-4.json`, `phases/spec-backed-4-control.json`, `docs/spec-backed-4-plan.md`, `docs/operator-guide.md`, `docs/code-quality.md`, `README.md`, `CHANGELOG.md`.
- The report of a phase without the new keys does not change by a byte. No stored run is graded or measured again.

## What this cannot show

- A difference of five points in test strength is shown about six times in ten, and one of three points about three times in ten.
- Test strength measures the tests an answer brings, not its production code. The three secondary measures of the main question cover that code, and each may be flat on a task.
- Anything about other tasks, targets or models.
