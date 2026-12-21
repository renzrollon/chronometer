# Proposal

## Why

Hidden tests do not separate the arms, and the owner wants code quality to be a result of its own. Today the harness cannot give one:

- Complexity is one number for the whole tree, so almost every run reads as no change. Griddle has no static measure at all.
- The judge never sees the task. In `three-way` it said `merge` for three of the four failing runs it saw.
- The judge's reasons are thrown away, so a score cannot be checked or explained.

The owner asked which measures are worth having for code that models write, and asked that the choice rest on published work. The research is summarised in `design.md` and changes the plan of the explore brief in four places: size is measured directly and nothing in a headline is divided by it; erosion is kept and complexity per line is dropped; the judge sees the task but with guards against a known failure; and a judged design score is treated as unvalidated until the owner has labelled runs.

The change touches no arm, brief, cap or prompt of a run. It should land before `open-tasks` is judged.

## What Changes

**Measured per change, on kettle and griddle**

- Two new criteria, taken over the production JavaScript and TypeScript a run added or changed:
  - `change-complexity`: added code lines; the functions the run touched; their cyclomatic and cognitive complexity (largest value, and the count above 10 and above 15); and erosion, the share of the complexity the run added that went into functions above 10. A function that was already complex counts only for what the run added to it.
  - `change-duplication`: the added lines that sit inside a clone, as a count and as a share of added lines.
- The three whole-tree criteria (`duplication`, `unused-exports`, `complexity`) stay as they are, so stored rows still read. Duplication now also reads TypeScript and `.jsx`.
- Griddle lists `eslint` and `jscpd`. `knip` stays off for it.
- Three packages are pinned beside eslint: `eslint-plugin-sonarjs` 4.2.3, `@typescript-eslint/parser` 8.76.0 and `typescript` 6.0.3. The doctor checks them in one row and the setup installs them. The harness itself keeps zero dependencies: only the `eslint` program loads them, through its config. `CLAUDE.md` gains this as a second exception (D1).
- A criterion that is a measurement prints `measured`, never `pass`, and is in no pass rate.

**A judge that sees the task and gives reasons**

- Every judge call gets the task's brief and contract and the original version of each source file the judged runs touched, as files, scrubbed like the diffs. The target's instruction file is never among them, and its hunks leave the judged diff, because it holds each arm's own text.
- A sixth dimension, `design`, with a brief of concrete checks written for this harness.
- For each run and dimension the judge returns one short reason with a file and a line of the diff file it read. The harness turns that line into a place in the code, and marks a reason that points nowhere.
- The judge lists requirements it believes unmet, each with a quote from the task. The harness checks the quote. The list is information only: hidden tests stay the measure of correctness.
- Judge files move to schema 2. A stored schema 1 file is kept beside the new one and still reads.
- **BREAKING** for stored judge files only: scores of the new judge are not comparable with those of the old one, so the report never mixes the two schemas in one table.

**The report and the summary**

- A quality section: the measures per task and arm, and three measures compared for each arm against `vibe` as a Holm family of their own: added code lines, erosion, and the cloned share of added lines. Other pairs show a difference and an interval. For a phase that ran before the measures were chosen, `three-way` among them, the comparisons carry the label `chosen afterwards`.
- Quality measures for rows graded before this change are read from the run's `grades.json` after a regrade, and the report says how many came from there.
- Three figures on how far the judge can be trusted, none needing a person: how often its two orders agree, how often a reason points at a real place, and how often it claims an unmet requirement on a run that passed every hidden test. A fourth shows whether its scores follow the size of the change.
- Calibration prints how many labelled runs or pairs each figure rests on and the exact lower bound of the agreement beside each agreement figure. A judged column stays out of the headline until that bound is at least 0.6, which takes 8 agreeing labelled runs, or pairs for a winner column (D6).
- The summary prints a quality line, the judge's reasons and its unmet list for each run.

**Left out**

- A second task on each run's code, to measure how easy the code is to extend. Published work finds this the best measure of maintainability, and it costs model runs. It is the recommended next change.
- A judge from a second model family.
- Issue counts from a linter, the maintainability index and Halstead measures.
- Judging the stored `three-way` runs again (D5). It is paid, and the new judge has no labels yet. The free regrade gives `three-way` its measured numbers.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `outcome-grading`: two per-change measurement criteria, pinned lint packages, TypeScript in the duplication measure, and measurements that read `measured`.
- `eval-targets`: griddle lists two static tools.
- `runner-lifecycle`: a doctor row for the lint packages beside eslint.
- `guided-setup`: the setup installs the lint packages at their pins.
- `judged-grading`: the judge sees the task and the original files, scores `design`, returns checked reasons and an unmet list, and writes schema 2.
- `eval-report`: a quality section with its own comparison family, quality measures from a regrade, judge reliability figures, and no pass rate for a measurement.
- `operator-guide`: the reading section explains the new criteria, the word `measured`, the quality section and what the judge now sees.
- `results-summary`: a quality line, judge reasons and the unmet list, and both judge schemas.

## Impact

- Code: `graders/static.mjs`, `graders/eslint.config.mjs`, `graders/static-tools.json`, new `graders/change-quality.mjs`, `lib/change-quality.mjs` and `lib/judge-file.mjs`, `lib/grade-run.mjs`, `bin/run.mjs` (the row's new `quality` field), `bin/grade.mjs`, `judge/rubric.mjs`, a new `judge/dimensions/design.md`, `lib/judge-prep.mjs`, `bin/judge.mjs`, `bin/report.mjs`, `bin/summary.mjs`, `bin/doctor.mjs`, `lib/setup-plan.mjs`, `lib/tool-packages.mjs`, `targets/griddle/target.json`.
- Docs: a new `docs/code-quality.md`; `docs/operator-guide.md` (pins, criteria, report sections, what the judge sees, the failure table, the uninstall line); the pins in `README.md` and `docs/workflow-test-plan.md`; `judge/calibration/README.md`; `CLAUDE.md` (the exception of D1); `CHANGELOG.md`.
- Runner: three more npm packages under `~/.npm-global`. A runner set up before this change fails one doctor row until the setup is run again.
- Ledger: new rows gain a `quality` field. No stored row is rewritten.
- Cost: measuring costs nothing. Judge calls read more files, so a judged phase costs more than the 34 USD of `three-way`; the amount is not known until a dry run and a first call.
- Builds on the operator guide as rewritten in commit `469c698`.
