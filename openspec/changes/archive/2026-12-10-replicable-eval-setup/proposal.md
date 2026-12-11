## Why

The only start-to-finish way to run chronometer today is `docs/workflow-test-plan.md` §1, and it only works for one person on one Mac. It uses `/Users/caro`, `~/IdeaProjects`, a darwin-arm64 Node tarball, `sysadminctl` and `caffeinate`, and it copies the operator's working tree, uncommitted edits included, into a second account with `tar`. Neither chronometer nor kettle has a git remote. No single command says whether a machine is ready to run a phase. Nothing written answers four questions a new operator asks: when the eval runs relative to the workflow being evaluated, how to read the output, what to delete afterwards, and whether kettle needs resetting. A result nobody else can reproduce is a weak result, so the runbook has to work for someone who is not the author, on a machine and an OS user that are new.

## What Changes

- **Operator guide.** `docs/operator-guide.md` becomes the single path from nothing to a cleaned-up machine, in this order:
  1. Get the code: clone chronometer and the target repo from GitHub, with the kettle refs a clone must hold, and leave no stored credential behind.
  2. Install the pinned tools, with one copy-paste block for a dedicated macOS account and one for a fresh Linux machine or user.
  3. Prove the runner is ready.
  4. Run a phase. This step says that the driver itself runs each workflow, so nothing is implemented in the target repo by hand, before or after.
  5. Read the results: the report sections, the ledger row, each criterion and its reason.
  6. Clean up and uninstall.

  `README.md` "Run order" and `docs/workflow-test-plan.md` §1 point to it instead of carrying their own copy.
- **Runner doctor.** `node bin/doctor.mjs [phase]` checks every runner requirement without calling a model. It prints one row per requirement, each `pass`, `fail` or `unobserved` with a reason, and exits non-zero when any row fails. It reports every problem in one pass, and it resolves `PATH` tools through the same login shell the runs use. Egress checks run only with `--network`.
- **Results summary.** `node bin/summary.mjs <phase>` prints each run's outcome, process and judge lines. It replaces the long `node -e` one-liners in the current runbook, and it prints `unobserved` with a reason where those printed `null`.
- **Harness cleanup.** `node bin/clean.mjs` lists the harness's leftover scratch directories and, with `--state`, its `.cache/`, `runs/`, `results/` and `probes/*/`. It deletes only with `--yes`. It never touches the target checkout or anything outside its known patterns.
- **Docs-drift test.** A test fails when the guide stops naming a pin the code holds: the phase CLI pin, uv, the static tools, the Node floor and the kettle refs.

No change to the driver, graders or phase files. The only recipe edit is the interlock arm's OpenSpec pin (D3). No runner image (design D24 of `build-workflow-eval-harness` stands).

## Capabilities

### New Capabilities
- `runner-lifecycle`: proving a disposable runner meets the contract before a phase (`bin/doctor.mjs`), and removing what the harness left on it afterwards (`bin/clean.mjs`).
- `results-summary`: a per-run, plain-text reading of a phase's ledger rows and judge files (`bin/summary.mjs`).
- `operator-guide`: the documented path a new operator follows, and the guarantee that it names the pins the code enforces.

### Modified Capabilities
None. `openspec/specs/` is empty: `build-workflow-eval-harness` is complete but not archived, and this change adds no requirement to its capabilities.

## Impact

- New: `bin/doctor.mjs`, `bin/summary.mjs`, `bin/clean.mjs`, `docs/operator-guide.md`, `test/doctor.test.mjs`, `test/summary-clean.test.mjs`, `test/operator-guide.test.mjs`, and stub tools under `test/fixtures/bin/` (`uv`, `openspec`, `jscpd`, `knip`, `eslint`).
- Edited: `README.md` (run order and pins point to the guide), `docs/workflow-test-plan.md` (§1 points to the guide; the one-liners give way to `bin/summary.mjs`).
- Reused, not changed: `lib/phase.mjs` checks, `lib/env.mjs` `loginShellArgv`, `lib/scratch.mjs` protected roots, `lib/ledger.mjs` `readRows`, `bin/judge.mjs` readers, `bin/probe.mjs` gates, `graders/static.mjs` `STATIC_TOOLS`, `targets/kettle/git.mjs` `resolveCommit`.
- Dependencies: none added. Node ≥ 22 standard library only.
- Prerequisite, done: `docs/workflow-test-plan.md`, `phases/plan-mode-*.json` and the harness edits the runbook relies on are committed as `99886b3` (D2). `docs/task-requirements.md` is gitignored (D24).
- Recipe: the interlock arm pins `openspec` 1.15.0 in `arm.json` and enforces it in `setup.sh` (D3). That is allowed before any interlock row exists.
