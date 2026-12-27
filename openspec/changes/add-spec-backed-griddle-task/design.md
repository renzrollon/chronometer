# Design

## Context

See `proposal.md` for the motivation and `decisions.md` for each choice and its evidence (cited here as `D<n>`). What shapes the approach:

- **The withholding exists and is unused.** A phase names the arms that keep a target's living specs (`livingSpecsFor`); the others start from a tree that never held them. Rows record the state, the report labels a phase with two groups `unequal inputs`, and a withheld run's own files under the withheld directory are artifacts (archived change `withhold-living-specs`).
- **An open task cannot grow in its wording.** The brief has at most 250 words and no path or code, the interface note 1 to 8 items, and the behaviours number 6 to 12 (`lib/catalog.mjs`). "Larger" has to mean the work the request demands.
- **A manifest may hold keys the validator does not know.** So a draft that declares the new key validates today, and the key can be checked without touching any task that exists.
- **The main comparison is a family of its own.** `focusArm` compares one arm with every other one, on two measures, under Holm (`lib/report-runs.mjs`, `focusComparison`). Its test deals the runs again inside each task (`lib/stats.mjs`, `withinTaskPermutationTest`).
- **A task's commit is signed by the owner.** A session in the sandbox cannot make it, so the task's manifest cannot be in this change's tree.
- **House rules.** Node standard library only, `.mjs` only, no target source tracked, no other repository of the owner's named, and no tracked file says what an implied behaviour is.

## Goals / Non-Goals

**Goals:**

- One task whose behaviours rest on rules the application already has, fair to an arm that cannot read the specs.
- Phases that run it with the specs kept for the two arms built on OpenSpec, and a plan fixed before the first run.
- The packs in the same phases, without weakening the comparison the phases were made for.
- One command for everything only the owner can do.

**Non-Goals:**

- Changing `fair-tasks`, its pilot or its plan (D5).
- Changing an arm recipe, a grader, the judge or the driver.
- Telling how much of a lead is the specs by a test. The control is one repetition and is described (D8).

## Decisions

### 1. The manifest key and its two checks (D15)

`task.json` may hold `specBacked: { "capabilities": ["<name>", …] }`.

- **Validator** (`lib/catalog.mjs`, with the other open-task checks). Refused unless the task is open and its target declares `livingSpecDirs`. `capabilities` must be a list of one or more different names, each one folder name: letters, digits, `-`, `_` and `.`, not `.` or `..`, no `/`. Each problem names the entry.
- **Precheck** (`bin/tasks.mjs`). For each name, the snapshot must hold `<dir>/specs/<name>/spec.md` for some `<dir>` of the target's `livingSpecDirs`. A missing one fails the precheck and is named with the path looked for. The check reads the snapshot, so it needs no checkout.

The key says which specs the task leans on. It does not say what any behaviour is, so it may be tracked.

*Alternative.* A map from behaviour id to capability would let the precheck count capabilities per behaviour. It also tells a reader which rule each hidden behaviour is about. The list is enough for the check, and the map stays in the ignored authoring area.

### 2. The fairness rule (D7, D17)

For a spec-backed task the sentence "what the target's own documents already require" narrows to the tree without the living-spec directories. Three consequences:

- **The basis is written down.** For each behaviour the author records the sentence of the brief or the file of that tree it rests on (`basis.json` beside the draft, ignored).
- **The proof is made from that tree.** The good answers of the two-way proof are written while looking only at the brief, the note and the tree without the specs.
- **The specs hold the rules, never the answer.** The snapshot strips the OpenSpec change of the answer, and a candidate whose living specs already describe the new behaviour is not used.

One test of griddle reads a file under `openspec/` and is skipped without the folder. The answer must not need to change it, and the plan says it counts for no group.

### 3. Who writes what (D4)

| Who | Knows | Does not know |
|---|---|---|
| The author of `griddle-8`, its hidden tests and its proof | the target and its history, the catalog rules, the fairness rule | any arm's result on any task |
| The checker of the draft | the same, and the draft | any arm's result on any task |
| The session that wrote this change, the plan and the phases | the results of earlier phases | what the hidden tests of `griddle-8` check: it sees ids and counts only |

The author and the checker are fresh agents with a written list of what they may not open (`.cache/authoring/spec-backed/AUTHOR-BRIEF.md`, ignored). All of them, and the arms, are models of one family; the plan says so.

### 4. The phases (D8, D9, D10, D12, D13)

| Phase | Arms | Keep the specs | Tasks | Repetitions | Runs | Ceiling |
|---|---|---|---|---:|---:|---:|
| `spec-backed-pilot` (smoke) | the four and the three packs | `openspec`, `interlock` | `griddle-7-2`, `griddle-8` | 1 | 14 | 400 USD |
| `spec-backed-control` (smoke) | `openspec`, `interlock` | none | the same | 1 | 4 | 150 USD |
| `spec-backed` | the four and the three packs | `openspec`, `interlock` | the same | 3 | 42 | 1,200 USD |

All three: Opus 5.6 at high effort, Claude Code 2.1.354, the three run conditions, version 2 of the graders' rules, and the step caps of `fair-tasks`. The control differs from the pilot in its arms and its list, and in nothing an arm can feel.

The control is the first phase that starts `openspec` and `interlock` from a tree without `openspec/`. It runs one repetition of each and is read before the comparison starts.

### 5. The family of the main comparison (D14)

`spec-backed` names `interlock` as `focusArm` and `vibe`, `plan-mode` and `openspec` under `focusAgainst`.

- **Why a key.** With three runs a side on two tasks, the labels can be dealt 20 × 20 ways, so the smallest two-sided p is 2/400 = 0.005. Holm over the twelve comparisons of seven arms cannot go below 0.06: nothing could ever be shown. Over six it can reach 0.03.
- **Validation** (`lib/phase.mjs`). Refused without `focusArm`; when it is not a list, is empty or repeats a name; when it names the `focusArm` or an arm outside the phase.
- **Report.** `focusComparison` gets the listed arms in place of every other arm. With the key the heading reads `## <focusArm> against <the arms>` and one sentence names the arms left out of the family. Without the key the heading, the text and the table are byte-identical to today. `phaseObjectOf` carries the key to the report as it carries `focusArm`.

### 6. The plan (`docs/spec-backed-plan.md`)

Written before the first run, in the form of `docs/fair-tasks-plan.md`. It holds: the hypothesis in words, as one the run can refute; who knew what (decision 3); the phases and their estimates; the two size numbers of `griddle-8`; what is measured; the main comparison and what counts as a result; what the phases cannot show (two tasks, the control's one repetition, the workflow and the specs together); the rule for dropping a task (D18).

### 7. The guide (D11)

`docs/operator-guide.md` takes the three phases from the code to the report as the next run: setup for `spec-backed`, the doctor, the probes of all seven arms, the pilot, reading it, the control, reading it, the comparison, `bin/mutation.mjs`, the judge and the report. `fair-tasks` stays under the other phases with a note on the order. The section on the 12 pack runs of `open-tasks-opus-5-6` stays, as optional.

### 8. Adoption and the owner's command (D16)

The draft, its proof and the adoption script live under `.cache/authoring/spec-backed/` (ignored). The owner's one command makes the signed commits of this change, adopts `griddle-8` and restarts `griddle-7-2` (signed commits and a tag for each in the griddle checkout, both task folders written and checked), rebuilds and publishes `griddle.bundle`, pushes the branch and opens a pull request. It merges nothing and starts no paid run. It is rehearsed in a scratch world first.

Until the task is adopted, every test that needs `tasks/griddle-8/` skips with that reason, as the fair-tasks tests did.

### 9. The start of the two tasks (D20)

One existing test of griddle compares a fixed date with today's and passes only until 31 December 2026. It is in the starting tree of every griddle task. From then on pass-to-pass fails on the oracle, so the driver refuses the phase. Replacing the file only among the hidden tests would satisfy the driver, and leave every arm a red suite it did not cause: `own-suite` would fail and no planted fault could be judged.

- Each task gets a starting commit whose parent is its old start and which changes that one line. The task's source commit follows it with the same files as before.
- `griddle-7-2` is adopted already, so its new chain gets the next tag, `eval/griddle-7-2-r1`, and the old tag stays. Its brief, interface note, allowed paths, hidden test, answer and every content hash stay equal; `commit` and `base` move.
- `griddle-1` to `griddle-7` keep their starts: the published rows were made there.

### 10. Tests and pins

- New tests build throwaway task folders and snapshots, and call `renderReport` on rows made in the file. No griddle test is run.
- The guard "no shipped phase file holds the key" in `test/living-specs.test.mjs` pinned what the first change left out. It becomes: the three phases of this change hold `livingSpecsFor`, and no other file in `phases/` does (D19).
- The golden report fixture and every existing phase file stay as they are.

## Risks / Trade-offs

- **The task is chosen because it should favour the arms that have the specs** → that is the hypothesis, and it is written down before the run. The tests are proved fair by agents that cannot see results, and every behaviour has a basis outside the specs.
- **Two tasks** → no claim about tasks in general is possible, and with one task dropped nothing can be shown at all. The plan says both.
- **The packs have never run on griddle** → their probes run on a kettle task. The pilot is their first griddle run; an arm that fails there is taken out of `spec-backed` before its first row.
- **`openspec` and `interlock` have never started from a tree without the folder under a model** → the control runs exactly that, once each, before the comparison. Scope already treats what they write there as artifacts.
- **Estimates are scaled, not measured** → the ceilings are a little over twice the estimates, and the pilot measures the real cost before the comparison.
- **A hidden test can still refuse a sensible answer** → the pilot is read for it, and a repair is made by someone who is not told which arm gave the answer, before `spec-backed` has a row.

## Migration Plan

- No stored data changes. No phase that exists changes.
- Rollback before the first row: delete the three phase files; nothing else reads them. `focusAgainst` and `specBacked` have no effect without a phase or a task that sets them.
- After a row exists, a change to a phase file needs a new phase id, as for every phase.
