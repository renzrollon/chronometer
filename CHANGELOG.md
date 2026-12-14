# Changelog

## Unreleased

- Add the `openspec` arm: OpenSpec 2.3.0's own skills as explore, propose and apply: three `-p` calls in two sessions, because propose resumes explore, ending at the implementation (no archive), with `workflow-complete` passing only when every task in `tasks.md` is checked. Add the `project-skill` and `openspec-chain` readiness probes, run by name with `--phase`, and the doctor and driver gate on an arm's declared probes. Switch OpenSpec telemetry off in every child (`OPENSPEC_TELEMETRY=0`), make two OpenSpec pins in scope a doctor failure, let `bin/report.mjs` read a phase's `smoke` flag, and add `phases/openspec-smoke.json`, the first one-arm smoke run for it.
- Add pluggable eval targets: a target is a declaration under `targets/<name>/target.json` (kettle and griddle ship; griddle is the codename of a private repository), tasks name their target, and the checkout, cache, protected roots, snapshots, test runner and dependency cache all resolve through `lib/targets.mjs`. Add `bin/targets.mjs` with `list`, `install <target> [--task <id>] [--online]` and `selftest <target>`; installs are offline unless asked and only `install` runs one. `bin/judge.mjs` lists a run of a target other than kettle as not judged, with the target named. Kettle's runs, prompts and grades are unchanged.
- Judge `workflow-complete` on what the arm added: a file the scaffold commit already holds, such as an archived change of the target's own, counts neither as evidence nor as a task list. No kettle result changes, because its snapshots hold no such file.
- Kill a target's installer or self-test runner after 10 minutes, as a grader command is, and record it as a failure with that reason.
- Refuse to place dependencies or run tests through a project directory that a run turned into a link out of its checkout. The three graders that run tests record `unobserved` and name the link.
- `bin/judge.mjs --dry-run` counts only the runs the judge would send, and names the runs of other targets it leaves out.
- `bin/clean.mjs` refuses to delete while `bin/targets.mjs` runs, and removes leftover `chrono-report-*` folders.
- Add `docs/eli5.md`: a plain-language page for readers who are not engineers. It says what the harness does, which part of the operator guide to follow on a new machine, what to run in order with its cost and time, and how to read the statuses, checks and report.
- Move the Interlock arm to v1.24.0 (`f7b29006eebaca82cd9e694186deef3be1562854`): the binary directory is `cli/` and the bootstrap marker is `null`, because `expectedPlugins` proves the load.
- Pin the OpenSpec CLI at 2.3.0; interlock setup now refuses a Node older than 22.20.0.
- Pin Claude Code at 2.1.337 in every phase.
- Revise the price table to `anthropic-list-2026-12`, with the Sonnet 5.5 cache-read correction and Haiku 5.5 priced by prompt length. A row's `cost.reason` names the table it was costed under (`list price (anthropic-list-2026-12) …`): never add up costs from rows costed under different tables.
- Fix `bin/run.mjs`: the `{brief}` token is now the task's `brief.md` followed by its `contract.md`. The driver sent only the brief, so every arm had to guess the module paths and export names the hidden tests import, and `hidden-fail-to-pass` would have failed on naming rather than behaviour. No phase had run.
- Add T4, the pickup board, to `phases/plan-mode-vs-vibe.json`, so the comparison covers the catalog's one HTML page. 30 runs instead of 24; the ceiling scales from $250 to $310.
- Add the usage-limit stop: when a step hits the plan's usage limit or an API rate limit, the driver removes that run's directories, writes no row and exits with code 75, and the cell runs again on resume. This covers a `claude` step whose result carries `api_error_status` 429 or the CLI's limit wording, and a `shell` step that exits non-zero after a transcript it wrote ends on the CLI's `<synthetic>` limit message (the interlock arm's `interlock-run`). The phase ceiling does not count the stopped run's spend.
- Classify a `success` result that carries `is_error`: a context-window or output-length error is `capped` (`cap: context at step <n>`), and counts against the arm; any other, such as a rejected token, is `harness_failure` (`subtype: success with is_error …`).
- Add `phases/plan-mode-smoke.json`: one plan-mode run on T1 with a $30 ceiling, the first paid phase in the operator guide.
- Add the plan-mode runbook to `docs/workflow-test-plan.md`.
- Kill a grader command (the hidden suite, the arm's own suite, a static tool, an oracle check) after 10 minutes (`lib/shell.mjs`). Its criterion gives the timeout as its reason. Only the command's own process is killed, not processes it started.
- Add repository skeleton for the workflow eval harness: package manifest, ignore rules, contributor rules.
- Add canonical artifact path list and glob matcher.
- Add `docs/operator-guide.md`: one path from an empty macOS account or Linux user to a finished plan-mode comparison and back to a deleted account, with every pin the code enforces named. `README.md` and `docs/workflow-test-plan.md` now link to it instead of carrying their own install steps.
- Add `bin/doctor.mjs`, a readiness report with no model call: one `pass`, `fail`, `unobserved` or `n/a` row per runner requirement, exit 1 when any row fails, optional `--network` egress checks.
- Add `bin/summary.mjs <phase>`, the per-run reading of a phase (outcome, process, judge and friction lines), replacing the `node -e` one-liners in the test plan.
- Add `bin/clean.mjs [--state] [--yes] [phase]`, which lists the scratch a phase leaves behind and removes it only with `--yes`, never outside a fixed set of names and never while a harness command is running.
- Raise the Node floor in `package.json` `engines.node` from `>=22` to `>=22.13`, the version eslint 10.12.0 needs.
