# Tasks

Existing test pins this change breaks, each updated in the task that changes the meaning:

- `test/kettle-catalog.test.mjs:485` pins the Interlock commit (arm-recipes: Seven pre-registered arms). Task 1.1.
- `test/kettle-catalog.test.mjs:831` and `:843` pin the shipped phases' `cli` (design D3). Task 1.1.
- `test/operator-guide.test.mjs` holds no literal. It reads the pins from `phases/*.json` and `arms/*/arm.json`, so it goes red after 1.1 until 2.2 lands.

Rule for any pin not listed: an assertion that pins a meaning these delta specs change is updated in the task that changes that meaning, never in a later fix-up, and the update names the assertion and the requirement it now pins. Every other `2.1.307` in `test/` is a fixture value that only has to agree with itself (design D18). Leave those.

Do not rebuild a kettle snapshot. The cached ones under `.cache/kettle/snapshots/` are enough for `npm test`, and the sandbox refuses the build.

## 1. Pins, recipe and prices

The three tasks touch disjoint files and can run in one wave.

- [x] 1.1 Move the catalog, the Interlock recipe and the phases to the current releases (arm-recipes: Seven pre-registered arms; Arm-specific recipe facts. Design D1, D2, D3, D8, D9, D10, D11, D12, D19, D22).
  - `lib/catalog.mjs`: `PINNED_SOURCES.interlock.sha` becomes `f7b29006eebaca82cd9e694186deef3be1562854`. Before writing it, confirm it against the source: `git ls-remote <source.url> 'refs/tags/v1.24.0^{}'` must print that id. If it prints another id, stop and report both. If the host cannot be reached from where the task runs, say so and keep the id: design D8 records that it was read from a local clone of the release on 2026-12-10.
  - `arms/interlock/arm.json`: the same `source.sha`; `pins` becomes `{ "interlock": "1.24.0", "openspec": "2.3.0" }`; `load.pathPrepend` becomes `"cli"`; `bootstrapMarker` becomes `null`. Steps, `discover`, `evidence`, `expectedPlugins` and `expectedSkills` do not change.
  - `arms/interlock/setup.sh`, two new checks after the pin check and before the OpenSpec check, in this order:
    - Binary (D10): read `load.pathPrepend` with `field`, and fail by name when it is empty. Fail unless `$CLONE/<pathPrepend>/interlock-run` is a regular file and executable (`[ -f "$p" ] && [ -x "$p" ]`). The message names the full path.
    - Node (D22): fail unless `node --version` is at least `22.20.0`, comparing major, minor and patch as numbers. The message names the version found and the floor. A version it cannot read fails as `(no version printed)`. Keep the floor in one variable beside the OpenSpec check. Its comment names its source, `@fission-ai/openspec@2.3.0` `engines.node`, and says that the D2 fallback lowers it to `22.12.0`.
    - Update the header comment and the comment above the peel to say v1.24.0, `cli/`, and that the pin is a commit id. The test profile block does not change (D11).
  - `arms/interlock/NOTES.md`:
    - v1.24.0 and its commit and tag ids, and `<clone>/cli`;
    - the marker bullet says there is none, and why;
    - the OpenSpec pin, its Node floor, and the D2 fallback;
    - that `interlock-run --help` at this release says the headless path bills differently from the interactive Workflow runtime.
    - Do not name the old pin's ids or versions (`eff18b6`, `1.15.0`): the stale-pin grep in 2.2 reads this file.
  - `phases/*.json`: `cli` becomes `"2.1.337"` in all five files. Nothing else in them changes.
  - Do not edit any other arm's files (D19).
  - `test/kettle-catalog.test.mjs`:
    - `EXTERNAL.interlock` holds the new commit (line 485), and the two `phase.cli` assertions expect `2.1.337` (lines 831 and 843).
    - New test, shipped recipe: `arms/interlock/arm.json` has `load.pathPrepend === 'cli'`, `bootstrapMarker === null`, `pins.interlock === '1.24.0'` and `pins.openspec === '2.3.0'`.
    - New tests, setup script, following the copy-and-run pattern at lines 634-655:
      - Build throwaway git repositories as sources, with git run under `GIT_CONFIG_GLOBAL=/dev/null` as at line 71. The main source commits an executable `cli/interlock-run`.
      - Point a copy of the arm at a source by `source.url` and its `HEAD` commit, and set `CHRONOMETER_ARM_DIR` to a fresh path.
      - `PATH` is a test-written stub directory, then `test/fixtures/bin`, then the system directories. `test/fixtures/bin` makes `openspec --version` print the arm's pin.
      - The stub directory holds a `node` that answers `--version` with `v22.20.0`, the floor itself, and runs `process.execPath` with its arguments for anything else. Setup's own `field` calls and the `openspec` stub still need a real node. The stub keeps every case independent of the Node running the tests, which may be any version from the harness floor 22.13 up.
      - Every case below uses the main source and that stub `node` unless it names another.
    - Cases:
      - the main source: setup exits 0, so a Node exactly at the floor passes;
      - a source with no `cli/interlock-run`: setup exits non-zero and the output names `cli/interlock-run`;
      - a source whose `cli/interlock-run` is a directory holding one file: setup exits non-zero and the output names `cli/interlock-run`;
      - `load.pathPrepend` removed from the arm copy: setup exits non-zero and the output names `load.pathPrepend`;
      - the stub directory also holds an `openspec` that prints `2.0.0`: setup exits non-zero and the output names `2.0.0` and `2.3.0`;
      - the stub `node` answers `--version` with `v22.13.0` instead: setup exits non-zero and the output names `22.13.0` and `22.20.0`;
      - the stub `node` answers `v22.9.0`: setup exits non-zero and the output names `22.9.0` and `22.20.0`. A string comparison would let it through;
      - the stub `node` answers `v24.1.0`: setup exits 0. A comparison that checks the minor without the major would refuse it;
      - the stub `node` prints nothing for `--version`: setup exits non-zero and the output names `(no version printed)`.
  - Verify: `node --test test/kettle-catalog.test.mjs` passes, `node bin/tasks.mjs validate` prints that the catalog is valid, and `sh -n arms/interlock/setup.sh` exits 0.
- [x] 1.2 Revise the price table and price tiered models per request (process-capture: Price table identity and coverage; Transcript recompute. Design D13, D14, D15, D16, D21, D23).
  - `lib/prices.mjs`, `MODEL_PRICES` only:
    - `id` becomes `anthropic-list-2026-12`;
    - `cacheMultipliers.read['claude-sonnet-5-5']` becomes `0.05`;
    - add `claude-haiku-5-5` with `input: 0.1`, `output: 0.5`, a long-prompt part holding the threshold `100000` and the rates `input: 0.5`, `output: 2.5`, and a read multiplier of `0.1`;
    - keep `claude-opus-5-5` and `claude-haiku-4-5` as they are.
    - Every figure is in the design's "Published prices used" table. Use those and no others.
    - Do not edit `priceUsage`, `unmeasuredField` or `isCount`.
    - Rewrite the file header to say the table was copied from Interlock v1.7.0 and revised here on 2026-12-10 against the published list.
    - Replace the comment above `id` with the reason for the new id. Like the current one, it may name the id it replaces.
    - Update the comment on `cacheMultipliers.read` that names each model's read multiplier: Opus 5.5 and Sonnet 5.5 read at 0.05, Haiku 4.5 and Haiku 5.5 at 0.1.
  - `lib/transcript.mjs`:
    - For a model whose table entry has a long-prompt part, keep two tallies, chosen per message by its prompt length: `input + cacheRead + cacheCreation5m + cacheCreation1h`. Over the threshold goes to the long tally. Exactly at the threshold stays in the base tally.
    - Price each tally with `priceUsage`, giving the long tally a table whose entry for that model holds the long-prompt rates. The model's `usd` is the sum. Its `tokens` stay one total per class, and `status` and `reason` behave as today.
    - A model with an unmeasured class stays `unobserved` as a whole.
    - `highestRates` also considers each long-prompt rate.
  - `test/process.test.mjs` setup:
    - `PRICES` at line 55 does not change, and every existing assertion keeps its value.
    - Add a second fixture table, `TIERED`: `PRICES`'s two models and multipliers, plus `m-t` with `input: 1`, `output: 5`, read multiplier `0.1`, and a long-prompt part with threshold `100000`, `input: 8`, `output: 40`.
    - Each new test that needs transcripts writes them at test time into a fresh temporary config directory, as `<dir>/projects/p/s.jsonl`, and removes the directory afterwards.
    - Each line is one assistant message with its own `message.id`, its `model`, and every usage field: `input_tokens`, `output_tokens`, `cache_read_input_tokens`, and `cache_creation` with both lifetimes. The one exception is the unobserved case below, which leaves out `cache_creation`.
    - `priceUsage` rounds each tally it prices to $0.0001 (lib/prices.mjs:177). The figures below are the rounded ones. A model's `usd` is the plain sum of its rounded tallies, not rounded again, so compare every figure with the file's `close` helper (line 50), as the existing `usd` assertions do: 0.15 + 1.2 is 1.3499999999999999 in floating point.
  - New tests on `TIERED`:
    - one `m-t` message of 100,000 input and 10,000 output tokens is priced at the base rates, $0.15; one of 100,001 input and 10,000 output tokens is priced at the long rates, $1.2 (exactly 0.800008 + 0.4 = 1.200008 before rounding);
    - an `m-t` message of 2,000 input and 150,000 cache-read tokens is priced at the long rates for every class: 0.002 × 8 + 0.15 × 8 × 0.1 = $0.136;
    - both messages of the first case in one transcript: `usd` is $0.15 + $1.2 = $1.35, and `tokens` is one total per class (200,001 input, 20,000 output);
    - an `m-t` message whose usage has `cache_creation_input_tokens` above zero and no `cache_creation` split is `unobserved`;
    - D21: the existing `run-ok` fixture under `TIERED` has `ceilingUsd` 11.5 + 74.8 = 86.3. That is `claude-mystery-9`'s 1,000,000 tokens of each class at input 8, output 40, read 8 × 0.1, 5-minute write 8 × 1.25 and 1-hour write 8 × 2. Under `PRICES` it stays 11.5 + 37.4, so this test fails if `highestRates` ignores the long-prompt rates.
  - New tests on the shipped `MODEL_PRICES`:
    - the id is `anthropic-list-2026-12`;
    - it prices `claude-opus-5-5`, `claude-sonnet-5-5` and `claude-haiku-5-5`, and the `model` of every file under `phases/`;
    - through `priceUsage`, 1,000,000 `claude-sonnet-5-5` cache-read tokens and nothing else cost $0.10;
    - through `recomputeTranscripts`, a `claude-haiku-5-5` message of 50,000 input tokens and nothing else costs $0.005, and one of 150,000 input tokens costs $0.075.
  - Verify: `node --test test/process.test.mjs` passes, and `grep -rn "id: 'anthropic-list-2026-10'" lib bin` prints nothing.
- [x] 1.3 Pin the clone's place on a shell step's `PATH`, and the table id on an observed cost, in `test/driver-e2e.test.mjs` (arm-recipes: Arm-specific recipe facts, scenario "The shell step runs the clone's interlock-run"; process-capture: Price table identity and coverage, scenario "The cost reason names the table"). No production code is expected to change: bin/run.mjs:470-487 already prepends the directory, bin/run.mjs:1051 already names the id, and no test covers either.
  - Let `writeArm` take an optional `load` and an optional setup script body from the fixture spec. Every existing fixture arm keeps its current output.
  - New fixture arm with `load: { method: 'none', pathPrepend: 'cli' }`. Its setup writes an executable `$CHRONOMETER_ARM_DIR/cli/fx-tool` that writes a file `clone-ran` in the work tree. Its one step is the shell step `fx-tool`.
  - Put a second executable `fx-tool` in a directory that is on the driver's `PATH` for the test. It writes `path-ran` instead.
  - Assert: the run is `ok`, and its `diff.patch` holds `clone-ran` and not `path-ran`.
  - In "both runs are ok and scored, with a ledger row each": each row's `cost.status` is `observed`, and `cost.reason` contains `MODEL_PRICES.id`. Import the id from `lib/prices.mjs` and do not write it as a literal, so this task does not depend on 1.2.
  - Verify: `node --test test/driver-e2e.test.mjs` passes, with `TMPDIR` passed through as the file's other tests need. If a new assertion fails against the current driver, stop and report it: that is a driver defect outside this task.

## 2. Checks and documents on the new recipe

Needs section 1: 2.1 loads the `arms/interlock/arm.json` that 1.1 writes, and 2.2's guide test reads the pins 1.1 writes. The two tasks touch disjoint files.

- [x] 2.1 Prove the Interlock arm fires without a marker, in `test/audit.test.mjs` (process-capture: Proof the arm fired, scenario "Interlock is proved by its plugin, not by a hook line").
  - New test: load the shipped `arms/interlock/arm.json`. Build a stream whose `system/init` lists plugin `interlock` and only built-in and `interlock:*` skills, whose only preflight text sits in a `system` hook event, and whose assistant turns do not carry it. `checkFired` returns `ok`.
  - Same arm, `system/init.plugins` without `interlock`: `harness_failure`, and the reason names `interlock`.
  - The test at line 175 exercises the text-marker mechanism, not the shipped recipe. Rename it from "the interlock marker is a text line and the pstack marker a SKILL.md read" to "a text marker is matched in assistant text and the pstack marker is a SKILL.md read". Rename its local fixture at lines 182-186 from `interlock` to a neutral name such as `textMarkerArm`. Its assertions do not change.
  - Verify: `node --test test/audit.test.mjs` passes.
- [x] 2.2 Name the new pins in the documents.
  - `docs/operator-guide.md`: the pin table (lines 78 and 82), the install line (165) and the `tool.claude` troubleshooting row (457) say Claude Code 2.1.337 and OpenSpec 2.3.0. Add one sentence where the guide introduces the probes: after a CLI pin change, rerun `node bin/probe.mjs builtin-skills`, because the driver refuses a baseline recorded on another CLI.
  - Node (design D22): the OpenSpec row of the guide's pin table and of the README's says that OpenSpec 2.3.0 needs Node 22.20.0 or newer, the version the guide installs, and that interlock setup refuses an older Node. `package.json` `engines.node` does not change.
  - `README.md`: the pin table rows for Claude Code (line 25) and the OpenSpec CLI (line 29).
  - `docs/workflow-test-plan.md`:
    - rows 6 and 12 of §2 (lines 90 and 96), and the pins row at line 138;
    - §5.3: the recipe line names v1.24.0 and its commit, step 1 says `<clone>/cli`, and one line replaces the "Fix before its first run" block, saying the marker is `null` and `expectedPlugins` proves the load;
    - §6 is the dated record of the 2026-10-22 review. Keep the interlock row's verdict (line 312), and add to its reason that `current-release-pins` made the fix and the marker is now `null`.
  - `CHANGELOG.md`, under Unreleased, one entry each:
    - the Interlock arm at v1.24.0 with `cli/` and no marker;
    - OpenSpec 2.3.0, and interlock setup refusing a Node older than 22.20.0;
    - Claude Code 2.1.337 in every phase;
    - the price table `anthropic-list-2026-12`, with the Sonnet 5.5 cache-read correction and Haiku 5.5 priced by prompt length.
  - Do not edit `docs/three-workflow-gaps.md`. It records the state before this change. It is not tracked yet: stage it as it stands (`git add docs/three-workflow-gaps.md`) so it goes into this change's commit, because the proposal, the design and `decisions.md` cite it.
  - Verify: `node --test test/operator-guide.test.mjs` passes, and `grep -rnE "2\.1\.307|1\.15\.0|eff18b6" README.md docs/operator-guide.md docs/workflow-test-plan.md arms/interlock phases lib/catalog.mjs` prints nothing.

## 3. Integration check

- [x] 3.1 Check the whole harness on the new pins. Needs every task of sections 1 and 2.
  - `npm test`: every test passes, none skipped that passed before. Record the pass count.
  - `node bin/tasks.mjs validate`: the catalog is valid, 10 tasks.
  - `node bin/doctor.mjs phases/plan-mode-smoke.json`: the `tool.claude` row names the pin 2.1.337. On this machine the row fails, and that is expected: the check is that the pin it names is the new one. Without a phase argument, the `tool.openspec` row names 2.3.0.
  - `git ls-files --error-unmatch docs/three-workflow-gaps.md` exits 0: the brief is staged or committed.
  - Verify: report the four outputs. Any test that fails is fixed in the task of section 1 or 2 that owns its file, not here.

## Workflow follow-up

- On the runner, after this change is committed: install `@anthropic-ai/claude-code@2.1.337` and `@fission-ai/openspec@2.3.0`, make sure `node --version` is 22.20.0 or newer, then rerun `node bin/probe.mjs builtin-skills`.
- The `interlock-chain` probe at the new pins belongs to the later change `workflow-probes`. Its answer decides whether the OpenSpec pin stays at 2.3.0 (design D2).
- `add-openspec-arm`, which changes the doctor, should add a row that checks the OpenSpec pin's Node floor (22.20.0 for OpenSpec 2.3.0) both on the doctor's own `PATH` and in the login shell `claude` children start in. This change's setup check covers only the first (design D22 and Risks). The brief, `docs/three-workflow-gaps.md`, does not list this row, so the spec for `add-openspec-arm` must take it from here.
- Archive this change before `add-openspec-arm` is archived, so the living `arm-recipes` spec holds the new pin first.
