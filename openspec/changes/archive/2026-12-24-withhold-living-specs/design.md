# Design

## Context

See `proposal.md` for the motivation. What shapes the approach:

- **Every arm gets the same tree today.** `prepareRun` copies the task's snapshot, commits it as `baseline`, runs the arm's `setup.sh`, then commits `scaffold: <arm>`, which is the grading base (`bin/run.mjs:598-668`). The copy itself (`initBaseline`, `lib/workdir.mjs:106-119`) knows neither the arm nor the phase. Its caller knows both.
- **Griddle's tree already holds the specs.** Each griddle snapshot has `openspec/specs/` (22 or 23 capabilities) and `openspec/changes/archive` (5 to 8 archived changes that repeat the requirement text). `targets/griddle/target.json` strips nothing.
- **Grading rebuilds from the snapshot.** `rebuildRun` recreates `baseline`, refuses when its SHA differs from `meta.json`, then fetches `run.bundle` (`lib/workdir.mjs:213-247`). Its callers are the graders (`lib/grade-run.mjs:213`) and the mutation measure (`bin/mutation.mjs:77`).
- **A recipe is frozen by its hash.** The hash covers the raw `arm.json`, `setup.sh` and `CLAUDE.append.md` (`lib/catalog.mjs:77-90`). Any new key in a recipe refuses that arm in every phase that has rows for it.
- **The report reads five keys of a phase file** (`bin/report.mjs:1327`) and prints a fixed list of confounds, one of which says that every arm has griddle's living specs (`bin/report.mjs:66-70`).
- **House rules.** Node standard library only, `.mjs` only, no target source tracked, no other repository of the owner's named.

## Goals / Non-Goals

**Goals:**

- One place decides whether a run keeps or lacks the living specs. Every other part reads that answer.
- A withheld arm cannot reach the specs through its own work repository.
- A stored run rebuilds to the tree it started from, with no new argument at any call site.
- A phase that already has rows behaves exactly as before, in its runs, its rows and its report.
- A mistake in the declaration is refused before a paid run, not recorded as a quiet row.

**Non-Goals:**

- Separating the effect of the workflow from the effect of the specs. This change makes the control possible (an empty list); running it is for the next change.
- Changing an arm recipe, a snapshot or a probe, or the grade or the judge's input of a run that is not withheld. A withheld run is the one exception (D27): the files it writes under a withheld directory are its workflow's own.
- Withholding anything on kettle.

## Decisions

### 1. Who declares what (D1, D4, D12, D13)

Two declarations, neither on an arm:

- `targets/<name>/target.json` may hold `livingSpecDirs`: a list of directories relative to the checkout root. Griddle: `["openspec"]`. Kettle has none (D4).
- A phase file may hold `livingSpecsFor`: a list of arms of that phase. Arms on the list keep the directories. The others start without them. The list may be empty, which withholds from every arm (D12). It may also name every arm, which withholds from none and still records `kept` on each row (D21).

A difference in inputs between arms is intended whenever the key is set (D13). It is a fact about a comparison, so it lives where the comparison is defined.

*Alternatives.* A key in `arm.json` would change the recipe hash of `openspec` and `interlock`, refuse them in phases with rows, and void their chain-probe verdicts. A `rm` in the `setup.sh` of `vibe` and `plan-mode` would apply to every phase and target and would break "`vibe` and `plan-mode` SHALL scaffold nothing of their own". A run condition is the wrong shape: conditions give every arm the same thing by requirement.

### 2. One function decides the state (D15)

A new module, `lib/living-specs.mjs`, is the single boundary. Everything else reads its answer and never works the state out again.

| Export | Returns | Read by |
|---|---|---|
| `livingSpecsOf({ phase, target, arm, snapshotDir })` | `{ state: 'kept' \| 'withheld', dirs: string[] }` or `null` | `checkLivingSpecs` in `bin/run.mjs` (§7) |
| `withheldDirs(livingSpecs)` | the directories to remove, or `[]`; throws on a malformed record | `prepareRun`, `rebuildRun` |
| `livingSpecsForProblems(phase)` | messages for a bad phase key | `validatePhase` |
| `unsafeDirectory(path)` | why a directory entry is unusable, or `null` | `validateTarget`, `initBaseline` |

`livingSpecsOf` returns `null` when the phase has no `livingSpecsFor`, when the target declares no `livingSpecDirs`, or when the snapshot holds none of the declared directories. Otherwise `dirs` is the declared directories that the snapshot holds, in the target's order (D15), and `state` is `kept` for an arm on the list and `withheld` for any other. It throws, naming the path, when a declared path is there and is not a real directory (a file or a symbolic link, D25).

**Two names, two shapes (D22).** `livingSpecDirs` is the declaration: a list of directories in `target.json`. `livingSpecs` is the record of one run: `{ state, dirs }` or `null`. No variable or field uses one name for the other shape.

**Worked out once (D23).** `checkLivingSpecs`, a precondition, calls `livingSpecsOf` for each arm and task of the phase, because the refusals of §7 need the answer there, and `preflight` keeps its result in the run context. `executeRun` puts it on `run.livingSpecs` when it creates the run object, as it does with the recipe hash. The row and `meta.json` read it from there. So a run that ends anywhere in its setup records the state, even one whose work directory could not be built. A state worked out inside `prepareRun` would be lost to such a run, its row would record `null`, and the freeze would then refuse the phase on resume.

### 3. Remove before the `baseline` commit (D2, D3)

`initBaseline` and `createWorkdir` take an optional `withhold` list. `initBaseline` first puts each entry through `unsafeDirectory` and throws before it copies anything when one is unusable: the check sits where the removal is, so no caller can skip it. After the copy and before `git init`, each listed directory is removed from the work directory. `prepareRun` passes `withheldDirs(run.livingSpecs)`.

- The work repository never holds the specs: not in a commit, not as a loose object, not on disk.
- The snapshot under `.cache/` is not touched. One snapshot per task stays, with its id and its oracle cache entry.
- The `baseline` SHA of a withheld run differs from that of a kept run. With nothing withheld it is the SHA of today.

Griddle declares the whole `openspec` folder, not `openspec/specs` (D3): the archived changes beside the specs repeat the same requirements.

*Alternatives.* Removing in the scaffold commit is simpler and leaves the diff clean, but `git show <baseline>:openspec/specs/...` in the arm's own work tree then returns every spec. A second snapshot per group needs an arm-aware snapshot lookup, new ids and new oracle cache entries.

### 4. The record, and the rebuild that reads it (D7, D9)

- The row gains `livingSpecs` beside `graderRules` (`bin/run.mjs:1362-1363`). `meta.json` gains the same field beside `graderRules` (`bin/run.mjs:1093`).
- `rebuildRun` reads `meta.livingSpecs`. When its state is `withheld`, it passes the directories to `createWorkdir`. `meta.json` is a stored file, so a path in it must not remove anything outside the new directory; the check in `initBaseline` (§3) sees to that. `withheldDirs` throws on a record that is neither `null` nor an object with a known state and a non-empty list of strings, before anything is created.
- The mismatch refusal stays as it is. A `meta.json` that claims `kept` for a withheld run rebuilds to another SHA and is refused.
- A `meta.json` without the field rebuilds from the whole snapshot, so every stored run still grades.

Because the rebuild reads the record, `lib/grade-run.mjs:213` and `bin/mutation.mjs:77` do not change, and a later edit of `target.json` cannot break a stored run.

The chain probes (`bin/probe.mjs:740`) and the oracle run (`lib/grade-run.mjs:474`) pass no `withhold` and start from the whole snapshot (D9). Only `openspec` and `interlock` declare chain probes, and the oracle run is no arm.

### 5. No path the target declares lies in a withheld directory

Graders read test files, frozen files, `package.json` and install inputs straight from the shared snapshot (`graders/integrity.mjs`, `graders/common.mjs`, `graders/hidden.mjs`). That stays correct only if a living-spec directory holds none of them. `validateTarget` enforces it when `livingSpecDirs` is declared:

- Each entry passes `unsafeDirectory`: relative, no `..`, no wildcard, not the checkout root. No entry lies inside another.
- For every entry of `testFiles`, `testPaths`, `sourcePaths`, `frozen`, `requiredAllowed` and `install.inputs`: take the leading path segments that hold no wildcard. The declaration is refused when that leading path and a living-spec directory are the same, or one is inside the other, or when a glob has no such leading segment at all.
- `projectDir` and `install.dir` are checked in one direction: neither may be a living-spec directory or lie inside one. The other way round is allowed, because a target whose project is the checkout root holds every directory inside its `projectDir`.

For griddle every such path starts with `hub/`, which is unrelated to `openspec`.

**What this does not cover (D24).** The check is about declared paths, not about what a target's own tests open. In each of the 5 cached griddle snapshots one test compares the code with a file under `openspec/`, and that test is skipped when the file is absent. Pass-to-pass and own-suite run it, so a kept run has one more test that can fail; a skipped test never fails a run. The difference can only count against an arm that kept the specs. It is named in the report (§8) and in Risks, and it is not evened out: putting the file back for grading would fail a withheld arm on a table it was never shown.

### 6. The second note (D5)

`targets/<name>/CLAUDE.withheld.md` is read beside the session note (`lib/targets.mjs:207-243`) into `target.withheldNote`. A target that has the file and declares no `livingSpecDirs` is a declaration error.

`writeScaffold` takes a `withheld` flag. The parts of `CLAUDE.md` are then: the repository's own text, the session note, the second note when `withheld` is true and the target has one, the arm's block. `prepareRun` passes the flag; the chain probe's call (`lib/arm-chain.mjs:235`) passes none.

Griddle's text:

```markdown
## This copy of the repository

The specs and the change history that this file describes are not part of this copy.

- Every other rule in this file still applies.
```

It says what is missing and that the rest of the file stands, and gives no advice on how to work, because only the withheld group reads it. It does not write the folder's path: `openspec` is also the name of an arm, and the note is held to the rule of the session note, whose test looks for every arm's name as a substring.

### 7. Refusals before a run (D8, D11, D16, D20, D21, D25)

| Check | Where | Refusal |
|---|---|---|
| `livingSpecsFor` is a list of unique arm names, each in `arms` | `validatePhase` | precondition 1 |
| the key is set and `graderRules` is not 2 (D8) | `validatePhase` | precondition 1 |
| a declared path is a file or a symbolic link in a task's snapshot (D25) | after the tasks are loaded | precondition 7 |
| the key is set and `livingSpecsOf` is `null` for every task of the phase (D16) | after the tasks are loaded | precondition 7 |
| an earlier row of the same phase, arm and task records another `livingSpecs` (D11, D20) | with the recipe freeze | precondition 7 |

The three refusals at precondition 7 are one exported function of `bin/run.mjs`, `checkLivingSpecs({ phase, tasks, rows })`, called after `checkRecipes`. It is exported as `checkOracles` is, so that it is tested without a phase run. It returns the state for each arm and task and throws a `Refusal` whose message names `livingSpecsFor`, also where `livingSpecsOf` or the freeze supplies the rest of the text.

The message for D16 says that no task of the phase has a living-spec directory. It does not say that the key changes no run, because that is also true of a list that names every arm, which is accepted (D21).

The freeze is `assertLivingSpecsFrozen` in `lib/ledger.mjs`, beside `assertRecipeFrozen`. It compares the two values as canonical JSON and treats a row without the field as `null`. It is checked per arm and task because the directories come from the task's target and snapshot (D20).

Version 2 of the graders' rules is required (D8) because under version 1 an edit of the living specs fails scope, and only the arms that have them can make one.

### 8. The report (D10, D17, D18, D19, D24)

The report works from the rows alone (D10). One helper groups them:

- `kept`: arms with a row whose state is `kept`. `withheld`: arms with a row whose state is `withheld`.
- `tasks`: tasks with a row that records a state. `dirs`: the union of the recorded directories, in first-seen order.

Three cases:

| Rows record | Header line | Caption label | Third confound |
|---|---|---|---|
| both states | `Inputs: unequal.` and the sentence below | `unequal inputs` | replaced |
| `withheld` only | `Inputs: without living specs.` and the sentence below | none | replaced |
| `kept` only, or no state | none | none | as today |

Fixed texts, so that the report stays reproducible:

- Both states: ``Inputs: unequal. On <tasks>, <kept arms> started with the target's living specs (<dirs>) and <withheld arms> started without them. A difference between an arm of one group and an arm of the other is the workflow and the specs together; two arms of the same group had the same inputs.``
- Withheld only: ``Inputs: without living specs. On <tasks>, no arm that has a row started with the target's living specs (<dirs>).`` It speaks of arms that have a row, because a phase that stopped early may hold rows of one group only.
- Replaced third confound (D19): ``The griddle snapshots keep the repository's own instruction file, which was written for spec-first work and names commands of the `interlock` and `openspec` arms. A session note tells every arm that its workflow section does not apply, and a second note tells an arm that started without the living specs that they are not in its copy. One test of the repository compares its code with a file of the living specs and is skipped when that file is absent, so it can fail only for an arm that has the file.``

Names are in backticks, in the report's own arm order and natural task order, joined by commas and a final "and". A directory is printed with a trailing slash.

The header line sits directly under the `Status:` block.

**Two labels, kept apart (D18).** Today one value, `label` (`phaseLabel`, `bin/report.mjs:912-916`), has two kinds of reader: the header (`Status: <label>` at line 970 and the partial-phase sentence at line 972) and every table caption. They split:

- The **phase label** is `label` as it is today. Only the header reads it, so a complete phase with unequal inputs still reads `Status: complete` and has no partial-phase sentence.
- The **caption label** is the phase label and `unequal inputs`, those that apply, joined by `"; "`. Every call that passes `label` on to `table()` passes the caption label instead, the focus table and the run tables of `lib/report-runs.mjs` included.

Two quality tables add a label of their own after the one they receive: `chosen afterwards`, when a scored row was written before the quality measures existed (`bin/report.mjs:697`). That code does not change, so the order is always phase label, `unequal inputs`, `chosen afterwards`. A caption therefore *holds* `unequal inputs` and does not always end with it. For the same reason the living scenario `Partial label` is modified: it said that every table header reads the partial label, and now says that the label begins with it. The captions are:

| Phase | Most captions | The two quality comparison tables, when `chosen afterwards` applies |
|---|---|---|
| complete | `(unequal inputs)` | `(unequal inputs; chosen afterwards)` |
| partial | `(partial: ceiling reached after 6 of 8 runs; unequal inputs)` | `(partial: ceiling reached after 6 of 8 runs; unequal inputs; chosen afterwards)` |
| smoke | `(smoke; unequal inputs)` | not printed in a smoke phase |

The label is about the phase, so it also stands on a table of pairs in which some pairs had equal inputs. That is accepted: the header line names both groups and says that two arms of the same group had the same inputs.

The third confound is replaced whenever any row records `withheld` (D19). Only griddle declares living-spec directories, so a withheld row is a griddle row.

The per-run summary (`bin/summary.mjs`) is not changed (D17).

### 9. Consumers of the changed value

The value whose meaning changes is the tree behind `baseline`: it was a function of the snapshot and is now a function of the snapshot and the withheld directories. Every reader:

| Reader | After this change |
|---|---|
| `bin/run.mjs:611` (driver) | passes the withheld directories |
| `lib/workdir.mjs:222` (`rebuildRun`) | reads them from `meta.json` |
| `lib/grade-run.mjs:213`, `bin/mutation.mjs:77` | unchanged, through `rebuildRun` |
| `bin/probe.mjs:740`, `lib/grade-run.mjs:474` | unchanged, whole snapshot on purpose (D9) |
| `writeBundle` (`lib/workdir.mjs:192`) | unchanged: the prerequisite is whatever `baseline` is |
| graders that read the snapshot directory | unchanged, guarded by decision 5 |
| the judge (`readOriginals`, `bin/judge.mjs:532`) | for a run that is not withheld, unchanged: it reads the snapshot's version of any changed path, not only declared ones, but `originalPolicy` (`lib/judge-prep.mjs:325`) admits code files only and leaves out the living specs. For a withheld run it is given the run's withheld directories and shows nothing under them (D27) |
| `gradeScope` (`graders/scope.mjs`) | for a withheld run, a changed path under a withheld directory is an artifact and is left out of every scope count (D27); for every other run, unchanged |
| tests that call `initBaseline` or `createWorkdir` | unchanged: the new argument is optional |

### 10. Tests and existing pins (D6)

New tests build small throwaway trees with `git`, as `test/run-conditions.test.mjs` does. No griddle test is run: the sandbox refuses those, and nothing here needs one. The end-to-end test uses the throwaway root of `test/driver-e2e.test.mjs`, whose own `targets/` folder may declare a living-spec directory for its fixture snapshot.

The end-to-end tests of a keyed phase sit in the griddle-shaped root, whose setup runs the `interlock` arm, so they share its skip below Node 22.20.0. On the harness floor of 22.13 the parts are still covered: every function of this change, `checkLivingSpecs` and its three refusals included, has its tests in `test/living-specs.test.mjs`, and the refusal of D16 is also run through the driver in the root with dependencies, which has no such skip.

The chain probe has no test of its own here: its one `initBaseline` call (`bin/probe.mjs:740`) passes no list, and a build without the argument is pinned to today's SHA. The oracle run is pinned the same way, through `buildOracleRun`.

Pins that must stay green without an edit, because a phase without the key does not change (D6): the golden report `test/fixtures/report-no-behaviours.md`, the three-confounds test in `test/stats-judge-probe.test.mjs`, `test/kettle-unchanged.test.mjs`, and every shipped phase file.

Rule for a pin this list misses: an assertion that pins a meaning the delta specs change is updated in the task that changes that meaning, and the update names the assertion and the requirement it now pins. No test is edited to make an unrelated failure pass.

### 11. No journey (D14)

The flow crosses five capabilities, which is where a journey would help a reviewer. The repository has no `journeys` capability, and starting one is a convention for the owner. None is added here.

## Risks / Trade-offs

- **The workflow and the specs are confounded in a split phase** → the report says so in its header and on every table caption. Only a phase with an empty list (D12) can separate the two; this change makes that phase possible and does not run it.
- **Other documents repeat part of the specs** (`docs/`, `design/`, test names) → intended. They are what a team without specs has, and every arm keeps them.
- **A target's own test reads the withheld folder** → on griddle the two groups run suites that differ by one test, which is skipped for a withheld run (§5, D24). The report names it. The second change must not count that test as evidence for either group when it writes its fairness rules.
- **A withheld `openspec` or `interlock` arm starts with no OpenSpec project** → checked on 2026-12-23 without a model, on throwaway trees that never held the folder, with OpenSpec 2.3.0 and the CLI of the installed Interlock 1.27.0 package:
  - the `openspec` arm's install command exits 0 and leaves the same seven skills with and without the folder, and leaves an existing spec file as it was;
  - `openspec new change`, which `/interlock:spec` calls, creates `openspec/` itself when there is none, and `status`, `instructions`, `validate` and `archive` then work, as do `interlock validate`, `interlock review brief` and `interlock gate`.
  - that command also writes `openspec/config.yaml` when the copy has none (seen again on 2026-12-24 with OpenSpec 2.3.0 on a throwaway tree). The file is in the arm's graded diff, under no allowed path, so scope would fail for an arm that works with OpenSpec and for no other. D27 answers it: in a withheld run every changed path under a withheld directory counts as an artifact, and the judge does not see it.
  - not covered by D27: the measures of the added code (`lib/change-quality.mjs`, `graders/static.mjs`) still leave out the canonical artifact paths only. They read code files, and a withheld directory of living specs holds none, so a run would have to write a code file under `openspec/` and outside `openspec/changes/` to be counted there.

  What no check covers: a model-driven run of either chain from such a tree. The chain probes start from a whole snapshot (D9), so a `pass` verdict says nothing about it. No phase of this change withholds from either arm. The first phase that does, the control of D12, must run one repetition of each and read it before it runs more; that is an input to the second change. It is not refused here, because the control needs exactly that phase (D26).
- **The second note is not in any recipe hash** → the same holds for the session note today. An edit after a phase has rows is prevented by convention only.
- **A griddle task whose starting commit predates `openspec/`** would record null and run as an equal-input task → the row says so, and D16 refuses a phase in which that is true for every task.
- **`meta.json` is trusted for the rebuild** → every recorded directory passes `unsafeDirectory` before anything is created, a malformed record is refused, and the SHA check catches a record that does not match the tree.

## Migration Plan

- No stored data changes. Rows and `meta.json` files without the field read as null.
- No shipped phase sets the key, so no existing phase changes. A phase that wants it gets a new phase id.
- Rollback, for a phase with no rows: remove `livingSpecsFor` from its file. The target's `livingSpecDirs` has no effect without it.
- A phase whose rows record a state cannot be rolled back in place: the freeze refuses it without the key as it does with another list. It needs a new phase id.
- If the code itself is reverted, a stored withheld run rebuilds from the whole snapshot and is refused with a baseline mismatch. That is the safe direction, but such a run cannot be graded again until the code is back.
