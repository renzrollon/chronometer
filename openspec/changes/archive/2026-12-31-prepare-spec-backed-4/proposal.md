# Proposal

## Why

The third spec-backed comparison could not start. Both of its tasks were tried free first, and all eighteen trial answers met every behaviour, with the living specs and without them. On the share of behaviours met, Opus leaves these tasks no room, so a paid run could only have shown a tie.

One measure of the first comparison did move while correctness stood still: the share of small planted faults that a run's own tests notice. Across its 13 runs it went from 0.72 to 1.00, while most runs met every behaviour. That measure needs no harder task. It needs a comparison whose one test is made on it.

## What Changes

- **A phase names its main measure.** `mainMeasure` is `behaviours` (as before, and the default) or `plantedFaults`. The report's one test of the living specs kept against withheld is made on it; the other of the two moves among the secondary measures. A report of a phase without the key does not change by a byte.
- **A task is tried on the measure that decides.** The trial rule of the catalog asked only whether every answer was complete. For a comparison that decides on planted faults it now asks whether the trial answers' scores leave room, by a rule fixed before they are measured, which reads no label of an answer.
- **`griddle-10` and `griddle-11` are adopted**, unchanged, for the fourth comparison. The third left them out on behaviours.
- **The fourth comparison**: `spec-backed-4-control` and `spec-backed-4`, with a plan fixed before the first run. The same six arms, the same two-against-two runs of `openspec` and `interlock` with and without the specs. Planted faults noticed decides; correctness and price are reported beside it.
- **One command for the runner.** `node bin/compare.mjs spec-backed-4` checks the runner and prepares it, runs the control, measures it, stops if a spec workflow cannot work without the specs, then runs and measures the comparison and writes the reports. It can be started again after any stop.
- **The third comparison's two phases are removed.** Its plan stays as the record of the trials. The guide and the README are written around the fourth.

## What is dropped

- **The paid review, its check and its checklists** are no part of the fourth comparison. The code stays; `reviewedProblems` stays `leads`.
- **`spec-backed-control` as a first paid step.** The control of the fourth comparison runs first and is read for the same thing before the comparison is paid for.

That takes the estimate from about $430 to about $230.

## Capabilities

### New Capabilities
- `comparison-run`: the one command that runs a comparison with its control.

### Modified Capabilities
- `eval-report`: a phase names its main measure, and the test of the specs is made on it.
- `task-catalog`: a task is tried on the measure that decides; the two tasks are adopted for the fourth comparison.
- `operator-guide`: the guide is written around the fourth comparison and its one command.

## Impact

- `lib/phase.mjs`, `lib/report-specs.mjs`, `bin/report.mjs`: the key and the section.
- `bin/compare.mjs`, `lib/compare.mjs`: new.
- `phases/spec-backed-4-control.json`, `phases/spec-backed-4.json`, `docs/spec-backed-4-plan.md`: new. `phases/spec-backed-3-control.json`, `phases/spec-backed-3.json`: removed.
- `tasks/griddle-10/`, `tasks/griddle-11/`: adopted; their source ships in the griddle bundle of the private targets repository.
- `docs/operator-guide.md`, `README.md`, `docs/spec-backed-3-plan.md`, `CHANGELOG.md`.
- No stored run is graded again, and no report of an earlier phase changes.

## What this cannot show

- Whether the specs lead to fewer mistakes. It can show whether they lead to tests that notice more.
- A difference smaller than what two runs of one arm differ by. In the first comparison that was 0.10.
