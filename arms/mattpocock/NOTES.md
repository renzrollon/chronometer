# mattpocock

`mattpocock/skills` at `49dd158` (the commit the `claude-plugins-official` marketplace serves; the plugin manifest there still reads `1.3.1`).

- **Load.** `--plugin-dir <clone>`. The clone root is the plugin (`.claude-plugin/plugin.json`, name `mattpocock-skills`), so skills are `/mattpocock-skills:<skill>`. Never `--bare`, which hides the skill list. The README installs with `claude plugin install`, which tracks the marketplace and updates itself; a pinned clone is used instead so the commit cannot move.
- **Steps.** `to-spec`, `to-tickets`, `implement` and `implement-spec` set `disable-model-invocation: true`, so nothing chains them inside one session. Each is its own `-p` call, and their questions are plain chat text.
  1. `/mattpocock-skills:grill-with-docs {brief}`, repeating until `GLOSSARY.md` exists.
  2. `/mattpocock-skills:to-spec` (resumed), repeating until `.scratch/*/spec.md` exists.
  3. `/mattpocock-skills:to-tickets` (resumed), repeating until `.scratch/*/issues/*.md` exists.
  4. `/mattpocock-skills:implement-spec {specFile}` in a fresh session, with `{specFile}` the one new `.scratch/*/spec.md`.
- **No human.** Every step carries `--append-system-prompt` with the text of `no-human.txt`. The text is inline in `arm.json` because only `arm.json`, `setup.sh` and `CLAUDE.append.md` enter the recipe hash. `no-human.txt` is the readable copy and must stay identical to that flag.
- **Tracker.** Local markdown. `setup.sh` reproduces the answers of `/setup-matt-pocock-skills` (tracker A: local files, labels B: defaults, domain C: single-context) by copying the skill's own seed templates into `docs/agents/` and adding the `## Agent skills` block to `CLAUDE.md`, because that skill is interactive and its questions would end a headless run.
- **Code review.** Named `mattpocock-skills:code-review` in the arm-specific block, because Claude Code has a built-in `code-review` skill.

Where the README and the plan disagree, the README wins:

| Point | Plan | README at `49dd158` |
|---|---|---|
| Grilling stop condition | repeat until `GLOSSARY.md` **and** `docs/adr` exist | `grill-with-docs` updates `GLOSSARY.md` and ADRs "inline", and ADRs only for hard-to-explain decisions. Only `GLOSSARY.md` is certain, so it alone is the predicate. |
| Spec location | `.scratch/<feature>/spec.md` | The same, via the local-markdown tracker doc (`issue-tracker-local.md`): the spec is `.scratch/<feature-slug>/spec.md` and tickets are `.scratch/<feature-slug>/issues/<NN>-<slug>.md`. |
| Worktrees | none | `implement-spec` runs each implementer in its own worktree. The shared autonomy block forbids worktrees, so the arm-specific block tells the implementers to work in place, in dependency order. This is a deviation from the published flow that is forced by the eval rules; read mattpocock results with it in mind. |
| Approvals | "ticket approval", "seam confirmation" | `to-spec` and `to-tickets` each ask the user to confirm (seams, granularity, blocking edges). The arm-specific block pre-answers both, and the repeat step's continue prompt answers them again if the model asks. |
