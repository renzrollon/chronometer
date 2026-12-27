# Proposal

## Why

`withhold-living-specs` lets a phase give a target's living specs to some arms and withhold them from the others. No phase uses it yet, and no task was written for it. The owner wants the next eval to show how the workflows differ in real use: the two arms that are built on OpenSpec (`openspec`, `interlock`) work from griddle's living specs, and the other arms do not have them.

That needs three things the repository lacks:

- **A task where the specs matter.** The griddle tasks that have run are a long, exact brief (`griddle-5`), which restates what the specs hold, and one short request of modest size (`griddle-7`). Neither is a short request that meets many rules the application already has.
- **A rule that keeps such a task fair.** Today a hidden test of an open task may check "what the target's own documents already require". Once some arms cannot open the specs, that sentence would let a test fail them for a fact they were never shown.
- **Phases, and a plan fixed before the first run.** The packs (`spec-kit`, `superpowers`, `mattpocock`) have not run on any task: their 12 runs of `open-tasks-opus-5-6` became impossible on `main` when the `interlock` pin moved. The owner asked on 2026-12-24 for them to be part of the next eval.

This is the second of two changes. It depends on `withhold-living-specs`, which is archived.

## What Changes

**A new kind of open task**

- An open task may declare `specBacked` in `task.json`: the living-spec capabilities its behaviours fall under. The validator accepts the key only where it makes sense, and the precheck confirms that the task's snapshot holds a spec for each capability.
- One such task joins the catalog, `griddle-8`: taken from griddle's history, larger than every griddle task that has run, with behaviours under at least four capabilities. It is written and proved by authors who have seen no arm's result. Its four files reach `tasks/griddle-8/` when the owner adopts it, as the fair tasks did.

**The fairness rule**

- A hidden test of a spec-backed task checks only what the brief says or clearly implies, or what the tree without the living-spec directories establishes. A fact that only the specs state decides no behaviour. The author records the basis of each behaviour beside the draft, and the good answers of the two-way proof are written from the tree without the specs.

**The phases and their plan**

- `spec-backed-pilot` (seven arms, `griddle-7-2` and `griddle-8`, one repetition), `spec-backed-control` (`openspec` and `interlock` alone, no arm keeps the specs, one repetition) and `spec-backed` (seven arms, three repetitions). The pilot and the comparison keep the specs for `openspec` and `interlock`. All three use the run conditions and version 2 of the graders' rules.
- `docs/spec-backed-plan.md` fixes, before the first run, what is compared, what counts as a result and what the phases cannot show.
- A phase may name the arms its main comparison is made against (`focusAgainst`). Without it the family of `focusArm` holds every other arm, as today. With seven arms and six runs an arm, a family of twelve comparisons could never reach a corrected p below 0.05; the family of six that the plan names can.

**A start that does not depend on the date**

- One existing test of griddle passes only until 31 December 2026. From then on the driver would refuse every phase of this change and of `fair-tasks`. `griddle-7-2` and `griddle-8` start from new commits that repair one line of that test and nothing else. No phase has a row on either task.

**The guide**

- `docs/operator-guide.md` is written around these phases as the next run. `fair-tasks` stays ready and independent, and the 12 pack runs of `open-tasks-opus-5-6` stay possible at commit `a701718` only.

**Left out**

- `tasks/griddle-8/` itself. The task's commits are made in the target repository with the owner's signature, so its manifest is written by the owner's adoption command, not by this change.
- Any change to the phase files `fair-tasks` and `fair-tasks-pilot`. Their plan gains one paragraph, on the new start of `griddle-7-2`.
- Kettle. It declares no living-spec directory.
- A statistical test of the control against the pilot. Two runs a cell are described, not tested.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `task-catalog`: spec-backed tasks (the manifest key, the validator, the precheck), the fairness rule for them, and `griddle-8`.
- `eval-report`: the arms a phase's main comparison is made against (`focusAgainst`).
- `operator-guide`: the next run is the spec-backed phases; the packs run there.

## Impact

- **Catalog:** `lib/catalog.mjs` (the key), `bin/tasks.mjs` (the precheck).
- **Report:** `lib/phase.mjs` (the phase key), `lib/report-runs.mjs` and `bin/report.mjs` (the family, the heading, the note on the arms left out).
- **Phases and plan:** three new files under `phases/`, `docs/spec-backed-plan.md`, `test/spec-backed.test.mjs`.
- **Guide:** `docs/operator-guide.md`, `README.md`, `CHANGELOG.md`, `test/operator-guide.test.mjs`.
- **One pin that changes meaning:** the guard in `test/living-specs.test.mjs` that no file in `phases/` holds `livingSpecsFor`.
- **Unchanged on purpose:** every arm recipe (so no recipe hash and no probe verdict moves), every phase that exists, every task that exists but `griddle-7-2`, the graders, the judge, the driver.
- **Outside this repository:** the starting and task commits of `griddle-7-2` and `griddle-8`, with a tag each, in the griddle checkout and a rebuilt `griddle.bundle`, both made by the owner's one command.
- **Dependencies:** none. Node standard library only.
