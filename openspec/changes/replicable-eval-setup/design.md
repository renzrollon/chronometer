## Context

See `proposal.md` for why. The explore brief is `.claude/handoff/explore-replicable-eval-setup-20261030-125006.md`. Facts this design rests on, each cited there:

- **The driver runs the workflow.** `bin/run.mjs` spawns each arm's `claude -p` itself (bin/run.mjs:639-655 → lib/claude-p.mjs:235-249). It does so in a `git init` copy of the kettle snapshot (bin/run.mjs:557-614), grades inline (`gradeStoredRun`, ~bin/run.mjs:1148) and appends one row (~bin/run.mjs:1224).
- **Kettle is read-only to the harness.** It sees only `rev-parse`, `archive`, `ls-tree` and `show` (targets/kettle/git.mjs:38-46; snapshot.mjs:138,161,202; materialize.mjs:76), and output inside kettle is refused (snapshot.mjs:88; materialize.mjs:62; lib/scratch.mjs:48-86).
- **Two environments.** The driver finds `claude` on its own `PATH` (lib/phase.mjs:126-147) and execs that absolute path through `loginShellArgv` (lib/env.mjs:70-74). That is `/bin/zsh -l`, else `/bin/bash -l`, else `/bin/sh`, so the login profile is re-sourced and decides what the arm's own commands (`node`, `git`, `uv`, `openspec`, nested `claude`) find. Graders and `setup.sh` use the parent `PATH` through `sh -c` (lib/shell.mjs:47; bin/run.mjs:582-587).
- **Existing exported, model-free checks:**
  - `validatePhase`, `assertClaudeCli`, `assertAuth`, `assertBypassGuard` (lib/phase.mjs:39-153);
  - `probeGate`, `checkBuiltinSkills` (bin/probe.mjs:490-540);
  - `STATIC_TOOLS` (graders/static.mjs:24);
  - `resolveCommit` (targets/kettle/git.mjs:38);
  - `kettleRepoPath` (targets/kettle/materialize.mjs:25);
  - `BASELINE_TAG`, `BASELINE_COMMIT` (targets/kettle/snapshot.mjs:42-43);
  - `TASK_SOURCE_COMMIT` (lib/catalog.mjs:38);
  - `protectedRoots`, `assertScratchRootOutside`, `realish` (lib/scratch.mjs:20-86);
  - `cleanChildEnv`, `gradingEnv`, `loginShellArgv` (lib/env.mjs);
  - `criterion`, `STATUS` (lib/criterion.mjs:10-38);
  - `readRows` (lib/ledger.mjs:130);
  - `runDirOf`, `readJudgeFile`, `runIdOf` (bin/judge.mjs:76-160);
  - `harnessRoot` (lib/grade-run.mjs:43).
- **Bin module pattern.** Each module exports `main(argv, env)` returning an exit code, and guards the CLI entry with the `import.meta.url === pathToFileURL(process.argv[1]).href` check (bin/run.mjs:1242, bin/grade.mjs:144).

## Goals / Non-Goals

**Goals:**
- A stranger can follow `docs/operator-guide.md` from an empty account to a deleted one without asking the author anything.
- Every runner requirement in `docs/workflow-test-plan.md` §2 becomes a doctor row, and the guide and the code cannot drift apart on pins unnoticed.

**Non-Goals:**
- No change to the driver, graders, judge, report, phase files or the ledger row. The only arm-recipe edit is the interlock OpenSpec pin (D3). Recording the harness commit in a row is out (D17).
- No runner image, container or installer script (D4).
- No new target. work-repo-a and work-repo-b need `docs/task-requirements.md` §8 and its §9 decision 1 first (D14).
- No change to the `KETTLE_REPO` default (D8).

## Decisions

### Decisions the owner made (2026-10-30)
- **D1:** each repository is cloned from GitHub into `~/IdeaProjects/{chronometer,kettle}`.
  - The guide writes `<chronometer-url>` and `<kettle-url>` until the owner publishes them, and assumes the operator has read access.
  - There is no bundle path.
  - Section 1 opens with the owner's one-time step: push every branch and tag of each repository (`git push --all` and `git push --tags`). Kettle's `4a65c70` is reachable only from `demo-recording`, and `demo-baseline` is a tag; a push of `main` alone would leave both out.
- **D2:** done before this change.
  - Commit `99886b3` on branch `replicable-eval-setup` holds everything other engineers need to run: the harness edits (exit 75, `is_error`, grader timeout, `CHRONOMETER_TASK`), both plan-mode phase files and `docs/workflow-test-plan.md`. `npm test` read 289/289 before it.
  - Tasks 2.3 and 2.4 therefore edit and read a tracked file.
  - `docs/task-requirements.md` stays untracked (D24).
- **D3:** `arms/interlock/arm.json` gains `pins.openspec: "1.15.0"`, the version this machine runs.
  - The pinned interlock source states no constraint (its README.md:44 says `@latest`).
  - `arms/interlock/setup.sh` fails on any other version, the way `arms/spec-kit/setup.sh:43-47` fails on uv. Its `field` helper reads `pins.openspec`, and `openspec --version` must print exactly the pin.
  - No interlock ledger row exists, so the recipe freeze allows the edit. Its recipe hash changes before any row records it.
  - The doctor and the guide test read the pin from `pins`, like uv's. The `interlock-chain` probe proves the CLI and the arm work together before phase-0.
- **D23:** a credential left on the runner is a contamination path. An arm under bypass could fetch kettle's answer commit from GitHub into a path the protected-root list does not name (lib/scratch.mjs:48-51), and the leakage audit only runs after the fact (lib/leakage.mjs:130-195).
  - The guide clones with `git -c credential.helper= clone …`, so a token typed at the prompt is not stored by `osxkeychain` or any configured helper.
  - It tells the operator to `gh auth logout` if they used the GitHub CLI.
  - Doctor row `account.forge-credentials` fails on `~/.git-credentials`, `~/.config/gh/hosts.yml`, or a file under `~/.ssh` that is not `*.pub`, `known_hosts*`, `config` or `authorized_keys`. It names the macOS keychain as not checked.
- **D24:** `docs/task-requirements.md` names private work-repository commits and features and is not needed to run. It is gitignored in `99886b3`, so it cannot reach GitHub.

### Runner shapes and provisioning (D4, D5)
- **D4:** documentation plus a doctor; no image and no installer script. The decision from `build-workflow-eval-harness` (its design D24: no runner provisioning in this repository) stands. The existing runbook already provisions a macOS account by hand.
- **D5:** two runner shapes, a dedicated standard macOS account and a fresh Linux machine or VM with a dedicated non-root user. They share every step except account creation, the Node tarball name and account removal. The tarball is chosen from `uname -s` and `uname -m`: `darwin` or `linux`, and `arm64` or `x64`, with `aarch64` and `x86_64` mapped to those. The guide installs Node 22.20.0, the version the current runbook uses.
- **Login profile:** the harness uses `/bin/zsh -l` when `/bin/zsh` exists, else `/bin/bash -l` (lib/env.mjs:71). So:
  - With `/bin/zsh` present, the guide writes the exports to `~/.zprofile`. That is always the case on macOS, and on Linux only when zsh is installed.
  - Otherwise it writes them to `~/.profile`, and appends `. ~/.profile` to `~/.bash_profile` if that file exists. RHEL-style skeletons ship a `~/.bash_profile` that would otherwise hide `~/.profile` from `bash -l`.
  - The Linux user is created with `useradd -m -s /bin/bash`, because Debian's default `/bin/sh` login reads only `~/.profile`, and `bash -l` reads `~/.profile` when no `~/.bash_profile` exists.
  - The doctor prints which shell and profile file it expects.
- **Linux base packages:** `git`, `curl`, `ca-certificates`, `tar` and `procps` (for `ps`, D20). The guide gives the `apt-get` and `dnf` lines.

### Timing, kettle and secrets (D6, D7, D8, D15)
- **D6:** the guide's running section opens with the answer. `bin/run.mjs` runs each arm's workflow on a throwaway copy of the snapshot, then grades it, one run at a time. The operator implements nothing in kettle. A timeline follows:

  ```
  build + prove tasks ─▶ probes ─▶ smoke phase ─▶ comparison phase ─▶ judge ─▶ report
  (no model calls)        (<$3)     (1 run)        (N runs; each run =      (after the phase)
                                                    copy snapshot → arm
                                                    works → grade → row)
  ```

- **D7:** cleanup removes harness state, scratch, tools and the account. Kettle is never re-cloned or reset, because nothing writes to it. The runner's copy of kettle goes when the account goes.
- **D8:** the `KETTLE_REPO` default (`~/IdeaProjects/kettle`) stays. The guide clones both repositories into `~/IdeaProjects/` on the runner, so no variable is needed. When a different location is used, `KETTLE_REPO` is exported per session only. In a login profile it would reach every arm through `loginShellArgv` and point the arm at the oracle commit. The doctor's login-environment row enforces this.
- **D15:** the token comes from `claude setup-token` on the operator's own machine, which needs a browser that a headless Linux runner may lack. It is exported per session on the runner and never written to a profile, the same rule as `KETTLE_REPO`, for the same reason.

### Doctor (D9, D10, D18, D19)
- **D9:** `bin/doctor.mjs` builds rows with `criterion()` from lib/criterion.mjs, so its status vocabulary and shape match the graders (`pass`, `fail`, `unobserved`, `n/a`, plus `detail`). It adds a `fix` field. Each check is a pure function of injected observations; `main` gathers the observations and prints. It reuses the exported checks listed under Context and duplicates none of them. It rejects a `--check` mode on `bin/run.mjs`, because preflight's contract is to throw at the first refusal (bin/run.mjs:91-98) and its oracle step runs test suites.
- **Error handling:** every gather step is wrapped: a spawn ENOENT, a timeout, an unreadable phase file, no `/bin/zsh` and no `/bin/bash`. A throw becomes that row's `unobserved`, with the error message as its reason, and the remaining rows still run. A thrown `assertClaudeCli`, `assertAuth` or `assertBypassGuard` is a check result, not a crash; its message becomes the `fail` reason. Only a bad command line (an unknown flag, a phase that does not resolve) exits 2 before any row, naming the problem.
- **Harness root:** every harness path the doctor reads (`phases/`, `arms/`, `.cache/`, `probes/`, and the root passed to `phasePathOf`) comes from `harnessRoot(env)`, so `CHRONOMETER_ROOT` redirects it as it does for the driver and the summary.
- **Scope:** a phase argument may be a path or a phase id, resolved with the exported `phasePathOf` and `normalizePhase` (bin/run.mjs:106,121), as `bin/run.mjs` does. Given a phase, scope is that phase's arms, CLI pin, auth variable and work root. Given none, it is the union over `phases/*.json`. When those name more than one CLI pin, the `claude` row is `unobserved`, names the pins and asks for a phase.
- **Rows:**

  | id | Check | Reuses |
  |---|---|---|
  | `account.not-root` | `process.geteuid() !== 0` | — |
  | `account.other-homes` | each entry of `dirname($HOME)` other than its own, `Shared`, `Guest` and dotfiles, gives EACCES or EPERM on `readdirSync` | — |
  | `account.forge-credentials` | none of `~/.git-credentials`, `~/.config/gh/hosts.yml`, or a `~/.ssh` file other than `*.pub`, `known_hosts*`, `config` and `authorized_keys`; names found, never read; keychain named as not checked (D23) | — |
  | `env.disposable-marker` | `CHRONOMETER_DISPOSABLE_RUNNER=1`, and the phase mode is `bypassPermissions` when given | `assertBypassGuard` |
  | `env.auth` | the auth variable is set and non-empty, named only | `assertAuth` |
  | `env.updates-off` | parent `DISABLE_UPDATES=1` | — |
  | `env.login-clean` | `/usr/bin/env` run through `loginShellArgv` from `gradingEnv`; fails on any of the auth variable, `ANTHROPIC_*`, `CLAUDE_*` or `KETTLE_REPO` that appears in its output but was not in the environment passed in (so `gradingEnv`'s own `CLAUDE_CODE_DISABLE_AUTO_MEMORY` is not flagged); named only | `loginShellArgv`, `gradingEnv` |
  | `tool.node` | `process.version` and the login shell's `node --version` ≥ `engines.node` floor | `loginShellArgv` |
  | `tool.git` | present in both environments | — |
  | `tool.claude` | both environments equal the CLI pin | `assertClaudeCli`, `loginShellArgv` |
  | `tool.uv`, `tool.openspec` | `n/a` unless an in-scope arm needs the tool; otherwise both environments equal `arm.json` `pins.<tool>` when declared (uv `0.12.24`, openspec `1.15.0` per D3), else present | arm `pins` |
  | `tool.jscpd`, `tool.knip`, `tool.eslint` | parent `PATH` equals the pin (graders run there); the login shell is reported, not required | `STATIC_TOOLS` |
  | `target.kettle` | the checkout exists; `resolveCommit(repo, BASELINE_TAG)` starts with `BASELINE_COMMIT`; `resolveCommit(repo, TASK_SOURCE_COMMIT)` is non-null | `kettleRepoPath`, `resolveCommit` |
  | `work-root` | per work root: outside protected roots. If it exists, create and remove a `doctor-*` directory with `mkdtemp`, and on EACCES name the owner from `statSync().uid`. If it does not exist, `accessSync(W_OK)` on the nearest existing ancestor; nothing is created | `protectedRoots`, `assertScratchRootOutside` |
  | `phase.config` | schema and caps | `validatePhase` |
  | `phase.probes` | only where the driver requires it (phase-0) | `probeGate` |
  | `phase.builtin-skills` | recorded on the CLI pin | `checkBuiltinSkills` |
  | `net.api`, `net.github`, `net.pypi` | with `--network`: `fetch(url, { method: 'HEAD', signal: AbortSignal.timeout(10_000) })`; any HTTP response is reachable | — |

- **Which arms need which tools and hosts** is derived, not listed:
  - an arm with a `source.url` needs `git` and that URL's host;
  - an arm with `pins.uv` needs uv and the PyPI hosts (`pypi.org`, `files.pythonhosted.org`);
  - the interlock arm's `setup.sh` needs `openspec`;
  - every arm needs the API.

  Rows not needed in scope are `n/a` and name the arms that would need them.
- **Tool lookup in the login shell** is `loginShellArgv('/bin/sh', ['-c', 'command -v "$1" && "$1" --version', 'sh', tool])` from `gradingEnv`, with a 30-second timeout per tool. The parent lookup uses the same `findOnPath` approach as `assertClaudeCli`.
- **Header:** above the rows the doctor prints the harness `HEAD`, the count of uncommitted paths (`git --no-optional-locks status --porcelain`, so the index is not refreshed), the kettle path, and the login shell and profile. These are information, not rows (D17).
- **D10:** `--network` gates every request. Without it, the `net.*` rows are `unobserved: --network not passed`.
- **D18:** the Node floor has one source. `package.json` `engines.node` becomes `>=22.13`, matching the README and eslint 10.12.0's own floor. The doctor and the guide test read it from there.
- **D19:** exit code 1 when any row is `fail`, 0 otherwise. `unobserved` does not fail, but it is counted on the last line, so it cannot hide.

### Summary (D11)
- **D11:** `bin/summary.mjs <phase>` reads `<harnessRoot>/results/runs.jsonl` with `readRows`, filters to the phase, and resolves run directories with `runDirOf(row, join(harnessRoot(env), 'runs'))` and `readJudgeFile`. One formatting function per line kind, each total over absent fields. A missing number prints `unobserved` plus the row's own reason when one exists (`cost.reason`, `wall.reason`, `hidden.reason`, `absolute.reason`, and `excluded.reason` for a judge exclusion such as `judge-overlap`). The four line kinds are the three the current one-liners print (docs/workflow-test-plan.md:201, :246) plus friction events. It writes nothing.

### Cleanup (D12, D20)
- **D12:** `bin/clean.mjs [--state] [--yes] [phase]`, with the phase as a path or id resolved as in D9 and every harness path (`phases/` and the `--state` entries) taken from `harnessRoot(env)`, matches entries directly under each root against a fixed pattern list:

  | Root | Patterns | Left by |
  |---|---|---|
  | each in-scope phase `workRoot` | `work-*`, `work-*.arm`, `chrono-materialized-*`, `chrono-oracle-*`, `doctor-*` | driver, oracle check, doctor |
  | `os.tmpdir()` | `chrono-cfg-*`, `chrono-judge-*`, `chrono-oracle-*`, `chronometer-grade`, `chronometer-probes` | driver, judge, grade, probe |
  | harness root, `--state` only | `.cache`, `runs`, `results`, `probes/*/`, `probes/builtin-skills.json` | snapshots, runs, ledger, probes |

  It never recurses to find matches. A candidate's location is `join(realish(root), name)`: the root is resolved, the entry's own name is not. That location is checked against the protected roots, with the harness root counted as protected except for the `--state` entries. A candidate at a protected location is refused. A candidate is never resolved through itself. `lstatSync` decides how it goes: a symlink is removed with `unlinkSync`, whatever it points at, so its target is never touched; a directory is removed with `rmSync({ recursive: true })`, which does not follow symlinks inside it. An empty `workRoot`, `chronometer-grade` or `chronometer-probes` left after deletion is removed too. Sizes come from a non-following walk.
- **D20:** before deleting, `ps -A -o uid=,args=` is read. A line owned by the current uid whose args name one of `bin/run.mjs`, `bin/grade.mjs`, `bin/judge.mjs`, `bin/probe.mjs` or `bin/tasks.mjs` refuses the deletion. On Linux, when `ps` is absent, the same check reads `/proc/<pid>/status` (`Uid:`) and `/proc/<pid>/cmdline` instead, since minimal images ship no procps. If neither source can be read, deletion is refused, as `unobserved`. A dry run never consults either.

### Guide and drift test (D13, D14, D16, D22)
- **D13:** one guide, `docs/operator-guide.md`, in six `##` sections. Their exact headings are pinned by the test:
  1. `## 1. Get the code`
  2. `## 2. Install the tools`
  3. `## 3. Check the runner`
  4. `## 4. Run a phase`
  5. `## 5. Read the results`
  6. `## 6. Clean up and uninstall`

  It is preceded by a short "What you need" preamble (subscription token, a disposable runner, cost and time, moved from docs/workflow-test-plan.md §1), and followed by "When a step fails" and "Other target repositories". `README.md` "Run order" and the prerequisite and install lines become links to the guide; the README's driver, outcomes, caps and pre-registration reference stays. `docs/workflow-test-plan.md` §1 shrinks to the plan-mode-specific checks (the step 8 gate: `ok`, `plan -> bypassPermissions`, a hidden count out of 9), with links to the guide for every shared step. Its one-liners give way to `node bin/summary.mjs <phase>`. §2–§6 stay as reference, and §2 gains the doctor row id beside each requirement.
- **D14:** "Other target repositories" says that only kettle runs today, and that the work repositories need `docs/task-requirements.md` §8 and its §9 decision 1. It names no commit, path or feature of theirs.
- **D16:** `test/operator-guide.test.mjs` asserts each `operator-guide` spec scenario that a test can check.
  - Pins are read from the code: the `cli` of every `phases/*.json`, every `pins.*` of every `arms/*/arm.json` except the arm's own plugin-version pins, the `STATIC_TOOLS` versions, the `engines.node` floor, `BASELINE_TAG`, `BASELINE_COMMIT` and `TASK_SOURCE_COMMIT`. The plugin-version pins are those whose key equals the arm's name, such as `interlock`, `pstack` and `superpowers`, which the clone checks rather than the operator installing.
  - Criterion ids are read by scanning `graders/*.mjs`, `lib/grade-run.mjs`, `lib/fired.mjs` and `lib/leakage.mjs` for `criterion('<id>'`, `const id = '<id>'` and `id: '<id>'` literals. The test asserts that the scan found at least 12 ids, so a refactor that breaks the scan fails loudly instead of passing vacuously.
  - Command blocks are the fenced blocks. A profile block is one that redirects into `~/.zprofile`, `~/.bash_profile` or `~/.profile`.
  - Every `git clone` in a command block carries `-c credential.helper=` (D23).
  - The personal-path check flags `/Users/<word>` and `/home/<word>`, except `/Users/Shared` and any segment that starts with `<` (a placeholder). It names the line.
- **D22:** the guide's worked example is `phases/plan-mode-smoke.json` and then `phases/plan-mode-vs-vibe.json`, the only phases whose caps are set. It depends on D2 for those files to be in a clone.

### Other assumptions (D17, D21)
- **D17:** ledger rows do not record the harness commit; the doctor header shows it, and the guide says to run from a committed state.
- **D21:** tests follow test/driver-e2e.test.mjs:215-236.
  - Pure check builders are unit-tested with injected observations.
  - The CLIs are spawned with `process.execPath` against a throwaway `CHRONOMETER_ROOT`, a fixture `HOME`, `TMPDIR` passed through, and stub tools in `test/fixtures/bin`.
  - The macOS login shell runs `path_helper` (lib/env.mjs:63-69 note), which can put system directories ahead of the stubs. So the end-to-end doctor test asserts row ids, statuses that do not depend on the host's own tools, and the exit-code contract, not exact login-shell versions.

## Risks / Trade-offs

- **[Linux is unobserved]:** no step of the Linux block has been run. → The doctor is the acceptance check on a real Linux runner, and the guide says to run it before anything that costs money. Task 3.2 records what was observed and leaves the rest marked unobserved.
- **[uv may fetch a managed Python from a GitHub release host]:** for example `objects.githubusercontent.com`, which the `net.*` rows do not cover. → The guide names it as a possible extra host for spec-kit. A failure there ends the run `harness_failure: setup: …`, which is visible.
- **[`ps` output differs by platform]:** → Only `uid` and `args` are read, both POSIX `-o` keywords. `/proc` is the fallback on Linux, and when neither can be read, deletion is refused rather than guessed.
- **[The owner's GitHub push misses a ref]:** a push of `main` alone leaves out `demo-recording`, and with it `4a65c70`, and the `demo-baseline` tag. → Section 1 gives the owner `git push --all && git push --tags`, and the doctor's `target.kettle` row names any ref the operator's clone lacks.
- **[OpenSpec 1.15.0 is newer than the interlock arm's era]:** the arm pins interlock 1.7.0, whose README asks only for `@latest`, so a newer CLI could change output the arm reads. → The `interlock-chain` probe runs the chain before phase-0. If it fails on the CLI, the pin changes before any interlock row exists.
- **[A shared `/tmp/chronometer-work`]:** one created by another account blocks this one. → `work-root` names the owner, and cleanup on the other account removes it.
- **[Docs drift on prose]:** the test can pin pins, headings and forbidden strings, not explanations. → The artifact and code reviews read the prose. The test covers what rots silently.
- **[Sandbox]:** in this repository's sandbox the kettle snapshot build is blocked (nested `.claude/commands`), so kettle-dependent tests skip. → The new tests need no kettle snapshot; the kettle row is tested against a throwaway git repository.

## Migration Plan

Additive. Rollback is reverting the commit. The `package.json` engines floor moves from `>=22` to `>=22.13`, which only changes npm's engine warning. No row or phase is touched. One recipe is: the interlock arm's `arm.json` and `setup.sh` (D3). That is allowed because no interlock ledger row exists yet. The arm's recipe hash changes before any row records it.

## Open Questions

None. D1, D2 and D3 were answered by the owner on 2026-10-30.
