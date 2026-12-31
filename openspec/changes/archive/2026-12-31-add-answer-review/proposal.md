# Proposal

## Why

The model judge cannot rank answers. It reads every answer of a task in one call and gives scores, and the scores move with the reading order: on `griddle-8` its two orders named the same winner in 31 of 90 judgments (`docs/spec-backed-2-plan.md`, "What is measured"), and one of four calls gave no scores at all. Its concrete claims held up better than its scores. The next comparison needs problems that survive a challenge, counted per answer, and it needs them before any new paid run.

This change builds the part that looks at one answer. Counting across the answers of a task, the report section and the check of the review itself are the next change.

## What Changes

- **A new command, `node bin/review.mjs <phase>`.** For each arm's latest scored run of each task it makes two model calls and runs the tests the second call writes. It stands beside the judge. `bin/judge.mjs`, `judge.json` and the report are unchanged.
- **The reviewer reads the code only.** It gets the answer's whole tree as files, rebuilt from the stored run, without the living-spec directories, the instruction files, a tool's own folders, the planning folders and what the scaffold added. That holds for every answer alike, so a tree does not show which arm started with the specs. Arm names and the names of the run's own planned changes are scrubbed from the copy the model reads.
- **A fixed checklist per task.** A private file with numbered items. Each item rests on a quoted sentence of the brief or on a quoted line of a starting file that is no living spec. An item that rests on anything else is refused. The checklist's hash is stored with every answer.
- **The review lists problems, not scores.** One call per answer returns a verdict for each checklist item and a list of problems, each with a basis and a place in the code. No model is asked for a score or a severity.
- **A second reader tries to disprove each problem.** A separate call per answer, reading only. For each problem it gives a refutation with a place, or a probe (one small test that a correct answer would pass), or says that no test can show it.
- **The harness runs the probes.** A probe may load only what the starting snapshot holds, the task's entry files, Node built-ins and listed packages, each by a literal path. It runs in a new copy of the answer, without the sign-in token, on a disposable runner only. A probe that fails by assertion shows the problem; one that passes does not; anything else is undecided.
- **Replies are stored as each call returns**, in `review.json` in the run's directory, and reused only for the same question. A usage limit or an interrupt stops the batch with what is stored.
- **Nothing is spent by accident.** A dry run counts the calls and refuses what would fail later. A paid run needs `--ceiling-usd`.
- **`node bin/summary.mjs <phase>` prints review lines** for each run that has a `review.json`, refuted problems with their reason included.
- **The cleanup waits for a running review** and lists the scratch folder that a killed one leaves.

Not in this change, and planned next: running each probe on every answer of its task, the rule for what counts and how serious it is, hidden-test misses beside the reviewed problems, a report section, the two-pass check of the review, answers that are not ledger runs, and problem cards for a person to read. Head-to-head pairs are not in this change; whether they are ever built is not settled here.

## Capabilities

### New Capabilities
- `answer-review`: a blind review of one answer at a time against a fixed checklist, a second reader that refutes each problem or writes a probe for it, the probes run by the harness, and the stored record of all of it.

### Modified Capabilities
- `results-summary`: the per-run summary gains review lines.
- `runner-lifecycle`: the cleanup refuses while a review runs, and lists its scratch folder.

## Impact

- **New:** `bin/review.mjs`; `lib/review-tree.mjs`, `lib/checklist.mjs`, `lib/review-prep.mjs`, `lib/probe.mjs`, `lib/review-file.mjs`; the two briefs under `judge/review/`; tests with the fake `claude` and kettle fixtures.
- **Changed:** `lib/judge-prep.mjs` and `bin/judge.mjs` export helpers that are private today, with no change in what the judge does. `lib/runners/vitest.mjs` and `lib/runners/node-test.mjs` learn to say whether a test failed by assertion, and `lib/hidden-imports.mjs` to read every module a test names. `bin/judge.mjs` can end a call that is under way. `bin/clean.mjs` gains a guarded command and a pattern, and the operator guide's cleanup line that pattern. `bin/summary.mjs` prints the new lines. `README.md` and `docs/code-quality.md` gain a paragraph.
- **Money:** model calls are made only when the owner runs the command without `--dry-run`: two per answer. The cost of a review is not known yet; the ceiling bounds a batch.
- **Run code:** a probe run executes an answer's code, under the same gate and the same token-free environment as the hidden tests.
- **Dependencies:** none. Node standard library only.
- **Private data:** checklists, probes and `review.json` hold a target's source. They live under ignored paths (`.cache/`, `runs/`) and are never tracked.
