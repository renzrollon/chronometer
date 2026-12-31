# Design

## Context

See `proposal.md` for the motivation and `decisions.md` for each choice and its evidence (cited here as `D<n>`). What shapes the approach:

- **A judge call already has the isolation a reviewer needs.** It runs `claude -p` with Read as its only tool, in a new directory that holds only the files it is given, with a new config directory and a clean environment (`bin/judge.mjs`, `judgeArgs` and `callJudge`). A tree goes in as files. What a call is asked and may do need not change.
- **Blinding is three steps that work on text:** drop file sections by path, replace arm names, refuse what still holds one (`lib/judge-prep.mjs`). The helpers this change needs are private, and nothing checks file names.
- **`judge.json` has many readers and is rebuilt on every run of the judge.** The report picks a schema by equality, the summary tests for schema 2, and a rerun carries over only the three kinds it knows. It is also written only when every call is done.
- **Words used here.** An *answer* is the code one run left; a *reply* is what a call returned. The *snapshot* is what the task starts with, the *blind tree* is the scrubbed copy a call reads, and a *probe copy* is the answer as its run wrote it, in which one probe runs. `--pass` names a repeat of the review, and `read-only` a problem that no test can show; both words have another sense elsewhere in the harness and keep their names here (D37).
- **A stored run rebuilds exactly** from the task's snapshot, `meta.json` and `run.bundle` (`rebuildRun`), and its dependencies are a copy from the cache (`placeDeps`). A rebuilt tree names its arm in many places: the scaffold commit, planning folders, the instruction file, and whether the living-spec directory is there.
- **Run code has one gate and one environment.** Hidden tests and the arm's own suite run only where `CHRONOMETER_DISPOSABLE_RUNNER=1`, under an environment without the sign-in token (`graders/common.mjs`, `lib/env.mjs`). The judge's environment holds the token.
- **House rules.** Node standard library only, `.mjs` only, no target source tracked, no other repository of the owner's named, and no tracked file says what an implied behaviour is. Checklists, probes and review records therefore live under ignored paths.

## Goals / Non-Goals

**Goals:**

- A record, per answer, of concrete problems that a second reader could not refute, each with a basis that is checked and a status that the harness sets.
- No model call that can write or run anything, and no run code beside the token.
- Every unit testable without a model call: with the fake `claude` and throwaway repositories.
- Nothing paid for twice, and nothing paid for by accident.

**Non-Goals:**

- Counting. This change sets a status for each problem. What counts, how serious it is, running a probe on the other answers of its task, and hidden-test misses beside the problems are the next change (D4, D19).
- Head-to-head pairs (D12), problem cards for the owner (D11), the report, and answers that are not ledger runs.
- Changing the judge, `judge.json`, any grader's result, a phase, a task or an arm.
- The operator guide, but for one name on its cleanup line, which a test compares with the cleanup's own list (D24, D39). The guide is written around the next run and changes with the plan.

## Decisions

### 1. A command and a file of its own (D2)

`bin/review.mjs` writes `review.json` beside `judge.json`, read and written only through `lib/review-file.mjs`, which is the one place that names the schema `chronometer.review/1` and the six statuses.

*Alternative.* A schema 3 of `judge.json`. Every reader would need a third branch, and a rerun of the judge would drop the new records. The group judge stays as it is, because earlier plans fixed their judging.

### 2. Which answers (D6)

The selection is the judge's: `buildGroups` picks each arm's latest scored run of a task, and the exclusion reasons are the judge's own (`superseded`, `judge-overlap`, `model-usage-unobserved`, `diff-unobserved`). `--tasks`, `--arms` and `--pass` narrow or label a review; they pick nothing the judge would not. A run that is not reviewed is one printed line with its reason, in a dry run too; nothing is written for it.

One function, `answersOf`, makes this selection and returns the answers and the runs set aside. The next change adds two flags that widen it, so nothing else in the command may pick a run.

### 3. The blind tree (D1, D5, D13, D16, D17, D31)

`lib/review-tree.mjs` rebuilds the run into a scratch directory outside every protected root and reads two lists from its repository: what the scaffold commit touched (`baseline..gradingBase`) and what the answer added or changed (`gradingBase..head`).

**The path rule.** One function says whether a path is left out: `isJudgeStripped(path, livingSpecDirs)`, exported from `lib/judge-prep.mjs` and given the target's declared living-spec directories, or none. It covers the canonical artifact paths, `openspec/specs/` for every target, every `CLAUDE.md` and every `.claude/` folder. The checklist, a problem's own basis, the tree and the diff all ask that one function, so no two of them can disagree about a spec file (kettle declares no such directory and still has `openspec/specs/`). The tree also leaves out the scaffold list, `.git` and the target's dependency directory. Living specs are removed for every answer, kept arms included. That is the owner's ruling to judge the code only, and it is also what keeps a tree from showing which group its arm was in (D1).

**The copy the model reads** is the remaining text files. A file that is not text or is over 256 KiB, and every symbolic link, is listed as not shown; a link that leaves the tree is listed without the place it points to. The stored diff goes through `stripArtifactHunks` with the living-spec directories given as withheld, then the same scrub. That function knows the path rule only, so it gains an option `leftOut`, a test of a path that is off by default. The review passes the tree's own test: the scaffold list, the dependency directory, the paths that hold an arm's name and the files listed as not shown. The diff then shows no section of a file that the tree leaves out, and the judge's own calls strip what they stripped.

**Two kinds of names.**

- *Arm names.* The judge's terms, replaced as the judge replaces them. The text scrub, the test of a path and the last check of a call use one matcher, `scrubPattern`, which allows for a missing or another separator. A plain substring test of a path would keep `docs/spec_kit-notes.md` and the text scrub would then rewrite its name in the prompt's list. A file whose path matches is left out and counted (D17).
- *Names of the run's own planned changes* (D13, D31). Only a folder that names one change counts: directly under `openspec/changes/`, under `openspec/changes/archive/` without its date, or directly under `specs/`, and added by the run. A tool's fixed folders (`plans`, `specs`, `archive`) are ordinary words and give no name. The match is a whole word with the separators as written. A name without a separator, or one that the brief, the contract or a path of the tree holds, is left alone: it is then a word of the code, and replacing it would change the code of the arms that plan and of no other. The last check of a call looks for arm names only.

The tree is given whole, under `tree/`, with a list of its paths in the prompt, because Read is the only tool (D5). The list marks what the answer added or changed.

**Paths** are relative to the repository's root everywhere outside the call's directory. One function in `lib/review-prep.mjs` takes a leading `./` or `tree/` off a path of a reply, unless the tree holds the path as written.

`lib/` imports nothing from `bin/`: `bin/review.mjs` reads the arm terms and the snapshot directory (`catalogScrubTerms`, `snapshotDirOf`) and passes them in.

*Alternatives.* Snapshot plus the stripped diff: `diff.patch` is written without `--binary`, so it cannot be applied when a binary file changed (D16). Search tools for the reviewer: they need a check on the pinned CLI that a search cannot leave the directory, and the checklist already points at the file a rule lives in.

### 4. The checklist (D7, D8, D20, D28, D38)

`lib/checklist.mjs` reads `<dir>/<task>.json`:

```json
{ "schema": "chronometer.checklist/1", "task": "T5",
  "items": [
    { "id": "C1", "text": "…", "basis": { "kind": "request", "quote": "…" } },
    { "id": "C2", "text": "…", "basis": { "kind": "code", "path": "src/inventory.mjs", "quote": "…" }, "behaviours": ["B5"] }
  ] }
```

One function, `basisProblem`, says why a basis does not hold, or null. A `request` quote must occur in the brief or the contract. A `code` path must be a file of the task's snapshot that the path rule of section 3 keeps, and its quote must occur in that file (`isQuoted`). Nothing else is a basis (D8). A path alone would prove only that a file exists: an item whose rule only a spec states would pass with any path. The quote makes the author show the rule. That the quote says what the item says is still the author's to answer for, and `--help` says so. Checklist quotes are compared with the text as it is; a problem's own basis is compared with the text scrubbed as the reviewer read it.

The file's SHA-256 is stored with each answer and is part of what the call is asked, so a checklist that changed in any way, a behaviour id included, is never answered from an old record. The copy a call gets drops `behaviours`.

The directory is given on the command line because a checklist says what a task's rules are, which a tracked file may not (D7). The default, `.cache/review/checklists/`, is where every private file of a target lives, and `node bin/clean.mjs --state --yes` removes it. What lies there is a copy: the author keeps the original with the task's other private files, and how a copy reaches a runner belongs to the plan's change, as pinning the hashes does (D38).

### 5. Two calls, both reading only (D3, D4, D22, D23, D25, D27, D32)

Both calls go through `callJudge` and `interpretCall`, with `judgeArgs({ withFiles: true })`. `bin/review.mjs` imports them from `bin/judge.mjs`, as `bin/report.mjs` already imports `judgeCostOf`. `callJudge` gains one thing: it notes the process group of a call while the call runs, and `killLiveCalls` ends what is noted, as `killLiveCommands` of `lib/mutation-run.mjs` does. What the judge asks, reads and stores does not change.

- **Review.** Files: `tree/…`, `change.diff`, `task-brief.md`, `task-contract.md`, `checklist.json`. The prompt holds the target's conventions, the brief `judge/review/reviewer.md`, the file list and the reply shape with the nonce. It asks for a verdict per item and for problems. It asks for no score and no severity (D4).
- **Second reader.** The same files, the brief `judge/review/second-reader.md`, and the problems that were not dropped: id, claim, item or basis, place. It gets nothing else of the first reply.

**The second reader's evidence** (D27). A problem needs a failing assertion to be `shown`, while a refutation needs a line of the tree that nobody checks. So the brief asks for a probe whenever a test can settle the problem, and the summary prints every refuted problem with its reason and place.

**The shape of the second reply** (D32). The JSON block with the nonce holds one entry per problem: `{ "id": "P2", "outcome": "probe", "path": "test/probe-p2.test.mjs" }`, or `refuted` with `reason`, `path` and `line`, or `no-test` with `reason`. A probe's text is not in it. A whole test file as a JSON string needs every quote and new line escaped, and one slip would cost the whole paid reply. The JSON block comes first, so that a last probe without a closing fence cannot swallow it, and each text then stands under a line of its own:

`````
PROBE P2 <nonce>
````js
import test from 'node:test'
...
````
`````

The parser cuts the probe blocks out before `lastNonceBlock` reads the rest. `jsonObjects` ends a fence only at three backticks exactly, so a block of four would otherwise run on over the JSON block. A block ends at its closing fence; without one before the next `PROBE` line or the end, only its first two lines are cut and that probe has no text.

The two briefs are written for this harness and begin with a line that says so. The six dimension briefs are not used: their rules are about scoring a diff (D25). The second reader's brief states the probe rules of section 7, and asks for an assertion inside a test and never in a hook. The model is the judge's default unless `--review-model` names one; no new pin (D23). A call that fails is `unobserved` and waits for the next run (D22).

*Alternative.* A second reader with a shell in the answer's tree. It could read the hidden tests and other answers, since protected roots only say where a directory may sit, and the answer's code would run with the token in its environment (D3).

### 6. Checks on a problem, and its status

`lib/review-prep.mjs` parses both replies from the block with the call's nonce (`lastNonceBlock`, exported) and sets one status per problem. An item's verdict is set once, from the first reply, by the rules of the spec (D30); no later step changes it.

| Status | When |
|---|---|
| `dropped` | No valid item or basis, no valid place, or outside the change with no checklist item (specs, "A problem needs a basis and a place in the answer"). A basis of its own must be something the task started with, so a file or a line the answer wrote is none (D29) |
| `refuted` | The second reader gave a reason and a place that is a line of the tree |
| `shown` | Its probe ran; a test failed by assertion and none failed otherwise |
| `not-shown` | Its probe ran, every test passed and the runner exited with 0 |
| `read-only` | The second reader could not refute it and said no test can show it |
| `undecided` | Everything else: no entry, a second call that was `unobserved` as a whole, a refutation without a place, a probe with no text, or one that was refused, did not run, did not load, failed without an assertion, timed out, or whose runner failed although its tests passed |

### 7. Probes (D9, D10, D18, D19, D26, D35, D36)

`lib/probe.mjs`:

**Policy.** The path must match the target's `testPaths` and `testFiles`, its last part must begin with `probe-`, and neither the answer nor the snapshot may hold it. `testPaths` alone admits fixtures that the runner never picks up. A probe that holds `[redacted]` was written from a replaced name and is refused: its assertion could fail for that reason alone.

What a probe loads is checked in three steps, because `checkContract` alone sees relative paths only and exempts everything under the test paths (D35):

1. `readSpecifiers(text)`, new in `lib/hidden-imports.mjs`, returns every specifier of a static import, a re-export, `import()`, `require` and the `vi`/`jest` mock calls, and how many of those calls take no string literal. It uses the patterns `readImports` uses, which goes on returning relative paths only. A call without a literal refuses the probe, and so do `createRequire`, `import.meta.glob` and `import.meta.resolve`.
2. A specifier that is not relative must be a Node built-in (`isBuiltin` of `node:module`) or a package that the snapshot's `<projectDir>/package.json` lists under one of its dependency keys. An alias such as `@/x`, a `#` import, a URL, an absolute path and the project's own name are none of these. The rule reads the snapshot and needs no installed dependency, so it gives the same answer off the runner.
3. A relative path goes through `resolveModule`. It must be a file the snapshot holds, data files and test helpers included, or an `entry` file, or, for a task with a contract, a path the contract names. `checkContract` then checks the names taken from it, and `entryImportProblems` refuses a static import of an `entry` file, which would stop the whole probe from loading on an answer that lacks it.

This reads text. It keeps a probe from leaning on one answer's layout by mistake; it is not a sandbox, and the gate and the environment below are what protect the machine.

**Run.** `runProbes` takes one stored answer (its run directory, snapshot and target) and a list of accepted probes, and gives each result as it comes, so that the next change can run the probes of one answer on another. It runs only when `executionGate` allows it. For each probe, one at a time (D26):

1. `rebuildRun` into a new probe copy under the review's scratch directory, frozen files restored, the probe written. The probe's folder and the dependency folder's are resolved with `resolveInTree`, as `placeDeps` does, so nothing is written through a link that the answer left in its tree.
2. The dependency copy in place: `placeDeps` for the first probe, then the folder is moved out of a copy before that copy is deleted, and into the next one. After a probe that was stopped, `placeDeps` again, because a killed process may have left the folder half written.
3. The adapter's command in a process group of its own, as `lib/mutation-run.mjs` runs one, with its output kept. The group is killed at the time limit, on an interrupt and when the command ends. `shell` is not used: it kills only the direct child, and it blocks the signals an interrupt needs.
4. The result is read, and the copy is deleted.

The environment is `gradingEnv`, plus `TMPDIR` when the parent has it, as the mutation run passes it. The runner's report file lies in the scratch directory, beside the copy.

**Result** (D36). Each runner adapter gains `failures(args)`, a list of `{ name, reason, assertion }`, one per failing test of `parse`, in the order of the run:

- *vitest*: from the JSON report. `assertion` is true when every one of the test's `failureMessages` begins with the error name `AssertionError`. The message is the error's stack, so `new Error('AssertionError: …')` begins with `Error:`. Checked with the vitest of griddle's dependency copy: `expect` with and without a message of its own, `expect.soft` and `node:assert` all begin with it, and a `TypeError` and a test's own time limit do not. `expect(promise).rejects` on a promise that resolves is a plain `Error` there, so it ends `undecided`; the second reader's brief says to await the outcome and assert on its value. A file that did not load gives its `message` and `assertion: false`.
- *node-test*: from the TAP diagnostic block under the `not ok` line. `assertion` is true when the block's own keys, at the block's own indent, say `failureType: 'testCodeFailure'` and `code: 'ERR_ASSERTION'`. The first line of the failure cannot tell: it is `Expected values to be strictly equal:`, or the assertion's own message. Text inside `error: |-` is indented deeper, so a message that imitates the keys is not read as one. Checked on Node 22.23.2 and 26.12.1. `reason` is the first line of `error`; for a file that did not load, that line is only `test failed`, so it is the first line of the output before it that names an error.

A `TypeError` thrown before any assertion is no assertion: a probe written without being run fails that way when its set-up is wrong, so it is undecided, never shown (D10). The second reader's brief says so, and asks for an assertion on the outcome, "does not throw" included. `failureReasons` stays as it is for the task checks.

A probe is code a model wrote after reading an answer. It runs under the gate and the environment the answer's own suite already runs under (D18). A probe can still fail by assertion for a reason that is not the problem. This change stores its text and its result and counts nothing; the next change admits a probe only when another answer passes it (D19).

### 8. Storing, reusing, stopping (D14, D15, D20, D33, D34)

`node bin/review.mjs <phase> [--tasks a,b] [--arms x,y] [--pass n] [--checklists dir] [--review-model m] [--auth-var v] [--ceiling-usd n] [--timeout-minutes n] [--probe-timeout-minutes n] [--dry-run] [--force] [--rerun-probes]`. `--help` prints these and reads nothing.

- **Stored per call.** After every call and every probe run, `writeReviewPass` reads the file again, puts this invocation's pass into it, writes a temporary file and renames it. So two invocations with different passes over the same answers keep each other's records (D33). Two invocations of one pass are not guarded against: the later write stands.
- **Reuse.** A stored call is reused when it is `ok` and its `inputsHash`, checklist hash, model and tool list equal the new call's. `inputsHash` itself is unchanged, so the judge's reuse is too.
- **Refusal before spending.** A first pass over every listed answer checks the snapshot, the stored record, the checklist, a `review.json` that cannot be used and the target's conventions. Where probes can run, it also looks for the dependency entry (`depsKey` and `depsEntryDir`), which `placeDeps` would otherwise miss only after both calls are paid. A dry run stops there, after building each prompt once to count its files and bytes.
- **Ceiling.** `--ceiling-usd` is required for a paid run and has no default (D15). It is checked before each call, so one call can pass it; the message says by how much.
- **Usage limit.** `isUsageLimit` from `lib/claude-p.mjs` reads the envelope; the batch stops (D14).
- **Interrupt** (D34). SIGINT and SIGTERM set a flag, kill the call's or the probe's process group and leave the rest to the normal way out: `callJudge` removes its two directories in its `finally`, the review removes its scratch directory in its own, and the loop stores nothing for what was cut short, says what is stored and exits 130 or 143.
- **Scratch** (D39). Trees and probe copies lie under `chronometer-review/` in the system temporary directory, made with `createWorkDir`; the folder itself is removed at the end when it is empty. `bin/clean.mjs` lists it and counts `bin/review.mjs` among the commands it waits for.
- **Limits.** 40 items, 20 problems, 300 characters, 5 minutes per probe (D20).

### 9. The summary (D21)

`bin/summary.mjs` reads `review.json` through `lib/review-file.mjs` and prints the lines of `results-summary`, "Review lines". It prints refuted problems too, with the reason and the place (D27). A row without the file prints nothing new, so the output of every phase reviewed before this change is byte for byte what it was (D21).

### 10. Files

| New | Holds |
|---|---|
| `bin/review.mjs` | arguments, `answersOf`, the refusal pass, the loop over answers, the interrupt, the closing line |
| `lib/review-tree.mjs` | the rebuilt tree, the blind copy, the names of planned changes |
| `lib/checklist.mjs` | reading and checking a checklist, `basisProblem` |
| `lib/review-prep.mjs` | both prompts, both parsers, the form of a path, the checks on a problem, the item verdicts, the status |
| `lib/probe.mjs` | the probe policy, `runProbes`, the result |
| `lib/review-file.mjs` | the schema, the statuses, read and write |
| `judge/review/reviewer.md`, `judge/review/second-reader.md` | the two briefs |

Changed:

- `lib/judge-prep.mjs` exports `isJudgeStripped`, `scrubPattern`, the blind check and `lastNonceBlock`, and `stripArtifactHunks` gains the option `leftOut` (section 3); `bin/judge.mjs` exports `catalogScrubTerms` and `snapshotDirOf`, and gains `killLiveCalls` (section 5). What the judge does is unchanged.
- `lib/runners/vitest.mjs` and `lib/runners/node-test.mjs` gain `failures`; `lib/hidden-imports.mjs` gains `readSpecifiers`. What they export today is unchanged.
- `bin/clean.mjs` gains one guarded command and one pattern, and the cleanup line of `docs/operator-guide.md` gains that pattern.
- `bin/summary.mjs`; `README.md`, `docs/code-quality.md`, `CHANGELOG.md`.

## Risks / Trade-offs

- [A probe written in one go may not load] → It is `undecided`, never `shown`. The next change reports the share of probes that ran. A repair round is a later option.
- [A reviewer that can only open files by name may miss a far caller] → The prompt lists every path, and a checklist item with a `code` basis names the file its rule lives in.
- [A planned name with a separator can still be a string the code uses, such as a route] → It is replaced in that answer only. A probe that holds the token is refused, so a replaced name cannot become a `shown` problem.
- [A probe that writes into the dependency folder is seen by the next probe of the same answer] → The test runner's own cache is what is written there in practice. A stopped probe is followed by a new copy. A full copy for every probe would cost up to 20 copies per answer.
- [An edit of a file over 256 KiB is not visible to the reviewer] → The prompt names the file as not shown. None of the 45 stored answers changed one (checked 2026-12-30).
- [Comments that cite requirement ids hint at a spec workflow] → Change names are scrubbed; ids are not. Both briefs tell the reader to ignore comments, as the judge's rules do (D13).
- [The reviewer, the second reader and the arms are models of one family] → The model is a flag and the overlap rule is kept. The plan says so.
- [The cost of a review is unknown] → A dry run gives calls and bytes; the ceiling bounds a batch; the first paid review of stored answers gives the price.
- [The pinned CLI might load an instruction file from a folder of the call] → Every `CLAUDE.md` is out of the tree, and the tree sits under `tree/`.
- [A tree copy with dependencies is large] → The tree is small and new for each probe; the dependency folder is copied once per answer and moved along, and it is a clone where the file system allows it.
- [An interrupted call may have been paid for] → Its cost cannot be read; the closing line says so and the next run asks again.
- [Two passes can disagree] → That is what the next change measures. This change only stores them apart.

## Migration Plan

New files only. `review.json` lives under `runs/`, which git ignores. Removing the command and the summary lines undoes the change; no stored file of an earlier phase is touched.

## Open Questions

- Whether the reviewer should get search tools once a check on the pinned CLI shows that a search cannot leave the call's directory.
- Whether a probe that did not load should get one repair round. The share of such probes in the first paid review will say.
