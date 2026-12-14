# Proposal

## Why

The comparison the owner wants is OpenSpec against Interlock against plan-mode-then-implement, with results that can be trusted. Interlock and plan-mode have arms. OpenSpec has none: there is no `arms/openspec/`, and the catalog refuses an eighth arm.

Two more gaps make any new arm unsafe to pay for. No probe shows that a project skill expands from a leading `/` under `claude -p`. And a run whose slash prompt never expanded still records a row: the fired check only sees which skills are registered, and a missing workflow artifact never changes a run's status. Only `phase-0` is gated by probes, and a "no" answer passes that gate.

The evidence is in `.claude/handoff/explore-add-openspec-arm-20261214-192357.md`, which includes what OpenSpec 2.3.0 was observed to install on 2026-12-14.

## What Changes

- **A new arm, `openspec`.** It pins the OpenSpec CLI at 2.3.0, the pin the Interlock arm already carries, and has no git source. It has the shape of the plan-mode arm, plan then implement: `/openspec-explore` and `/openspec-propose` plan, `/openspec-apply-change` implements, and the run ends there. It does not archive.
- **Workflow complete means implemented.** An arm may name a task list, and its `workflow-complete` then passes only when every task in it is checked, counted as OpenSpec itself counts. The `openspec` arm names its change's `tasks.md`. The other arms are judged as before, and the report says under its table that the two differ.
- **Setup that gives the same skills on every runner.** `setup.sh` refuses a Node below 22.20.0 and any `openspec` other than the pin. It runs `openspec init` with the tool, profile and scope named, away from the runner's global OpenSpec config, and fails unless exactly the seven skills of 2.3.0's core profile are in the work tree.
- **The catalog takes the arm.** The arm list holds eight arms and its message no longer says "seven". `arm.json` may name the readiness probes an arm depends on. Catalog validation refuses two arms that pin different versions of the same tool, because one binary serves the whole runner.
- **OpenSpec's telemetry is off in every child process**, including probes and the doctor. The same switch stops the CLI's update check.
- **The doctor fails on two pins of one tool.** Today it reports `unobserved` and exits 0.
- **Two readiness probes.**
  - `project-skill` shows whether a skill under `.claude/skills/` expands from a leading `/`, as a plain folder, as a link into `.agents/skills/`, which is how OpenSpec installs its own, and on a resumed session, which is how the propose step is sent.
  - `openspec-chain` runs the arm's real setup and its declared steps on T1 under the driver's own continuation rules and the step caps of the phase it is run for. It names the stage that stopped, records what is on disk afterwards and the limits it ran under, and passes only when every task of the change is checked.
  - Both are run by name, with the phase they vouch for, given as the driver takes it: an id or a file. `node bin/probe.mjs all` still runs the six probes `phase-0` needs.
- **A gate that follows the arm.** A phase that lists an arm is refused until every probe the arm declares has passed on the phase's CLI pin and, for the chain, on the arm's current recipe, the phase's model and limits no looser than the phase's. Only `openspec` declares probes in this change. The `phase-0` gate keeps its five probes.
- **A smoke phase.** `phases/openspec-smoke.json` runs `openspec` on T1 once, with `plan-mode-smoke`'s caps. A phase file that sets `smoke: true` is now reported as a smoke run; today the report command drops the flag.
- **Docs.** `README.md`, `docs/workflow-test-plan.md` and `CHANGELOG.md` name the arm, the probes, the gate and the smoke phase. Sentences elsewhere that this change would make wrong are corrected.

Nothing here is breaking for an operator. No command is removed or renamed. The shipped phases `phase-0`, `phase-1` and `phase-2` keep their seven arms and their gate. No stored run regrades differently.

**Not in this change:**

- Running any probe or phase. That spends money and needs the runner.
- The Interlock probes, their declaration on the Interlock arm, and a doctor row for a login-shell `interlock` (`workflow-probes`).
- The pairwise report, the per-stage table and artifact facts (`pairwise-and-stage-report`).
- The three-way phases and the operator guide (`three-workflow-phases-and-guide`), apart from four guide sentences this change would make wrong.
- An archive step for the arm, and a task list on the Interlock arm.
- Token substitution in continue prompts. No recipe needs it.
- Fixes to mattpocock, pstack, superpowers and spec-kit.
- Any change to what counts as scope. Main-spec edits stay visible there, as in the published `plan-mode-vs-vibe` phase, where 13 of 30 runs made them.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `arm-recipes`: the arm list gains `openspec` and stops carrying a count; an arm may declare readiness probes; arms may not pin different versions of one tool; a new requirement holds the OpenSpec arm's recipe.
- `process-capture`: an arm may name a task list; its `workflow-complete` then needs every task in it checked.
- `run-isolation`: a new requirement that every child process has OpenSpec's telemetry switched off.
- `runner-lifecycle`: a new requirement that two pins of one tool among the arms in scope fail the doctor's tool row.
- `phase-zero-probes`: two readiness probes with a recorded pass or fail; a gate on the probes an arm declares, for any phase that lists the arm; the `phase-0` gate is worded to cover its five probes only.
- `eval-report`: a phase file that sets `smoke: true` is a smoke phase; the report says what `workflow-complete` covers.

## Impact

- **New files:** `arms/openspec/arm.json`, `setup.sh`, `CLAUDE.append.md`, `NOTES.md`; `phases/openspec-smoke.json`.
- **New code:** `lib/probe-ids.mjs` (the probe ids, so the catalog can check a declared probe), `lib/scaffold.mjs` (the scaffold commit, moved out of the driver so the chain probe uses the same one), `lib/arm-chain.mjs` (the chain probe's loop).
- **Code edited:** `lib/catalog.mjs` (arm list, `probes` and `taskList` fields, shared-pin rule), `lib/env.mjs`, `lib/workdir.mjs`, `lib/phase.mjs` and `lib/scratch.mjs` (six functions moved out of the driver), `lib/fired.mjs` (the task list in `workflow-complete`), `bin/probe.mjs` (two probes, `pass`, `recipe` and `limits` in verdicts, the arm gate), `bin/run.mjs` (the gate's call site, the scaffold call, the task list), `bin/doctor.mjs` (tool row, probe row), `bin/report.mjs` (the smoke flag, the line on `workflow-complete`).
- **Tests edited:** `test/kettle-catalog.test.mjs`, `test/driver.test.mjs`, `test/driver-e2e.test.mjs`, `test/doctor.test.mjs`, `test/stats-judge-probe.test.mjs`, `test/audit.test.mjs`, and the stub `claude` under `test/fixtures/`.
- **Docs edited:** `README.md`, `docs/workflow-test-plan.md`, `docs/three-workflow-gaps.md` (the state column of §7), `docs/eli5.md` (the arm list), `docs/operator-guide.md` (four sentences), `CLAUDE.md` (the Node floor names both arms), `CHANGELOG.md`, and the Purpose line of `openspec/specs/arm-recipes/spec.md`, which a delta cannot reach.
- **Dependencies:** none added to the harness. The runner already installs `@fission-ai/openspec` at 2.3.0 for the Interlock arm; this arm uses the same binary.
- **Runner:** a phase that lists `openspec` needs two passing probe verdicts first. The chain probe is expected to cost about one T1 run, and is capped like one.
- **Builds on `pluggable-eval-targets`,** which was built in this checkout on 2026-12-14 and is not committed yet. Commit it first. This change shares its scaffold commit function and edits files it changed. Neither modifies a requirement the other modifies.
