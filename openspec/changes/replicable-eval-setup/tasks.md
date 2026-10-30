# Tasks

Existing test pins: none known. No assertion today pins a meaning this change alters. The `engines.node` floor (task 1.2) has no test. The `KETTLE_REPO` default pinned at test/kettle-catalog.test.mjs:406-408 is unchanged (D8). Rule: an assertion that pins a meaning the delta specs change is updated in the task that changes that meaning, never during a remediation stage. The update names the assertion and the requirement it now pins.

New tests follow test/driver-e2e.test.mjs:215-236 (D21). They use a throwaway `CHRONOMETER_ROOT`, a fixture `HOME` and `TMPDIR` passed through, spawn `process.execPath bin/<cmd>.mjs`, and need no kettle snapshot.

## 1. Readiness, summary and cleanup commands

- [x] 1.1 Add stub tools `test/fixtures/bin/uv`, `openspec`, `jscpd`, `knip` and `eslint`. Each is an executable Node script like the existing `test/fixtures/bin/claude`.
  - On `--version` each prints its pin, read at run time from the repo files relative to the script: `graders/static-tools.json` for the static tools, `arms/spec-kit/arm.json` `pins.uv` for uv, and `arms/interlock/arm.json` `pins.openspec` for openspec, falling back to `0.0.0-stub`.
  - Each prints the output shape the real tool prints, so `printedVersion`-style parsing finds the version.
  - Verify: `test/fixtures/bin/eslint --version` prints the `graders/static-tools.json` eslint pin, and every file has mode 755.
- [x] 1.2 Set `package.json` `engines.node` to `>=22.13` (D18). Verify: `node -p "require('./package.json').engines.node"` prints `>=22.13`.
- [x] 1.3 Write `bin/doctor.mjs` (runner-lifecycle: Readiness report without a model call; Row shape and exit code; Secrets are never printed; Tools resolve where the runs resolve them; Tool requirements; Account checks; Environment checks; Target checkout holds the pinned refs; Work root is usable; Phase-specific checks; Egress checks are opt-in; No stored forge credentials).
  - Implement every row in the design D9 table, `account.forge-credentials` included. Each row is a pure, exported builder taking injected observations, built with `criterion()` plus a `fix` field.
  - `main(argv, env)` gathers the observations, prints the header, the rows and the per-status counts, and returns the D19 exit code. A command line it cannot use exits 2. The CLI entry has the `import.meta.url` guard.
  - Every gather step is wrapped per the design D9 error-handling rule: a throw becomes that row's `unobserved` with the error.
  - The phase argument is a path or id, resolved through `phasePathOf` and `normalizePhase`. Scope rules (phase given, or the union of `phases/*.json`) and the derived tool and host needs per arm follow design D9.
  - The header uses `git --no-optional-locks status --porcelain`.
  - Reuse the exported checks named in design Context, and copy none. The Node floor comes from `package.json` (task 1.2).
  - Verify: `node bin/doctor.mjs` on this dev machine prints every row id from the D9 table and the counts, exits 1 (the disposable marker is unset here), and leaves no `doctor-*` directory behind.
- [x] 1.4 Write `test/doctor.test.mjs`. It depends on 1.1 for the stub tools and on 1.3 for the builders and `main`.
  - Unit-test each row builder with injected observations, covering every runner-lifecycle doctor scenario:
    - several failures reported together;
    - exit 0 with no `fail`, and exit 1 on one;
    - the token value absent from all output;
    - a shadowing login-shell `claude`;
    - `eslint` at another version;
    - `uv` and `openspec` `n/a` for `vibe` plus `plan-mode`;
    - effective uid 0;
    - a listable other home;
    - `KETTLE_REPO` exported by the profile;
    - a checkout with `demo-baseline` but no task commit (pins injected);
    - a work root owned by another uid (EACCES injected);
    - a missing work root under a writable ancestor passes and is not created;
    - `~/.config/gh/hosts.yml` in the fixture `HOME` fails `account.forge-credentials`, while `~/.ssh` holding only `id_ed25519.pub` and `known_hosts` passes;
    - no `/bin/zsh` and no `/bin/bash` (injected `exists`) leaves the login-shell parts `unobserved` while every other row is reported;
    - `node bin/doctor.mjs no-such-phase` exits 2 and prints no rows;
    - `phases/phase-0.json` with null caps listed;
    - no phase → `unobserved: no phase given`;
    - `--network` on `plan-mode-vs-vibe` checking only the API;
    - no fetch without `--network` (fetch spy).
  - Add end-to-end spawns:
    - one against a throwaway root, asserting row ids, host-independent statuses and the exit code (D21);
    - one with the stub `claude` logging its argv, asserting only `--version` calls;
    - one against a throwaway git repo, asserting `git for-each-ref`, `git status --porcelain` and the index bytes are unchanged after the doctor reads it.
  - Verify: `node --test test/doctor.test.mjs` passes.
- [x] 1.5 Write `bin/summary.mjs` (results-summary: every requirement) per design D11.
  - Read through `readRows`, `harnessRoot`, `runDirOf` and `readJudgeFile`, with one total formatter per line kind and no writes. The CLI entry has the `import.meta.url` guard.
  - Verify: `node bin/summary.mjs no-such-phase` exits 1 and names `results/runs.jsonl` and `no-such-phase`.
- [x] 1.6 Write `bin/clean.mjs` (runner-lifecycle: Harness leftovers are listed before anything is removed; Cleanup never reaches outside its patterns; Cleanup refuses while the harness is running; Cleanup scope) per design D12 and D20.
  - Use the fixed pattern table and a non-recursive match under each root. The phase argument is a path or id, resolved as in 1.3.
  - A candidate's location is `join(realish(root), name)`. Refuse a location inside a protected root, apart from the `--state` entries, and never resolve a candidate through itself. `lstatSync` decides removal: `unlinkSync` for a symlink, `rmSync({ recursive: true })` for a directory.
  - Remove empty parents; sizes come from a non-following walk.
  - The running-command guard runs only with `--yes`: `ps -A -o uid=,args=`, else `/proc/<pid>/status` and `/proc/<pid>/cmdline` on Linux, else refuse. Each deletion is reported, and a failed deletion exits 1.
  - Verify: `node bin/clean.mjs --state` on this machine lists paths with sizes, says nothing was deleted, and every listed path still exists.
- [x] 1.7 Write `test/summary-clean.test.mjs`. It depends on 1.5 for `bin/summary.mjs` and on 1.6 for `bin/clean.mjs`.
  - Summary scenarios, using a fixture ledger, run directories and `judge.json` files under a throwaway `CHRONOMETER_ROOT`:
    - a scored run's three lines;
    - absent values printed as `unobserved` with reasons, and the output never containing `null` or `undefined`;
    - `not judged (capped)`;
    - a `judge-overlap` exclusion;
    - the same output from another working directory;
    - an unknown phase;
    - a torn ledger line named with its line number.
  - Cleanup scenarios, using a throwaway `TMPDIR` and work root:
    - a dry run deletes nothing;
    - `--yes` without `--state` keeps `results/`, `runs/`, `.cache/` and the probe outputs;
    - a `work-abc` symlink into a fake kettle checkout removes only the link, with the checkout byte-identical;
    - `chrono-cfg-1` and `chronometer-grade/` are removed while `my-notes/` survives;
    - an injected `ps` line for `bin/run.mjs` blocks deletion and exits 1;
    - with `ps` absent, an injected `/proc` entry for `bin/run.mjs` blocks it too, and with neither readable, deletion is refused;
    - `node bin/clean.mjs plan-mode-smoke` lists only that phase's work root plus the system temporary directory, while no phase lists every distinct shipped work root once.
  - Verify: `node --test test/summary-clean.test.mjs` passes.
- [x] 1.8 Pin the OpenSpec CLI for the interlock arm (D3). It depends on 1.3 for `bin/doctor.mjs`, which its verification runs. Mark it in the interlock recipe:
  - Add `"openspec": "1.15.0"` to `arms/interlock/arm.json` `pins`. `validateArm` accepts it (lib/catalog.mjs:189).
  - In `arms/interlock/setup.sh`, replace the presence-only check at :58-59 with the uv pattern from `arms/spec-kit/setup.sh:43-47`: `WANT_OPENSPEC=$(field pins.openspec)`, then fail when `openspec` is missing or when `openspec --version` is not exactly that pin, naming both versions and the install line `npm install -g @fission-ai/openspec@<pin>`.
  - No interlock ledger row exists, so the recipe freeze allows both edits.
  - Verify: `node --test test/kettle-catalog.test.mjs` passes; `sh -n arms/interlock/setup.sh` passes; `node bin/doctor.mjs` reports the openspec row against `1.15.0`.

## 2. Operator guide

- [x] 2.1 Write `docs/operator-guide.md` (operator-guide: every requirement) per design D5, D6, D7, D8, D13, D14, D15 and D22. It depends on 1.3, 1.5 and 1.6 for the command names, flags and row ids it documents.
  - **What you need:** the subscription token, a disposable runner, and the cost and time table, moved from docs/workflow-test-plan.md §1.
  - **`## 1. Get the code`:**
    - the owner's one-time step, publishing both repositories to GitHub with `git push --all && git push --tags`;
    - the operator's `git -c credential.helper= clone <chronometer-url> ~/IdeaProjects/chronometer` and the same for `<kettle-url>` (D1, D23);
    - `gh auth logout` if the GitHub CLI was used;
    - the check that `demo-baseline` resolves to `18a56de` and that `4a65c70` exists;
    - no `--depth` or `--single-branch`.
  - **`## 2. Install the tools`:** the pin table; a macOS account block (`sysadminctl`) and a Linux user block (`apt-get` or `dnf` for `git curl ca-certificates tar procps`, then `useradd -m -s /bin/bash`); the Node 22.20.0 tarball chosen by `uname -s` and `uname -m`; npm prefix and global installs; uv; the profile file per design D5 (`~/.zprofile` with `/bin/zsh`, else `~/.profile` with `~/.bash_profile` sourcing it) and why; the token per session from `claude setup-token`; nothing secret in a profile.
  - **`## 3. Check the runner`:** `node bin/doctor.mjs`, then `--network`, then the snapshot, validate, materialize, oracle and `npm test` chain; reading a failing row.
  - **`## 4. Run a phase`:** the first paragraph answers "when", followed by the D6 timeline. Then probes, `plan-mode-smoke`, `plan-mode-vs-vibe`, judge and report; `caffeinate -i` on macOS (optional on Linux); resume, usage limit (exit 75) and Ctrl-C.
  - **`## 5. Read the results`:**
    - every report section and label;
    - the statuses and which are scored;
    - each criterion id with what pass, fail, unobserved and n/a mean;
    - the row fields an operator reads;
    - where the per-run files live;
    - `node bin/summary.mjs <phase>`;
    - bringing results back to the operator's own account.
  - **`## 6. Clean up and uninstall`:**
    - kettle needs no reset, and why;
    - the leftover list;
    - `node bin/clean.mjs`, then `--state --yes` after the results are copied out;
    - account removal per shape (`sysadminctl -deleteUser`, `userdel -r`), plus the shared work root;
    - for a runner that is not deleted: the uninstall list (`npm uninstall -g …`, the uv binary, `uv cache clean`, the Node directory).
  - **Also:** "When a step fails", generalised from §1 and keyed by doctor row id, and "Other target repositories" (D14).
  - Write `$HOME`, `~` or `<placeholder>` for every home path.
  - Verify: test 2.4 passes, and every `node bin/…` command in the guide names a file that exists.
- [x] 2.2 Edit `README.md`.
  - "Run order" becomes a link to the guide, plus the order of commands without install steps.
  - The prerequisites table keeps the pins and links to the guide for installing, with no `npm install -g` line left.
  - Add `bin/doctor.mjs`, `bin/summary.mjs` and `bin/clean.mjs` to the command reference, and `openspec` `1.15.0` to the pin table (D3).
  - Keep the driver, outcomes, caps and pre-registration reference.
  - Verify: test 2.4's README assertions pass.
- [x] 2.3 Edit `docs/workflow-test-plan.md`.
  - §1 shrinks to the plan-mode-specific checks (the step 8 gate: `ok`, `plan -> bypassPermissions`, a hidden count out of 9) and links to the guide for every shared step.
  - Each `node -e` one-liner gives way to `node bin/summary.mjs <phase>`.
  - The §2 table gains a doctor row id column.
  - §3–§6 are unchanged.
  - Verify: test 2.4's assertions on this file pass, and `grep -c "node -e" docs/workflow-test-plan.md` prints 0.
- [x] 2.4 Write `test/operator-guide.test.mjs` per design D16. It depends on 2.1, 2.2 and 2.3 for the files it reads.
  - The six headings, in order.
  - README and test-plan links, with no `npm install -g` in either.
  - The kettle refs in section 1, and no `--single-branch` or `--depth` in any fenced block.
  - Node downloads for both `darwin` and `linux`.
  - Every pin read from the code is named: phase `cli`, arm `pins` except plugin-version keys, `STATIC_TOOLS`, `engines.node`, the kettle constants.
  - Profile blocks free of `CLAUDE_CODE_OAUTH_TOKEN`, `ANTHROPIC_` and `KETTLE_REPO`.
  - Every `git clone` carries `-c credential.helper=`.
  - No `/Users/<name>` or `/home/<name>` path, with `/Users/Shared` and `<placeholder>` segments allowed.
  - Every scanned criterion id in section 5, with the scan asserted to find at least 12 ids.
  - Verify: `node --test test/operator-guide.test.mjs` passes. Then temporarily change the eslint pin in `graders/static-tools.json`: the test fails naming `eslint` and the new version. Revert the pin.
- [x] 2.5 Add an Unreleased entry to `CHANGELOG.md` for the guide, doctor, summary and cleanup commands, and the Node floor. Verify: the entry is present under `## Unreleased`.

## 3. Integration check

- [x] 3.1 Run `npm test` with `TMPDIR` passed through. Verify: the summary shows `fail 0`, and any kettle-dependent test that skips names its reason.
- [x] 3.2 Record a verification run in `openspec/changes/replicable-eval-setup/verification.md`.
  - Run `node bin/doctor.mjs phases/plan-mode-smoke.json` on this machine; `fail` rows are expected, because this is not a runner.
  - Run `node bin/clean.mjs --state` as a dry run.
  - Run `node bin/summary.mjs` against the 1.7 fixture root.
  - State that the Linux install block and the macOS account block are `unobserved` until a real runner runs them.
  - Verify: the file exists, and it quotes each command's exit code.

## Workflow follow-up

- Merge branch `replicable-eval-setup` (with `99886b3` and this change) into `main`, since operators clone the default branch.
- Owner: create the two GitHub repositories, push every branch and tag (`git push --all && git push --tags`), then replace `<chronometer-url>` and `<kettle-url>` in the guide. Publishing is outward-facing and stays a manual step.
- First real replication: a fresh macOS account or Linux user follows `docs/operator-guide.md` from section 1. Record the doctor output and anything the guide got wrong.
- Archive `build-workflow-eval-harness`, then this change, once merged.
