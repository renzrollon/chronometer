# Design

## Context

`docs/spec-backed-4-plan.md` holds the comparison. This file holds what the harness needs for it.

## Decisions

**D1. The two sides of the main question come from two phases.** The spec side is every run of the control: `openspec` and `interlock` from a copy without the living specs. The plain side is the runs of `plainArms` in the phase itself, which start without them too. So the inputs are equal, and no run is made for this question alone.

**D2. `plainArms` is a key of the phase.** A list of names, each an arm of the phase. It needs a `control` and `"mainMeasure": "plantedFaults"`, because both questions are decided on that measure, and `livingSpecsFor`, because without that key every arm keeps the specs. A name in `livingSpecsFor` is refused, because the plain side starts without the specs. A name in `onceFor` is refused, because a side with single runs would not have the size the plan gives. A control needs no such key.

**D3. The labels are dealt again inside a task.** `stratifiedPermutationTest` with one stratum per task for the main question, and one per arm and task for the living specs, as before. The two sides of a stratum are pooled over their arms, so the test asks about the sides and not about an arm. `samples` is 100,000 for every test of such a phase. An arrangement count at or below the exact limit is still counted exactly.

**D4. Every planned run is accounted for.** A run enters a test when it is scored, or was capped or stalled with the result it left (the rule the specs test already has), and holds the measure. Any other planned run is left out of that test and named with its reason, a run without a row included. With more than two of a side's planned runs left out, that test is not made. A run that left a behaviour unmet is not left out. A score of test strength counts only when at least half of the run's faults were judged (red tests of one changed file leave its faults unjudged) and when it was taken at every site in a phase that asks for that. In the living-specs test a run whose arm and task has no run on the other side is left out too, because its stratum says nothing.

**D5. The family always has four places.** Holm runs over the four secondary tests. One that is not made, or whose measure is not there yet, keeps its place with p = 1 and prints no p of its own. Otherwise the adjusted p-values of the other three would be smaller before the review is done than after it.

**D6. The living-specs test is made once.** `specsComparison` makes it, with the samples of D3, and the new section takes its difference and p from there, so the report cannot hold two p-values for one test. In a phase with `plainArms` the older section says that its test is one of the four and gives no verdict of its own, and its other measures are described without a p.

**D7. Faults found in review are read, not counted.** The review is made outside the harness. Its result is a folder, `results/<phase id>/review-faults/`:

- `faults.json`: `{ "schema": "chronometer.review-faults/1", "planted": { "bugs": <n>, "found": <n> }, "answers": { "<blind id>": <whole number> } }`. Other keys are allowed and ignored.
- `faults.sha256`: the hashes of that file and of the key, as `shasum -a 256 faults.json key.json` writes them. It is made, and committed, when the list is frozen: a key changed afterwards could turn the result round as well as a count could.
- `key.json`: `{ "<blind id>": { "phase": "<phase id>", "runId": "<run id>" } }`, or `{ "planted": true }` for a control answer with planted bugs, which is no run and is skipped.

A hash that does not match, a count that is no whole number, an answer without a key entry, a key entry without a count, an id that stands twice, a run named twice and a run without a row refuse the report. Without the folder the measure is `unobserved`. The section prints both hashes. With fewer than half of the planted bugs found the test is not made.

**D8. The quality section stops testing in such a phase.** The sign-flip over tasks cannot go below 0.125 with four tasks. The section describes every pair, those with `vibe` included, and names the section that tests.

**D9. `everyFaultSite` is `true` or absent, and alike in a phase and its control.** `bin/mutation.mjs` reads it from the phase it is given, or from the phase a run directory's `meta.json` names. `--max` with such a phase is a usage error, because scores with different limits cannot be compared. The record then holds `"max": null`. The report's note on mixed limits counts "every site" as a limit of its own.

**D10. No `focusArm`.** The section it makes is headed as the comparison the phase was made for and prints p-values for pairs of arms. The plan tests no pair.

**D13. The four arms stand beside the reading.** The test pools the arms of a side, so one arm that is far off can carry a lead. The section gives the mean of each arm, and when the arms of the leading side do not all stand above those of the other, the reading says so and claims nothing for the side as a whole.

**D11. The rank table ranks inside a task.** For each task and measure the arms are ranked by the mean of their runs, 1 the best, ties sharing the mean of their places. An arm's rank on a measure is the mean over the tasks, and its rank overall the mean over the measures that have one. It is a description of six arms, two of which ran each task once.

**D12. An API error that would end every run stops the phase.** A row is permanent, and after one failed cell the driver goes on to the next. So a refused token, an outage of the API or a missing network would turn every open cell into a `harness_failure` within minutes, in a shell step into a `stalled` run, and three such rows on a side end the main test (D4). The driver already stops without a row at a usage limit. The same stop now covers a refused token, a server error and a connection that cannot be made.

The test for each error is that no run can cause it by what it sends. One that a run can cause would stop the phase at every start, because its cell is made again. The vendor's error references decide it. A 401 is about the credential, a 5xx is not caused by the prompt, and nothing was sent over a connection that was never made. A 403 is about what was asked for, and the CLI's "Request blocked before it reached Anthropic's API" is its guess at a cause, so only a revoked token counts. A timeout (504, 524, a 500 that names one, the CLI's "Request timed out. If the API is slow …") can come from an answer that takes too long. A connection that was lost after the request was sent does not say why. These keep their row. In an outage that costs the run under way at most, because the next one cannot connect. An arm whose `setup.sh` fetches from the network fails before it reaches the API, so a `setup.sh` that fails stops the phase in the same way, with exit 75: no step had started and nothing was spent. It does not hold for a block of the runner's region or network, for a network that resets every connection, or for an API that accepts requests and never answers: there every cell still gets a row, so the first rows of a phase have to be watched.

The wordings were taken from the 2.1.354 binary, and two of them from its output against addresses that do not answer. A shell step is read as it is for a usage limit: the last assistant message of a session, written by the CLI itself. A session that ended so and that `interlock-run` got past still counts when the step then fails, as with a usage limit. The stop is recorded as an abandoned run, so it can be seen. A refused token exits 1 and not 75, because the guide's loop repeats on 75 and waiting cures nothing there. An outage that never ends keeps that loop going, one abandoned run each time. The command of the comparison exits 0 when every run has a row, so it names the runs that are not scored before it does.

**D14. Two harness failures in a row stop the driver.** It is the net under D12: what blocks a runner without a known wording would still give every open cell a row. Two lost runs on a side leave the main test possible (D4), three do not. It exits 1, so the guide's loop ends and a person looks. In the control two neighbouring cells are often the same arm, and there the gate allows one lost run an arm. So `bin/compare.mjs` reads the gate also before it starts the control, on the rows there are, and stops with exit 3 when an arm can no longer pass. Before this it would have paid for the rest of a control that could not count.

## Interfaces

```
lib/phase.mjs          validatePhase: plainArms, everyFaultSite; CONTROL_EQUALS gains everyFaultSite
lib/mutation-run.mjs   measureRun({ ..., max })          max null: a fault at every site; the record's max is null
lib/review-faults.mjs  readReviewFaults(dir, runs)       runs: { [phase id]: [run ids with a row] }; null without the folder, else
                                                         { sha256: { list, key }, planted: { bugs, found }, counts: { [phase id]: { [run id]: n } } }; throws
lib/report-specs.mjs   specsComparison({ ..., samples, described })     described: true in a phase with plainArms
lib/report-workflows.mjs
  usableRecords(records, { everyFaultSite })             the records of planted faults that count, for both sections (D4)
  workflowsComparison({ runs, controlRuns, plainArms, specArms, keptArms, arms, tasks, repetitions, onceFor,
                        phaseId, controlId, specs, review: { sha256, planted } | null, seed, samples })
  appendWorkflows(lines, label, comparison, table, equalLabel)
```

A run is given to `workflowsComparison` as `{ id, task, arm, rep, status, complete, values: { testStrength, reviewFaults, erosion, clonedShare }, cost, wallMs, addedCodeLines, outOfScopeLines, faults }`, each value `{ value, reason }`.

## Risks

- **The measure was chosen after results were seen.** The plan says so and fixes the tests and their readings before the first run.
- **A fault at every site takes longer.** The answers measured so are listed in the plan. The runner may be slower.
- **The report changes when the review is done.** It is written once after the runs and once after the frozen list is there. The primary test does not move between the two, and D5 keeps the family's size.
