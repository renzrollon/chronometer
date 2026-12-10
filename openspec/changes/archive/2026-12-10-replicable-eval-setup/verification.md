# Verification run: replicable-eval-setup

Task 3.2. Run on the author's development machine inside the repository's sandbox, not on a runner, so `fail` rows from the doctor are expected. Home paths are written `$HOME`. Harness HEAD was `99886b3` with uncommitted changes.

## `node bin/doctor.mjs phases/plan-mode-smoke.json`

Exit code 1 (expected: a `fail` row exists). Last line: `pass 7, fail 10, unobserved 3, n/a 3`. Header:

```
harness: $HOME/IdeaProjects/chronometer at 99886b3
uncommitted paths: 16 (run phases from a committed state; rows do not record the harness commit)
kettle checkout: $HOME/IdeaProjects/kettle
login shell: /bin/zsh -l; profile it reads: ~/.zprofile
scope: phase plan-mode-smoke; arms plan-mode
```

All 23 rows printed, in this order and with these statuses:

| Row | Status | Why it is expected on this machine |
|---|---|---|
| `account.not-root` | pass | uid 501 |
| `account.other-homes` | pass | no other home under `/Users` |
| `account.forge-credentials` | fail | the author's GitHub CLI and ssh keys are present (contents not read) |
| `env.disposable-marker` | fail | `CHRONOMETER_DISPOSABLE_RUNNER` is unset here |
| `env.auth` | fail | no token exported |
| `env.updates-off` | fail | `DISABLE_UPDATES` is unset |
| `env.login-clean` | pass | the login shell adds none of the listed variables |
| `tool.node` | pass | above the `>=22.13` floor in both environments |
| `tool.git` | pass | present in both |
| `tool.claude` | fail | 2.1.314 on the doctor `PATH` and 2.1.161 in the login shell, against the pin 2.1.307 |
| `tool.uv`, `tool.openspec` | n/a | no arm in scope needs them (spec-kit and interlock would) |
| `tool.jscpd`, `tool.knip`, `tool.eslint` | fail | not installed here |
| `target.kettle` | pass | `demo-baseline` is `18a56de`, `4a65c70` resolves |
| `work-root` | fail | `/tmp/chronometer-work` is absent and `/tmp` is not writable in the sandbox (EPERM) |
| `phase.config` | pass | schema valid, every cap positive |
| `phase.probes` | n/a | only `phase-0` is gated on probes |
| `phase.builtin-skills` | fail | `probes/builtin-skills.json` does not exist here |
| `net.api`, `net.github`, `net.pypi` | unobserved | `--network not passed` |

No `doctor-*` directory remained under `/tmp` afterwards. `node bin/doctor.mjs no-such-phase` exited 2 and printed no rows.

## `node bin/clean.mjs --state` (dry run)

Exit code 0.

```
harness root: $HOME/IdeaProjects/chronometer
work roots: /tmp/chronometer-work; system temporary directory: /private/tmp/claude-501
     346.9 KiB  $HOME/IdeaProjects/chronometer/.cache
nothing was deleted: 1 path listed; pass --yes to delete them
```

`.cache` still existed afterwards. `runs/` and `results/` do not exist in this checkout, so only `.cache` was listed.

## `node bin/summary.mjs fixture` on a fixture root

Task 1.7's fixture root does not exist yet (`test/summary-clean.test.mjs` is not written). So this ran against a throwaway root, `CHRONOMETER_ROOT=$TMPDIR/fixroot`, with a three-row ledger (a scored and judged run, a capped run with no cost, a scored run whose judge file excludes it as `judge-overlap`) and two `judge.json` files. Exit code 0.

```
T1/plan-mode/1: ok
  outcome: hidden tests 9/9; integrity=pass scope=pass autonomy=pass
  process: $4.12, 18 min, steps plan -> bypassPermissions, gate resumes 0, permission denials 0
  judge: language 8, qa 7; verdict merge
  friction reread: src/router.mjs read 3 times
T1/vibe/1: capped (cap: error_max_turns)
  outcome: hidden tests unobserved (no hidden run); integrity=unobserved
  process: cost unobserved (transcript missing), wall unobserved (no step ran), steps none, gate resumes 0, permission denials 0
  judge: not judged (capped)
T1/plan-mode/2: ok
  outcome: hidden tests 7/9; integrity=pass
  process: $5.50, 25 min, steps plan -> bypassPermissions, gate resumes 1, permission denials 2
  judge: score unobserved (excluded: judge-overlap)
```

The output contained neither `null` nor `undefined`, and was byte-identical when run from `/`. `node bin/summary.mjs nope` against the same root exited 1 and named `results/runs.jsonl` and the phase.

Two things to carry forward. A `judge.json` is read only when it carries `"schema": "chronometer.judge/1"`; a first attempt without it printed `not judged (ok)` for a run that had a file. Task 1.7's fixtures need the schema field.

## Not observed

- The Linux install block (`apt-get` or `dnf`, `useradd -m -s /bin/bash`, the Node `linux` tarball) and the macOS account block (`sysadminctl`) are `unobserved`. Neither has been run on a real runner. The first replication, which follows `docs/operator-guide.md` from section 1 on a fresh account, is the acceptance check.
- The bash-profile branch (`~/.profile`, `~/.bash_profile` sourcing it) is `unobserved` for the same reason.
- `--network` was not passed, so egress rows are `unobserved`.
- `test/operator-guide.test.mjs` (task 2.4) does not exist yet. The guide was checked by hand for: no personal home path, no `--depth` or `--single-branch`, every `node bin/<x>.mjs` command naming an existing file, every pin named, and all 15 criterion ids present in section 5.
