## Why

Seven Claude Code workflows (Interlock, mattpocock/skills, pstack, superpowers, spec-kit, plain prompting, plan mode) claim to produce better code. None of them publishes an evaluation of that claim, and the two published head-to-heads are single-run blog posts. The plan in `interlock/docs/notes/2026-10-22-workflow-eval-plan.md` describes a fair comparison: one shared set of requirements, headless runs in isolated repositories, and grading on both process (time, tokens, cost, friction) and outcome (hidden tests, scope, conventions, judged quality). This change builds the harness that runs that comparison. It builds everything except the runs themselves, because the runs cost money and need a disposable runner that does not exist yet.

## What Changes

- A zero-dependency Node ≥ 22 ESM repository (this one, `chronometer`), tested with `node --test`. It copies the Interlock helpers it needs, each with a provenance comment, and imports nothing from Interlock.
- **Run isolation.** Each run gets a fresh `CLAUDE_CONFIG_DIR`, a clean login environment, and a fresh `git init` of the target with no remotes and no shared object store. Pinned CLI version and model are asserted from `system/init`. A guard refuses `bypassPermissions` outside a declared disposable runner.
- **Kettle target.** A snapshot of kettle at `demo-baseline` with the answer key stripped, plus a second snapshot for T9. Kettle-derived files are built from a local kettle checkout into a gitignored cache, never committed.
- **Task catalog.** Ten tasks (T1–T10): an owner-voice brief, a contract, an allowed-paths list, and hidden tests and an oracle patch taken from kettle `4a65c70`. An oracle check refuses any task whose oracle does not pass its hidden tests.
- **Arm recipes.** Seven pre-registered arms (`arm.json`, `setup.sh`, `CLAUDE.append.md`). Each is pinned to a source revision and follows its own README. The scaffold commit is the grading base.
- **Run driver.** `bin/run.mjs` runs the arms × tasks × N matrix one at a time, interleaved by task. It:
  - enforces per-step money, turn and wall-clock caps and a per-phase ceiling;
  - continues steps by one fixed policy: each step's own repeat prompt, or one shared gate answer for every arm;
  - resumes from `results/runs.jsonl`;
  - writes one row per run it starts, with a status and reason from a closed vocabulary and a reason beside every value;
  - keeps a git bundle of each run so the run can be regraded.
- **Process capture.** Parses the `stream-json` events and the final `result` JSON, then recomputes tokens and cost from the transcripts, deduplicated by `message.id`. Also records:
  - tool and subagent counts,
  - friction counters,
  - proof that the arm actually loaded,
  - a leakage audit of the transcripts.
- **Outcome grading.** `bin/grade.mjs` runs deterministic and static graders on checkouts rebuilt from each run's bundle: hidden fail-to-pass, pass-to-pass, integrity, the arm's own suite, scope, conventions, and static deltas. Each task's oracle is graded the same way before any paid run.
- **Judged grading.** `bin/judge.mjs` runs a blind pairwise judge per dimension over stripped diffs, in both presentation orders, plus an absolute 0–10 score with a merge verdict. It also has an opt-in transcript friction read and calibration-agreement scoring against human labels.
- **Report.** `bin/report.mjs` produces per-task and per-arm tables with:
  - pass@1 and pass^k,
  - bootstrap intervals,
  - a paired sign-flip test against the plain-prompting (vibe) arm, with the task as the unit and Holm-adjusted p-values,
  - a quality-versus-cost SVG.
- **Phase 0 probes.** `bin/probe.mjs` implements the five headless probes the plan requires before any matrix cell. They are implemented here but not run.

## Capabilities

### New Capabilities
- `run-isolation`: per-run config directory, clean environment, fresh repository, permission-mode guard, and pin assertions.
- `kettle-target`: building the stripped kettle baseline and T9 snapshots, and materializing kettle-derived task files from a pinned local checkout.
- `task-catalog`: task manifests, briefs, contracts and allowed paths for T1–T10, and the oracle check.
- `arm-recipes`: the seven pre-registered arm definitions, their scaffold step, and the grading base.
- `run-driver`: the matrix, interleaving, caps and ceilings, path discovery, the repeat and gate continuation rules, run outcomes, resume, end-of-run capture, and the run ledger.
- `process-capture`: result and stream parsing, transcript recompute, tool, subagent and friction counts, proof of arm load, workflow evidence, and the leakage and autonomy audit.
- `outcome-grading`: the deterministic and static graders and their criterion records.
- `judged-grading`: the blind pairwise judge, absolute scores, the friction read, and calibration.
- `eval-report`: statistics, tables, and the quality-versus-cost plot.
- `phase-zero-probes`: the five pre-matrix probes.

### Modified Capabilities

None. The repository has no living specs yet.

## Impact

- New code: `bin/`, `lib/`, `arms/`, `tasks/`, `targets/kettle/`, `judge/`, `phases/`, `test/`. No runtime or dev dependencies.
- Reads, never writes:
  - a local kettle checkout (`$KETTLE_REPO`, default `~/IdeaProjects/kettle`) at `demo-baseline` (`18a56de`) and `4a65c70`;
  - the Interlock source at `v1.7.0` (`eff18b6`), for provenance-copied helpers and the review dimension briefs.
- External tools the graders call when present: `claude` 2.1.307, `git`, and `jscpd` 5.4.0, `knip` 6.40.0 and `eslint` 10.12.0 for the static deltas (D11). Arm runs and code-executing graders need a disposable runner (D4).
- Spends nothing when built. Running a phase spends money against the account the auth token belongs to, and the driver will not start a phase without explicit ceilings.
