# Proposal

## Why

The harness cannot yet run or report the comparison it was built for: OpenSpec, Interlock and plan mode, with `vibe` as the control. The finished pilot showed that the kettle tasks are too easy to separate arms on correctness. A check on 2026-12-15 (no model calls) then found two blockers that no earlier document lists: `integrity` would fail five of the six chosen griddle tasks on their own correct answer, and the Interlock arm tells Interlock the wrong test command on griddle.

The brief is `docs/three-way-comparison-brief.md`. It replaces changes 3, 4 and 5 of `docs/three-workflow-gaps.md` §7, which were never written.

## What Changes

**Tasks**

- Six griddle tasks, `griddle-1` to `griddle-6`, each cut from one real commit, with a brief, contract, allowed paths, manifest, and a passing oracle check and oracle grade.
- A griddle contract names only what the hidden tests import, call or read. The catalog validator refuses a contract line that states behaviour.
- A new command, `node bin/tasks.mjs precheck`, shows that a task's hidden tests fail before the oracle and that its contract names every module and export they import.
- Griddle's declaration requires its own test paths in every allowed list, so a run that adds a test file stays in scope.
- T5's and T8's allowed lists gain `src/server.mjs`. T9 and every kettle contract stay as they are.

**Arms**

- The Interlock arm's test profile comes from the task's target, not from kettle.
- The Interlock arm's `workflow-complete` needs every task in `tasks.md` checked, as the `openspec` arm's does.
- The Interlock arm declares the probes `plugin-slash` and `interlock-chain`, so the doctor and the driver refuse it until both pass.
- The four arms of the comparison name their stages, and each says whether its workflow commits.
- Every arm may work on griddle in its own way, spec-first or not. A target may have a session note that the scaffold adds to `CLAUDE.md` for every arm alike. Griddle's says that the workflow section of its instruction file does not apply. Kettle has none.

**Probes**

- `plugin-slash` and `interlock-chain` become readiness probes: each verdict records a pass or a fail. `interlock-chain` runs the arm's own steps under a phase's caps and records the recipe and the limits, as `openspec-chain` does.
- **BREAKING** for the operator: `node bin/probe.mjs all` no longer runs those two. They are run by name, for the phase they vouch for.
- A refusal names every declared probe that is not passing, not only the first.

**Grading**

- `integrity` ignores removed lines in a test file the task's hidden tests replace, and an import line that only gains names. It still flags every other removed line.
- `scope` records out-of-scope edits in three classes: spec edits, version bumps and other edits.
- `arm-committed` is `n/a` for an arm whose workflow does not commit. `changelog` is `n/a` for a task that may not touch `CHANGELOG.md`.
- The judge accepts runs of any target that gives its own conventions. Griddle runs are judged against griddle's conventions, never kettle's. The judge no longer sees edits under `openspec/specs/`, and reads everything under the harness root the driver uses.

**Phases and report**

- `phases/three-way-smoke.json`: four arms, T1 and `griddle-1`, one run each (8 runs), caps set, `smoke: true`.
- `phases/three-way.json`: four arms, T5, T8, T9 and the six griddle tasks, three runs each (108 runs). Its caps ship unset, so the driver refuses it until they are sized from the smoke runs.
- The report compares every pair of arms on hidden pass fraction and cost, Holm-adjusted over all of them, and counts the pairs dropped for a missing cost. The table against `vibe` stays.
- The report shows cost, time and turns per stage for each arm.
- The report header states a third known confound: griddle's snapshots keep an instruction file written for spec-first work and the living `openspec/specs/`, and a session note tells every arm that the workflow section does not apply.

**Guide**

- The operator guide covers the three-way comparison from an existing runner: backing up old results, Node 26, updating the checkout, getting griddle onto the runner as a git bundle, its two dependency installs and self-test, proving the tasks again, the probes, both phases, how to continue after a limit, the judge and the report.

**Not in this change**

- Running any probe, phase or judge.
- Any other arm or target. The four arms outside the comparison keep their recipes.
- New hidden tests for kettle, human judge labels, and the `outside_reads` noise.
- Three living scenarios in `runner-lifecycle` and `process-capture` whose examples this change makes stale. The change is at its cap of eight capabilities, so they go to a follow-up change (decision D25).

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `task-catalog`: six griddle tasks; the precheck; name-only contracts for them; griddle's required allowed paths; `src/server.mjs` in T5's and T8's allowed lists.
- `arm-recipes`: stage names; a commit declaration; readiness probes for the Interlock arm; its task list; its test profile from the target; what the driver hands every setup; the target's session note in the scaffold commit.
- `phase-zero-probes`: `plugin-slash` and `interlock-chain` record a pass; the Interlock chain runs the arm's own steps under a phase's caps; `all` runs no readiness probe; every failing declared probe is named.
- `outcome-grading`: the two `integrity` exceptions; the three `scope` classes; `arm-committed` and `changelog` as `n/a` where they do not apply.
- `judged-grading`: the rubric takes the conventions of the run's own target; a target without them is left unjudged, and a missing section refuses the judge; edits to living specs are stripped before judging.
- `eval-report`: the comparison of every pair of arms and its Holm family; the per-stage table; out-of-scope lines by class; the third confound; the two shipped phases.
- `operator-guide`: the three-way path; griddle from a bundle; each target's Node floor among the named pins.
- `eval-targets`: a target may have a session note, and griddle has one; griddle requires its test paths in every allowed list; griddle now ships tasks and phases; the rule that the judge refuses every target but kettle is removed.

The brief lists seven capabilities. `eval-targets` is the eighth, because two of its living requirements say the opposite of this change (decision D7 in `design.md`).

## Impact

- **Code:** `graders/integrity.mjs`, `graders/scope.mjs`, `graders/conventions.mjs`, `lib/grade-run.mjs`, `lib/catalog.mjs`, `lib/probe-ids.mjs`, `lib/arm-chain.mjs`, `lib/claude-p.mjs`, `lib/targets.mjs`, `lib/scaffold.mjs`, `bin/probe.mjs`, `bin/run.mjs`, `bin/tasks.mjs`, `bin/doctor.mjs`, `bin/judge.mjs`, `judge/rubric.mjs`, `lib/judge-prep.mjs`, `bin/report.mjs`, `targets/kettle/rules.mjs`, and a new `targets/griddle/rules.mjs`.
- **Recipes:** `arms/interlock/` (`arm.json`, `setup.sh`, `NOTES.md`), and `arm.json` of `vibe`, `plan-mode` and `openspec`. Their recipe hashes change. No row exists for `interlock` or `openspec`, and the pilot's rows are in a finished phase.
- **Data:** `targets/griddle/target.json`, `targets/griddle/CLAUDE.append.md`, `tasks/griddle-1/` to `tasks/griddle-6/`, `tasks/T5/allowed.txt`, `tasks/T8/allowed.txt`, `phases/three-way-smoke.json`, `phases/three-way.json`.
- **Documents:** `docs/operator-guide.md`, `README.md`, `CHANGELOG.md`.
- **Stored results:** a report reprinted for an older phase gains the two new tables and the third confound line. Its numbers against `vibe` do not change for a phase of two arms.
- **Dependencies:** none. Node standard library only.
- **Privacy:** this repository is public. No tracked file names griddle's real repository, its organisation or its people, and no griddle source is tracked. Task briefs and contracts describe griddle's features in plain words, which the owner allowed on 2026-12-15.
