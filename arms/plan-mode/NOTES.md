# plan-mode

Claude Code's built-in plan mode, with no plugin.

- Sourceless. `setup.sh` does nothing, so the scaffold commit holds the autonomy block alone.
- Step 1 declares `permissionMode: "plan"` (D30), the only step-level override. It spawns with `--permission-mode plan` while the phase runs under `bypassPermissions`.
- Step 2 resumes that session in the phase mode and names `{planFile}`, the one file under `{cfg}/plans/`. Zero or several matches stall the run with `discover: {planFile} matched <n>`.
- `{cfg}/plans/*.md` is also the workflow evidence. The `exit-plan-mode` probe confirms where the plan file is written.
- Cost and tokens come from the transcript recompute, which counts the resumed session once.
- Stages: `plan` (step 1) and `implement` (step 2). The arm declares `commits: false`: neither prompt asks for a commit, so the conventions grader treats a run with none as not asked.
