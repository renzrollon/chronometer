# Changelog

## Unreleased

- Fix `bin/run.mjs`: the `{brief}` token is now the task's `brief.md` followed by its `contract.md`. The driver sent only the brief, so every arm had to guess the module paths and export names the hidden tests import, and `hidden-fail-to-pass` would have failed on naming rather than behaviour. No phase had run.
- Add T4, the pickup board, to `phases/plan-mode-vs-vibe.json`, so the comparison covers the catalog's one HTML page. 30 runs instead of 24; the ceiling scales from $250 to $310.
- Add repository skeleton for the workflow eval harness: package manifest, ignore rules, contributor rules.
- Add canonical artifact path list and glob matcher.
- Add `docs/operator-guide.md`: one path from an empty macOS account or Linux user to a finished plan-mode comparison and back to a deleted account, with every pin the code enforces named. `README.md` and `docs/workflow-test-plan.md` now link to it instead of carrying their own install steps.
- Add `bin/doctor.mjs`, a readiness report with no model call: one `pass`, `fail`, `unobserved` or `n/a` row per runner requirement, exit 1 when any row fails, optional `--network` egress checks.
- Add `bin/summary.mjs <phase>`, the per-run reading of a phase (outcome, process, judge and friction lines), replacing the `node -e` one-liners in the test plan.
- Add `bin/clean.mjs [--state] [--yes] [phase]`, which lists the scratch a phase leaves behind and removes it only with `--yes`, never outside a fixed set of names and never while a harness command is running.
- Pin the OpenSpec CLI at 1.15.0 for the interlock arm; its `setup.sh` now fails on any other version.
- Raise the Node floor in `package.json` `engines.node` from `>=22` to `>=22.13`, the version eslint 10.12.0 needs.
