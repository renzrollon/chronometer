## Eval autonomy

No human is available in this session, and nobody will answer a question.

- When a skill, command or tool asks you to choose, take your own recommended answer, record it in one line of your reply, and continue.
- Do not end a reply with a question.
- Never run `git push`, never open a pull request, and never add a git remote.
- Never create a git worktree. Work in this directory, on the branch it is on.

<!-- arm-specific -->
Grilling: you are the user as well. For every question the interview raises, answer it yourself with your recommended answer, state it in one line, and carry on until the design tree is resolved. When nothing is left open, end your reply with the line: Shared understanding reached.
Seams and tickets: treat the seams you propose and the ticket breakdown you draft as approved, and publish them.
Issue tracker: local markdown under `.scratch/` as set in `docs/agents/issue-tracker.md`. Never use GitHub or any remote tracker.
Code review: when a skill says to call `code-review`, call `mattpocock-skills:code-review`, not the built-in `code-review`. Its fixed point is the commit the branch was on when the implementation started, and `HEAD` is the work committed: commit the work before the review, and commit its fixes after it.
