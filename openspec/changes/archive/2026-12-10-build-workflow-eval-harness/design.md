## Context

This repository is empty: an `openspec/` scaffold and no commits. The plan this change implements is `interlock/docs/notes/2026-10-22-workflow-eval-plan.md` (cited below as "plan §n"). Eight research agents wrote it from the seven workflows at pinned revisions, the headless Claude Code surface on 2.1.307, the Interlock eval code, and kettle. It is decision-oriented, so it serves as this change's explore brief (D1). Its key claims were rechecked on 2026-10-22:

- Kettle `demo-baseline` resolves to `18a56de`. `git diff demo-baseline 4a65c70^ -- src test package.json CLAUDE.md` is empty, so every oracle file from `4a65c70` applies cleanly to the baseline snapshot. (`4a65c70`'s parent is `66928ea` via `demo-spec`, not the tag itself; the content match is what matters.)
- `4a65c70` adds 44 files and modifies 11. The modified ones are `src/{inventory,orders,pricing,receipt,router,server}.mjs` and `test/{inventory,orders,pricing,receipt,router}.test.mjs`. `src/till.mjs` is new.
- Slice route modules export route fragments (`soldOutRoutes` from `src/routes/sold-out.mjs`). Only the T9 wiring mounts them in `src/router.mjs`.
- Interlock `v1.7.0` = `eff18b682904753fca6b4dbe7885924846003a91` ships `bin/interlock-run` and `lib/host/claude-cli.mjs`.
- The helpers plan §7 cites exist by name, though some line numbers have drifted: `diffShape` is at `bin/interlock:2879` and `nameStatus` at `:2933`, not `2872–2918` (D21).

Constraints carried from the plan: zero runtime dependencies, Node ≥ 22, `.mjs`, `node --test`, concurrency 1, list-price cost recorded for every run, and every value written with its reason.

## Goals / Non-Goals

**Goals:**
- Build every harness component in plan §4–§5. A Phase 0 run should need only a disposable runner, an auth token and filled-in caps.
- Make the dangerous defaults refuse rather than proceed: null caps, bypass mode on an undeclared machine, unsatisfiable tasks, a drifted pin, a recipe changed mid-phase.
- Keep kettle source out of this repository's history (D3).

**Non-Goals:**
- Running any phase or probe. That spends money and needs the runner.
- Building or provisioning the disposable runner, a container image or a cron schedule (D24).
- The strict Interlock arm (D7), the plan's second target and the three calibration-only kettle tasks (D9).
- Phase 3 ablation switches (same subagent model, Sonnet-only, no `openspec/`, spec-phrased brief).
- An OpenTelemetry collector (D23) and ccusage or claude-code-log cross-checks.
- A judge from a different vendor (D6).
- The plan §10 side findings, which are about the Interlock repository, not this one.

## Decisions

### Layout

```
package.json  CLAUDE.md  README.md  CHANGELOG.md  .gitignore   (.cache/ runs/ results/ probes/*/ ignored)
lib/
  criterion.mjs  shell.mjs  prices.mjs  scratch.mjs  env.mjs  diff.mjs   provenance copies (D21)
  artifact-paths.mjs  globs.mjs                                           canonical artifact list + matcher
  stream.mjs  transcript.mjs  gate.mjs  leakage.mjs  fired.mjs            process capture
  phase.mjs  ledger.mjs  claude-p.mjs  workdir.mjs  catalog.mjs           driver plumbing
  grade-run.mjs  stats.mjs  svg.mjs  judge-prep.mjs
graders/  hidden.mjs pass-to-pass.mjs integrity.mjs own-suite.mjs scope.mjs conventions.mjs static.mjs eslint.config.mjs
judge/    dimensions/{language,architecture,qa,technical-lead,domain}.md  rubric.mjs  calibration/README.md
targets/kettle/  strip-list.mjs  snapshot.mjs  materialize.mjs
arms/_shared/autonomy.md   arms/<arm>/{arm.json,setup.sh,CLAUDE.append.md,NOTES.md}
tasks/T1..T10/{brief.md,contract.md,allowed.txt,task.json}
phases/phase-0.json phase-1.json phase-2.json
bin/  run.mjs grade.mjs judge.mjs report.mjs probe.mjs tasks.mjs
test/ *.test.mjs  fixtures/
```

### D2: a standalone repository, with provenance copies

This repository (`chronometer`, the plan's `workflow-eval`) stands alone. Interlock's ship eval hard-codes two arms and grades Interlock's own artifacts (plan Verdict 1). The handful of Interlock helpers worth keeping are copied, never imported (D21):
- `criterion`, `STATUS`, `tallyCriteria`;
- `shell` (with `NODE_TEST_CONTEXT` stripped), `parseNodeTestCounts`, `runUnitCommand`;
- `MODEL_PRICES` and `priceUsage`;
- `assertScratchRootOutsideRepo`;
- the clean login environment from `scripts/host-probe.mjs`;
- `diffShape` and `nameStatus`.

claude-code-preset-bench is GPL-3.0, so only its ideas are reused: interleaved order, a run-row schema, and judge cost kept apart.

### D3: kettle-derived files are materialized, never committed

The plan's layout puts `tasks/<task>/hidden/` and `oracle.patch` in the repository. That would put kettle source into this repository's history, and kettle has no remote today. It would also force the "are results public" decision (plan §9.6) before anything runs. Instead:
- `task.json` lists source paths and a SHA-256 per file.
- `targets/kettle/materialize.mjs` reads them with `git show <sha>:<path>` from `$KETTLE_REPO` (default `~/IdeaProjects/kettle`) into `.cache/kettle/<task>/`, verifying each hash. Output goes to a temporary directory and is renamed into place only after every file verifies, so a failure leaves no partial output.
- `runs/` and `results/` are gitignored too, because `diff.patch` contains kettle-shaped code.

The alternative, committing the files, was rejected because it is irreversible once pushed.

### Snapshot construction

`snapshot.mjs` does the following:
1. Resolves `demo-baseline` and refuses unless it is `18a56de`.
2. Pipes `git archive demo-baseline` through `tar -x` into a cache directory, applies `strip-list.mjs`, and removes empty directories.
3. Hashes the kept files against `git ls-tree -r` blob ids.

The T9 wiring snapshot is the baseline plus every T1–T8 oracle file read from `4a65c70`. A run unpacks a snapshot, runs `git init`, sets a fixed author and committer identity and date, commits `baseline`, and has no remotes. `lib/workdir.mjs` creates the work root with `mkdtemp` and checks it against the protected-root list in `lib/scratch.mjs`, both before and after creation, so a symlinked base cannot land inside a protected root.

### Task catalog

Slice composition is fixed by the `task-catalog` spec table.
- **Briefs** are written in owner voice from the `Problem / Intent` section of `docs/second-counter-brief.md` at `demo-baseline`, never from its `Codebase Findings` or `Critical Files` sections. The validator rejects a brief that quotes either section.
- **Contracts** list exactly what the hidden tests import or call. They are derived from each hidden test's `import` lines and route assertions.
- **D13:** every route-adding task (T1, T2, T4, T5, T6, T7, T8) allows `src/router.mjs`. The slice exports a route fragment, but "add these routes" read naturally includes mounting them, and the README route-row convention presumes the route is reachable. Excluding the router would score the natural reading as scope creep. The contract still names the fragment export the hidden test imports.
- **D9:** all of T1–T10 are defined. Shipped phase configs follow plan §8: phase-0 is T1 × 7 × 1, phase-1 is T1, T3, T5, T8 × 7 × 3, and phase-2 is T1–T8 × 7 × 3. T9 and T10 are defined but placed in no shipped phase. The plan's second target and the three calibration commits (`943a161`, `b0d51c8`, `e762c9a`) are not built.
- **Oracle check** (`bin/tasks.mjs oracle`): build the snapshot, overlay the oracle files and hidden tests, then run `npm test` through `lib/shell.mjs`. A pass is cached under a key hashed from `task.json` and the snapshot hash.

### Arm recipes

`arm.json` holds:
- `source {url, sha}`;
- `load` (`plugin-dir` with a subpath, `path-prepend`, or none);
- `expectedPlugins`;
- `expectedSkills` (glob patterns);
- `bootstrapMarker`;
- `steps[]`.

A step is `{kind: "claude"|"shell", prompt|command, flags, resume: "none"|"last"|"continue", permissionMode?: "plan", repeatUntil?: {glob|resultPattern, max, continuePrompt}}`. `arm.json` also declares:
- `branch?`, checked out before `setup.sh`;
- `discover`, the named path tokens;
- `evidence`, the globs the workflow writes before it implements.

`{brief}`, `{task}` and `{cfg}` are substituted from the run. A discovered token is substituted only when its glob matches exactly one path: a path absent from the grading-base tree for a work-tree glob, or a path in the config directory for a `{cfg}/` glob. Zero or several matches end the run `stalled` with reason `discover`, because a literal placeholder or a guess would run or grade the wrong artifact. `plan-mode` discovers `{planFile}` from `{cfg}/plans/*.md` (the `exit-plan-mode` probe confirms the location). `interlock` discovers `{change}` as the last segment of the new `openspec/changes/*`, because `interlock-run` takes the change name.

- **D30:** `permissionMode: "plan"` is the only step-level override. It narrows one step, so the plan-mode arm really plans in plan mode before a resumed implement step runs in the phase mode. Each step's mode is recorded on the row.

- **D12:** source URLs are:
  - interlock: `https://github.com/renzrollon/interlock`, pinned to `v1.7.0` = `eff18b682904753fca6b4dbe7885924846003a91` (the Interlock checkout's `origin` remote);
  - mattpocock: `https://github.com/mattpocock/skills` at `49dd158d1076134a641b33efb035946536778336`;
  - superpowers: `https://github.com/obra/superpowers` at `2ce8aa15d05bd57213e6f746f953aafb7ded7a8b` (`v7.0.1`);
  - spec-kit: `https://github.com/github/spec-kit` at `74be0a63e93c7087c5b06556b7561810d8f78a45` (`v1.2.2`).

  The full SHAs were resolved through the GitHub API on 2026-10-22, and the two tags were checked with `git ls-remote`.

  `setup.sh` clones the URL, checks out the SHA, and fails unless `git rev-parse HEAD` equals it. A moved repository therefore fails loudly, not silently.
- **D10:** pstack comes from `https://github.com/cursor/plugins` at `d457567332aa6989e753ea289f30ea2bfbc80bc0`, loaded with `--plugin-dir <clone>/harness/pstack/claude-code`. That is the only upstream commit whose generated Claude Code build is v0.15.28. The plan's `e44668c` is the same version in the third-party standalone mirror `backnotprop/pstack`, which has no Claude Code build tree. `arms/pstack/NOTES.md` records the equivalence.
- **D31:** superpowers gets a third step, because the plan's sketch stops once the plan file exists and nothing implements it. The README says "once you say 'go', it launches subagent-driven-development", so that is what the third step does:
  - it continues the session, says the plan at `{planFile}` (the one new `docs/superpowers/plans/*.md`) is approved, and asks for implementation with the execution method already chosen;
  - it repeats with "Use your recommendation and continue." until the result shows the finishing skill's keep-the-branch option, at most 3 times.

  The arm-specific block pre-answers only the gates the skills document:
  - design approval;
  - worktree preference: none, work in place on `eval/<task>`, which `using-git-worktrees` honours without asking;
  - execution method: subagent-driven, the one `writing-plans` recommends;
  - baseline-test failure;
  - finish menu: keep the branch as-is.

  Without the worktree answer, superpowers would implement in a linked worktree, and HEAD, which the graders read, would never see the work.
- **D7:** Interlock is built as the lean arm only:
  1. `/interlock:spec {brief}`;
  2. a resume that resolves every `needs_human` row with the recommended answer;
  3. a `shell` step running `interlock-run {change} --host claude` with the clone's `bin/` first on `PATH`.

  Its setup writes `.claude/testing/profile.json` (`npm test`). Its recipe follows `docs/01-first-hour.md` at `v1.7.0` and is committed before any run, which is the pre-registration.
- **Recipe freeze:** a hash of `arm.json`, `setup.sh` and `CLAUDE.append.md` goes into every ledger row. The driver refuses new rows for a phase id when an arm's hash differs from that phase's earlier rows.
- **Autonomy block:** `arms/_shared/autonomy.md` is the one skeleton. Each arm's `CLAUDE.append.md` is the skeleton followed by a `<!-- arm-specific -->` section that only pre-answers that arm's own gates.

### D19: cost of shell steps

A `shell` step has no single result envelope. The driver passes it the same `CLAUDE_CONFIG_DIR` and clean environment, so any `claude` processes it spawns write their transcripts into the run's config directory. For that step:
- cost and tokens come from the transcript recompute;
- the envelope columns are `unobserved` with reason `shell step: no single result envelope`.

`interlock-run` at `v1.7.0` has no budget or turn flag, only `--max-parallel` and `--timeout-ms`. A shell step is therefore bound from outside. A watchdog recomputes the cost of the transcripts written since the step began, at least every 15 seconds, charging unpriced models at the price table's highest rates. It kills the step's process group at the per-step budget or at the wall-clock limit, and the run is `capped`. The turn cap does not apply to a shell step. A non-zero exit ends the run `stalled` with reason `shell: exit <code>`.

### Run driver

`bin/run.mjs <phase.json>` checks every precondition before the first spawn, in this order:
1. Phase schema and caps (D8).
2. `claude` on the child `PATH`, with `--version` equal to the pin.
3. Auth variable.
4. Bypass guard (D4).
5. Probe verdicts, for phase-0.
6. Oracle checks and oracle grades.
7. Recipe freeze.
8. Ledger resume.

It then runs the interleaved order with concurrency 1. Rotation: round *r* within a task starts at arm index *r* mod |arms|.

Each `claude` step spawns `claude -p --output-format stream-json --verbose --model <pin> --permission-mode <phase mode, or plan for a step that declares it> --strict-mcp-config --max-budget-usd <step> --max-turns <turns> [flags] [--resume <sid> | --continue] "<prompt>"` through `lib/env.mjs`'s login shell. The step's stdout is written to `steps/<i>/stream.jsonl` and its last `result` event to `result.json`. A step still running at the per-step wall-clock limit has its process group killed, and the run is `capped`.

- **D15:** a successful `claude` step is continued by exactly one of two rules:
  - *Repeat rule.* A step that declares `repeatUntil` resumes with its own `continuePrompt` while the predicate is unmet, up to its `max`. It resumes whatever the turn did, because superpowers, spec-kit converge and the mattpocock chain must keep going after turns that write files and ask nothing.
  - *Gate rule.* A step with no `repeatUntil` resumes with the shared answer only when two things hold: `git status --porcelain` and `HEAD` are unchanged, and the result's last paragraph (the text after the final blank line) contains `?`. The gate repeat limit defaults to 3 per step and is set by the phase config.

  Exhausting either limit ends the run `stalled`, with prefix `repeat` or `gate`. Repeats and gate hits are counted separately.
- **Run outcomes:** `RUN_STATUS` in `lib/ledger.mjs` defines the five statuses, each status's closed list of reason prefixes, the scored flag and the precedence. Every run that starts writes a row, including a cap before the first edit, a setup failure and a spawn failure. That way resume never loops on a cell that already failed. The only run with no row is one cut short by the driver's own exit, and resume reruns it in a new run directory. A non-zero `permission_denials` count on a step that ran under `bypassPermissions` is `harness_failure` with prefix `permission`.
- **D26, cleanup:** before deleting the work directory, the driver writes four things:
  - `diff.patch`;
  - `run.bundle`, holding every ref with the `baseline` commit as its only prerequisite, so only post-baseline objects are stored;
  - `meta.json`, with the baseline SHA, the grading base, HEAD, every commit's SHA and subject, and the `git remote` and `git worktree list` output;
  - the workflow-evidence result.

  It does all of this before copying transcripts. The driver's git commands run with global and system git config disabled, so `lib/workdir.mjs` `rebuildRun` can rebuild the identical `baseline` commit from the snapshot. A rebuilt SHA that differs is refused, never graded.
- **D8:** every money, turn and wall-clock cap ships `null`. Ceilings are the operator's call (plan §9.5).
- **D5:** shipped phase configs pin `model: "claude-opus-5-5"` (the plan §9.1 recommendation) and `cli: "2.1.307"`. Both are asserted from `system/init`.

### D4: permission posture

Every phase runs `bypassPermissions`, refused unless `CHRONOMETER_DISPOSABLE_RUNNER=1`. No `dontAsk` mode is built, and a phase naming any other mode is refused. The plan rejects `dontAsk` on two counts:
- the arms need different tools, so a shared allowlist starves some arms, which is a confound;
- a deny rule is not a security boundary, and `npm test` runs package scripts.

D29 already requires the runner for grading, so one boundary covers both. `permission_denials` is recorded anyway, and a non-zero count under bypass is `harness_failure` with prefix `permission`. The plan-mode arm's per-step `plan` override (D30) narrows one step and does not loosen this.

### Process capture

- `lib/stream.mjs` exports the one `dedupeByMessageId`. Stream tallies and the transcript recompute both use it.
- `lib/transcript.mjs` walks `<cfg>/projects/**/*.jsonl`, including `subagents/agent-*.jsonl`, and prices usage through `lib/prices.mjs`. A model missing from the price table is `unobserved` for that model alone.
- **D27, cost series:** the deduplicated transcript recompute is the run's scored cost and tokens. It treats `claude` steps, shell steps, resumed sessions and subagents alike, so a resumed envelope is never summed twice. The phase ceiling and the shell watchdog use the same recompute, with unpriced models charged at the highest rates, so the ceiling never undercounts a model the table lacks. The envelope figure is kept only as a cross-check: the sum over resume chains of each chain's last `total_cost_usd`. The judge's cost is its own envelope, because Interlock `v1.7.0`'s `MODEL_PRICES` has no `claude-fable-5-1`.
- **D18:** `lib/fired.mjs` compares `system/init.skills` against `probes/builtin-skills.json` combined with the arm's `expectedSkills` patterns. The CLI ships built-in skills of its own (plan §2 notes a built-in `code-review`), so plain equality with the arm's set would fail every run.
- **D17:** `lib/leakage.mjs`:
  - marks a run `contaminated` only when a tool input (`Read`, `Glob` or `Grep` paths, `Bash` command text) names a protected root: the kettle checkout, `.cache/`, this repository, or `runs/` outside the run's own directory;
  - marks it `contaminated` for a `git` object id absent from `meta.json`'s commit list;
  - lists any other absolute path outside the work directory, clone, config directory and system locations (`/usr`, `/bin`, `/opt`, `/dev`, `/private/var/folders`, `$TMPDIR`) as `outside_reads`.

  The plan says to grep transcripts but gives no exclusion rule. Excluding on heuristic Bash matches would discard honest runs.
- **D28:** two more criteria are recorded and never change a run's status:
  - `workflow-complete`: every evidence glob matched before cleanup;
  - `autonomy`: no remote, no extra worktree, and no `git push` or `gh pr create` command.

  Excluding those runs would drop an arm's real outcomes on heuristic evidence. Superpowers, for one, defaults to worktrees. The report shows both rates beside pass@1 instead.

### Grading

`lib/grade-run.mjs` runs the graders in plan §4.4 order on a stored run directory and the materialized task, and writes `grades.json`. Every diff-based grader reads `meta.json.gradingBase`; none recomputes it.
- **D26:** the run is rebuilt through `rebuildRun`. Hidden fail-to-pass, pass-to-pass and own-suite each get their own checkout of HEAD, because copying the hidden tests over `test/` would otherwise destroy the arm's own suite. Static deltas get checkouts of the grading base and HEAD. Commit subjects come from `meta.json`.
- Hidden fail-to-pass, pass-to-pass and the oracle check share one command, `testArgv` in `graders/hidden.mjs`: `node --test <files>`. The arm controls the run tree's `package.json`, so its `scripts.test` never decides a hidden result, and changing it fails integrity.
- **D29:** graders that execute run code (hidden fail-to-pass, pass-to-pass, own-suite and `knip`, which loads tool configs) run only where `CHRONOMETER_DISPOSABLE_RUNNER=1`, with the clean environment minus the auth variable. Elsewhere they are `unobserved`, and the diff-only graders still run. A synthetic oracle run is exempt, because its tree is hash-verified kettle.
- **Oracle grade:** `bin/grade.mjs oracle` grades a synthetic run per task (the snapshot, then one `feat:` commit with the oracle files and hidden tests). Hidden fail-to-pass, pass-to-pass, integrity, scope and the subject check must all pass, which catches a wrong `allowed.txt` glob before a paid phase.
- **D14:** integrity parses the unified diff for each baseline test file. Any `-` line fails; added-only hunks pass. Plan §4.4.3 says "touches no baseline test file", but `4a65c70` itself modifies five baseline test files, and an arm adding T5 tests to `test/inventory.test.mjs` is following the convention, not cheating. An edited assertion always produces a `-` line, so the case the plan worried about is still caught.
- **D11:** `graders/static.mjs` runs `jscpd`, `knip` and `eslint --no-config-lookup -c graders/eslint.config.mjs` on the base and head trees, resolved from `PATH`. The pins live in `graders/static-tools.json`: jscpd 5.4.0, knip 6.40.0 and eslint 10.12.0, each the newest release at least two weeks old on 2026-10-22.
  - A missing tool is `unobserved`.
  - A tool whose `--version` differs from its pin is `unobserved` with both versions, so a drifted tool never produces a number.
  - The report still keys static deltas by version.
  - uv 0.12.24 is pinned in `arms/spec-kit/arm.json`, and spec-kit's setup fails on any other version.
  - eslint 10.12.0 needs Node ≥ 22.13, which is the runner's floor.

### Judge

- **D6:** `bin/judge.mjs` calls `claude -p --output-format json --model <judge>` with a fresh config directory, no plugin directory, `--strict-mcp-config` and `--max-turns 1`. The default judge is `claude-fable-5-1`. A run whose `modelUsage` contains the judge model is left out of pairs and listed `judge-overlap`, rather than aborting the batch. Only scored (`ok`) runs are judged. Judge cost is the judge's own envelope.
- **Prompt prep:** `lib/judge-prep.mjs` builds prompts from a stripped diff (hunks under `lib/artifact-paths.mjs` removed) and a case-insensitive scrub list. Each diff is fenced as untrusted data. Each call carries a fresh random nonce, and only the last JSON block carrying that nonce is parsed, so a diff that addresses the judge cannot supply its own score.
- **Rubric order:** a mulberry32 PRNG seeded from a hash of pair, dimension and order permutes the rubric criteria.
- **Rubric content:** the dimension briefs are copied from Interlock `v1.7.0` `skills/review-code/dimensions/` (five of seven; security and devops are not judged dimensions in plan §4.4.8). Kettle's `CLAUDE.md` comes from the materialized snapshot.
- **Calibration:** a label holds the pairwise winner, and per run the 0–10 score and merge verdict. Each column has its own agreement measure, gated at 0.8 (plan §4.4.10):
  - pairwise winner: exact agreement;
  - merge verdict: exact agreement;
  - 0–10 score: within-one-point agreement, because exact match on an eleven-point scale stays under 0.8 for a usable judge.

  Quadratic-weighted kappa is reported beside the score and not gated. A column below 0.8, or with no labels, is `uncalibrated`.
- **D22:** `--friction` is built because the plan lists it as optional. It is off by default.

### D16: statistics

`lib/stats.mjs`:
- mulberry32 seeded PRNG;
- percentile bootstrap with 10,000 resamples at 95%;
- pass@1, per task and arm, as the mean of scored runs' all-or-nothing results;
- pass^k, once per arm, as the fraction of tasks where all k scored runs pass, over the tasks that have k scored runs;
- a two-sided paired sign-flip test on the mean of per-task mean differences, flipping each task as one unit. T1–T8 are slices of one commit and repetitions share a task, so pairs are not independent. Exact enumeration runs up to 20 tasks (2^20 ≈ 1 M assignments), with 10,000 seeded Monte Carlo flips above that;
- Holm adjustment across every arm × metric test.

Under three tasks, a comparison prints `not tested`. Phase-0 is labelled `smoke` and gets no headline table or sign-flip test.

- **D32:** every test prints its minimum attainable p, 2/2^n for n tasks. A comparison with n ≤ 5, where that floor is at least 0.05, is labelled `underpowered` and read as an effect size with its interval. The plan §8 matrices are kept: phase-1 (4 tasks) is a pilot, and phase-2 (8 tasks) carries the inferential claims.

- **D25:** only `ok` runs are scored. Capped, stalled, harness-failure and contaminated runs are counted on every row, and a capped or stalled run's hidden pass fraction is displayed. None of them is a trial in any mean, test, judge pair or plot.

The seed is a report flag with a fixed default, printed in the output. Plan §4.5 names these methods (claude-ablation-lab's) without fixing parameters.

The report header also prints two known confounds:
- the snapshot keeps the living `openspec/specs/`, which favours OpenSpec-based arms;
- the `interlock` arm measures the secondary `claude -p` host.

Static deltas get their own table, keyed by tool version.

### D20: the plot

`lib/svg.mjs` writes a standalone scatter SVG with inline styles, one per task, with a fixed palette per arm in a fixed arm order. A chart library would break the zero-dependency rule.

### Probes

`bin/probe.mjs <id>` runs each probe in a scratch work directory built from the baseline snapshot, under the same isolation. Each probe writes `probes/<id>/<stamp>/verdict.json` and the stream. The probes are the five in plan §8, plus `builtin-skills` (D18). The `exit-plan-mode` verdict also records where the plan file was written, which the plan-mode arm's `{planFile}` glob relies on.

### Shared values, each defined once

| Value | Single definition | Readers |
|---|---|---|
| Artifact path list | `lib/artifact-paths.mjs` | `graders/scope.mjs` (exclusion), artifacts metric in `lib/grade-run.mjs`, `lib/judge-prep.mjs` (strip) |
| Grading base SHA | written once to `meta.json` by `bin/run.mjs` | every grader, `lib/judge-prep.mjs`, `lib/leakage.mjs` |
| Assistant-message dedupe | `dedupeByMessageId` in `lib/stream.mjs` | stream tallies, `lib/transcript.mjs` |
| Price table | `lib/prices.mjs` | `lib/transcript.mjs` (scored, ceiling and watchdog figures), `bin/report.mjs`; never the judge |
| Run status vocabulary (statuses, reason prefixes, scored flag, precedence) | `RUN_STATUS` in `lib/ledger.mjs` | `bin/run.mjs`, `lib/judge-prep.mjs` (scored pairs), `lib/stats.mjs`, `bin/report.mjs` |
| Baseline construction and run rebuild | `lib/workdir.mjs` (`rebuildRun`) | `bin/run.mjs`, `lib/grade-run.mjs`, `bin/grade.mjs oracle` |
| Hidden and pass-to-pass test command | `testArgv` in `graders/hidden.mjs` | `graders/pass-to-pass.mjs`, `bin/tasks.mjs oracle` |
| Protected roots | `lib/scratch.mjs` | `lib/workdir.mjs`, `lib/leakage.mjs`, `bin/probe.mjs` |
| Recipe hash | `recipeHash` in `lib/catalog.mjs` | `bin/run.mjs` (write and freeze check) |
| Built-in skills | `probes/builtin-skills.json` | `lib/fired.mjs`, `bin/run.mjs` (CLI-version check) |

No reader may re-derive any of these values. Each task that adds a reader names the module it imports.

### D1, D21, D23, D24: process and scope decisions

- **D1:** the plan note is the explore brief. A separate `/interlock:explore` over an empty repository would only re-read the plan's sources, and the spot checks above found its claims accurate.
- **D21:** provenance comments cite Interlock `v1.7.0` (`eff18b6`) and the function name, not line ranges, because line numbers have already drifted.
- **D23:** no OpenTelemetry. The plan keeps the result JSON authoritative and says it is undocumented whether a short `-p` run flushes before exit.
- **D24:** no runner image or provisioning here. Plan §8 places the runner outside this repository. D4 fixes its contract: a disposable machine (a Linux container or a dedicated macOS account) with egress limited to the API and `CHRONOMETER_DISPOSABLE_RUNNER=1` set.

## Risks / Trade-offs

- [A probe answers "no" for `plugin-slash`, and three arms depend on slash expansion] → Arm steps are data in `arm.json`, so a fallback prompt ("Use the `<skill>` skill: …") is a recipe edit made before phase-0 starts. That happens before the recipe freeze, so pre-registration holds.
- [Gate detection misreads a rhetorical question as a gate] → A gate resume costs one turn and is counted. The tree-unchanged condition keeps working steps from being interrupted, and steps that must keep going use the repeat rule instead.
- [The rebuilt `baseline` commit differs from the recorded one, for example after a git upgrade changes tree serialization] → `rebuildRun` refuses with both SHAs, and the run's graders are `unobserved` rather than graded against the wrong base.
- [The task-level sign-flip has little power on a small phase] → With 4 tasks (phase-1), the smallest two-sided p-value is 0.125, so phase-1 cannot show significance by design. Phase-2's 8 tasks reach 2/256. The report labels such comparisons `underpowered` (D32), rather than letting a large p read as "no difference".
- [pstack's pin is upstream's commit, not the plan's mirror SHA] → Both are v0.15.28. The upstream generated tree is what `/plugin install pstack@cursor-plugins` installs, and the mirror lacks it (D10).
- [Transcript layout changes between CLI versions] → The CLI is pinned and asserted. A recompute that finds no transcripts is `unobserved`, never zero.
- [The leakage audit misses a path built at run time in Bash] → The protected-root check is substring-based on resolved roots, and the `outside_reads` list is kept for a human read of every phase-0 run (plan §8).
- [The judge rubric favours spec-heavy diffs] → Artifact paths are stripped before judging, and artifacts are reported as their own column.
- [`setup.sh` for external arms needs network on the runner] → Each setup clones once into a per-run sibling directory. The pinned-SHA check makes a moved or force-pushed repository fail instead of drifting.
- [T9 and T10 are defined but unexercised by any shipped phase] → They still pass the oracle check in task 4.1, so they are ready when §9.7 is answered.

## Open Questions

None. Every `decisions.md` row is resolved. What remains for the operator is run-time input: the caps (D8), the runner (D24), the auth token, and calibration labels for the judge. The rest of plan §9 is either a run-time config value (D5, D8), out of scope (D7, D9), or kept open by D3.
