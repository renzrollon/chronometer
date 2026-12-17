# Design

## Context

The three recipes were written in one commit (432dc1c) and never run. Since then `openspec` and `interlock` set the standard an arm has to meet: declared probes that gate every phase, stage names, a commit declaration, and a completion signal that is read from disk where one exists. See `proposal.md` for why.

What was established on 2026-12-16, by reading the pinned sources and running what needs no model:

- The `superpowers` and `mattpocock` setups exit 0 on copies of a kettle and a griddle snapshot. spec-kit's `specify init` line exits 0 on a griddle snapshot. Two installs of it, one with its catalog host blocked, differ only in timestamps, so nothing unpinned reaches the tree.
- `taskCounts` on spec-kit's installed `tasks-template.md` counts 35 tasks, one of which is line 246, `- [P] tasks = different files, no dependencies`. With the mark in backticks it is not counted. `[X]`, the mark that spec-kit's implement step uses, counts as checked.
- The suite on `main` has 1139 tests, 2 of them failing, both in `test/operator-guide.test.mjs`.

Constraints: zero dependencies, `.mjs` only, POSIX `sh` for setups. The arm-specific part of `CLAUDE.append.md` may only pre-answer gates the pack documents. A recipe is hashed over `arm.json`, `setup.sh` and `CLAUDE.append.md`.

## Goals / Non-Goals

**Goals:**

- Each recipe follows its pack's documented flow as far as a headless run in one directory allows, and says where it does not.
- A broken arm is refused by name before a phase spends money. No arm leaves a row that looks fine and is not.

**Non-Goals:**

- Showing that the chains work on a real model. The owner runs the probes.
- A pooled table of seven arms.
- Any change to the predicates of `lib/gate.mjs` or to `taskCounts`.

## Decisions

### 1. The pins stay (D1)

spec-kit v1.2.2, superpowers v7.0.1 and mattpocock `49dd158` are what the arm-recipes spec names, and what this design was read against. The newer releases fix nothing this change needs. superpowers v7.1.0 may skip the plan file for a small change, which would remove the one file the recipe relies on. Moving a pin is a change of its own, with the reading done again.

### 2. New phases, not more arms in `three-way` (D2)

The driver would allow the second: it freezes recipes, not a phase's arm list. But the run-driver spec interleaves the arms so that every round covers each of them, and arms added after the phase finished would be compared with `vibe` runs of other days. It would also reopen published results and widen their Holm family. The price of the new phase is four more `vibe` runs, about 19 USD at the averages in the README. The cost is that a pack and an `openspec` or `interlock` run never meet in one test. The guide says how to read them side by side through `vibe`.

| | `packs-smoke` | `packs` |
|---|---|---|
| arms | `spec-kit`, `superpowers`, `mattpocock` | `vibe`, `spec-kit`, `superpowers`, `mattpocock` |
| tasks | T1, griddle-1 | T5, T8, griddle-5, griddle-6 |
| repetitions | 1 | 1 |
| step budget, turns, minutes | 30, 400, 90 (D6) | 100, 2000, 120 |
| ceiling | 240 | 600 |
| gate limit | 3 | 3 |
| other keys | as `three-way`, and `smoke: true` | as `three-way` |

The smoke caps are above those of `three-way-smoke` (10, 200, 45) because superpowers and mattpocock put a whole implementation, with its reviews, into one step, and `griddle-1` is larger than T1. They are below those of `packs`, so one set of probe verdicts serves both phases.

**The chain probes run below the smoke caps (D12).** The step budget is passed as `--max-budget-usd` on every call, repeats and gate resumes included, and no phase ceiling bounds a probe. A step with a repeat makes at most `1 + max` calls and one without makes at most `1 + gateLimit`, so at the smoke caps the worst cases would be 600 USD for spec-kit (5 steps, 20 calls), 330 USD for superpowers (7 + 4 calls) and 480 USD for mattpocock (16 calls), each above the smoke phase's own ceiling. The guide therefore runs the three chains with `--max-budget-usd 10 --max-turns 200 --timeout-minutes 45`, the caps of `three-way-smoke`, under which `openspec-chain` is sized. Their worst cases are then 200, 110 and 160 USD. The expected cost is about one T1 run each: the small-task average in the README is 2.35 USD for a whole `openspec` run and 4.42 USD for `interlock`. A verdict recorded under lower caps is accepted by every phase whose caps are at least as high, `phase-0` at the caps §4 of the test plan advises included. A chain that a cap stops says which, and the guide lets the operator raise the flag up to the smoke cap. The doctor and the driver print a chain's command without cap flags, which would run it at the smoke caps, so the guide says to use its own commands for the chains.

### 3. The spec-kit recipe

```json
{
  "name": "spec-kit",
  "source": { "url": "https://github.com/github/spec-kit", "sha": "74be0a63e93c7087c5b06556b7561810d8f78a45" },
  "pins": { "uv": "0.12.24" },
  "load": { "method": "none" },
  "expectedPlugins": [],
  "expectedSkills": ["speckit-*"],
  "bootstrapMarker": null,
  "probes": ["project-skill", "spec-kit-chain"],
  "commits": false,
  "discover": { "change": { "glob": "specs/*", "lastSegment": true } },
  "evidence": ["specs/*/plan.md", "specs/*/tasks.md"],
  "taskList": "specs/*/tasks.md"
}
```

The five steps keep their prompts and their `resume: "none"`, and gain the stages `specify`, `plan`, `tasks`, `implement` and `converge`. `implement` gains a `repeatUntil`: `tasksChecked` on `specs/*/tasks.md`, `max` 3, and openspec's continue prompt ("No human is available. Take your own recommended answer, record it, and continue until every task is checked."). `converge` keeps its pattern and prompt: its template prints the sentence the pattern matches, word for word. `discover.change` is used by no step. It names the feature in the chain's verdict.

`setup.sh`, after `specify init` and the two checks it has:

- **The legend line (D7).** It replaces `- [P] tasks = different files, no dependencies` in `.specify/templates/tasks-template.md` with the same line and the mark in backticks, through `node -e`, because `sed -i` differs between macOS and Linux. Zero or several matches fail. The other places to fix this are worse: `taskCounts` is OpenSpec's own pattern and decides two other arms, and asking the model to drop the section is not reliable.
- **The constitution.** One line: `Follow the conventions in CLAUDE.md. The test command is ``npm test``, run in <where>.` `<where>` is `the repository root` when `CHRONOMETER_TARGET_PROJECT_DIR` is `.`, and the directory otherwise. `npm test` is the test command of both targets. An unset variable is refused after the source checks, so the existing test for a null `source.url` still names that field first.

`.specify/feature.json`, which every later step reads, is written by the model in the specify step and ignored by the pack's own `.gitignore`. Nothing cleans the tree between steps, so it survives. If the model does not write it, the plan step fails and the chain says so.

### 4. The superpowers recipe

```json
{
  "bootstrapMarker": null,
  "probes": ["plugin-slash", "superpowers-chain"],
  "commits": true,
  "branch": "eval/{task}",
  "discover": { "planFile": { "glob": "docs/superpowers/plans/*.md" } },
  "evidence": ["docs/superpowers/plans/*.md"],
  "steps": [
    {
      "kind": "claude", "stage": "plan", "flags": [], "resume": "none",
      "prompt": "/superpowers:brainstorming {brief}",
      "repeatUntil": {
        "glob": "docs/superpowers/plans/*.md", "max": 6,
        "continuePrompt": "Use your recommendation for this and every later question, and continue to the written plan."
      }
    },
    {
      "kind": "claude", "stage": "implement", "flags": [], "resume": "last",
      "prompt": "The plan at {planFile} is approved. Implement it now with subagent-driven development, the execution method already chosen.",
      "repeatUntil": {
        "resultPattern": "Keeping branch", "max": 3,
        "continuePrompt": "No human is available. Take your own recommended answer, record it, and continue until every task of the plan is done. Then finish the branch with option 3 and report it in the skill's words: \"Keeping branch\" and the branch's name."
      }
    }
  ]
}
```

`name`, `source`, `pins`, `load`, `expectedPlugins` and `expectedSkills` stay. `setup.sh` stays.

- **No marker.** The hook returns the text as `additionalContext`, and says that the skill is already loaded. The fired check reads assistant turns only. `expectedPlugins` proves the load, as it does for `interlock`.
- **The skill by name (D4).** Triggered by itself, brainstorming ends its first message with an offer to "just dive in". A continue prompt that accepts it ends the skill with no design and no plan. Called by name, it makes no such offer. The other command-driven arms start the same way.
- **The repeat sits on step 1.** A step with a repeat always makes its own call first, so the old middle step spent a prompt, and could start the implementation, even when the plan existed. `max` is 6 because the skill documents up to five stops before the plan exists: the opening question, the playback, the choice of approach, the builder's questions and the approval of the design.
- **Completion (D8).** Nothing on disk says that the work is finished. The plan's boxes are never ticked, and the progress file is ignored by git and deleted at the end. So the reply decides. `openspec` stalled finished runs that way, and two things guard against it here: the pre-answer and the continue prompt both ask for the skill's own report, so a finished run that worded it otherwise says it at the first repeat. The old pattern's second half is dropped, because the menu contains it.

The arm-specific lines, one for each gate: design approval; visual companion (declined); plan review ("End the turn once the plan is saved; it is approved outside this session."); worktree preference; execution method; baseline tests; finish menu (option 3, reported as "Keeping branch <name>.").

### 5. The mattpocock recipe

```json
{
  "bootstrapMarker": null,
  "probes": ["plugin-slash-user-only", "mattpocock-chain"],
  "commits": true,
  "discover": { "specFile": { "glob": ".scratch/*/spec.md" } },
  "evidence": [".scratch/*/spec.md", ".scratch/*/issues/*.md"],
  "taskList": ".scratch/*/issues/*.md"
}
```

| Stage | Prompt | Repeat |
|---|---|---|
| `grill` | unchanged | `resultPattern` `Shared understanding reached`, max 3: "Yes to every recommended answer. Go on with the next round. When nothing is left open, reply with the line: Shared understanding reached." |
| `spec` | unchanged | unchanged |
| `tickets` | unchanged | unchanged |
| `implement` | `/mattpocock-skills:implement {specFile} and every ticket in the issues folder beside it, blockers first. Resolve each ticket the way the issue tracker closes work.` | `tasksChecked` on `.scratch/*/issues/*.md`, max 3: "No human is available. Take your own recommended answer, record it, and continue until every ticket is resolved the way the issue tracker closes work." |

Every step keeps its `--append-system-prompt` flag, and `no-human.txt` stays its readable copy.

- **The closing line.** The pack creates `GLOSSARY.md` "lazily", when a term is resolved. It ends the interview when the user confirms "a shared understanding", and words each question so that "yes" accepts the recommendation. The continue prompt is that answer.
- **`implement`, not `implement-spec` (D3).** `implement-spec` gives each ticket a subagent in its own worktree and branch, and a merger subagent. The autonomy block that every arm shares forbids worktrees, and the skill has no other way to work. `implement` takes "a spec or set of tickets", works on the current branch, uses the same `tdd` and `code-review` skills, and is the first of the two ways the pack lists to finish its main flow. The departure: the pack clears the context between tickets, and the harness cannot loop over a number of sessions it does not know beforehand, so one session takes all the tickets.
- **Closing a ticket.** The tracker document is the place the pack gives a repository to say how its tracker works, so the rule goes there and not into the autonomy block. `setup.sh` appends to the copied `docs/agents/issue-tracker.md`:

  ```markdown
  ## When a skill says to resolve or close a ticket

  Write every acceptance criterion of a ticket as a checkbox (`- [ ]`), at least one per ticket. Tick each criterion that holds (`- [x]`), then set the ticket's `**Status:**` line to `resolved`. Leave a criterion that does not hold unticked.
  ```

  Completeness and the repeat read the checkboxes, not the status line, so a ticket whose criteria are all ticked counts as closed whatever its status says. A ticket with no checkbox would fail the task list for good, so the section asks for one.

- **Review.** `code-review` asks for a fixed point and compares it with `HEAD`, and at this pin `implement` reviews before it commits, so on an uncommitted tree the review would see an empty diff. The arm-specific block answers the review's question: the fixed point is the commit the branch was on when the implementation started, and `HEAD` is the work committed, so commit before the review and commit its fixes after it. That answer moves the pack's commit ahead of its review, which is more than a pre-answer, so `NOTES.md` names it as a departure with this reason, and the change widens the living "Shared autonomy block" to allow such a line (D17). The line on the integration branch goes, because nothing creates one.

### 6. The chain probes (D5, D9, D13, D14)

`bin/probe.mjs` already has the loop (`armChain`) and `lib/arm-chain.mjs` the rules (`runArmChain`). Three ids join `READINESS_PROBE_IDS` in `lib/probe-ids.mjs`, `PROBES` and `CHAIN_PROBES`, each calling `armChain` with its arm and `declaredStages: true`. `PROBE_IDS`, the five that `phase-0` names, does not change. Three gaps are closed:

- `armChain` checks out the arm's `branch`, with `{task}` as `T1`, before setup. Without it, superpowers' setup refuses.
- `finish` in `lib/arm-chain.mjs` takes the name of the work from `discover.change`, or else from the first token the arm declares. For an arm without a `taskList` it records the counts as `unobserved` ("the arm declares no task list"), records `sourceChanged`, and passes only when that is at least 1. `sourceChanged` counts the files that match the target's `sourcePaths` and differ from the scaffold commit, whether committed, staged, unstaged or untracked. Verdicts of arms with a task list keep their fields and wording.
- `runArmChain` runs the fired check only when the first `claude` stage ended `done`. That suits `openspec` and `interlock`, whose first step has no repeat. The first steps of superpowers and mattpocock repeat until a file or a line appears, and without the plugin the slash does not expand, so the stage would stall after its repeats, the check would be skipped, and the answer would name the repeat predicate after up to seven paid calls. The driver has no such gap: it judges the first step's events whatever its outcome. Now the load part of the check (plugins and skills in `system/init`, `checkFired` with the marker set aside) runs on the first stage's first call, before any continuation is decided, and a failure settles the stage `not fired` with no further call. The whole check, marker included, runs on the stage's events when it ends `done` or `stalled`, and `not fired` outranks `stalled`. The guide reads `not fired` as no verdict on the workflow, never as a reason to take the arm out: a missing plugin points at the clone or the setup, extra skills at the runner or the arm's `expectedSkills` (D13).

`plugin-slash-user-only` is `plugin-slash` with `disable-model-invocation: true` in the marker skill, so both come from one function. Without it, commands that did not expand would leave the model to improvise from the tracker document, and the arm would look healthy. Two of mattpocock's steps, `to-spec` and `to-tickets`, send a user-only command into a resumed session, and `project-skill` has a resumed form for the same reason. So the user-only probe makes a second call, resumed in the first call's session, to a second user-only skill with its own marker, and passes only when both come back (D14). `plugin-slash` keeps its one call.

Consumers of `READINESS_PROBE_IDS`, all of them: `lib/catalog.mjs` (`validateArm`), `bin/probe.mjs` (`ALL_PROBES`, `RUNNABLE`, `readinessNotice`, `probeCommand`, the usage text). They read the list, so they need no edit. Prose that counts the probes does: see `tasks.md`.

### 7. The guide's two failing tests (D10)

Commit 013cf37 set the caps of `three-way` and reworded step 11 of that section. Two sentences went that are still true and that tests and the living spec still ask for: that a cleared cap makes the driver refuse the phase, naming each, and the `--phase three-way` form of the rerun. They are put back. This change edits that file and its test, and `ship` needs a green suite.

### 8. The open note on the doctor's griddle row (D11)

Compound note N1 asks for a `runner-lifecycle` scenario on how the doctor reports griddle over the shipped phases. The living scenario says that the shipped phases list kettle tasks only, which `three-way` and `three-way-smoke` already falsify. The packs phases list griddle tasks exactly as `three-way` does and add no new case, but the deferral now covers four phase files instead of two. It stays a change of its own, and D11 records the wider reach.

### 9. Three living requirements that this change would contradict

- **`process-capture`, "Proof the arm fired",** lists the injected bootstrap skill as superpowers' marker. The recipe drops the marker, so the change carries a MODIFIED copy that moves superpowers to the arms with none and keeps the three scenarios (D16).
- **`eval-report`, "Three-way phases are shipped",** still describes nine tasks, three repetitions, null caps and an eight-run smoke phase. The files were cut to four tasks, one repetition and set caps in three later commits, and their tests follow the files. The packs requirement leans on `three-way`. A MODIFIED copy cannot drop the two scenarios whose titles hold the old counts, so the change removes the requirement and adds "Three-way phases as shipped", which states what is shipped and keeps the titles of the other two scenarios. No phase file changes for it, and one test changes only in a header comment that cites the old name (D15).
- **`arm-recipes`, "Shared autonomy block",** lets an arm-specific line only pre-answer a gate. mattpocock's commit before the review goes further, so the change carries a MODIFIED copy that also allows a line stating a departure which `NOTES.md` names with its reason (D17).

## Risks / Trade-offs

- [The packs run on subagents, and how `claude -p` treats subagents that run in the background is not observed] → the chain probes run real steps. A chain that ends early leaves tasks or tickets open, or no changed source, and answers "no".
- [superpowers can report that it keeps the branch with part of the plan undone] → the hidden tests grade what was built. `workflow-complete` says only that the plan was written, as for `plan-mode`, and the report's fixed note says which arms are judged that way.
- [A pre-answer is ignored, and a worktree appears] → the `autonomy` criterion records it, and the smoke step of the guide looks at it.
- [`implement` in one session is a weaker mattpocock than the published one] → `NOTES.md` says so, and any write-up has to.
- [The smoke caps are a guess] → a chain stopped by a cap says which. The guide lets the operator raise the probe's flag up to the smoke cap, and the smoke cap up to the cap of `packs` before the smoke phase has a row.
- [A pack passes its chain on T1 and fails on `griddle-1`, the first time it meets that target] → the guide says to read that run before `packs`, and then either to take the arm out of `packs.json` alone or to fix it and smoke it again in a new phase file, because `packs-smoke` already has rows.
- [A probe that hits its worst case] → the guide states each chain's worst case at the caps it gives, and that no ceiling bounds a probe.
- [`phase-0` to `phase-2` now wait for more probes] → nobody has run them, and their caps are unset.

## Migration Plan

No ledger row holds a recipe of these arms, so there is nothing to migrate. To roll back, revert the commit. `three-way` is unaffected either way.
