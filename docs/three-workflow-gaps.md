# Three-workflow comparison: readiness and gaps

Written 2026-12-10 against harness `088ce1c` plus 10 uncommitted paths (branch `replicable-eval-setup`).

The comparison wanted:

1. **plan-mode**: built-in plan mode, then implement.
2. **OpenSpec, latest release**: explore, propose, implement, archive.
3. **Interlock**: spec, then ship.

## 1. Verdict

**Not ready for the three-way comparison. Ready for plan-mode alone, on a runner, once the tree is committed.**

| Workflow | State | What is missing |
|---|---|---|
| plan-mode + implement | arm exists, never run | two probes, then the smoke run (§3 B) |
| OpenSpec latest | **no arm** | the whole recipe, plus four harness changes (§3 C) |
| Interlock | arm exists at v1.7.0, never run, would fail every run as shipped | re-pin to the current release, two recipe fixes, probes (§3 D) |
| Comparing the three | the report compares each arm with `vibe` only | arm-against-arm tables, a per-stage breakdown, a phase file (§3 E) |

One more OpenSpec change to this repository is needed. Its brief is in §6.

## 2. What was checked

Checked today, with no model call:

| Check | Result |
|---|---|
| `npm test` | 474 pass, 0 fail, 0 skipped |
| `node bin/tasks.mjs validate` | catalog valid, 10 tasks |
| `node bin/tasks.mjs oracle all`, `node bin/grade.mjs oracle all` | pass for T1 to T10 (cached snapshots from October) |
| `node bin/doctor.mjs phases/plan-mode-smoke.json` on the owner's account | pass 7, fail 10, unobserved 3 (§3 F) |
| Published versions (npm) | Claude Code 2.1.337, OpenSpec 2.3.0, Interlock 1.24.0; the old pins 2.1.307 and 1.15.0 are still installable |
| `openspec init --tools claude` in a scratch folder | observed at OpenSpec 2.0.0 only (§3 C4) |

Not checked, so `unobserved`:

- Any real `claude -p` run. No probe and no phase has ever run: `probes/`, `runs/` and `results/` do not exist.
- OpenSpec 2.3.0 and Interlock 1.24.0 inside the harness. Only their published layout was read.
- Whether Interlock 1.24.0 works with OpenSpec 2.3.0. Its README names 2.0.0.

## 3. Gaps

Size: **S** is a one-file edit, **M** a few files with tests, **L** a new capability.

### A. Before any run

| # | Gap | Evidence | Fix | Size |
|---|---|---|---|---|
| A1 | 10 paths are uncommitted, among them the `{brief}` fix that hands every arm the task contract | `git status` | commit them; rows do not record the harness commit, and a second machine can only clone what is committed | S |
| A2 | Neither chronometer nor kettle has a git remote | `git remote -v` prints nothing in both | for a second machine, move both as git bundles (§5), or publish them first | S |
| A3 | No probe verdict exists | no `probes/` folder | run the probes on the runner; every phase refuses without `probes/builtin-skills.json` on the CLI pin | S |
| A4 | Both finished OpenSpec changes are unarchived, so `openspec/specs/` is empty | `openspec list`: both complete; `openspec/specs/` holds 0 files | archive both before the next change, so its delta specs have main specs to modify | S |
| A5 | The guide's kettle ref check fails on a good checkout | `git rev-parse --short` takes one revision: with two, git 2.54.0 prints `fatal: Needed a single revision`. The guide then tells the operator a ref was not pushed. `docs/operator-guide.md` §1 and `docs/workflow-test-plan.md` §2 row 14 | **Fixed 2026-12-14**: both files now check one ref at a time in a loop | S |

### B. plan-mode + implement

The arm is `arms/plan-mode/`. Nothing in the recipe needs to change before its first run.

| # | Gap | Evidence | Fix | Size |
|---|---|---|---|---|
| B1 | Six assumptions about plan mode under `-p` hold only on paper | `docs/workflow-test-plan.md` §5.1 | the `exit-plan-mode` probe and `plan-mode-smoke` settle them | S |
| B2 | `workflow-complete` proves a plan file was written, not that it was followed | `evidence` is `{cfg}/plans/*.md` | accept for now; the per-stage table (E2) shows whether step 2 did the work | – |

### C. OpenSpec latest

| # | Gap | Evidence | Fix | Size |
|---|---|---|---|---|
| C1 | There is no OpenSpec arm | `arms/` holds interlock, mattpocock, plan-mode, pstack, spec-kit, superpowers, vibe | write `arms/openspec/`: `arm.json`, `setup.sh`, `CLAUDE.append.md`, `NOTES.md` | L |
| C2 | The catalog refuses an eighth arm | `lib/catalog.mjs` `ARM_NAMES`, and `validateCatalog` reports "is not one of the seven arms"; `test/kettle-catalog.test.mjs` "exactly the seven arms"; the arm-recipes spec | open the list in code, test and spec | M |
| C3 | The harness knows OpenSpec only at 1.15.0, as an Interlock dependency | `arms/interlock/arm.json` `pins.openspec`; latest is 2.3.0 | pin the new arm at 2.3.0; see D4 for the shared version | S |
| C4 | OpenSpec 2.x ships skills, not `/opsx:` commands, and the set depends on the machine's global profile | at 2.0.0, `openspec init --tools claude` wrote five skills under `.agents/skills/`, linked from `.claude/skills/`: `openspec-explore`, `-propose`, `-apply-change`, `-archive-change`, `-sync-specs`; the global config here has a custom profile | `setup.sh` names the profile explicitly and fails on any other CLI version; repeat this observation at 2.3.0 | M |
| C5 | Archiving writes `openspec/specs/**`, which is not on the artifact list | `lib/artifact-paths.mjs` lists `openspec/changes/**` only | add it. Otherwise every archived run fails `scope`, and the blind judge sees spec files that give the arm away | S |
| C6 | OpenSpec's telemetry switch never reaches a run | `bin/run.mjs` `RUN_VARIABLES` holds only the superpowers switch; the child environment drops everything else | add `OPENSPEC_TELEMETRY=0` | S |
| C7 | No probe shows that a project skill expands from a leading `/` under `-p` | `docs/workflow-test-plan.md` §5.7 records the same hole for spec-kit | add a project-skill probe; it serves both arms | M |
| C8 | The driver cannot tell that apply finished | `repeatUntil` takes a glob or a result pattern; "no unchecked box in `tasks.md`" is neither | done 2026-12-15: `repeatUntil.tasksChecked` ends the repeat when every box in the matched task lists is checked, after a griddle-1 apply that finished all nine tasks stalled on the reply pattern | M |
| C9 | What `openspec-explore` does with nobody to talk to is unobserved | the skill is a conversation partner by design | an `openspec-chain` probe on T1, from explore to an archived change | M |

### D. Interlock

| # | Gap | Evidence | Fix | Size |
|---|---|---|---|---|
| D1 | The arm pins v1.7.0; the current release is 1.24.0 | the sha `eff18b6…` is fixed in `lib/catalog.mjs` `PINNED_SOURCES`, `test/kettle-catalog.test.mjs` and the arm-recipes spec | re-pin to v1.24.0: tag object `f7cdbeb5c4632c9991b786aae38d71f54e0b78cc`, commit `f7b29006eebaca82cd9e694186deef3be1562854` | M |
| D2 | At 1.24.0 the binaries are in `cli/`, not `bin/` | the 1.24.0 package's `bin` field; the arm has `load.pathPrepend: "bin"` | change it to `cli`, or `interlock-run` resolves to whatever copy the runner has | S |
| D3 | As shipped, every run ends `harness_failure: fired` | `bootstrapMarker` still matches `^interlock preflight` in assistant text, but that line is hook output; `docs/workflow-test-plan.md` §5.3 says so and the fix was never applied | set `bootstrapMarker` to `null`; `expectedPlugins` still proves the load | S |
| D4 | One `openspec` binary serves both spec arms, and they would pin different versions | the arm pins 1.15.0; Interlock 1.24.0's README installs 2.0.0; the OpenSpec arm wants 2.3.0 | one version for both (§6, decision 2) | S |
| D5 | The arm measures the lean, secondary host, not `/interlock:ship` | steps: `/interlock:spec`, a resume that settles `needs_human` rows, then `interlock-run {change} --host claude`. No strict review, no handoff, no archive | keep lean for the first comparison and say so in the report (§6, decision 4) | – |
| D6 | The `interlock-chain` and `plugin-slash` probes were written for 1.7.0 and never run | `bin/probe.mjs` | rerun both at the new pin; fix what they find before the arm's first row | M |
| D7 | The price table stops at the models of October | `lib/prices.mjs` has `claude-opus-5-5`, `claude-sonnet-5-5`, `claude-haiku-4-5` | add the models the lanes use at 1.24.0. A model outside the table makes that run's cost `unobserved` | S |
| D8 | The test profile `setup.sh` writes follows the 1.7.0 shape | `arms/interlock/setup.sh` writes `.claude/testing/profile.json` version 1 | check it against 1.24.0 in the probe | S |

`interlock-run --help` at 1.24.0 says headless `claude -p` use is on a different billing path from the interactive Workflow runtime. Confirm how your plan bills it before a long phase. Every arm here runs through `claude -p`.

### E. Comparing the three

| # | Gap | Evidence | Fix | Size |
|---|---|---|---|---|
| E1 | The report compares every arm with `vibe` and nothing else | `bin/report.mjs` `BASELINE_ARM = 'vibe'`: headline, sign-flip tests and judged records are all "against vibe". A phase without `vibe` has nothing to compare against | keep `vibe` in the phase as the control, and add a table for every pair of arms. The judge already scores every pair within a task and repetition; the report drops the pairs without `vibe` | L |
| E2 | No per-stage breakdown | the ledger's `steps[]` holds cost, turns and duration per `claude` step; `bin/summary.mjs` prints only the step modes | a per-arm stage table: plan and implement; explore, propose, apply and archive; spec, resolve and ship | M |
| E3 | The planning artifacts are counted, not read | `artifacts` records files and bytes; the judge's diff has them stripped | record facts a script can check: requirements, scenarios, tasks, tasks checked at the end, `openspec validate` exit. A judged reading would not be blind | M |
| E4 | No phase holds these arms | `phases/` | a one-run-per-arm smoke phase, then the comparison phase, both with caps set | S |
| E5 | Five tasks cannot reach significance | the smallest p with n tasks is 2/2^n: 0.0625 at 5, 0.031 at 6 | use at least 6 tasks | – |
| E6 | Most tasks sit at the ceiling | the local task review expects `vibe` above 0.8 on T1, T2, T3, T4, T6, T7; T9 and T10 are proven but in no phase | take T1, T4, T5, T8, T9 and T10. Expect the arms to separate on cost, time, process and reliability more than on pass rate | S |
| E7 | The workflows stop at different points | implement, archive, commit | the stage table (E2) shows cost up to working code and after it | – |
| E8 | Caps are per phase, and T10 is far larger than T1 | `phases/*.json`; T10's contract is 30 KB | size the step caps from the smoke runs. A cap is a ceiling, so a large one does not change a small run | S |

Worst-case spend per run is `steps × (1 + resumes) × stepBudgetUsd` (`docs/workflow-test-plan.md` §4). What a run really costs per arm is `unobserved` until the smoke phase.

### F. The runner

The owner's account on this Mac is not a runner, and it should not become one (§5, option 2). The doctor rows that fail there:

| Row | Observed | Fresh runner |
|---|---|---|
| `account.forge-credentials` | `~/.config/gh/hosts.yml` and two private keys in `~/.ssh` | passes: bundles need no credential |
| `env.disposable-marker`, `env.auth`, `env.updates-off` | unset | set by the guide's profile and one `export` |
| `tool.claude` | 2.1.337 on the interactive PATH, 2.1.319 on the login-shell PATH; the pin is 2.1.307 | installed at the pin |
| `tool.jscpd`, `tool.knip`, `tool.eslint` | not installed | installed at the pins |
| `phase.builtin-skills` | no probe output | written by the probe |
| `work-root` | failed only because the check ran inside Claude Code's sandbox | passes in a plain terminal |

## 4. Open decisions

Each has a recommended answer. The brief in §6 carries them.

| # | Decision | Recommended |
|---|---|---|
| 1 | Interlock pin | v1.24.0, the release you use today |
| 2 | OpenSpec version | one version for both spec arms: 2.3.0 if Interlock 1.24.0 runs on it, otherwise the newest it supports, named in the report |
| 3 | Claude Code pin | move every phase to 2.1.337. Both current workflows were released after 2.1.307, whether they load on it is unobserved, and no row exists to invalidate |
| 4 | Interlock path | keep lean `interlock-run --host claude` as the scored arm; add a probe that says whether `/interlock:ship` runs under `-p` |
| 5 | Does the Interlock arm archive | no. Compare at the tested commit and show OpenSpec's archive stage on its own line |
| 6 | Where to run | the other laptop (§5, option 1) |

## 5. Setup and teardown

The harness needs no `npm install`: it has no dependencies. What gets installed is the tools the runs call.

### Option 1 (recommended): the other laptop, from scratch

This is `docs/operator-guide.md` as written, with bundles in place of a clone URL. Today it runs `plan-mode-smoke` and `plan-mode-vs-vibe`. After the change in §6 it runs the three-way phases the same way.

**On this Mac**

1. Commit the 10 uncommitted paths.
2. Make the bundles, then copy both files to the laptop (AirDrop or a USB stick):

   ```sh
   git -C ~/IdeaProjects/chronometer bundle create ~/chronometer.bundle --all
   git -C ~/IdeaProjects/kettle bundle create ~/kettle.bundle --all
   ```

3. Run `claude setup-token` and keep the token in your password manager.

**On the laptop**

4. Create the `chronorunner` standard account and make its home private (guide §2, "Create the account"). Put the two bundles where it can read them (`/Users/Shared/` on macOS).
5. Clone, as the runner:

   ```sh
   mkdir -p ~/IdeaProjects
   git clone /Users/Shared/chronometer.bundle ~/IdeaProjects/chronometer
   git clone /Users/Shared/kettle.bundle ~/IdeaProjects/kettle
   ```

   The guide's ref check works on this clone (gap A5 is fixed). The doctor's `target.kettle` row in step 8 checks the same refs, and it passed on a bundle clone made this way today. The chronometer clone lands on the branch that was checked out when the bundle was made.
6. Install into the runner's home (guide §2): Node 22.20.0 from the tarball, the login profile, then

   ```sh
   npm config set prefix ~/.npm-global
   npm install -g @anthropic-ai/claude-code@<phase pin> @fission-ai/openspec@<arm pin> jscpd@5.4.0 knip@6.40.0 eslint@10.12.0
   ```

   `uv` is not needed: only spec-kit uses it. Interlock is not installed: its arm clones the pinned release from `github.com` for every run.
7. `export CLAUDE_CODE_OAUTH_TOKEN='<token>'` in the runner window. Never write it to a file.
8. Guide §3: the doctor (once with `--network`), the two snapshots, `validate`, `materialize all`, both oracle commands, `npm test`.
9. Guide §4: probes, the smoke phase, the comparison phase, the judge, the report.

Network the laptop needs: `nodejs.org` and `registry.npmjs.org` during install; `api.anthropic.com` for every run; `github.com` for the Interlock clone.

**Bring the results back**

10. On the laptop: `cd ~/IdeaProjects/chronometer && tar -czf /Users/Shared/chronometer-results.tgz runs results probes`.
11. Copy the archive to this Mac and unpack it in `~/IdeaProjects/chronometer`. `runs/`, `results/` and `probes/*/` are gitignored.

**Teardown**

12. On the laptop, as the runner: `node bin/clean.mjs --state --yes`.
13. As an administrator: `sudo sysadminctl -deleteUser chronorunner && sudo rm -rf /tmp/chronometer-work`, then delete the two bundles and the results archive from `/Users/Shared/`.
14. On this Mac: delete `~/chronometer.bundle` and `~/kettle.bundle`.

Nothing on this Mac changes except the two bundle files and the unpacked results.

### Option 2: this Mac, your own account

It works, but it is the setup the harness was built to refuse. State of the risk first, because no setup step removes it:

- Every arm runs model-written shell commands with no permission prompt, as you. Everything your account can read or write is in reach: the other repositories in your home folder, the work repositories included, `~/.claude`, browser profiles, and the credentials of every CLI you are logged in to.
- The leakage audit and `outside_reads` report what a run read after it ended. They prevent nothing.
- Exporting `CHRONOMETER_DISPOSABLE_RUNNER=1` here declares this account disposable. The guide says never to do that on your own account.

**Setup: every change to the account**

1. Commit the 10 uncommitted paths.
2. `claude setup-token`; export the token per Terminal window.
3. Install the pinned tools into their own prefix:

   ```sh
   npm install -g --prefix ~/.chronometer-tools @anthropic-ai/claude-code@<phase pin> @fission-ai/openspec@<arm pin> jscpd@5.4.0 knip@6.40.0 eslint@10.12.0
   ```

4. Append two lines to the end of `~/.zprofile`:

   ```sh
   export PATH="$HOME/.chronometer-tools/bin:$PATH"
   export DISABLE_UPDATES=1
   ```

   The harness starts every child through `/bin/zsh -l`, which re-reads this file, so the lines cannot be scoped to the eval. While they are there, every new Terminal window gets the pinned `claude` and `openspec` in place of your daily ones, with updates off.
5. For the doctor's `account.forge-credentials` row: `gh auth logout`, move every private key out of `~/.ssh`, and remove any git entry from the macOS keychain. Until you undo this, git over those keys and `gh` do not work. The driver does not check this row, so a phase starts without this step, with the credentials in reach of the arms.
6. In the Terminal window that runs the phase: `export CHRONOMETER_DISPOSABLE_RUNNER=1`. Do not put it in the profile.
7. Run everything from a plain Terminal window, not from inside a Claude Code session: its sandbox blocks `/tmp/chronometer-work` and the snapshot build.
8. Guide §3 and §4 from there on.

**Teardown: undo each of the above**

1. `node bin/clean.mjs --yes` removes the scratch under `/tmp/chronometer-work` and the system temporary folder. `runs/`, `results/` and `probes/` stay in the repository folder, gitignored.
2. Delete the two lines from `~/.zprofile`, then `rm -rf ~/.chronometer-tools`.
3. Move the keys back into `~/.ssh`; `gh auth login`.
4. Close the Terminal window that held the token and the marker.

In between, a dedicated standard account on this Mac is the guide exactly as written: no bundles, no second machine, and the account is deleted with one command. It still shares this machine's disk and network.

In every option, the runs draw on the same plan limits as your daily Claude Code use when they use your subscription token.

## 6. One more OpenSpec change: yes

The gaps in §3 C, D and E touch the catalog, one new arm, one re-pinned arm, the probes, the driver's run environment, the artifact list, the report, the summary, the doctor, the phases, three documents, and their tests and specs. That is one change, not a handful of edits.

Two things it is not:

- **Not the work-repository catalog.** That is a separate, larger change, and it waits on its own first decision (whether work code may run on the eval runner).
- **Not a new task.** A second large task brief is not needed for this comparison. T10 is the whole second-counter launch as one job, T9 is its wiring, both pass their oracle checks, and neither is in any phase. A new large task needs an oracle and hidden tests, which belongs to the catalog work.

### Before the change

1. Commit the working tree (A1).
2. Archive `build-workflow-eval-harness` and `replicable-eval-setup` (A4).
3. Optional, and worth doing: run `plan-mode-smoke` on the laptop now. It needs no code change, it stops at $30 (list-price estimate), and it is the first real `claude -p` run this harness will have seen. What it shows belongs in the spec.

### The brief

Hand this to `/interlock:spec`.

> **Change: three-workflow-comparison**
>
> I want to compare three ways of working on the same kettle tasks, in detail, with plain prompting as the control: Claude Code's plan mode followed by implementation; OpenSpec at its latest release, run as explore, propose, apply, archive; and Interlock at its current release. Today the harness can run only the first. The OpenSpec workflow has no arm, the Interlock arm is pinned to a release from October and would fail every run as shipped, and the report compares each arm with `vibe` but never with each other.
>
> **What must be true when this is done**
>
> 1. **An `openspec` arm.** It pins the OpenSpec CLI at the latest release at the time of the spec (2.3.0 on 2026-12-10), and its setup fails on any other version. Setup installs OpenSpec's Claude skills into the work tree with the profile named explicitly, so the runner's global OpenSpec config cannot change which skills exist. The steps follow OpenSpec's own published flow at that pin: explore, propose, apply, archive. Its evidence is the archived change with its `tasks.md`. Its autonomy block pre-answers only the gates OpenSpec documents. `NOTES.md` records every place the recipe departs from the published flow.
> 2. **Interlock at v1.24.0.** Tag object `f7cdbeb5c4632c9991b786aae38d71f54e0b78cc`, commit `f7b29006eebaca82cd9e694186deef3be1562854`. Its binaries are under `cli/` at that release. The bootstrap marker goes, because it matches hook output the driver never reads. The arm stays lean and headless (`interlock-run --host claude`), and the notes and the report say which host was measured.
> 3. **One OpenSpec version for both spec arms**, checked by the doctor. If Interlock 1.24.0 does not run on the latest OpenSpec, both arms take the newest version it supports, and the report says so.
> 4. **The catalog accepts these arms.** The arm list stops being "exactly seven", in the code, the tests and the spec. The pin table holds the new Interlock commit.
> 5. **Every phase moves to the current Claude Code release** (2.1.337 on 2026-12-10), with the built-in skill baseline recorded again on it. The price table gains every model the arms use at the new pins. A model that is still missing keeps the run's cost `unobserved`.
> 6. **OpenSpec's telemetry is off in every child process**, the way the superpowers switch already is.
> 7. **Fair grading for arms that archive.** `openspec/specs/**` counts as a planning artifact: it is outside the scope count and stripped from the judge's diff. Any other path the OpenSpec skills write is either on the artifact list or reported by name.
> 8. **Probes.** One shows whether a project skill expands from a leading `/` under `-p`. One runs the OpenSpec chain on T1 from explore to an archived change and names the stage where it stopped. The Interlock chain probe is proved again at v1.24.0. One more says whether `/interlock:ship` runs under `-p` on the pinned CLI; its answer is recorded and gates nothing.
> 9. **Phase files with caps set.** A smoke phase: `vibe`, `plan-mode`, `openspec` and `interlock` on T1, one run each. A comparison phase: the same four arms on T1, T4, T5, T8, T9 and T10, three runs each. Step caps are sized from the smoke runs so that T10 fits.
> 10. **The report compares the arms with each other.** For every pair of arms: the task-level sign-flip test on hidden pass fraction and on cost, Holm-adjusted over every comparison tested, and the judged pairwise record. The judge already scores every pair. The headline against `vibe` stays.
> 11. **A per-stage table**, in the report and in `bin/summary.mjs`: cost, wall time and turns for each stage of each arm, with the stage names declared by the arm. It shows the cost up to working code apart from what comes after, because the three workflows stop at different points.
> 12. **Artifact facts.** For each run, counts a script can check: requirements, scenarios and tasks written, tasks checked at the end, and whether `openspec validate` passes. Each carries a reason and is `unobserved` when it cannot be read. No judged reading of the artifacts: it could not be blind.
> 13. **A second machine can be set up without a git host.** The operator guide covers cloning chronometer and kettle from git bundles, so the runner never holds a git credential. Its kettle ref check is replaced by one that works: `git rev-parse --short` with two revisions fails on a good checkout. The guide, the test plan and the README name every new pin, host and phase.
>
> **Out of scope**
>
> - Running any probe or phase. That spends money and needs the runner.
> - The work-repository targets and everything they need.
> - New tasks, and changes to any task's brief, contract or oracle.
> - Interlock's strict path, and `/interlock:ship` as a scored arm.
> - Fixes to mattpocock, pstack, superpowers and spec-kit.
>
> **Rules that still hold**
>
> Zero dependencies, Node standard library only. All source is `.mjs`. Code copied from another project carries a provenance comment. Every criterion value carries a reason, and `unobserved` is recorded rather than a guess. No kettle source is tracked.
>
> **Done when**
>
> - `node bin/tasks.mjs validate` passes with the new arm, and `npm test` passes.
> - The stub-driven end-to-end test runs the `openspec` arm through its four steps, including discovery of the change and the archive evidence.
> - A fixture ledger produces a report with the pairwise and per-stage tables, byte-identical for the same ledger and seed.
> - `node bin/doctor.mjs` on the smoke phase names both spec arms' OpenSpec pin and the new CLI pin.

### After the change

On the runner: the probes, the four-run smoke phase, a read of every smoke transcript, then the comparison phase (72 runs), the judge and the report.

## 7. The split: five changes, not one

Added 2026-12-10, after §6 was handed to `/interlock:spec`. The list in §6 of what must be true still describes the outcome. It cannot be one change: Interlock allows 8 capabilities and 32 tasks per change (`interlock limits`), and the 13 items change requirements in at least 10 of the 13 capabilities under `openspec/specs/`. A change that wide stops before its artifact review.

The five changes, in the order they land:

| # | Change | §6 items | Capabilities it changes | Builds on | State |
|---|---|---|---|---|---|
| 1 | `current-release-pins` | 2, 5, the pin table of 4, the Interlock side of 3 | arm-recipes, process-capture | nothing | specced: `openspec/changes/current-release-pins/` |
| 2 | `add-openspec-arm` | 1, 3, the arm list of 4, 6, 7 | arm-recipes, run-isolation, outcome-grading, runner-lifecycle | 1 | built: `openspec/changes/archive/2026-12-15-add-openspec-arm/` |
| 3 | `workflow-probes` | 8 | phase-zero-probes | 1, 2 | replaced by `three-way-comparison` |
| 4 | `pairwise-and-stage-report` | 10, 11, 12 | eval-report, results-summary, arm-recipes, process-capture, run-driver | 2 | replaced by `three-way-comparison` |
| 5 | `three-workflow-phases-and-guide` | 9, 13 | operator-guide, eval-report | 2, 3, 4 | replaced by `three-way-comparison` |

To have changes 2 to 5 written in one run, each with its own review: `/interlock:spec --batch docs/three-workflow-gaps.md`. Each is then shipped on its own, in this order.

### What each later change should know

Found while writing change 1. Each line names the change it is for.

- **2, one OpenSpec version.** The doctor already notices two different OpenSpec pins in scope, but reports the row as `unobserved` (`bin/doctor.mjs` `armToolRow`). Item 3 wants a failure, and catalog validation should refuse it too.
- **2, Node.** OpenSpec 2.3.0 declares Node 22.20.0 or newer. Change 1 keeps the harness floor at 22.13 and says so in the guide.
- **2, a runner with its own Interlock.** The clone's `cli/` is first on `PATH` for the shell step. A `claude` step starts through a login shell, whose profile can put another `interlock` ahead. A doctor row that fails when the login shell resolves `interlock` or `interlock-run` would close that.
- **2, the arm list.** `ARM_NAMES` has three readers: the catalog validator, the report's arm order (`bin/report.mjs` `orderArms`) and the plot colours (`lib/svg.mjs` `armStyles`). The last two already accept an arm outside the list.
- **2, probes taken from change 3.** Change 2 took the two OpenSpec probes, `project-skill` and `openspec-chain`, from change 3, because the arm declares them and the doctor and the driver gate on them.
- **2, a smoke phase taken from change 5.** Change 2 took a one-arm smoke phase, `phases/openspec-smoke.json`, from change 5, so the arm can be run before the comparison phases exist.
- **2, the arm ends at apply.** By the owner's decision of 2026-12-14 the arm does not archive, and its workflow is complete when every task in `tasks.md` is checked. §6 item 7 is therefore not done, because no arm archives.
- **3, the OpenSpec pin.** The `interlock-chain` probe at the new pins decides whether OpenSpec stays at 2.3.0. The fallback is 2.0.0 for both arms. Interlock v1.24.0 accepts any OpenSpec from 1.8.0 up, and 2.0.0 is the one version it tests.
- **3, model ids.** Which ids the CLI resolves `haiku`, `sonnet` and `opus` to is unobserved. A probe that lists the models its transcripts name would show whether the price table covers them.
- **4, cost pairs.** One unpriced model makes a run's whole cost `unobserved` (`bin/run.mjs` `costFigures`), and the cost test drops that pair. The pairwise tables should count those drops per pair of arms.
- **5, the smoke label.** The report treats a phase as a smoke run only when its id is `phase-0` or it sets `smoke: true` (`bin/report.mjs` `renderReport`). `plan-mode-smoke` does neither, so today it would get a headline table from one run per cell. The new smoke phase needs the flag, and `plan-mode-smoke` probably does too.
- **5, the caps.** §6 item 9 asks for comparison caps sized from the smoke runs, and no smoke run exists. Either the comparison phase ships with its caps unset, so the driver refuses it until the operator sets them, or it ships with a stated worst-case estimate. That is the owner's call.
