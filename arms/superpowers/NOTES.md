# superpowers

`obra/superpowers` v7.0.1 at `2ce8aa15d05bd57213e6f746f953aafb7ded7a8b`.

- **Load.** `--plugin-dir <clone>`. The SessionStart hook injects the `using-superpowers` bootstrap as `additionalContext` and says the skill is already loaded, so it leaves nothing in an assistant turn. The arm declares no `bootstrapMarker`; `expectedPlugins` proves the load, as for `interlock`. Probes: `plugin-slash` and `superpowers-chain`. The arm declares `commits: true`, because its skills tell the implementer to commit.
- **Branch.** `branch: "eval/{task}"`. Superpowers refuses to implement on the default branch, so the driver checks out `eval/<task>` before `setup.sh`, which fails if the work directory is anywhere else. Grade the diff against the scaffold commit, because the work is spread over many commits.
- **Telemetry.** `SUPERPOWERS_DISABLE_TELEMETRY=1` is set for every run by the driver's clean child environment (`lib/env.mjs` run variables), so this arm does not depend on a variable of its own. The README names that variable (and Claude Code's `DISABLE_TELEMETRY`) as the opt-out.
- **Pre-approval, not "skip the questions" (D31).** Skipping the questions would also skip the design document and the plan. The arm-specific block has one line for each gate the skills document, and none on what to build:
  - design approval (`brainstorming`);
  - visual companion: declined;
  - plan review: end the turn once the plan is saved, it is approved outside this session;
  - worktree preference: none, work in place on `eval/<task>`, which `using-git-worktrees` honours without asking (its Step 0 says "Honor any existing declared preference without asking");
  - execution method: subagent-driven, the one `writing-plans` recommends and its Execution Handoff skips asking for once a method is supplied;
  - baseline-test failure (`using-git-worktrees` says "Report failures + ask");
  - finish menu: option 3, keep the branch as-is, reported in the skill's words, "Keeping branch <name>." (`finishing-a-development-branch`).
  Without the worktree answer, superpowers would implement in a linked worktree, and `HEAD`, which the graders read, would never see the work.
- **Two steps (design 4).**
  1. `plan` (`resume: none`): `/superpowers:brainstorming {brief}`. It repeats until a file matches `docs/superpowers/plans/*.md`, at most 6 times, because the skill documents up to five stops before the plan exists: the opening question, the playback, the choice of approach, the builder's questions and the approval of the design. The continue prompt takes the recommendation for this and every later question and goes on to the written plan. A step with a repeat always makes its own call first, so the repeat sits on this step: a separate middle step spent a prompt, and could start the implementation, even when the plan existed.
  2. `implement` (`resume: last`): approves `{planFile}` (the one new plan file) and asks for implementation with the method already chosen. It repeats, at most 3 times, until the result holds `Keeping branch`.
- **Departure: the skill by name (D4).** Triggered by itself, brainstorming ends its first message with an offer to "just dive in", and a continue prompt that accepts it ends the skill with no design and no plan. Called by name, it makes no such offer. The other command-driven arms start the same way.
- **Departure: work in place.** No worktree: the shared autonomy block forbids one, and the graders read `HEAD`.
- **No marker, no task list.** No marker, for the reason above. No task list, because the executors never tick the plan's boxes and delete their own progress file when they finish, so the plan's checkboxes say nothing about completion. Evidence is the plan file, so `workflow-complete` says only that the plan was written, as for `plan-mode`; the hidden tests grade what was built.
- **Why the reply decides completion (D8).** Nothing on disk says the work is finished: the plan's boxes stay unticked and the progress file is ignored by git and deleted at the end. So the reply decides, as it did for `openspec`, which stalled finished runs that way. Two things guard against it: the pre-answer and the continue prompt both ask for the skill's own report, so a finished run that worded it otherwise says it at the first repeat. The old pattern's second half, the menu line, is dropped, because the menu contains it. A run can still report that it keeps the branch with part of the plan undone.
- **Unobserved until the probes run.** That `/superpowers:brainstorming` expands in a headless call. That the model reaches a written plan within 6 repeats. That the skill's finish report is worded as the pattern expects. That the pre-answers hold and no worktree appears (the `autonomy` criterion records it). How `claude -p` treats subagents that run in the background.
- **Evidence.** `docs/superpowers/plans/*.md`, written before anything is implemented.
