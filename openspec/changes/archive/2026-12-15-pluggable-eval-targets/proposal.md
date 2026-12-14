# Proposal

## Why

The `plan-mode-vs-vibe` phase could not tell its arms apart: both passed every hidden test in 15 of 15 runs (`docs/plan-mode-vs-vibe-results.md`). The tasks are about 120 source lines in a 308-line repository. Real changes in the owner's work are 3 to 10 times larger, span several layers and arrive as requirements. The harness cannot run such tasks today, because it accepts exactly one target (kettle), ten fixed task ids, one test runner (`node --test`) and no dependency install.

This is the first of six changes that make the eval able to separate workflows (see the explore brief, `.claude/handoff/explore-separable-workflow-evals-20261214-184949.md`). It adds no task and no measure. It makes a target a piece of data, so that the later changes can add realistic tasks from a real repository.

## What Changes

- **A target is declared, not hard-coded.** `targets/<name>/target.json` says where the checkout is, which directory inside it holds the project, the runtime floor, how dependencies are installed, which test runner it uses, which files are tests, which files a run must not change, and the line every brief ends with. A fixture or other harness root may add declarations of its own.
- **One resolver.** Every part of the harness that needs a target's checkout, cache or runner asks one module. No other code builds a kettle path or a kettle command.
- **Tasks name their target.** `task.json` gains `target`, and either a named snapshot (kettle, as today) or a starting commit. Task ids are no longer limited to T1 to T10. The rules that are facts about kettle apply to kettle tasks only.
- **Snapshots by commit.** A task that names a starting commit gets a snapshot built by `git archive` of that commit, minus the target's and the task's strip lists, with no history.
- **Dependencies, installed once and copied.** A target that declares an install is installed once per lockfile into the cache, by an explicit operator command, offline unless asked. Runs and grading never install: each work tree and each grading checkout gets its own copy. The driver never commits the copy, and a copy that fails ends the run as a named setup failure.
- **Two test runners.** `node-test` (today's behaviour) and `vitest`. Each returns one pass or fail per named test, so hidden fail-to-pass, pass-to-pass and the oracle check work the same on both.
- **Integrity and static tools read the target.** The files a run must not change (kettle's legacy CSV test; another target's lockfile and runner config) come from the target. A static tool the target is not set up for records `unobserved`.
- **Protected roots, the leakage audit and the doctor cover every target.** Reading any declared target's checkout contaminates a run. The doctor gives each declared target a checkout row and, when it has an install, a dependency row, and it refuses a login profile that exports any target's checkout variable. The driver's preflight still needs no checkout: it refuses a phase only on an unbuilt snapshot, a Node below the floor or a missing dependency entry.
- **Griddle, the codename of a private repository, is registered as the second target** (`hub/`, Node 26 or newer, `npm ci`, vitest), with a self-test that snapshots one named commit, copies its dependencies and runs its own suite. The result is `unobserved` until someone runs it on a machine that has the checkout.
- **Kettle behaves exactly as before.** Same snapshot hashes, same oracle results, same grades for a stored run. T1 to T10 and every shipped phase stay valid, and a kettle phase still starts from the cache alone.
- **`CLAUDE.md`:** the rule "no kettle source is tracked" is widened to every target.

Nothing here is breaking for an operator: no command is removed or renamed, and existing caches under `.cache/kettle/` stay valid.

## Capabilities

### New Capabilities
- `eval-targets`: what a target declares and where declarations are read from, how the harness resolves a target, snapshots by starting commit, the dependency cache and its per-checkout copies, the test-runner adapters, the target self-test, and the rule that no target's source is tracked.

### Modified Capabilities
- `task-catalog`: a task names its target and its snapshot or starting commit; task ids are open, with two reserved names; the shared brief line, required allowed paths, source paths for the leak check and the oracle check's test command come from the target; the slice table is scoped to the kettle tasks.
- `outcome-grading`: test-running graders use the target's runner and project directory and get their own dependency copy; integrity reads the target's frozen files; a static tool the target is not set up for is `unobserved`.
- `run-isolation`: a run's work tree gets its own dependency copy after the baseline commit, which the driver's commits never add.
- `run-driver`: a failed dependency copy is a named setup failure.
- `process-capture`: the leakage audit protects every registered target's checkout.
- `runner-lifecycle`: the doctor gives every declared target its rows, checks the dependency cache and the highest runtime floor in scope, and forbids every target's checkout variable in a login profile.

## Impact

- **Code:** new `lib/targets.mjs` (registry and resolver), `lib/runners/` (the two adapters), `lib/deps.mjs` (install and copy), `lib/target-readiness.mjs`, `lib/snapshot.mjs`, `lib/materialize.mjs` and `lib/target-git.mjs` (moved from `targets/kettle/`), `bin/targets.mjs` (list, install, selftest), `targets/kettle/target.json`, `targets/kettle/rules.mjs`, `targets/griddle/target.json`. Edited: `lib/catalog.mjs`, `lib/grade-run.mjs`, `lib/scratch.mjs`, `bin/tasks.mjs`, `bin/run.mjs`, `bin/grade.mjs`, `bin/doctor.mjs`, `bin/judge.mjs`, `bin/probe.mjs`, `graders/common.mjs`, `graders/hidden.mjs`, `graders/pass-to-pass.mjs`, `graders/own-suite.mjs`, `graders/integrity.mjs`, `graders/static.mjs`, `targets/kettle/snapshot.mjs`, `targets/kettle/materialize.mjs`, `targets/kettle/strip-list.mjs`. Removed: `targets/kettle/git.mjs`.
- **Docs:** `README.md`, `CHANGELOG.md`, `CLAUDE.md`, and two lines in the failure table of `docs/operator-guide.md`.
- **Data:** `tasks/T1` to `tasks/T10` gain `"target": "kettle"` in `task.json`. No brief, contract, allowed list or hash changes.
- **Dependencies:** none added to the harness. A target's own dependencies live only in `.cache/<target>/deps/`.
- **Runner:** a phase that uses griddle needs Node 26 or newer and a built dependency cache. No shipped phase uses it yet.
- **Not in this change:** new tasks, brief modes and contract rules, requirement ids, quality measures, report changes, the judge and the probes for targets other than kettle, the rest of the operator guide (it changes when a griddle phase ships), per-target caps, Python or multi-repository targets.
