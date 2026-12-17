# Settle summary — open-brief-tasks

- Branch: `open-brief-tasks`
- Pull request: #3 (https://github.com/renzrollon/chronometer/pull/3)
- PR title: feat(tasks): add open tasks graded by behaviour instead of test count
- Assessed head: `2ba568fb290e08658f38c3664273c3a81915f2db`

## Commit message

```
feat(tasks): add open tasks graded by behaviour instead of test count

A task can now declare itself open: a short brief in the owner's words,
a note of names only, and hidden tests that reach the code only through
entry points that exist before the arm starts. Its correctness figure
is the share of declared behaviours met, so six tests of one thing no
longer outweigh one test of another. Tasks without behaviours grade and
report exactly as before.

Summary of changes:
- Validate open tasks in lib/catalog.mjs (brief, name-only note,
  behaviours, entry, alternate); the name-only rule moves there from
  griddle's rules and serves both targets
- Tally behaviours met (lib/behaviours.mjs) and record them as
  hidden.behaviours in the run row and grades; bin/grade.mjs prints them
- Count a row with behaviours by behaviour in bin/report.mjs and add a
  Behaviours section, left out when no row has one
- Make the precheck refuse an untested, undeclared or already-met
  behaviour, a static import of an entry file, and tests that fail on
  the alternate answer
- Add the operator guide's open-tasks section, the README rows for
  T11, T12, T13 and griddle-7, and a changelog entry; the task folders
  and the two phases arrive with the owner's adoption command

Change: open-brief-tasks
Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>

```

## Description

## Summary
Change: `open-brief-tasks` (openspec/changes/open-brief-tasks/proposal.md)

- **Why:** in the three-way phase the briefs (T5, T8, griddle-6) were already specs, with paths, signatures and exact wording. That left a spec step nothing to add, and every arm wrote the same design. People don't ask for software that way.
- A task can now declare itself `open`: a short brief in the owner's words, an interface note of names only, and hidden tests that reach the code only through entry points that exist before the arm starts.
- An open task is graded by **behaviours met** rather than tests passed, so six tests of one thing no longer outweigh one test of another. Tasks without behaviours grade and report exactly as before.
- The precheck and oracle check now also test the tests: they refuse a behaviour that is already met at the start, and tests that fail on a second, differently built answer.

## Merge confidence

**HUMAN** · score 54 (amber range 40–79; 6 of 17 gating signals clean)
_`MERGE` means every local signal is green. It does not say the platform’s branch rules would let this pull request merge: required checks, required approvals, code owners, a draft state, unresolved review threads and a merge queue are not read here._

Assessed commit `2ba568fb290e08658f38c3664273c3a81915f2db` against `origin/main` (merge base `28dfc94efe1e8df0a722576e38928fa6c6477595`).

**Needs a fix**

- `spec.coverage` (amber): `1 added source file(s) no spec names: lib/behaviours.mjs`

**Needs a person**

- `diff.shape` (amber): `864 source line(s) exceed MERGE_BANDS.maxChangedLinesForMerge = 400`
- `decisions.open` (amber): `the decision ledger holds 3 invalid row(s)`

**Needs more evidence**

- `review.ran` (amber): `dimension(s) with unread inputs: language, technical-lead, regression, domain, blast-radius`
- `conformance.delta` (amber): `21 of 84 scenario(s) unconfirmed`
- `run.integrity` (unobserved): `no run record: this assessment was not made by a ship run, which writes one at close`

**Flags:** `review.ran` domain-partial, `verify.suite` no-typecheck, `verify.suite` no-lint, `verify.suite` no-build, `verify.e2e` no-e2e, `verify.coverage` no-coverage, `ci.pipeline` no-pipeline, `conformance.living` requirements-omitted

**Labels:** `interlock/human-review`, `interlock/score-54`

<details>
<summary>All 18 signals</summary>

| Signal | Band | Flags | Reason and evidence |
| --- | --- | --- | --- |
| `review.blockers` | green |  | `no surviving blocker among 5 surviving finding(s); its proof of coverage does not hold`<br>`5 surviving finding(s): no blocker, no unrecognised severity` |
| `review.warnings` | green |  | `0 surviving warning(s), at or under MERGE_BANDS.maxWarningsForMerge = 2; its proof of coverage does not hold`<br>`no surviving warning` |
| `review.ran` | amber | domain-partial | `dimension(s) with unread inputs: language, technical-lead, regression, domain, blast-radius`<br>`selected: language, technical-lead, regression, domain, blast-radius`<br>`ran: language, technical-lead, regression, domain, blast-radius`<br>`depth: lean`<br>`domain review ran on a degraded input: 63 requirement(s) were left out of the domain reviewer's text by the size bound (LIMITS.maxDomainSpecChars, printed by 'interlock limits'); left with no requirement in the text: runner-lifecycle, eval…`<br>`unread: language: Test files, fixtures, docs and openspec artifacts. I did not review them line by line, and I did not run the test suite. (The language dimension's changed-line correctness duty is on source files.)`<br>`unread: technical-lead: openspec/changes/open-brief-tasks specs and design, line-by-line scenario-to-test cross-reference (Not done in full. Coverage was judged from the passing new test files and the code comments citing the spec.); docs/…`<br>`unread: regression: Operator guide and openspec spec prose, checked for untrue statements (Only grepped for count wording; not read line by line. No tasks/ folder for an open task is present in the tree, so the shipped-open-task paths coul…`<br>`unread: domain: Requirements left out of the domain text by the size cap (runner-lifecycle, eval-report, task-catalog, judged-grading, outcome-grading, one operator-guide requirement) (Not given in the brief, so findings on those capabilit…`<br>`unread: blast-radius: Whether other readers of ledger hidden.passed, hidden.total or the report 'fraction' assume a test-count meaning, for example the judge or a README table. I did not grep for them. (Only report.mjs was read as a consum…` |
| `review.adversarial` | green |  | `every surviving blocker and warning has at least MERGE_BANDS.minVerdictsPerFinding = 2, no refutation was refused, and the quality band removed no blocker`<br>`refused refutations: 0` |
| `risk.class` | green |  | `class medium is within MERGE_ALLOWED_CLASSES (low, medium)`<br>`class medium`<br>`unmatched-source-change: 12 non-docs path(s) with no matching risk rule: bin/grade.mjs; bin/report.mjs; bin/run.mjs (+9 more)` |
| `verify.suite` | green | no-typecheck, no-lint, no-build | `typecheck skipped: the profile names no type-check command (no-detectable-command); unit: unit suite is green; lint skipped: the profile names no lint command (no-detectable-command); build skipped: the profile names no build command (no-d…`<br>`typecheck skipped: the profile names no type-check command (no-detectable-command)`<br>`unit: unit suite is green`<br>`lint skipped: the profile names no lint command (no-detectable-command)`<br>`build skipped: the profile names no build command (no-detectable-command)` |
| `verify.e2e` | green | no-e2e | `no end-to-end suite is enabled or requested here (e2e-not-requested)`<br>`e2e skipped: e2e-not-requested` |
| `verify.coverage` | green | no-coverage | `coverage is not configured in this repository (the final verification verdict skipped it as coverage-not-configured)` |
| `ci.pipeline` | green | no-pipeline | `the pipeline input records no checks for the head commit`<br>`pipeline sha 2ba568fb290e08658f38c3664273c3a81915f2db: no checks` |
| `conformance.delta` | amber |  | `21 of 84 scenario(s) unconfirmed`<br>`84 of 84 scenario(s) checked (the command counted 84); 21 unconfirmed` |
| `conformance.living` | green | requirements-omitted | `10 of 10 living requirement(s) checked, none unconfirmed`<br>`10 of 10 living requirement(s) checked (the command counted 10); 0 unconfirmed`<br>`10 requirement(s) asked and 63 left out by the size bound`<br>`left out: operator-guide: Three-way comparison from an existing runner`<br>`left out: runner-lifecycle: Readiness report without a model call`<br>`left out: runner-lifecycle: Row shape and exit code`<br>`left out: runner-lifecycle: Secrets are never printed`<br>`left out: runner-lifecycle: Tools resolve where the runs resolve them`<br>`left out: runner-lifecycle: Tool requirements`<br>`left out: runner-lifecycle: Account checks`<br>`left out: runner-lifecycle: No stored forge credentials`<br>`left out: runner-lifecycle: Environment checks`<br>`left out: runner-lifecycle: Target checkout holds the pinned refs`<br>`left out: runner-lifecycle: Work root is usable`<br>`left out: runner-lifecycle: Phase-specific checks`<br>`left out: runner-lifecycle: Egress checks are opt-in`<br>`left out: runner-lifecycle: Harness leftovers are listed before anything is removed`<br>`left out: runner-lifecycle: Cleanup scope`<br>`left out: runner-lifecycle: Cleanup never reaches outside its patterns`<br>`left out: runner-lifecycle: Cleanup deletes only what the current user owns`<br>`left out: runner-lifecycle: State cleanup only in a chronometer checkout`<br>`left out: runner-lifecycle: Cleanup refuses while the harness is running`<br>`left out: runner-lifecycle: Dependency cache row`<br>`left out: runner-lifecycle: Dependency keys are read without writing`<br>`left out: runner-lifecycle: Arms in scope agree on a tool's version`<br>`left out: eval-report: Only ok runs are scored`<br>`40 more evidence line(s) left out of this row; --json carries them all` |
| `spec.coverage` | amber |  | `1 added source file(s) no spec names: lib/behaviours.mjs`<br>`added, named by no spec: lib/behaviours.mjs`<br>`11 of 60 tracked coverable source file(s) are named by a spec` |
| `diff.shape` | amber |  | `864 source line(s) exceed MERGE_BANDS.maxChangedLinesForMerge = 400`<br>`source: 864 changed line(s) in 12 file(s), counted toward the caps`<br>`test: 2295 changed line(s) in 11 file(s), not counted toward the caps`<br>`prose: 1241 changed line(s) in 14 file(s), not counted toward the caps`<br>`total: 4400 changed line(s) (added plus deleted), 37 changed file(s)` |
| `decisions.open` | amber |  | `the decision ledger holds 3 invalid row(s)`<br>`invalid D15: How are baseline test files that griddle-7 must replace counted?`<br>`invalid D16: Where does T11's warning appear?`<br>`invalid D17: How can the owner's command recover from a failure?` |
| `run.integrity` | unobserved |  | `no run record: this assessment was not made by a ship run, which writes one at close` |
| `drift.stale` | green |  | `no living spec cites a file this change removed, and no other unarchived change shares its capabilities`<br>`0 broken citation(s) repo-wide, none of a file this change touched`<br>`1 unarchived change(s), none on this change's capabilities` |
| `policy.humanPaths` | green |  | `no changed path falls under the 0 always-human-review path(s) listed at origin/main`<br>`always-human-review paths read from origin/main: (none)`<br>`37 changed path(s), none under a listed path` |
| `plan.fidelity` | info |  | `no run record`<br>`no run record: plan fidelity is reported from a ship run, and this assessment has none` |

</details>

## Changes
- **task-catalog**: open tasks (brief, name-only note, behaviours, `entry`, `alternate`) validated in one place for both targets
  - `lib/catalog.mjs`, `targets/kettle/rules.mjs`, `targets/griddle/rules.mjs`
- **task-catalog**: precheck and oracle check for open tasks (untested, undeclared or already-met behaviours, static imports of an entry file, the second answer)
  - `lib/hidden-imports.mjs`, `bin/tasks.mjs`, `bin/run.mjs` (`checkOracles`, `manifestKey`)
- **outcome-grading**: behaviours tallied and recorded as `hidden.behaviours`; `bin/grade.mjs` prints them; `readme-route` is `n/a` for the bug hunt
  - `lib/behaviours.mjs` (new), `graders/hidden.mjs`, `graders/conventions.mjs`, `lib/grade-run.mjs`, `bin/run.mjs`, `bin/grade.mjs`
- **eval-report**: correctness counted by behaviour where declared, and a `## Behaviours` section that is left out when no row has behaviours
  - `bin/report.mjs`
- **operator-guide**: the open-task phases from an existing runner, and how to read the pilot; restores the two three-way sentences that were failing on `main`
  - `docs/operator-guide.md`, `README.md`, `CHANGELOG.md`
- **tests**: `test/behaviours.test.mjs`, `test/open-task-rules.test.mjs`, `test/open-task-checks.test.mjs`, `test/open-tasks.test.mjs` (skips until the owner's step), `test/report-behaviours.test.mjs`, plus updated catalog-size pins

## Must Not Change
- A task without behaviours grades and reports as before. Checked by `test/report-behaviours.test.mjs`, which compares against a byte-identical fixture of the report as the earlier code wrote it, and by `test/behaviours.test.mjs` for criterion and row fields.
- `tasks/T1`–`T10`, `tasks/griddle-1`–`griddle-6`, the existing `phases/` and `docs/three-way-results.md` are not edited. The diff contains no file under `tasks/` or `phases/`.
- A detailed task's oracle cache key is unchanged, so recorded oracle passes are reused. Checked by `test/open-task-checks.test.mjs`.
- No target source is tracked: the new tests, answers and planted bugs stay out of this repository (task-catalog: Tracked files keep the answers to open tasks out).

## High Risk Changes
This is an eval harness: no production service and no deployed data.
- A tolerant hidden test could accept a wrong answer. Mitigation: every behaviour must fail on the starting code, and the pilot's passes are read by hand.
- A tolerant test could still refuse a right answer. Mitigation: a second answer must pass, then the pilot is read. A behaviour that every arm misses is the sign to look for.
- A report change could alter published results. Mitigation: the byte-identical fixture above.

## Prerequisites to Production
Before merging: none
Before deploying: before any open-task phase runs, the owner runs `node .cache/authoring/open-tasks/adopt.mjs` from the main checkout, commits what it writes in `tasks/` and `phases/`, and publishes the target tags. Don't run `node bin/clean.mjs --state` before that step, because the drafts exist only under `.cache/`.

## How to Roll Back
Undo: revert the merge commit.
Not undone by a revert: nothing this PR writes. The owner's later step makes target tags, which stay once pushed because a recorded run may name their commit.
Order: if the owner's step has been committed, remove `tasks/T11`, `T12`, `T13`, `griddle-7` and the two open-task phase files first, because the reverted validator would refuse them.

## Testing
- Ran: unit `node --test "test/*.test.mjs"` exit 0, 1255 tests: 1243 passed, 0 failed, 12 skipped
- Not run: typecheck, lint, build, coverage, e2e
- Proof: the latest `Validation — 2ba568fb290e08658f38c3664273c3a81915f2db` comment on this pull request
