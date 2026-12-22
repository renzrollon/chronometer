# mattpocock

`mattpocock/skills` at `49dd158` (the commit the `claude-plugins-official` marketplace serves; the plugin manifest there still reads `1.3.1`).

- **Load.** `--plugin-dir <clone>`. The clone root is the plugin (`.claude-plugin/plugin.json`, name `mattpocock-skills`), so skills are `/mattpocock-skills:<skill>`. Never `--bare`, which hides the skill list. The README installs with `claude plugin install`, which tracks the marketplace and updates itself; a pinned clone is used instead so the commit cannot move.
- **Steps.** `to-spec`, `to-tickets`, `implement` and `implement-spec` set `disable-model-invocation: true`, so nothing chains them inside one session. Each is its own `-p` call, and their questions are plain chat text. Stages: `grill`, `spec`, `tickets`, `implement`. Probes: `plugin-slash-user-only` and `mattpocock-chain`. The arm declares `commits: true`, because the pack's skills tell the implementer to commit.
  1. `grill`: `/mattpocock-skills:grill-with-docs {brief}`, repeating until the reply holds the line `Shared understanding reached`, at most 3 times.
  2. `spec`: `/mattpocock-skills:to-spec` (resumed), repeating until `.scratch/*/spec.md` exists.
  3. `tickets`: `/mattpocock-skills:to-tickets` (resumed), repeating until `.scratch/*/issues/*.md` exists.
  4. `implement`: `/mattpocock-skills:implement {specFile} and every ticket in the issues folder beside it, blockers first. ...` in a fresh session, with `{specFile}` the one new `.scratch/*/spec.md`, repeating until every acceptance criterion of every ticket is ticked, at most 3 times.
- **Completion.** The task list is `.scratch/*/issues/*.md`, the same files the implement repeat reads. `workflow-complete` passes when every criterion checkbox of every ticket is ticked. It reads the checkboxes only, not the `**Status:**` line: a ticket whose criteria are all ticked counts as closed whatever its status says, and a ticket with no checkbox fails, as a task list file with no task does.
- **No human.** Every step carries `--append-system-prompt` with the text of `no-human.txt`. The text is inline in `arm.json` because only `arm.json`, `setup.sh` and `CLAUDE.append.md` enter the recipe hash. `no-human.txt` is the readable copy and must stay identical to that flag.
- **Tracker.** Local markdown. `setup.sh` reproduces the answers of `/setup-matt-pocock-skills` (tracker A: local files, labels B: defaults, domain C: single-context) by copying the skill's own seed templates into `docs/agents/` and adding the `## Agent skills` block to `CLAUDE.md`, because that skill is interactive and its questions would end a headless run.
- **Git identity.** `setup.sh` sets one in the work repository. A run has none of its own, and in `open-tasks-opus-5-6` git refused interlock's commits with "Author identity unknown". Without the commit, `code-review` would compare its fixed point with an unchanged `HEAD` and stop on an empty diff.
- **Code review.** Named `mattpocock-skills:code-review` in the arm-specific block, because Claude Code has a built-in `code-review` skill.

Departures from the published flow, each with its reason:

- **`implement` for `implement-spec` (D3).** `implement-spec` gives each ticket a subagent in its own worktree and branch, and a merger subagent. The shared autonomy block forbids worktrees and the skill has no other way to work. `implement` takes "a spec or set of tickets", works on the current branch, uses the same `tdd` and `code-review` skills, and is the first of the two ways the pack lists to finish its main flow.
- **One session for all tickets.** The pack clears the context between tickets. The harness cannot loop over a number of sessions it does not know beforehand, so one session takes all of them. This is a weaker mattpocock than the published one, and any write-up has to say so.
- **The commit before the code review (D17).** `code-review` asks for a fixed point and compares it with `HEAD`, and at this pin `implement` reviews before it commits, so on an uncommitted tree the review would see an empty diff. The arm-specific block answers the review's question: the fixed point is the commit the branch was on when the implementation started, and `HEAD` is the work committed, so the work is committed before the review and its fixes after it. That moves the pack's commit ahead of its review, which is more than a pre-answer; the shared autonomy block allows such a line when this file names it. The line on the integration branch is gone, because nothing creates one.
- **The closing line.** The pack creates `GLOSSARY.md` lazily, when a term is resolved, so the file is no sign that the interview ended. It ends the interview when the user confirms "a shared understanding", and words each question so that "yes" accepts the recommendation. The grill step's continue prompt is that answer, and the arm-specific block asks for the line `Shared understanding reached` when nothing is left open, which is what the repeat reads.
- **The ticket convention.** The pack says a ticket is resolved "the way the issue tracker closes work", and its local-markdown tracker document does not say how. `setup.sh` appends a section to `docs/agents/issue-tracker.md`: every acceptance criterion is a checkbox, at least one per ticket, each one that holds is ticked, and the status line then reads `resolved`. It is part of the scaffold commit, so the graded diff does not contain it. Completeness reads the checkboxes and not the status line.

Where the README and the plan disagree, the README wins:

| Point | Plan | README at `49dd158` |
|---|---|---|
| Grilling stop condition | repeat until `GLOSSARY.md` **and** `docs/adr` exist | `grill-with-docs` creates `GLOSSARY.md` lazily, when a term is resolved, and writes ADRs inline and only for hard-to-explain decisions, so neither file says the interview is over. The predicate is the closing line `Shared understanding reached`, which the arm-specific block and the continue prompt ask for. |
| Spec location | `.scratch/<feature>/spec.md` | The same, via the local-markdown tracker doc (`issue-tracker-local.md`): the spec is `.scratch/<feature-slug>/spec.md` and tickets are `.scratch/<feature-slug>/issues/<NN>-<slug>.md`. |
| Worktrees | none | `implement-spec` runs each implementer in its own worktree, so the arm calls `implement` instead (see the departures). |
| Approvals | "ticket approval", "seam confirmation" | `to-spec` and `to-tickets` each ask the user to confirm (seams, granularity, blocking edges). The arm-specific block pre-answers both, and the repeat step's continue prompt answers them again if the model asks. |

Unobserved until the probes run:

- That the three user-only commands expand in a headless call, and in particular the resumed form of a user-only command (`to-spec` and `to-tickets` send one into a resumed session) until `plugin-slash-user-only` has passed.
- That the grill step reaches the closing line within 3 repeats.
- That `implement` ticks the criteria and sets the status as the tracker document asks, and that `code-review` sees the committed diff.
- How `claude -p` treats subagents that run in the background.
