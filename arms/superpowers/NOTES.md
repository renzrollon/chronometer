# superpowers

`obra/superpowers` v7.0.1 at `2ce8aa15d05bd57213e6f746f953aafb7ded7a8b`.

- **Load.** `--plugin-dir <clone>`. The SessionStart hook injects the `using-superpowers` bootstrap, which is the fired-check marker (a `Skill` call naming it).
- **Branch.** `branch: "eval/{task}"`. Superpowers refuses to implement on the default branch, so the driver checks out `eval/<task>` before `setup.sh`, which fails if the work directory is anywhere else. Grade the diff against the scaffold commit, because the work is spread over many commits.
- **Telemetry.** `SUPERPOWERS_DISABLE_TELEMETRY=1` is set for every run by the driver's clean child environment (`lib/env.mjs` run variables), so this arm does not depend on a variable of its own. The README names that variable (and Claude Code's `DISABLE_TELEMETRY`) as the opt-out.
- **Pre-approval, not "skip the questions" (D31).** Skipping the questions would also skip the design document and the plan. The arm-specific block answers only the gates the skills document:
  - design approval (`brainstorming`);
  - worktree preference: none, work in place on `eval/<task>`, which `using-git-worktrees` honours without asking (its Step 0 says "Honor any existing declared preference without asking");
  - execution method: subagent-driven, the one `writing-plans` recommends and its Execution Handoff skips asking for once a method is supplied;
  - baseline-test failure (`using-git-worktrees` says "Report failures + ask");
  - finish menu: option 3, keep the branch as-is (`finishing-a-development-branch`).
  Without the worktree answer, superpowers would implement in a linked worktree, and `HEAD`, which the graders read, would never see the work.
- **Steps.**
  1. The brief.
  2. A `--continue` step. Its prompt, and the continue prompt of its `repeatUntil` on `docs/superpowers/plans/*.md` (max 3), is "Use your recommendation and continue.".
  3. A `--continue` step approving `{planFile}` (the one new `docs/superpowers/plans/*.md`) and asking for implementation with the method already chosen. It repeats with the same continue prompt, at most 3 times, until the result matches `Keeping branch|Keep the branch as-is`: option 3's report ("Keeping branch <name>.") or the menu line for it, both from `skills/finishing-a-development-branch/SKILL.md` at the pin.
- **Evidence.** `docs/superpowers/plans/*.md`, written before anything is implemented.

Where the README and the plan's sketch disagree, the README wins. The sketch stops once a plan file exists, so nothing would implement it; the README says "once you say 'go', it launches a subagent-driven-development process". Step 3 is that "go".
