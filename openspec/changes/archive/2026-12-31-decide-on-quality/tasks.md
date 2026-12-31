# Tasks

## 1. The keys and the limit

- [x] 1.1 `lib/phase.mjs`: `plainArms` and `everyFaultSite` with their refusals (design D2, D9); `everyFaultSite` is held alike by a phase and its control. Tests in `test/phase-keys.test.mjs`. Verify: every scenario of "A phase names its plain side" and "A phase plants a fault at every site" that speaks of a phase file has a test.
- [x] 1.2 `lib/mutation-run.mjs`, `bin/mutation.mjs`, `lib/report-runs.mjs`: no limit for such a phase, by phase and by run directory; `--max` refused with it; the record's `max` is null; the note on mixed limits. Tests in `test/mutation-command.test.mjs`, `test/mutation.test.mjs`, `test/report-run-tables.test.mjs`. Verify: the scenarios of outcome-grading, and a phase without the key behaves as before.
- [x] 1.3 `lib/claude-p.mjs`, `bin/run.mjs`, `lib/compare.mjs`, `bin/compare.mjs`: a refused token, a server error of the API and a connection that cannot be made stop the phase without a row, in a `claude` step and in a `shell` step; exit 1 for the token, 75 for the others; the command names the runs that are not scored before it exits 0 (design D12). Tests in `test/driver.test.mjs`, `test/driver-e2e.test.mjs`, `test/compare.test.mjs`. Verify: the scenarios of run-driver and comparison-run, and a 400, a 403 and a timeout still get their row.
- [x] 1.4 `bin/run.mjs`: two harness failures in a row stop the driver while cells are open (design D14). Tests in `test/driver-e2e.test.mjs`. Verify: "Two harness failures in a row stop the driver" has a test for each scenario [run-driver].
- [x] 1.5 `bin/run.mjs`, `bin/compare.mjs`: a `setup.sh` that fails stops the phase without a row; the control is read also before it is started or continued; a check that lacks only the network exits 75. Tests in `test/driver-e2e.test.mjs` and `test/compare.test.mjs` [run-driver: A setup that fails stops the phase; comparison-run].

## 2. The report

- [x] 2.1 `lib/review-faults.mjs` and `test/review-faults.test.mjs`: the frozen list, its hash and its key (design D7).
- [x] 2.2 `lib/report-workflows.mjs` and `test/report-workflows.test.mjs`: the section, its five tests, its descriptions, its readings and its limits (design D3 to D6, D11).
- [x] 2.3 `lib/report-specs.mjs`, `bin/report.mjs`: the described mode, the samples, the wiring, the quality section of such a phase (design D6, D8). Verify: the reports of phases without the keys are byte-identical, and `test/report-specs.test.mjs` passes unchanged but for additions.

## 3. The comparison

- [x] 3.1 `phases/spec-backed-4.json`, `phases/spec-backed-4-control.json` and the phase half of `test/spec-backed-4.test.mjs`: 40 and 16 runs, ceilings $480 and $240, both valid and fitting.
- [x] 3.2 `docs/spec-backed-4-plan.md` rewritten, with the plan half of its test. No word on what a hidden behaviour checks. Verify: the plan's tables equal the phases and the manifests.
- [x] 3.3 `docs/operator-guide.md` with its test and its spec delta, `docs/code-quality.md`, `README.md`, `CHANGELOG.md`.

## 4. The free checks

- [x] 4.1 The every-site measurement of the saved answers, read by the rule in `.cache/authoring/spec-backed-4/progress.md`, and the room of all four tasks. The figures go into the plan.
- [x] 4.2 Checklists for `griddle-10`, `griddle-11` and `griddle-7-3` by blind authors, and a blind fairness audit of all four.
- [x] 4.3 The new report on the 13 stored rows of `spec-backed` as a rehearsal; the start of `griddle-8` on dates in 2027; `node bin/compare.mjs spec-backed-4 --dry-run`.

## 5. The whole change

- [x] 5.1 `npm test`, `openspec validate decide-on-quality`, an independent review of the diff with every finding answered, and a check that no tracked file names another repository of the owner's or says what a hidden behaviour checks.
