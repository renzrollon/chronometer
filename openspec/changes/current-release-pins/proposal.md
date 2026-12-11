# Proposal

## Why

The harness is pinned to the releases of October 2026, and no phase has run on them. The Interlock arm pins v1.7.0 and would end every run `harness_failure: fired`, because its load check looks for a line that is hook output. Every phase pins Claude Code 2.1.307, which both current workflows were released after. The price table has a wrong cache-read rate for Sonnet 5.5 and no entry for Haiku 5.5, so the cost of an Interlock run would be overstated or `unobserved`.

This is the first of five changes that make the three-workflow comparison possible (`docs/three-workflow-gaps.md` §6). It moves the existing catalog to the current releases and nothing else. No ledger row exists yet, so no recorded run is invalidated.

## What Changes

- **Interlock arm at v1.24.0.** `arms/interlock/arm.json` and `lib/catalog.mjs` pin commit `f7b29006eebaca82cd9e694186deef3be1562854` (tag `v1.24.0`). **BREAKING** for the recipe: its hash changes.
- **Interlock's binaries come from `cli/`.** v1.24.0 ships its four CLIs (`interlock`, `interlock-graph`, `interlock-run`, `interlock-ship-acp`) under `cli/`, not `bin/`. The arm puts `<clone>/cli` first on `PATH`, and its setup fails unless `<clone>/cli/interlock-run` is an executable file. Without that check, a wrong path lets the run fall through to whatever `interlock-run` the runner has.
- **No bootstrap marker for Interlock.** The `^interlock preflight` marker goes. `expectedPlugins: ["interlock"]` still proves the plugin loaded.
- **OpenSpec CLI 2.3.0 for the Interlock arm**, up from 1.15.0. Setup still fails on any other version. It now also fails on a Node older than 22.20.0, the floor OpenSpec 2.3.0 declares, because whether 2.3.0 runs on an older Node is unobserved.
- **Claude Code 2.1.337 in every shipped phase**, up from 2.1.307.
- **Price table `anthropic-list-2026-12`.** It corrects the Sonnet 5.5 cache-read multiplier from 0.1 to 0.05 and adds Haiku 5.5. Haiku 5.5 is priced by prompt length, so the transcript recompute prices each request at the tier its own prompt selects.
- **Documents name the new pins**: the operator guide, the README, the workflow test plan, the arm notes and the changelog.

Not in this change (each is a later change of the same epic):

- the `openspec` arm, the open arm list, the telemetry switch and the artifact list;
- the probes, including a rerun of `interlock-chain` at the new pin;
- the pairwise and per-stage report tables;
- the three-workflow phase files and the bundle setup in the guide.

Also not in this change: running any probe or phase, the judge's rubric (it stays the copy made at Interlock v1.7.0), and the recipes of mattpocock, pstack, superpowers and spec-kit.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `arm-recipes`: the Interlock pin, the directory its binaries load from, its OpenSpec pin, a setup check that the pinned binaries exist in the clone, and a setup check that Node meets the OpenSpec pin's floor.
- `process-capture`: Interlock has no bootstrap marker; the price table carries an id, an observed cost names it, and the table covers the phases' session model and the models the CLI's `haiku`, `sonnet` and `opus` aliases name; a model priced by prompt length is priced per request.

## Impact

- **Recipe:** `arms/interlock/arm.json`, `arms/interlock/setup.sh`, `arms/interlock/NOTES.md`.
- **Code:** `lib/catalog.mjs` (`PINNED_SOURCES.interlock`), `lib/prices.mjs` (the table), `lib/transcript.mjs` (tiered pricing).
- **Phases:** `cli` in all five files under `phases/`.
- **Tests:** `test/kettle-catalog.test.mjs`, `test/audit.test.mjs`, `test/process.test.mjs`, `test/driver-e2e.test.mjs`.
- **Docs:** `docs/operator-guide.md`, `README.md`, `docs/workflow-test-plan.md`, `CHANGELOG.md`. The brief, `docs/three-workflow-gaps.md`, is committed unedited with this change, because the proposal, the design and the decisions cite it.
- **Runner:** an operator installs `@anthropic-ai/claude-code@2.1.337` and `@fission-ai/openspec@2.3.0`, and records the built-in skill baseline again on the new CLI. The driver and the doctor already refuse a baseline recorded on another CLI. OpenSpec 2.3.0 needs Node 22.20.0 or newer, which is the version the guide installs, and the interlock arm's setup refuses an older Node by name. The harness's own Node floor does not change.
- **Dependencies:** none added. The harness stays on the Node standard library.
- **Unobserved after this change:** whether Interlock v1.24.0 completes a run on OpenSpec 2.3.0 and Claude Code 2.1.337. Only a probe on the runner can show that, and the probes are a later change.
