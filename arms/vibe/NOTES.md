# vibe

The plain-prompting baseline: the owner's brief goes in as one prompt, with no plugin, skill or scaffold.

- Sourceless. `setup.sh` does nothing, so the scaffold commit holds the autonomy block alone.
- One `claude` step. It declares no workflow evidence because there is no workflow to prove.
- The other arms are compared against this one (paired sign-flip, task as the unit).
- Stage `implement` names the one step. The arm declares `commits: false`: nothing in the recipe asks for a commit, so the conventions grader treats a run with none as not asked.
