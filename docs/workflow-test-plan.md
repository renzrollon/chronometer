# Workflow test plan

Setup, run order, reading the results and cleanup are in [`docs/operator-guide.md`](operator-guide.md). The guide is written around the next run, the spec-backed phases; to run the plan-mode pair, use the same steps with `plan-mode-smoke` and `plan-mode-vs-vibe` as the phases. This file holds what is specific to plan-mode (§1) and the reference behind the guide.

§2 to §6 are reference: what the runner must satisfy, what each other arm does, and what to check after a run. You don't need them to finish the guide.

Read with `README.md` (the reference for the driver, outcomes and caps) and `openspec/changes/archive/2026-12-10-build-workflow-eval-harness/design.md` (the decisions). Line numbers are as of commit `15314bf` plus the 2026-10-22 review's fixes.

## 1. Run plan-mode: the plan-mode checks

The tasks are kettle T1, T3, T4, T5 and T8. T4 is the pickup board, the catalog's one HTML page, so the comparison covers a UI task. The work-repo-a and work-repo-b tasks in `docs/task-requirements.md` §7 cannot run yet, because they need the harness changes in its §8.

Every shared step lives in the guide. This table maps the steps that other parts of this file refer to:

| Step | What | Where |
|---|---|---|
| 1 | Get a long-lived token | guide, "What you need" |
| 2 to 4 | Create the runner account, install the tools, get the code, set the token | guide §1 and §2 |
| 5 | Check the runner | guide §3: `node bin/doctor.mjs phases/plan-mode-smoke.json` |
| 6 | Build and prove the tasks | guide §2: the setup script does it |
| 7 | Probes | `builtin-skills` as in guide §3, then `node bin/probe.mjs exit-plan-mode --max-budget-usd 2 --max-turns 10`, plus the check below |
| 8 | Smoke run: one plan-mode run on T1 | guide §4, plus the gate below |
| 9 | Comparison run: `plan-mode-vs-vibe`, 30 runs | guide §4 |
| 10 | Judge and report | guide §4 |
| 11 and 12 | Bring the results back, read the scores | guide §5 |
| 13 | Delete the runner account | guide §6 |

### Step 7. The probe check

After `node bin/probe.mjs builtin-skills --max-budget-usd 1 --max-turns 2` and `node bin/probe.mjs exit-plan-mode --max-budget-usd 2 --max-turns 10`, read `probes/exit-plan-mode/*/verdict.json`:
- `answer` starts with `denial:` or `no denial:`;
- the evidence includes a `plan-files` line that names a `plans/….md` file;
- "continued for N more assistant turns" shows an N well below 10.

Any other answer: see "When a step fails" at the end of §1.

### Step 8. The smoke gate

```sh
runner$ caffeinate -i node bin/run.mjs phases/plan-mode-smoke.json
runner$ node bin/summary.mjs plan-mode-smoke
```

`phases/plan-mode-smoke.json` holds the caps: $10 and 200 turns per step, 45 minutes per step, $30 for the whole phase. Go on to the comparison run (step 9) only when all three hold:
- the status is `ok`;
- `steps plan -> bypassPermissions` appears;
- the hidden tests show a number out of 9.

Anything else: see "When a step fails" at the end of §1.

### Step 10. Per-run lines

After the judge and the report, print the per-run process, outcome, judge and friction lines for the comparison:

```sh
runner$ node bin/summary.mjs plan-mode-vs-vibe
```

It replaces the two inline scripts the earlier version of this plan used. A run that was not judged prints `not judged (<status>)`, and a missing value prints `unobserved` with its reason.

### When a step fails

The guide's "When a step fails" is keyed by doctor row id and covers the account, tools, profile, token and network. These rows are specific to plan-mode. Whenever the fix is a change to the harness or to an arm's recipe, it gets its own phase id, so no finished row is ever overwritten.

| Where | What you see | What it means | Do this |
|---|---|---|---|
| Step 6 | any command fails, or `fail` is not 0 | the harness or the kettle copy is broken; nothing was spent | report the output |
| Step 7 | `answer` is `never called`, or no `plan-files` line names a file | plan mode under `-p` does not behave as the recipe assumes | stop and report `verdict.json`; the recipe changes before step 8 |
| Step 7 | `continued for N more assistant turns` with N close to 10 | a denied `ExitPlanMode` makes the model loop | same as the row above |
| Step 8 | `stalled (discover: {planFile} matched 0)` or `matched 2` | the plan file was not where the recipe looks, or there were two | report the row from `node bin/summary.mjs plan-mode-smoke` |
| Step 8 | `capped (…)` | step 1 hit 200 turns or $10 (estimate) | report the row |
| Step 8 | `harness_failure (permission…)` | the move from plan mode to bypass did not carry over | report the row |
| Step 8 | `harness_failure (pin…)` | the CLI updated itself | the doctor's `tool.claude` and `env.updates-off` rows, then rerun step 8 |
| Steps 7 to 10 | `usage limit at …` and exit code 75 | your plan's window or weekly limit was reached; no row was written | wait for the reset, then rerun the same command |
| Steps 7 to 10 | `harness_failure (subtype: success with is_error …)` or an authentication error | the token expired or the API refused | make a new token, `export` it in the runner window, then rerun the failed command |
| Step 9 | some runs are `stalled` or `capped` | a finding, not a breakage: the report counts them separately and never scores them | carry on to step 10 |
| Step 9 | the driver stops with the ceiling reached | the $310 estimate cap was hit | step 10 with `--partial` on the report command |

## 2. What the runner must satisfy

The guide (§1 to §3) builds a runner that meets every row, and `node bin/doctor.mjs` checks them. The doctor row id is beside each requirement. This table says what each row protects, for the other arms and for anyone building a different runner. The doctor also reports `phase.config`, `phase.probes` and `phase.builtin-skills` for the phase you give it.

| # | Requirement | Doctor row | Check | Expected | Why |
|---|---|---|---|---|---|
| 1 | A disposable machine | `account.other-homes` | `ls /Users/<you>` as the runner | `Permission denied`: the guide's separate standard account, deleted in guide §6 | every arm runs under `bypassPermissions` and executes arm-written code (D4, D29) |
| 2 | Not root | `account.not-root` | `id -u` | non-zero | Claude Code refuses `--permission-mode bypassPermissions` as root unless `IS_SANDBOX=1`, and the driver does not pass that variable |
| 3 | A clean login profile | `env.login-clean` | `env \| grep -E '^(ANTHROPIC_\|CLAUDE_\|GH_\|GITHUB_)'` | only the token, and no git-host token | every child is spawned through a login shell (`lib/env.mjs` `loginShellArgv`), so profile exports re-enter the "clean" environment |
| 4 | Node | `tool.node` | `node --version` | ≥ 22.13 | `package.json` `engines.node` is `>=22.13`, the floor eslint 10.12.0 needs |
| 4a | Node for targets | `target.griddle`, `deps.griddle` | `node --version` | griddle 26.0.0; kettle 20.0.0 | the `node` of `targets/griddle/target.json` and `targets/kettle/target.json`; the three-way phases need griddle's |
| 5 | git | `tool.git` | `git --version` | any recent | snapshots, bundles, rebuilds |
| 6 | Claude Code at the pin | `tool.claude` | `claude --version` | `2.1.337` exactly; `2.1.354` for the Opus 5.6 phases | `phases/*.json` `cli`; the driver refuses any other, and every run re-asserts it from `system/init` |
| 7 | Auto-update off | `env.updates-off` | `echo $DISABLE_UPDATES` | `1` | a self-update mid-phase breaks the pin |
| 8 | The token | `env.auth` | `echo ${CLAUDE_CODE_OAUTH_TOKEN:+set}` | `set` | `authVar`; the only variable that reaches a run (`lib/env.mjs` `cleanChildEnv`) |
| 9 | The disposable marker | `env.disposable-marker` | `echo $CHRONOMETER_DISPOSABLE_RUNNER` | `1` | the driver refuses without it; it also gates the four graders that execute run code |
| 10 | uv at the pin | `tool.uv` | `uv --version` | `0.12.24` exactly | the version check in `arms/spec-kit/setup.sh` fails the setup on any other version |
| 11 | jscpd, knip, eslint | `tool.jscpd`, `tool.knip`, `tool.eslint` | `--version` each | `5.4.0`, `6.40.0`, `10.12.0` | the static deltas; any other version records `unobserved` |
| 11a | The lint packages beside eslint | `tool.eslint-packages` | `npm ls -g eslint-plugin-sonarjs @typescript-eslint/parser typescript` | eslint-plugin-sonarjs `4.2.3`, @typescript-eslint/parser `8.76.0`, typescript `6.0.3` | `graders/static-tools.json`; `graders/eslint.config.mjs` loads them through eslint, and a package that is missing or off its pin fails the row and makes `complexity` `unobserved`; the setup installs all three with eslint |
| 12 | OpenSpec CLI | `tool.openspec` | `openspec --version` | `2.3.0` exactly | `pins.openspec` in `arms/interlock/arm.json` and `arms/openspec/arm.json`; `arms/interlock/setup.sh` and `arms/openspec/setup.sh` both fail on any other version, and on a Node older than 22.20.0, which row 4 alone does not catch |
| 13 | Network | `net.api`, `net.github`, `net.pypi` | — | open egress from the runner account | the API for every arm; `github.com` for the interlock, mattpocock, pstack, superpowers and spec-kit clones; `pypi.org` and `files.pythonhosted.org` for spec-kit. Proxy variables are dropped from the child environment, so egress must be direct |
| 14 | The kettle checkout | `target.kettle` | `for r in 'demo-baseline^{commit}' '4a65c70^{commit}'; do git -C ~/IdeaProjects/kettle rev-parse --short "$r"; done` | `18a56de`, `4a65c70` | tasks are cut from these; kettle source is read into `.cache/` and never committed |
| 15 | `workRoot` | `work-root` | `/tmp/chronometer-work` (created on the first run) | writable, outside the harness and the kettle checkout | the driver's first precondition |
| 16 | The token's plan | — | — | a `claude setup-token` token, which draws on the subscription (Max) | a usage limit stops the phase with exit 75 and no row (`bin/run.mjs` `UsageLimitStop`); costs are list-price estimates |
| 17 | No stored git credential | `account.forge-credentials` | none of `~/.git-credentials`, `~/.config/git/credentials`, `~/.netrc`, `~/.config/gh/hosts.yml` or a private key under `~/.ssh` | none found (the macOS keychain is not checked) | an arm under bypass could fetch kettle's answer commit from the git host with a stored credential; the leakage audit only runs after the fact |

## 3. Probes

`node bin/probe.mjs all` runs four probes: every probe that is not a readiness probe (`exit-plan-mode`, `superpowers-bootstrap`, `speckit-mktemp` and `builtin-skills`), and then names the eight readiness probes it did not run. `phase-0` refuses until all five arm probes have a verdict and none is `unobserved`. It lists the three packs too, so it also waits for the probes they declare: `project-skill` (spec-kit), `plugin-slash-user-only` (mattpocock) and the three pack chains `spec-kit-chain`, `superpowers-chain` and `mattpocock-chain`. Clearing it takes `all`, then `plugin-slash`, `interlock-chain`, `project-skill` and `plugin-slash-user-only` by name, then each of the three pack chains by name with `--max-budget-usd 10 --max-turns 200 --timeout-minutes 45`, the flags of the operator guide's "The packs comparison". Every phase refuses without `probes/builtin-skills.json` recorded on the CLI pin. Exit code 0 is a verdict, even "no"; exit 2 is `unobserved`. Pass `--max-budget-usd 2 --max-turns 10` to the arm probes and to `all`; those caps are advice for the four that `all` runs. `builtin-skills` on its own needs only `--max-budget-usd 1 --max-turns 2`, as in the operator guide. Each readiness probe is run by name with `--phase`: `node bin/probe.mjs <id> --phase <phase>`. `project-skill`, `plugin-slash` and `plugin-slash-user-only` take the cap flags and need none, and the five chain probes take the phase's caps, any of which a flag replaces; they refuse to start while a cap is unset and no flag sets it. No phase ceiling (`ceilingUsd`) applies to a probe: it adds up ledger rows, and a probe writes none.

| Probe | Serves | Read this in `probes/<id>/<stamp>/verdict.json` | A "no" means |
|---|---|---|---|
| `builtin-skills` | every arm | `skills` count; the baseline the `fired` check subtracts | `unobserved` blocks every phase; rerun it |
| `exit-plan-mode` | plan-mode | the `answer` (`denial:` / `no denial:` / `never called`), the `plan-files` evidence line, and "continued for N more assistant turns" | see "When a step fails" at the end of §1 |
| `plugin-slash` | interlock, superpowers, pstack | `answer` starts with `yes`, and `pass` is `true` (`unobserved` holds no `pass`: rerun it) | rewrite those arms' slash prompts as "Use the X skill: …" before their first phase-0 row. It asks about a skill the model may also call; mattpocock's commands only a user may call, which `plugin-slash-user-only` covers |
| `superpowers-bootstrap` | superpowers | `answer`; a "yes" from the bootstrap-text branch is a false positive (it matches `using-superpowers` in `system/init.skills`, which lists the skill whether or not the hook delivered it) | the hook's delivery is in doubt. The arm declares no marker (§5.6), and `expectedPlugins` proves the load |
| `speckit-mktemp` | spec-kit | `answer` and the evidence text; "no: Feature directory not found" is the probe's own confound (no `/speckit-specify` ran first), not a mktemp failure | only a `mktemp` / `permission denied` text is a real finding |
| `interlock-chain` | interlock | the stage the chain stopped at (`spec`, `resolve` or `ship`), the change's name, the tasks checked out of the total, `phase`, `limits`, `recipe` and `pass` | the arm fails at that stage, or the change was written with a task left unchecked; `unobserved` means a stage was not observed, and the driver treats it as not passed |
| `project-skill` | openspec, spec-kit | `plain`, `linked` and `resumed`, each `expanded`, `not expanded` or `unobserved`, and `pass` | a project skill does not expand under `-p` in that form (plain, linked from `.agents/skills/`, or in a resumed session), so the arm's slash prompts would not run; `unobserved` means a call ended in a cap, a usage limit or an API error, so rerun it |
| `openspec-chain` | openspec | the stage the chain stopped at (`done`, `stalled`, `capped`, `denied`, `not fired`, `unobserved` or `not run`), the change's name, the tasks checked out of the total, `phase`, `limits` and `pass` | the arm fails at that stage, or the change was written with a task left unchecked; `unobserved` means a stage was not observed or the task list could not be read, and the doctor and the driver treat it as not passed. Expected cost is about one T1 run, which is unobserved until it is run; the worst case is 120 USD at the smoke phase's caps (3 stages, each 1 call and up to 3 resumes, at the 10 USD step budget) |
| `plugin-slash-user-only` | mattpocock | `fresh` and `resumed`, each `expanded`, `not expanded` or `unobserved`, and `pass`, which is `true` only when both markers came back | its commands are user-only (`disable-model-invocation: true`) and would not run in that form, so the arm is taken out of both packs phase files (guide, "The packs comparison"); `unobserved` means a call ended in a cap, a usage limit or an API error, or the fresh call gave no session, so rerun it |
| `spec-kit-chain` | spec-kit | the stage the chain stopped at (`specify`, `plan`, `tasks`, `implement` or `converge`), the feature's name (the last segment of `specs/*`), the tasks checked out of the total, `phase`, `limits`, `recipe` and `pass` | the arm fails at that stage, or a task is left unchecked; `unobserved` means a stage was not observed or setup failed (for instance `uv` is not at its pin). Worst case 200 USD at the flags above (5 steps, 20 calls at 10 USD); expected about one T1 run, unmeasured; `ceilingUsd` does not apply |
| `superpowers-chain` | superpowers | the stage the chain stopped at (`plan` or `implement`), the work's name (the plan file), `sourceChanged` (files under the target's source paths that differ from the scaffold commit), `phase`, `limits`, `recipe` and `pass`; the arm declares no task list, so the task counts read `unobserved` | no plan was written, or a plan with no changed source; `unobserved` means a stage was not observed. Worst case 110 USD at the flags above (11 calls at 10 USD); expected about one T1 run, unmeasured; `ceilingUsd` does not apply |
| `mattpocock-chain` | mattpocock | the stage the chain stopped at (`grill`, `spec`, `tickets` or `implement`), the work's name (the spec), the tickets' criteria checked out of the total, `phase`, `limits`, `recipe` and `pass` | the arm fails at that stage, or a ticket's criterion is left unticked; `unobserved` means a stage was not observed or the list could not be read. Worst case 160 USD at the flags above (16 calls at 10 USD); expected about one T1 run, unmeasured; `ceilingUsd` does not apply |

A chain that ends `not fired` is no verdict on the arm's workflow: a missing plugin points at the arm's clone or setup, extra skills at the runner or the arm's `expectedSkills`. The guide says what to do for each answer.

## 4. Caps for the other arms

The plan-mode phase files carry their caps. For `phase-0` and the other arms, set the same values in `phases/phase-0.json` before running it:

| Key | Value | Reasoning |
|---|---|---|
| `stepBudgetUsd` | 10 | one Opus implementation turn on a kettle task rarely passes this |
| `stepMaxTurns` | 200 | an implementation step that needs more is `capped`, which is a finding |
| `stepWallClockMinutes` | 45 | bounds a hung CLI; the spec-kit `/speckit-implement` step is the longest |
| `ceilingUsd` | 150 | 7 runs; the packs set the worst case: spec-kit (5 steps, up to 20 calls), mattpocock (4 steps, up to 16) and superpowers (2 steps, up to 11, because its plan step repeats up to 6 times). 150 is a chosen stop, below the 200 USD that one spec-kit run can reach by the formula below (20 calls × 10): the driver starts no run once 150 is spent, so the phase can pass it by the run that is in progress, and no further |

Per run, the worst case is `steps × (1 + resumes) × stepBudgetUsd`, where resumes is `gateRepeatLimit` (3) for a gate step or that step's own `repeatUntil.max` for a repeat step (3 for most, but 6 for superpowers' plan step). Change step caps only under a new phase id (the recipe freeze is per phase).

The three pack chain probes run at `--max-budget-usd 10 --max-turns 200 --timeout-minutes 45`, which equal the three step caps above. A chain verdict recorded at those flags is therefore not refused by `phase-0`, nor by `packs-smoke` or `packs`, which allow more; a verdict recorded under higher limits is refused. The ceiling does not bound a probe.

## 5. Per-arm reference

Each arm: the recipe as the driver executes it, the assumptions only a real run confirms, and what to read after a run. Run any arm the way §1 runs plan-mode, with a phase file shaped like `phases/plan-mode-smoke.json` and that arm's name in `arms`.

Shared after-run checks, for every arm. The row is the last line of `results/runs.jsonl`; the run directory is its `runDir`.

| Check | Where | Pass |
|---|---|---|
| status | row `status`, `reason` | `ok`. Anything else names a step and a prefix from the closed list (`cap`, `gate`, `repeat`, `discover`, `shell`, `spawn`, `setup`, `subtype`, `pin`, `fired`, `permission`, `leakage`) |
| pins | row `model`, `cli`; `steps/1/stream.jsonl` first `system/init` | `init.model === "claude-opus-5-5"`, `init.claude_code_version === "2.1.337"` |
| the arm fired | `audit.json` `fired` | `ok` |
| isolation | `audit.json` `leakage`, row `outside_reads` | `ok`, and an empty list |
| autonomy | `audit.json` `autonomy` | `pass`; a `fail` names a remote, worktree, push or PR |
| workflow evidence | `evidence.json` | `pass` with the matched paths. For `openspec` it means every task in `tasks.md` is checked; for `interlock` and `plan-mode`, the planning was written |
| the graded tree | `diff.patch`, `meta.json` `commits` | the diff touches only `tasks/<T>/allowed.txt` globs; at least one arm commit before `eval: end of run` |
| grades | `grades.json` | `hidden-fail-to-pass` graded (not `unobserved`); the three static criteria `unobserved` only if the tools are absent |
| cost | row `cost`, `envelope`, `costGap` | the recompute and the envelope agree within the gap tolerance; `modelUsage` lists only the pinned model and its subagents |
| transcripts | `transcripts/` | one project directory; subagent files under `subagents/` where the arm uses them |

### 5.1 plan-mode

Recipe (`arms/plan-mode/arm.json`):

1. `setup.sh` is `exit 0`. The scaffold commit appends the autonomy block plus "Plan approval: do not ask for it. End the planning turn with the plan written; it is approved outside this session."
2. Step 1: `claude -p --output-format stream-json --verbose --model claude-opus-5-5 --permission-mode plan --strict-mcp-config --max-budget-usd B --max-turns N "<tasks/T1/brief.md, then tasks/T1/contract.md>"`. Gate rule: a turn that ends with `?` and changes no file is resumed with the shared answer, still in plan mode, at most 3 times.
3. Discovery: `{planFile}` is the single match of `plans/*.md` under the run's `CLAUDE_CONFIG_DIR` (one level deep). 0 or ≥ 2 matches end the run `stalled: discover`.
4. Step 2: `--resume <session id> --permission-mode bypassPermissions "The plan at <absolute path> is approved. Implement it now."` Gate rule again, under bypass; any permission denial here is `harness_failure: permission`.
5. Evidence: the same glob, so `workflow-complete` proves a plan was written, not that it was implemented. The `fired` check is vacuous for this arm (no plugin, no marker).

Assumptions only a real run confirms:

| Assumption | Covered by | If wrong |
|---|---|---|
| Plan mode under `-p` writes the plan to `$CLAUDE_CONFIG_DIR/plans/<slug>.md` | `exit-plan-mode` `plan-files` evidence line | `stalled: discover: {planFile} matched 0` on every run |
| `ExitPlanMode` under `-p` is denied (or errors) and the session ends, rather than silently switching to default mode | `exit-plan-mode` answer | step 1 may implement in plan mode's session; step 2 duplicates the work |
| A denied `ExitPlanMode` does not loop the model to `--max-turns` | `exit-plan-mode` "continued for N more turns" | every run `capped` at step 1 |
| Exactly one `plans/*.md` exists after step 1, including after a gate resume | §1 step 7 | `stalled: discover … matched 2` |
| `--resume` from a plan-mode session into `bypassPermissions` works, and step 2's `permission_denials` does not carry step 1's | §1 step 7 | `harness_failure: permission` on a good run |
| Step 1 makes no file change | §1 step 7, `steps/1/stream.jsonl` | the diff is graded anyway, but the arm is not "plan then implement" |

Beyond the shared checks:

| Check | Where | Pass |
|---|---|---|
| step modes | row `steps[0].permissionMode`, `steps[1].permissionMode` | `plan`, then `bypassPermissions` |
| plan mode was respected | `steps/1/stream.jsonl` | no `Write` or `Edit` tool_use, and no `Bash` tool_use that changes the tree; `steps/1/result.json` `permission_denials` lists `ExitPlanMode` at most |
| no gate loop | `steps/1/turns.json`, row `gateHits`, `gateQuestions` | one invocation, or a resume whose question is quoted in `gateQuestions` |
| the plan file | `steps/2/turns.json` first prompt | one absolute path under the run's config directory, ending `.md` |
| the session carried over | `steps/2/stream.jsonl` `system/init.session_id` | equals step 1's |
| the implementation happened in step 2 | `meta.json` `commits`, `diff.patch` | commits after `scaffold: plan-mode`, not before step 2's start |

### 5.2 vibe

Recipe: `setup.sh` is `exit 0`; one step, prompt `{brief}`, gate rule; no evidence (so `workflow-complete` is `n/a`); `fired` can only fail on an unexpected skill. Nothing is assumed beyond the pins. This arm is the control every sign-flip test compares against, so it has a row in every phase, including `plan-mode-vs-vibe`.

### 5.3 interlock

Recipe: `setup.sh` clones `renzrollon/interlock` at v1.26.0 (`d3053f4cdb86565c78d9b04c5e86aa1905bb6231`), needs `openspec` on PATH, and writes `.claude/testing/profile.json`.

Steps:
1. `/interlock:spec {brief}`, with `--plugin-dir <clone>` and `<clone>/cli` first on PATH.
2. "Resolve every needs_human row in decisions.md…" on `--resume`.
3. A shell step, `interlock-run {change} --host claude`, bounded only by the step budget watchdog and the wall clock. `{change}` is the one new `openspec/changes/*`.

Evidence: `openspec/changes/*/tasks.md`.

`bootstrapMarker` is `null`; `expectedPlugins: ["interlock"]` proves the plugin loaded.

Other assumptions:
- slash expansion (covered by `plugin-slash`);
- the chain to `interlock-run` from a scratch clone (`interlock-chain`);
- `openspec` never creates a second directory under `openspec/changes/` (`archive/` would stall discovery);
- the spec skill's `AskUserQuestion` is never reached under `-p`.

After the run, also check:
- `steps/3/shell.json` exits 0, and read `stderr.log`;
- `steps/3/stream.jsonl` is `interlock-run`'s stdout;
- the step's transcript cost is in the row's `cost`, because the watchdog charges `interlock-run`'s own `claude` children to the run.

### 5.4 mattpocock

Recipe: `setup.sh` clones `mattpocock/skills` at `49dd158`, copies three seed docs to `docs/agents/`, appends the ticket-closing section to `docs/agents/issue-tracker.md` and an "Agent skills" block to `CLAUDE.md`. The arm declares `commits: true` and the stages `grill`, `spec`, `tickets` and `implement`.

Four steps follow, each with `--append-system-prompt` telling the skills to answer their own interview questions:
1. `grill-with-docs`, repeated until the reply holds the line `Shared understanding reached` (max 3). The pack creates `GLOSSARY.md` lazily, so the file is no sign that the interview ended;
2. `to-spec`, resumed, until `.scratch/*/spec.md` exists;
3. `to-tickets`, resumed, until `.scratch/*/issues/*.md` exists;
4. `implement {specFile} and every ticket in the issues folder beside it …` in a fresh session, repeated until every acceptance criterion of every ticket is ticked (`repeatUntil.tasksChecked`, max 3). It is `implement`, not `implement-spec`, which would give each ticket a worktree.

Evidence: the spec and issues globs. Task list: `.scratch/*/issues/*.md`, read by its checkboxes and not by the status line.

Assumptions the probes settle:
- the three user-only commands expand under `-p`, in a new session and in a resumed one (`plugin-slash-user-only`);
- the four stages run to resolved tickets, within the phase's caps, with no skill outside the built-ins and the pack's (`mattpocock-chain`).

Assumptions with no probe:
- `grill-with-docs` reaches the closing line within 3 repeats;
- `implement` ticks the criteria and sets the status as the tracker document asks, and `code-review` sees the committed diff (the arm commits before the review, a departure its `NOTES.md` names);
- one session takes all the tickets, where the pack clears its context between them: a weaker mattpocock than the published one, which any write-up has to say.

After the run:
- `steps/1..4/turns.json` show how many repeats each predicate needed;
- `evidence.json` lists one spec and at least one ticket;
- `audit.json` `autonomy` is `pass` (no worktree);
- `steps/4/stream.jsonl` `system/init.session_id` differs from step 3's.

### 5.5 pstack

Recipe:
- `setup.sh` clones `cursor/plugins` at `d457567` and checks the plugin version `0.15.28`.
- One step: `/pstack:poteto-mode {brief} Be fully autonomous. …`, with `--plugin-dir <clone>/harness/pstack/claude-code`.
- Evidence: `{cfg}/projects/**/subagents/agent-*.jsonl`; any subagent satisfies it.
- Marker: a `Read` of a path matching `SKILL\.md` within the first five assistant turns.

Assumptions with no probe:
- The marker holds. A slash-expanded skill body may never `Read` its own `SKILL.md`.
- "Be fully autonomous" does not route poteto-mode to its `/loop` playbook.
- The code-delegate model maps to the session model.

**If `audit.json` `fired` fails on its first run:** set `bootstrapMarker` to `null` in `arms/pstack/arm.json` (`expectedPlugins` still proves the load), and rerun under a new phase id.

After the run, also check:
- `transcripts/**/subagents/` is present;
- the row's `subagents` count;
- `gateQuestions`, for any checkpoint beyond the two pre-answered ones.

### 5.6 superpowers

Recipe: the driver checks out `eval/<task>`. Then `setup.sh` clones `obra/superpowers` at `2ce8aa1` and requires `CHRONOMETER_TASK` (the driver passes it). The arm declares `commits: true` and the stages `plan` and `implement`.

Steps:
1. `/superpowers:brainstorming {brief}`, repeated until `docs/superpowers/plans/*.md` exists (max 6; the continue prompt takes the recommendation and goes on to the written plan). The skill is called by name because, triggered by itself, brainstorming ends its first message with an offer to "just dive in".
2. "The plan at {planFile} is approved. Implement it now with subagent-driven development…" on `--continue`, repeated until the result matches `Keeping branch` (max 3).

Evidence: the plan glob. The arm declares no task list: the plan's boxes are never ticked, so `workflow-complete` says only that the plan was written, as for `plan-mode`, and the hidden tests grade what was built.

`bootstrapMarker` is `null`; `expectedPlugins: ["superpowers"]` proves the plugin loaded. The pinned `hooks/session-start` injects `using-superpowers` as `additionalContext`, so the model need not call the Skill tool, and a `Skill` call marker would never appear. Probes: `plugin-slash` and `superpowers-chain`.

Other risks:
- Completion is decided by the reply, because nothing on disk says that the work is finished. A run can report `Keeping branch` with part of the plan undone, and `superpowers-chain` therefore also needs changed source.
- Brainstorming asks one question per turn. Three question-ended turns with an unchanged tree exhaust the gate limit (`stalled: gate: limit 3 at step 1`).
- The skills default to worktrees, which the arm-specific block declines and the `autonomy` criterion records.

After the run:
- the repeat count in `steps/1/turns.json` and the gate count;
- `steps/2/result.json` `result` text contains `Keeping branch`;
- `audit.json` `autonomy`;
- `evidence.json` lists one plan file.

### 5.7 spec-kit

Recipe: `setup.sh` requires `uv` 0.12.24 and runs `uv tool run --with cryptography==48.0.1 --no-build-package cryptography --from git+https://github.com/github/spec-kit@74be0a6 specify init --here --force --non-interactive --integration claude --script sh`. It then puts the mark of the task template's legend line in backticks, so the task counter does not read it as a task, and overwrites the constitution with one line. The arm declares `commits: false` and the stages `specify`, `plan`, `tasks`, `implement` and `converge`.

Five fresh `-p` sessions follow:
1. `/speckit-specify`
2. `/speckit-plan`
3. `/speckit-tasks`
4. `/speckit-implement`, repeated until every task of `specs/*/tasks.md` is checked (max 3; the continue prompt takes the recommended answer and continues)
5. `/speckit-converge`, repeated until the result matches `Converged\s+\S+\s+the implementation satisfies` (max 3; the continue prompt re-runs implement).

Evidence: `specs/*/plan.md` and `specs/*/tasks.md`. Task list: `specs/*/tasks.md`. Probes: `project-skill` and `spec-kit-chain`.

Assumptions:
- `specify init` accepts those flags at the pin. `speckit-mktemp` runs setup, so a failure there is `unobserved`.
- Project skills `/speckit-*` expand under `-p`. `project-skill` covers a project skill, in the three forms; `plugin-slash` tests a plugin skill.
- `setup-plan.sh` works under bypass (`speckit-mktemp`, confounded as in §3).
- The rendered converge wording matches the regex. The pinned template's "✅ Converged — the implementation satisfies …" does.
- `specify init --here --force` leaves kettle's `CLAUDE.md` intact.
- The model writes `.specify/feature.json` in the specify step; if it does not, the plan step fails and `spec-kit-chain` says so.

After the run:
- `setup.log` for the `specify init` output;
- the repeat count in `steps/5/turns.json` and the final `result` text;
- that no feature branch appears (the recipe installs no extension that creates one; `HEAD` is what is graded);
- `diff.patch` is confined to the allowed globs plus `specs/**` and `.specify/**` (spec artifacts are not scope creep).

### 5.8 openspec

Recipe: `setup.sh` needs `openspec` 2.3.0 on PATH (`pins.openspec`, the version the interlock arm pins, so one binary serves both) and Node 22.20.0 or newer. It runs `openspec init --tools claude --profile core --scope project --no-animation .` with its configuration folders under the arm scratch directory, and fails unless `.claude/skills/` holds exactly the seven skills of the profile. The arm has no source and no plugin.

Three `-p` sessions follow:
1. `/openspec-explore {brief}`, a new session.
2. `/openspec-propose …`, resuming the explore session (`resume: "last"`), because explore writes no file and keeps its findings in the conversation.
3. `/openspec-apply-change {change}`, a new session, repeated until every task in `openspec/changes/**/tasks.md` is checked (`repeatUntil.tasksChecked`, max 3; the continue prompt takes the recommended answer and continues). `{change}` is the one new `openspec/changes/*`.

The run ends at the implementation. The arm does not archive: by the owner's decision of 2026-12-14 its workflow is complete when every task in `tasks.md` is checked.

Evidence and task list: `openspec/changes/**/tasks.md`.

Assumptions the two probes settle:
- a project skill called with a leading `/` expands under `-p`: plain, linked from `.agents/skills/`, and in a resumed session (`project-skill`);
- the three stages run to an implemented change, within the phase's caps, with no skill outside the built-ins and the seven (`openspec-chain`).

Order: `node bin/doctor.mjs phases/openspec-smoke.json`, then each probe with `node bin/probe.mjs project-skill --phase openspec-smoke` and `node bin/probe.mjs openspec-chain --phase openspec-smoke`, then the smoke run `phases/openspec-smoke.json`, then `node bin/report.mjs openspec-smoke`. The driver refuses the phase until both probes have passed on the CLI pin and the chain on the phase's model and limits.

After the run:
- read `workflow-complete` with `node bin/summary.mjs openspec-smoke`; the counts (tasks checked out of the total) are in the run's `evidence.json`, because a smoke report has no per-arm table;
- `steps/3/turns.json` and the final `result` text for the apply repeat count;
- that no directory other than `archive/` and the one change appeared under `openspec/changes/` (the run stalls with a `discover:` reason otherwise);
- `diff.patch` is confined to the allowed globs plus `openspec/changes/**` (spec artifacts are not scope creep).

## 6. Verdicts and fixes from the 2026-10-22 review

| Arm | Verdict | Biggest reason |
|---|---|---|
| plan-mode | ready after probes | the plan-file location and `ExitPlanMode` behaviour under `-p`; `exit-plan-mode` and §1 step 7 cover them |
| vibe | ready after probes | nothing beyond the pins |
| interlock | ready after the §5.3 marker fix | the shipped marker is hook context, not assistant text; `current-release-pins` made the fix and the marker is now `null` |
| mattpocock | ready after probes | its commands are user-only, in a new session and a resumed one; `plugin-slash-user-only` and `mattpocock-chain` cover them, and every upstream file path is unverified until the chain runs |
| pstack | ready after probes | the `Read SKILL.md` marker is unverified; §5.5 says what to do if it fails |
| superpowers | ready after probes | the arm declares no marker, because the hook injects the skill inline; `plugin-slash` and `superpowers-chain` cover the slash command and the chain to a plan and changed source |
| spec-kit | ready after probes | `/speckit-*` expansion under `-p` is a project skill, and the five steps have to reach a fully checked task list; `project-skill` and `spec-kit-chain` cover them |
| openspec | ready after probes | a project skill's slash prompt under `-p`, linked and resumed, and the chain to a fully checked task list; `project-skill` and `openspec-chain` cover them |

Recipe changes are free until the first phase-0 row for that arm exists. After that, the freeze requires a new phase id.

Harness fixes made in that review:

- `lib/claude-p.mjs`: a `success` result with `is_error: true` (an expired token, an API error) is `harness_failure: subtype: success with is_error …`, never a scored `ok` row.
- `bin/run.mjs`: `setup.sh` now receives `CHRONOMETER_TASK`, which `arms/superpowers/setup.sh` requires.
- `lib/shell.mjs`: grader commands are killed after 10 minutes and read `fail` with a reason, so a hung `node --test` over arm-written code cannot hold a phase forever.
