# Settle summary

Branch: `guided-setup`
PR title: feat(setup): one script from a fresh account to a ready runner

## Commit message

```
feat(setup): take a fresh disposable account to a ready runner with one script

Setting up a runner took about eighteen copy-paste steps that the doctor
checks and does not fix. `sh setup.sh [phase]` now does the free part of
it: it works from the doctor's own rows and the state of each task, read
in the environment a new login window will have, and ends with what it
did, what a person must still do and what is left for the run.

Summary of changes:
- setup.sh: a POSIX sh bootstrap that installs Node 22.20.0 into a new
  ~/opt/node after checking its SHA-256, then starts bin/setup.mjs. It
  never replaces a ~/opt/node that holds another version
- bin/setup.mjs: writes one marked block in the login profile, installs
  the npm tools and uv at the pins the doctor checks and a newer Node
  when a target needs one, clones missing targets from a bundle or a
  folder (never a URL), then prepares and grades the phase's tasks
- It asks for the typed word `disposable`, the source of each missing
  target and a yes to its plan; `--dry-run` changes nothing. It never
  creates the account, calls sudo, reads the token or calls a model
- Doctor: `collect` also returns `needs` and can judge the node on a
  given PATH, and the target check is exported; readiness findings carry
  their fixing command as `argv`; bin/tasks.mjs exports `oracleCached`.
  No doctor row, printed output or exit code changes
- Operator guide: section 2 presents the script and keeps the by-hand
  blocks; tests hold the guide's Node version equal to setup.sh's.
  README, eli5 and the changelog follow
- CLAUDE.md names setup.sh as the one exception to the .mjs rule

The tests use stub tools and temporary homes. The script has not been
run on a real fresh account yet.

Change: guided-setup
Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>

```

# Description

## Summary
Change: `guided-setup` (openspec/changes/guided-setup/proposal.md)
- Setting up a runner took about eighteen copy-paste steps. The doctor checks each one and fixes none, so a newcomer who got a block wrong was left with a failing row and no way forward.
- `sh setup.sh [phase]` now does the free part of setup: it installs the pinned tools, writes one login-profile block, clones missing targets from a bundle or a folder, and prepares and grades the phase's tasks. It ends with what it did, what a person must still do, and what is left for the run.
- It decides what to do from the doctor's own rows and each task's state, read in the environment a new login window will have, so it keeps no second list of what a phase needs.
- It reverses a recorded decision: two archived designs chose a guide and a doctor over an installer. The owner asked for the script on 2026-12-18. The account itself is still made by hand.

## Merge confidence

**HUMAN** · score 56 (amber range 40–79; 7 of 17 gating signals clean)
_`MERGE` means every local signal is green. It does not say the platform’s branch rules would let this pull request merge: required checks, required approvals, code owners, a draft state, unresolved review threads and a merge queue are not read here._

Assessed commit `2d612deeb2ec1cf67619e7e118810618a3cdddbe` against `origin/main` (merge base `38d1f0d818fe38dfe9ad7697ef26e04734a39a12`).

**Needs a fix**

- `spec.coverage` (amber): `5 added source file(s) no spec names: lib/prompt.mjs, lib/setup-plan.mjs, lib/setup-steps.mjs, lib/setup-targets.mjs, lib/tool-packages.mjs`

**Needs a person**

- `diff.shape` (amber): `1798 source line(s) exceed MERGE_BANDS.maxChangedLinesForMerge = 400`

**Needs more evidence**

- `review.ran` (amber): `dimension(s) with unread inputs: language, technical-lead, regression, security, domain, blast-radius`
- `conformance.delta` (amber): `22 of 91 scenario(s) unconfirmed`
- `run.integrity` (unobserved): `no run record: this assessment was not made by a ship run, which writes one at close`

**Flags:** `review.ran` domain-partial, `verify.suite` no-typecheck, `verify.suite` no-lint, `verify.suite` no-build, `verify.e2e` no-e2e, `verify.coverage` no-coverage, `ci.pipeline` no-pipeline, `conformance.living` requirements-omitted

**Labels:** `interlock/human-review`, `interlock/score-56`

<details>
<summary>All 18 signals</summary>

| Signal | Band | Flags | Reason and evidence |
| --- | --- | --- | --- |
| `review.blockers` | green |  | `no surviving blocker among 9 surviving finding(s); its proof of coverage does not hold`<br>`9 surviving finding(s): no blocker, no unrecognised severity` |
| `review.warnings` | green |  | `0 surviving warning(s), at or under MERGE_BANDS.maxWarningsForMerge = 2; its proof of coverage does not hold`<br>`no surviving warning` |
| `review.ran` | amber | domain-partial | `dimension(s) with unread inputs: language, technical-lead, regression, security, domain, blast-radius`<br>`selected: language, technical-lead, regression, security, domain, blast-radius`<br>`ran: language, technical-lead, regression, security, domain, blast-radius`<br>`depth: lean`<br>`domain review ran on a degraded input: 64 requirement(s) were left out of the domain reviewer's text by the size bound (LIMITS.maxDomainSpecChars, printed by 'interlock limits'); left with no requirement in the text: runner-lifecycle, judg…`<br>`unread: language: The tests under test/ (deps, doctor, operator-guide, prompt, setup-cli, setup-plan, setup-sh, setup-steps, setup-targets, task-commands) and test/fixtures/setup-world.mjs, read only through their pass result (They are tes…`<br>`unread: technical-lead: A full-suite result: 'node --test "test/*.test.mjs"' (two copies overlapped, and both exceeded the time limit) (One run moved to the background past 180s. A failure appeared in test/targets-cli.test.mjs:196, a test …`<br>`unread: regression: bin/setup.mjs lines 1-300 and 360-472, the plan-building and step-running paths beyond the prompt block (I read only the prompt, declaration and finally block; I did not trace every step failure route.); lib/setup-plan.…`<br>`unread: security: Tests, fixtures, openspec change artifacts, README, CHANGELOG, docs, CLAUDE.md. They hold no executable production path. (not security-relevant to the production paths; skipped to keep the review short)`<br>`unread: domain: The 6 operator-guide, 21 runner-lifecycle, 10 judged-grading and 27 task-catalog requirements the size cap left out of the block (The cap left them out of the input. The skill records them as degraded, not as my unread entr…`<br>`unread: blast-radius: Full contents of bin/setup.mjs, lib/setup-plan.mjs, lib/setup-steps.mjs, lib/setup-targets.mjs, lib/prompt.mjs and setup.sh. These are new files with no consumer outside the hunks, so I did not read their bodies. I ch…` |
| `review.adversarial` | green |  | `every surviving blocker and warning has at least MERGE_BANDS.minVerdictsPerFinding = 2, no refutation was refused, and the quality band removed no blocker`<br>`refused refutations: 0` |
| `risk.class` | green |  | `class medium is within MERGE_ALLOWED_CLASSES (low, medium)`<br>`class medium`<br>`unmatched-source-change: 10 non-docs path(s) with no matching risk rule: bin/doctor.mjs; bin/setup.mjs; bin/tasks.mjs (+7 more)` |
| `verify.suite` | green | no-typecheck, no-lint, no-build | `typecheck skipped: the profile names no type-check command (no-detectable-command); unit: unit suite is green; lint skipped: the profile names no lint command (no-detectable-command); build skipped: the profile names no build command (no-d…`<br>`typecheck skipped: the profile names no type-check command (no-detectable-command)`<br>`unit: unit suite is green`<br>`lint skipped: the profile names no lint command (no-detectable-command)`<br>`build skipped: the profile names no build command (no-detectable-command)` |
| `verify.e2e` | green | no-e2e | `no end-to-end suite is enabled or requested here (e2e-not-requested)`<br>`e2e skipped: e2e-not-requested` |
| `verify.coverage` | green | no-coverage | `coverage is not configured in this repository (the final verification verdict skipped it as coverage-not-configured)` |
| `ci.pipeline` | green | no-pipeline | `the pipeline input records no checks for the head commit`<br>`pipeline sha 2d612deeb2ec1cf67619e7e118810618a3cdddbe: no checks` |
| `conformance.delta` | amber |  | `22 of 91 scenario(s) unconfirmed`<br>`91 of 91 scenario(s) checked (the command counted 91); 22 unconfirmed` |
| `conformance.living` | green | requirements-omitted | `10 of 10 living requirement(s) checked, none unconfirmed`<br>`10 of 10 living requirement(s) checked (the command counted 10); 0 unconfirmed`<br>`10 requirement(s) asked and 64 left out by the size bound`<br>`left out: operator-guide: Three-way comparison from an existing runner`<br>`left out: operator-guide: The open tasks from an existing runner`<br>`left out: operator-guide: The pilot is read before the comparison`<br>`left out: operator-guide: Packs comparison from an existing runner`<br>`left out: operator-guide: An arm that cannot finish is taken out`<br>`left out: operator-guide: The packs results are read through vibe`<br>`left out: runner-lifecycle: Readiness report without a model call`<br>`left out: runner-lifecycle: Row shape and exit code`<br>`left out: runner-lifecycle: Secrets are never printed`<br>`left out: runner-lifecycle: Tools resolve where the runs resolve them`<br>`left out: runner-lifecycle: Tool requirements`<br>`left out: runner-lifecycle: Account checks`<br>`left out: runner-lifecycle: No stored forge credentials`<br>`left out: runner-lifecycle: Environment checks`<br>`left out: runner-lifecycle: Target checkout holds the pinned refs`<br>`left out: runner-lifecycle: Work root is usable`<br>`left out: runner-lifecycle: Phase-specific checks`<br>`left out: runner-lifecycle: Egress checks are opt-in`<br>`left out: runner-lifecycle: Harness leftovers are listed before anything is removed`<br>`left out: runner-lifecycle: Cleanup scope`<br>`left out: runner-lifecycle: Cleanup never reaches outside its patterns`<br>`left out: runner-lifecycle: Cleanup deletes only what the current user owns`<br>`left out: runner-lifecycle: State cleanup only in a chronometer checkout`<br>`41 more evidence line(s) left out of this row; --json carries them all` |
| `spec.coverage` | amber |  | `5 added source file(s) no spec names: lib/prompt.mjs, lib/setup-plan.mjs, lib/setup-steps.mjs, lib/setup-targets.mjs, lib/tool-packages.mjs`<br>`added, named by no spec: lib/prompt.mjs`<br>`added, named by no spec: lib/setup-plan.mjs`<br>`added, named by no spec: lib/setup-steps.mjs`<br>`added, named by no spec: lib/setup-targets.mjs`<br>`added, named by no spec: lib/tool-packages.mjs`<br>`12 of 66 tracked coverable source file(s) are named by a spec` |
| `diff.shape` | amber |  | `1798 source line(s) exceed MERGE_BANDS.maxChangedLinesForMerge = 400`<br>`source: 1798 changed line(s) in 10 file(s), counted toward the caps`<br>`test: 2543 changed line(s) in 11 file(s), not counted toward the caps`<br>`prose: 884 changed line(s) in 12 file(s), not counted toward the caps`<br>`total: 5225 changed line(s) (added plus deleted), 33 changed file(s)` |
| `decisions.open` | green |  | `26 ledger row(s), none needing a person and none invalid`<br>`agent_resolved D1`<br>`agent_resolved D2`<br>`agent_resolved D3`<br>`agent_resolved D4`<br>`agent_resolved D5`<br>`agent_resolved D6`<br>`agent_resolved D7`<br>`agent_resolved D8`<br>`agent_resolved D9`<br>`agent_resolved D10`<br>`agent_resolved D11`<br>`agent_resolved D12`<br>`agent_resolved D13`<br>`agent_resolved D14`<br>`agent_resolved D15`<br>`agent_resolved D16`<br>`agent_resolved D17`<br>`agent_resolved D18`<br>`agent_resolved D19`<br>`agent_resolved D20`<br>`agent_resolved D21`<br>`agent_resolved D22`<br>`agent_resolved D23`<br>`agent_resolved D24`<br>`agent_resolved D25`<br>`1 more evidence line(s) left out of this row; --json carries them all` |
| `run.integrity` | unobserved |  | `no run record: this assessment was not made by a ship run, which writes one at close` |
| `drift.stale` | green |  | `no living spec cites a file this change removed, and no other unarchived change shares its capabilities`<br>`0 broken citation(s) repo-wide, none of a file this change touched`<br>`1 unarchived change(s), none on this change's capabilities` |
| `policy.humanPaths` | green |  | `no changed path falls under the 0 always-human-review path(s) listed at origin/main`<br>`always-human-review paths read from origin/main: (none)`<br>`33 changed path(s), none under a listed path` |
| `plan.fidelity` | info |  | `no run record`<br>`no run record: plan fidelity is reported from a ship run, and this assessment has none` |

</details>

## Changes
- **guided-setup**: one command takes a fresh disposable account to a runner that is ready for one phase, short of the token and the probes
  - `setup.sh` (new): POSIX `sh` bootstrap that installs Node 22.20.0 into a new `~/opt/node` after checking its SHA-256, then starts `bin/setup.mjs`
  - `bin/setup.mjs`, `lib/setup-plan.mjs`, `lib/setup-steps.mjs`, `lib/setup-targets.mjs`, `lib/prompt.mjs` (new): the plan, the steps, the target clones and the prompts
  - `lib/tool-packages.mjs` (new): the npm package names, shared by the doctor and the setup
- **Supporting reads**: the setup reuses the doctor and the task command instead of copying them
  - `bin/doctor.mjs`: `collect` also returns `needs` and can judge the `node` on a given `PATH`; the target check is exported
  - `lib/target-readiness.mjs`: each finding carries its fixing command as `argv`
  - `bin/tasks.mjs`: exports `oracleCached`
- **operator-guide**: section 2 presents the script and keeps the by-hand blocks as the same steps done manually
  - `docs/operator-guide.md`, `README.md`, `docs/eli5.md`, `CHANGELOG.md`
  - `CLAUDE.md` names `setup.sh` as the one exception to the `.mjs` rule

## Must Not Change
- The doctor's rows, printed output and exit codes: every existing test in `test/doctor.test.mjs` passes and none was edited; the branch only adds cases there.
- The arms, phases, tasks, targets and the driver: the diff touches no file under `arms/`, `phases/`, `tasks/` or `targets/`, nor the driver.
- The guide names every pin the code enforces: `test/operator-guide.test.mjs` still compares the guide with the pins, now through the shared package map.
- Secrets stay out of login profiles: the setup's profile block holds only three settings, and tests run the setup with a token in its environment and check where it goes.

## High Risk Changes
- Someone runs the script in a personal account. It asks for the typed word `disposable` before it changes anything, stops on a failing account check, never replaces an existing `~/opt/node`, and has `--dry-run`. An account that already sets `CHRONOMETER_DISPOSABLE_RUNNER=1` is taken as declared and is not asked.
- The login profile is rewritten in place. An interrupted write could lose the person's own lines; the write is one small call, made only when the block changes, in an account declared disposable. The review kept this as a suggestion.
- It runs npm lifecycle scripts for the tools it installs, as the by-hand blocks did. Versions are pinned and the account is disposable by declaration.
- The Node checksum comes from the same host as the archive, so it proves the download is the published file and not that the publisher is honest. This is the trust the guide already asked for.
- The script has not been run on a real fresh account. The owner rehearses it once before pointing anyone at it.

## Prerequisites to Production
Before merging: none
Before deploying: one rehearsal of `sh setup.sh` on a real fresh account, before the guide is handed to a newcomer

## How to Roll Back
Undo: revert the merge commit. It deletes the new files and restores the three edited modules and the documents; no recorded run, cache or phase depends on them.
Not undone by a revert: what the script already installed on an account it was run in (`~/opt/node`, the npm tools, the login-profile block, cloned targets). Deleting the disposable account removes it.
Order: no order

## Testing
- Ran: unit `node --test "test/*.test.mjs"` exit 0 session-recorded, 1558 tests: 1546 passed, 0 failed, 12 skipped
- Not run: typecheck, lint, build, coverage, e2e
- Proof: the latest `Validation — 2d612deeb2ec1cf67619e7e118810618a3cdddbe` comment on this pull request
