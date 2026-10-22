# interlock

Interlock v1.7.0 (`eff18b6`), lean, run on its secondary host.

- **This arm measures Interlock's secondary host.** `/interlock:ship` runs on Claude Code's Workflow runtime, which needs an interactive session. The headless path is `interlock-run <change> --host claude`, a second driver of the same loop over `claude -p`. Say so wherever results are reported.
- **Lean, not `--strict`.** `interlock-run` has no strict review or handoff path, and the plan adds strict as an eighth arm in phase 2 if budget allows (D7).
- **Pre-registered.** The recipe follows `docs/01-first-hour.md` at `v1.7.0` (spec, read, ship) and nothing is tuned for the task. It is committed before any run, which is the registration.
- **Steps.** (1) `/interlock:spec {brief}`. (2) A resume of that session that resolves every `needs_human` row in `decisions.md` with the recommended answer. (3) A `shell` step, `interlock-run {change} --host claude`, with `{change}` the last segment of the one new `openspec/changes/*` (zero or several stall the run with `discover`).
- **Load.** `--plugin-dir <clone>` and `<clone>/bin` first on `PATH` (`load.pathPrepend`). The runner's own `interlock` may be another release; the clone's is the pin.
- **Setup.** Clones `renzrollon/interlock` beside the work directory, fails unless `HEAD` is `eff18b6...`, writes `.claude/testing/profile.json` (`npm test`; the strip list removed kettle's own) and fails by name if the `openspec` CLI is missing.
- **Shell step (D19).** The step has no single result envelope, so its envelope columns are `unobserved`. Cost and tokens come from the transcript recompute, and a watchdog bounds it from outside. A non-zero exit is `stalled` with `shell: exit <code>`. `interlock-run` runs without `--isolate-waves`, so it creates no lane worktrees.
- **Evidence.** `openspec/changes/*/tasks.md`, which `/interlock:spec` writes before anything is implemented.
- **Marker.** The SessionStart hook prints `interlock preflight ...`; the fired check looks for that line in the first five assistant turns.
