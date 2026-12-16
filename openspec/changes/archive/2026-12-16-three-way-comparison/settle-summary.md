# Settle summary — three-way-comparison

- Branch: `three-way-comparison`
- Pull request: #2
- Head: `066c08d763675ef4d0bb590cdfc67328b0000b39`
- Commits: `feat(comparison): compare openspec, interlock and plan-mode with vibe`, `fix(review): answer the PR #2 review round 1`
- PR title: feat(comparison): compare openspec, interlock and plan-mode with vibe

## Description

## Summary
Change: `three-way-comparison` (openspec/changes/three-way-comparison/proposal.md)

- **Why:** the harness could not yet run or report the comparison it was built for (OpenSpec, Interlock and plan mode, with `vibe` as control). The pilot showed kettle tasks are too easy to separate arms, and a check on 2026-12-15 found two blockers: `integrity` would fail five of six griddle tasks on their own correct answer, and the Interlock arm told Interlock the wrong test command on griddle.
- Adds six griddle tasks with name-only contracts and a `tasks precheck` command, and makes the Interlock arm target-aware, task-list-complete and gated by two readiness probes.
- Fixes the graders that would fail a correct griddle answer (`integrity`, `scope` classes, `arm-committed` / `changelog` as `n/a`) and makes the judge target-aware.
- Ships `three-way-smoke` (8 runs) and `three-way` (108 runs, caps unset) and a report that compares every pair of arms, Holm-adjusted, with a per-stage table. No probe, phase or judge was run.

## Merge confidence

**HUMAN** · score 56 (amber range 40–79; 7 of 17 gating signals clean)
_`MERGE` means every local signal is green. It does not say the platform’s branch rules would let this pull request merge: required checks, required approvals, code owners, a draft state, unresolved review threads and a merge queue are not read here._

Assessed commit `066c08d763675ef4d0bb590cdfc67328b0000b39` against `origin/main` (merge base `7911a086ba7cc54c26733a9af42d33a5ca1c2d23`).

**Needs a fix**

- `spec.coverage` (amber): `2 added source file(s) no spec names: lib/hidden-imports.mjs, targets/griddle/rules.mjs`

**Needs a person**

- `diff.shape` (amber): `2282 source line(s) exceed MERGE_BANDS.maxChangedLinesForMerge = 400; 34 source file(s) exceed MERGE_BANDS.maxChangedFilesForMerge = 20`

**Needs more evidence**

- `review.ran` (amber): `dimension(s) with unread inputs: technical-lead`
- `conformance.delta` (amber): `3 of 190 scenario(s) unconfirmed`
- `run.integrity` (unobserved): `no run record: this assessment was not made by a ship run, which writes one at close`

**Flags:** `verify.suite` no-typecheck, `verify.suite` no-lint, `verify.suite` no-build, `verify.e2e` no-e2e, `verify.coverage` no-coverage, `ci.pipeline` no-pipeline, `conformance.living` requirements-omitted

**Labels:** `interlock/human-review`, `interlock/score-56`

<details>
<summary>All 18 signals</summary>

| Signal | Band | Flags | Reason and evidence |
| --- | --- | --- | --- |
| `review.blockers` | green |  | `no surviving blocker among 11 surviving finding(s); its proof of coverage does not hold`<br>`11 surviving finding(s): no blocker, no unrecognised severity` |
| `review.warnings` | green |  | `0 surviving warning(s), at or under MERGE_BANDS.maxWarningsForMerge = 2; its proof of coverage does not hold`<br>`no surviving warning` |
| `review.ran` | amber |  | `dimension(s) with unread inputs: technical-lead`<br>`selected: technical-lead`<br>`ran: technical-lead`<br>`depth: lean`<br>`unread: technical-lead: Full read of report, judge, probe, doctor, tasks, catalog, conventions, rubric, judge-prep and kettle rules changes, and the OpenSpec delta specs against tests (Review depth was limited. Only the diffs of the files …` |
| `review.adversarial` | green |  | `every surviving blocker and warning has at least MERGE_BANDS.minVerdictsPerFinding = 2, no refutation was refused, and the quality band removed no blocker`<br>`refused refutations: 0` |
| `risk.class` | green |  | `class medium is within MERGE_ALLOWED_CLASSES (low, medium)`<br>`class medium`<br>`unmatched-source-change: 34 non-docs path(s) with no matching risk rule: arms/interlock/arm.json; arms/interlock/setup.sh; arms/plan-mode/arm.json (+31 more)` |
| `verify.suite` | green | no-typecheck, no-lint, no-build | `typecheck skipped: the profile names no type-check command (no-detectable-command); unit: unit suite is green; lint skipped: the profile names no lint command (no-detectable-command); build skipped: the profile names no build command (no-d…`<br>`typecheck skipped: the profile names no type-check command (no-detectable-command)`<br>`unit: unit suite is green`<br>`lint skipped: the profile names no lint command (no-detectable-command)`<br>`build skipped: the profile names no build command (no-detectable-command)` |
| `verify.e2e` | green | no-e2e | `no end-to-end suite is enabled or requested here (e2e-not-requested)`<br>`e2e skipped: e2e-not-requested` |
| `verify.coverage` | green | no-coverage | `coverage is not configured in this repository (the final verification verdict skipped it as coverage-not-configured)` |
| `ci.pipeline` | green | no-pipeline | `the pipeline input records no checks for the head commit`<br>`pipeline sha 066c08d763675ef4d0bb590cdfc67328b0000b39: no checks` |
| `conformance.delta` | amber |  | `3 of 190 scenario(s) unconfirmed`<br>`190 of 190 scenario(s) checked (the command counted 190); 3 unconfirmed` |
| `conformance.living` | green | requirements-omitted | `12 of 12 living requirement(s) checked, none unconfirmed`<br>`12 of 12 living requirement(s) checked (the command counted 12); 0 unconfirmed`<br>`12 requirement(s) asked and 64 left out by the size bound`<br>`left out: runner-lifecycle: Harness leftovers are listed before anything is removed`<br>`left out: runner-lifecycle: Cleanup scope`<br>`left out: runner-lifecycle: Cleanup never reaches outside its patterns`<br>`left out: runner-lifecycle: Cleanup deletes only what the current user owns`<br>`left out: runner-lifecycle: State cleanup only in a chronometer checkout`<br>`left out: runner-lifecycle: Cleanup refuses while the harness is running`<br>`left out: runner-lifecycle: Dependency cache row`<br>`left out: runner-lifecycle: Dependency keys are read without writing`<br>`left out: runner-lifecycle: Arms in scope agree on a tool's version`<br>`left out: eval-report: Only ok runs are scored`<br>`left out: eval-report: Per-arm table`<br>`left out: eval-report: Static deltas by tool version`<br>`left out: eval-report: Reproducible resampling`<br>`left out: eval-report: Quality-versus-cost plot`<br>`left out: eval-report: Partial and smoke phases stay out of trends`<br>`left out: eval-report: The report says what workflow-complete covers`<br>`left out: eval-targets: Target declaration`<br>`left out: eval-targets: Target install and path lists`<br>`left out: eval-targets: Targets resolve in one place`<br>`left out: eval-targets: Declarations come from the harness and the root in use`<br>`left out: eval-targets: Snapshot by starting commit`<br>`left out: eval-targets: Dependency cache built by one command`<br>`left out: eval-targets: Installs are offline unless asked`<br>`41 more evidence line(s) left out of this row; --json carries them all` |
| `spec.coverage` | amber |  | `2 added source file(s) no spec names: lib/hidden-imports.mjs, targets/griddle/rules.mjs`<br>`added, named by no spec: lib/hidden-imports.mjs`<br>`added, named by no spec: targets/griddle/rules.mjs`<br>`11 of 59 tracked coverable source file(s) are named by a spec` |
| `diff.shape` | amber |  | `2282 source line(s) exceed MERGE_BANDS.maxChangedLinesForMerge = 400; 34 source file(s) exceed MERGE_BANDS.maxChangedFilesForMerge = 20`<br>`source: 2282 changed line(s) in 34 file(s), counted toward the caps`<br>`test: 3232 changed line(s) in 19 file(s), not counted toward the caps`<br>`prose: 2231 changed line(s) in 45 file(s), not counted toward the caps`<br>`total: 7745 changed line(s) (added plus deleted), 98 changed file(s)` |
| `decisions.open` | green |  | `32 ledger row(s), none needing a person and none invalid`<br>`agent_resolved D1`<br>`agent_resolved D2`<br>`agent_resolved D3`<br>`agent_resolved D4`<br>`agent_resolved D5`<br>`agent_resolved D6`<br>`agent_resolved D7`<br>`agent_resolved D8`<br>`agent_resolved D9`<br>`agent_resolved D10`<br>`agent_resolved D11`<br>`agent_resolved D12`<br>`agent_resolved D13`<br>`agent_resolved D14`<br>`agent_resolved D15`<br>`agent_resolved D16`<br>`agent_resolved D17`<br>`agent_resolved D18`<br>`agent_resolved D19`<br>`agent_resolved D20`<br>`agent_resolved D21`<br>`agent_resolved D22`<br>`agent_resolved D23`<br>`agent_resolved D24`<br>`agent_resolved D25`<br>`7 more evidence line(s) left out of this row; --json carries them all` |
| `run.integrity` | unobserved |  | `no run record: this assessment was not made by a ship run, which writes one at close` |
| `drift.stale` | green |  | `no living spec cites a file this change removed, and no other unarchived change shares its capabilities`<br>`0 broken citation(s) repo-wide, none of a file this change touched`<br>`1 unarchived change(s), none on this change's capabilities` |
| `policy.humanPaths` | green |  | `no changed path falls under the 0 always-human-review path(s) listed at origin/main`<br>`always-human-review paths read from origin/main: (none)`<br>`98 changed path(s), none under a listed path` |
| `plan.fidelity` | info |  | `no run record`<br>`no run record: plan fidelity is reported from a ship run, and this assessment has none` |

</details>

## Changes
- **task-catalog**: six griddle tasks, a precheck, name-only contracts, griddle's required test paths; `src/server.mjs` in T5's and T8's allowed lists
  - `tasks/griddle-1..6/`, `bin/tasks.mjs`, `lib/hidden-imports.mjs`, `lib/catalog.mjs`, `targets/griddle/rules.mjs`, `targets/kettle/rules.mjs`, `tasks/T5/allowed.txt`, `tasks/T8/allowed.txt`
- **arm-recipes**: stage names, a `commits` declaration, the Interlock arm's test profile from the target, its task list and its readiness probes
  - `arms/{interlock,openspec,plan-mode,vibe}/arm.json`, `arms/interlock/setup.sh`, `lib/scaffold.mjs`, `bin/run.mjs`
- **phase-zero-probes**: `plugin-slash` and `interlock-chain` record a pass; the Interlock chain runs the arm's own steps under a phase's caps; `all` runs no readiness probe (**BREAKING** for the operator); every failing probe is named
  - `bin/probe.mjs`, `lib/arm-chain.mjs`, `lib/claude-p.mjs`, `lib/probe-ids.mjs`, `bin/doctor.mjs`
- **outcome-grading**: two `integrity` exceptions; three `scope` classes; `arm-committed` and `changelog` as `n/a` where they do not apply; whether an arm was asked to commit is pinned per run (`askedToCommit` in `meta.json`), so a later recipe edit does not regrade an old run
  - `graders/integrity.mjs`, `graders/scope.mjs`, `graders/conventions.mjs`, `lib/grade-run.mjs`, `bin/run.mjs`
- **judged-grading**: conventions of each run's own target; refuses before it spends; living-spec edits stripped
  - `bin/judge.mjs`, `judge/rubric.mjs`, `lib/judge-prep.mjs`
- **eval-report**: every pair of arms with one Holm family; per-stage table; out-of-scope lines by class; a third confound; two shipped phases
  - `bin/report.mjs`, `phases/three-way-smoke.json`, `phases/three-way.json`
- **eval-targets**: a target's session note, and griddle's; griddle ships tasks and phases
  - `targets/griddle/target.json`, `targets/griddle/CLAUDE.append.md`, `lib/targets.mjs`
- **operator-guide**: the three-way path from an existing runner; griddle from a bundle; each target's Node floor
  - `docs/operator-guide.md`, `README.md`, `CHANGELOG.md`

## Must Not Change
- Kettle briefs and contracts (T5, T8, T9) stay as they are, so T5 and T8 stay comparable with the pilot — checked by `test/kettle-catalog.test.mjs` and `test/kettle-unchanged.test.mjs`.
- Kettle has no session note, so kettle runs are scaffolded as before — `eval-targets` "A target's session note" scenario and its test.
- The table against `vibe` for a two-arm phase prints the same numbers as before (D10) — `test/stats-judge-probe.test.mjs`.
- The phase-0 gate still holds five probes (`PROBE_IDS` unchanged, D14) — `phase-zero-probes` "Five probes" and `test/stats-judge-probe.test.mjs`.
- The recipes of `mattpocock`, `pstack`, `superpowers` and `spec-kit` are not touched — read of the diff (no file under those arms changed).

## High Risk Changes
- **Whether `interlock-run` checks the boxes in `tasks.md` is unobserved.** If not, `workflow-complete` fails every Interlock run. Mitigation: `interlock-chain` is a readiness probe and shows it before any scored run.
- **No griddle task has yet passed the oracle commands in this harness.** Mitigation: one reserve commit; a failing candidate is cut again, no grader is relaxed.
- **Smoke caps may be too small for `interlock-chain`.** Mitigation: a capped stage records `pass: false`, so the smoke phase cannot start; the guide says how to raise the cap.
- **`vibe` / `plan-mode` may ignore the session note and stop at a spec.** Mitigation: the smoke phase runs both on `griddle-1`, and the guide has the operator check before the 108 runs.
- **Recipe hashes change for four arms.** `interlock` and `openspec` have no rows; `vibe` and `plan-mode` have rows only in the finished pilot.

## Prerequisites to Production
Before merging: none
Before deploying: on the runner, Node 26 for griddle, griddle on the runner as a git bundle with its two dependency installs, `node bin/grade.mjs oracle all` rerun; `plugin-slash` and `interlock-chain` run by name with `--phase three-way-smoke`; `three-way` caps set from the smoke runs (the driver refuses it until then)

## How to Roll Back
Undo: revert the merge commit
Not undone by a revert: nothing — no row is rewritten and no stored run is regraded; the new phase ids have no rows until the operator runs them (any rows written after merge stay in the results directory)
Order: no order

## Testing
- Ran: unit `node --test "test/*.test.mjs"` exit 0
- Not run: typecheck, lint, build, coverage, e2e
- Proof: the latest `Validation — 066c08d763675ef4d0bb590cdfc67328b0000b39` comment on this pull request
