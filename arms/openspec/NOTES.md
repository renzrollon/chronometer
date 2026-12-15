# openspec

OpenSpec's own skills at the pinned CLI version, with no plugin. The arm has the shape of the `plan-mode` arm: explore and propose plan, apply implements, and the run ends there.

- Sourceless. The workflow comes from the OpenSpec CLI, which the arm pins by version (`pins.openspec`, 2.3.0, the version the `interlock` arm pins, so one binary on the runner serves both). `setup.sh` needs Node 22.20.0 or newer, the floor of that release.
- Steps 1 and 2 plan: `/openspec-explore` is given the task brief, and `/openspec-propose` writes the change. Step 3 implements: `/openspec-apply-change {change}`. `{change}` is the last segment of the one new directory under `openspec/changes/`. `openspec/changes/archive` is committed by the scaffold, so it is never a candidate. Zero or two new directories stall the run with a `discover:` reason before the apply step spends anything.

## Where the recipe departs from OpenSpec's published flow

1. **Sessions.** Explore runs in a session of its own. Propose resumes it (`resume: "last"`), because explore keeps its findings in the conversation and writes no file. Apply starts a new session (`resume: "none"`), because OpenSpec's README tells the user to clear context before implementation. The propose prompt does not repeat the brief, which the resumed session already holds.
2. **No archive step.** The published flow ends with `/openspec-archive-change`. This arm does not run it: the `plan-mode` and `interlock` arms both end at implementation, so a fourth stage would add cost and time to one arm only. The archive and sync skills are still installed, because the profile installs seven, and apply's closing message suggests archiving, so the autonomy block tells apply to stop. A run that archives unasked is still counted: `openspec/changes/**/tasks.md` matches the archive folder.
3. **The apply repeat.** A person would answer an apply that paused with one word. The step repeats at most three times, until every task is checked: its predicate is `tasksChecked` on `openspec/changes/**/tasks.md`, the files `workflow-complete` reads, skipping those the scaffold commit holds. Until 2026-12-15 the predicate was the reply pattern `\b(\d+)/\1 tasks complete|Implementation Complete`, from the skill's closing `**Progress:** N/N tasks complete`. On griddle-1 apply checked all nine tasks and said so as "9 of 9", so the pattern never matched and the run stalled after three repeats it did not need. A reply that claims completion over an open box is now repeated too. The driver's gate rule resumes a step only when the tree is unchanged, so it would never resume a paused apply; the repeat does. The continue prompt names no change and holds no brace token, because the driver sends a continue prompt as written and the resumed session already holds the change and the skill's instructions.
4. **The install's own configuration folders.** `setup.sh` runs `openspec init --tools claude --profile core --scope project --no-animation .` with `XDG_CONFIG_HOME` and `XDG_DATA_HOME` under the arm scratch directory (`CHRONOMETER_ARM_DIR`, else `<work directory>.arm`), and refuses a scratch directory that already exists. The runner's global OpenSpec configuration therefore cannot change the profile or the delivery, and the install writes nothing under the runner's home. It then fails unless `.claude/skills/` holds exactly the seven skills of the profile.
5. **Pre-answered gates.** Only the gates the three skills document. Explore writes no file and creates no change, and ends with a recommendation instead of a question. Propose records an assumption instead of asking. Apply takes its recommended option when it would pause, says so in one line, and continues until every task is checked, then stops without archiving the change or syncing its specs. Nothing is said about what to build or how to test it.

## What `workflow-complete` means here

The workflow is complete when the change was implemented, not when it was planned. The arm names `openspec/changes/**/tasks.md` twice, as workflow evidence and as its task list: propose writes the file and apply ticks its boxes. The criterion passes only when every task in it is checked. `**` also matches a change that the model archived unasked. The kettle snapshots hold no `openspec/changes/`, so nothing matches by itself, and on any target a file the scaffold commit already holds is not counted.

## Observed on 2026-12-14 at OpenSpec 2.3.0

- `openspec init` installs seven skills for Claude Code: `openspec`, `openspec-explore`, `openspec-propose`, `openspec-apply-change`, `openspec-archive-change`, `openspec-sync-specs` and `openspec-update-change`. They are linked from `.claude/skills/`.
- The default scope is `global`, which writes the skills into the runner's home. The install names `--scope project`.
- Init records the project path in a machine-level project list, under the data folder. The scratch data folder keeps that list out of the runner's.
- Any `OPENSPEC_TELEMETRY` value outside `1`, `true`, `yes` and `on` disables telemetry and the update request. The harness sets it to `0` in every child.
- `openspec init` writes `openspec/changes/archive/.gitkeep`.

## Unobserved until the probes run

- That a project skill, called with a leading `/` in a `-p` prompt, expands: plain, linked from `.agents/skills/`, and in a resumed session (the `project-skill` probe).
- That the three steps reach an implemented change on the phase's CLI, under its caps: that propose leaves exactly one change and that apply ticks every task (the `openspec-chain` probe).
- Whether the seven skills pass the fired check on the pinned CLI, beside its built-in skills.

## Known limit

Run-time `openspec` calls still read the runner's global configuration. Only the install is isolated, because the skills call the CLI from the model's shell, which the arm does not wrap.

## Stages and commits

Stages: `explore`, `propose`, `apply`, one per step. The arm declares `commits: false`: no step asks for a commit, and the autonomy block stops apply before archive, so a run with none is not asked.
