# Tasks

## 1. The measure

- [x] 1.1 `lib/phase.mjs`: `MAIN_MEASURES` and the two refusals of `mainMeasure` (a value that is neither; the key without a `control`). Tests in `test/phase-keys.test.mjs`. Verify: "Planted faults decide", "A value that is neither" and "A main measure without a control" hold [eval-report: A phase names its main measure].
- [x] 1.2 `lib/report-specs.mjs` and `bin/report.mjs`: the test of the specs is made on the phase's main measure; a run without a value of it is named beside the table and enters nothing; behaviours met takes the place of planted faults among the secondary measures. Tests in `test/report-specs.test.mjs`. Verify: "The test is made on planted faults", "A run whose planted faults were not measured", "A run whose own suite is red" and "Behaviours stand beside planted faults" hold, and "Behaviours by default" shows a report without the key unchanged by a byte [eval-report: The living specs kept against withheld; Which runs enter the test of the specs; Three secondary measures in one family].

## 2. The one command

- [x] 2.1 `lib/compare.mjs`, `bin/compare.mjs`, `test/compare.test.mjs`: the steps in order, the one question, the runner that is not ready, the gate and the stop of a failed step. Verify: every scenario of the capability has a test of its name, `node bin/compare.mjs --help` prints the arguments, and `node bin/compare.mjs spec-backed-4 --dry-run` starts nothing [comparison-run: all five requirements].

## 3. The tasks

- [x] 3.1 Measure the eighteen saved trial answers by the rule of design D5, written down first, and record each task's figures in `.cache/authoring/spec-backed-4/progress.md`. Verify: the rule's text is older than the first record, and each task is kept or replaced as the rule says [task-catalog: A spec-backed task is tried with and without the living specs].
- [x] 3.2 Adopt the tasks the rule kept, unchanged, in a temporary clone (design D7, D8): commits and tags, `tasks/<id>/`, then `validate`, `precheck`, `oracle` and `grade oracle` for each. Verify: all four exit 0 for each task, and the hashes of `task.json` are those of the drafts' last proof [task-catalog: The tasks of the third spec-backed comparison; Three candidates, one revision each].
- [x] 3.3 Publish the griddle bundle to the targets repository and rehearse the setup from it in a scratch home. Verify: the bundle holds every ref of the published one and the new tags, and the rehearsed setup builds and grades both tasks.

## 4. The comparison

- [x] 4.1 `phases/spec-backed-4-control.json` and `phases/spec-backed-4.json`; remove the two phases of the third comparison. `docs/spec-backed-4-plan.md`, fixed before the first run: the one test on planted faults, the rule for the tasks with the trial figures, the gate, the readings in the order they are tried, the limits, who knew what. `docs/spec-backed-3-plan.md` says that its phase files are removed. `test/spec-backed-4.test.mjs` takes the place of `test/spec-backed-3.test.mjs`. Verify: both phases are valid, the control fits, the driver counts 8 and 16 runs, and the plan's tables equal the phases and the manifests.
- [x] 4.2 `docs/operator-guide.md`, its test and its spec, and `README.md`: written around the fourth comparison, with the one command first and the single commands after it; nothing of the paid review in the next run. `CHANGELOG.md`. Verify: `test/operator-guide.test.mjs` passes, and no tracked file outside `openspec/changes/archive/`, the two older plans and the changelog names a phase of the third comparison as one that can run.

## 5. The whole change

- [x] 5.1 `npm test` and `openspec validate prepare-spec-backed-4`. No tracked or new file names another repository of the owner's, and none says what a behaviour of `griddle-10` or `griddle-11` is. An independent review of the diff, with every finding answered. Verify: all pass, and both checks are reported.
