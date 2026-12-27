# Tasks

Code and tests are named by file and by function or test title. Requirement names in brackets are those of this change's delta specs. `design.md` holds the reasons; a decision is cited as `D<n>`, a design section as `design §<n>`.

Rules for every task:

- Zero dependencies, Node standard library only, `.mjs` only.
- No probe, no phase, no judge call and no real `claude`. Nothing here spends money.
- No griddle test is run by a test of this repository. Tests build small throwaway folders.
- No repository of the owner's other than kettle is named in a tracked file. `griddle` is a codename. No tracked file holds a line of a target's source, tests or specs, and none says what a behaviour of `griddle-8` is: ids, kinds and counts only.
- Not edited: anything under `arms/`, `runs/`, `results/`, `graders/`, `judge/`, every phase that exists, and every task that exists but `griddle-7-2`, which section 5 restarts (D20). No ledger row is rewritten.
- `tasks/griddle-8/` is not written by this change (D16). A test that needs it skips until it is there.
- A section is one wave: its tasks need earlier sections only, and no two of them edit the same file.

## 1. Failing tests first

Each task adds tests that fail against the current code because the behaviour is missing. A test marked *(guard)* pins behaviour that already holds.

- [x] 1.1 Add `test/spec-backed-catalog.test.mjs`. It builds throwaway roots with a target declaration and task folders, as `test/open-task-rules.test.mjs` does. **The key** (`validateTaskDir`): accepted on an open task of a target that declares `livingSpecDirs`, with four different names; refused on a task of a target that declares none, on a detailed task, for a list that is empty, is no list, repeats a name, or holds `..`, `a/b` or an empty name, each message naming `specBacked` and the entry. *(guard)* a task without the key validates as before. **The precheck**: passes when the snapshot holds `specs/<name>/spec.md` for each name under a declared directory; fails and names the capability and the path when one is missing [task-catalog: Spec-backed tasks; The precheck finds the specs a task names].
- [x] 1.2 Add `test/focus-against.test.mjs`. **The phase key** (`validatePhase`): accepted with a `focusArm` and a list of other arms of the phase; refused without `focusArm`, when it is no list, is empty, repeats a name, names the `focusArm` or names an arm outside the phase, each message naming `focusAgainst`. **The report** (`renderReport` on rows made in the file, seven arms, three repetitions, two tasks): with the key the first comparison table holds six rows, the heading names the three arms, the text names the arms left out, and the sign-flip and per-arm tables still hold seven arms. *(guard)* the same rows without the key give twelve rows and today's heading; a four-arm phase without the key renders as before [eval-report: The arms a phase's main comparison is made against; A phase's list of compared arms is checked].
- [x] 1.3 Add `test/spec-backed.test.mjs`, on the model of `test/fair-tasks.test.mjs`. **The phases**: the three files validate; the pilot and the comparison list the seven arms and keep the specs for `openspec` and `interlock`; the control lists those two arms and an empty list; all three set every run condition and `graderRules` 2; the comparison names `interlock` and the three arms of its family and has three repetitions; the pilot and the control are smoke phases of one repetition; the three differ in nothing an arm can feel. **The plan**: `docs/spec-backed-plan.md` gives the runs of each phase as `interleave` counts them, the rule for dropping a task, the two size numbers and the line on the skipped test. **The task** (skipped until `tasks/griddle-8/task.json` exists): it is open, passes the validator, lists more than 21 oracle files and at least four capabilities, and the plan's two numbers equal the manifest's [task-catalog: The spec-backed task].
- [x] 1.4 In `test/living-specs.test.mjs`, the guard "no shipped phase file holds the key" becomes "only the three spec-backed phases hold the key" (D19) [archived run-driver: Living specs for named arms].

## 2. The harness (make §1 green)

- [x] 2.1 In `lib/catalog.mjs`, `openTaskProblems` and the checks of a detailed task validate `specBacked` by design §1. In `bin/tasks.mjs`, the precheck looks for each named capability's spec in the task's snapshot. Verify: `node --test test/spec-backed-catalog.test.mjs test/open-task-rules.test.mjs test/kettle-catalog.test.mjs test/griddle-catalog.test.mjs`.
- [x] 2.2 In `lib/phase.mjs`, `validatePhase` checks `focusAgainst` by design §5. In `lib/report-runs.mjs`, `focusComparison` takes the compared arms and `appendFocus` names them and the arms left out; in `bin/report.mjs`, `phaseObjectOf` carries the key and `renderReport` passes it on. Without the key every output is byte-identical. Verify: `node --test test/focus-against.test.mjs test/mutation.test.mjs test/report-run-tables.test.mjs test/stats-judge-probe.test.mjs test/report-smoke.test.mjs test/fair-tasks.test.mjs`.

## 3. The phases and the plan (make §1 green)

- [x] 3.1 Add `phases/spec-backed-pilot.json`, `phases/spec-backed-control.json` and `phases/spec-backed.json` with the values of design §4 and §5.
- [x] 3.2 Add `docs/spec-backed-plan.md` by design §6. Verify: `node --test test/spec-backed.test.mjs test/living-specs.test.mjs`.

## 4. The guide

- [x] 4.1 Rewrite `docs/operator-guide.md` around the three phases as the next run (design §7), add the delta spec `specs/operator-guide/spec.md`, and bring `test/operator-guide.test.mjs` with it. `README.md` follows where it names the next run and the phases. Verify: `node --test test/operator-guide.test.mjs` and `openspec validate add-spec-backed-griddle-task --strict`.
- [x] 4.2 Add one entry to `CHANGELOG.md` under "Unreleased".

## 5. The task, in the ignored authoring area

Nothing of this section is tracked. It is here so that the change is complete without `tasks/griddle-8/`.

- [x] 5.1 The author's draft of `griddle-8` under `.cache/authoring/spec-backed/griddle-8/`: the task's four files, the answer, the hidden tests, the basis of each behaviour and the two-way proof, by `.cache/authoring/spec-backed/AUTHOR-BRIEF.md` [task-catalog: A spec-backed task is fair to an arm without the living specs; The basis of each behaviour is recorded; A test that the withholding skips stays as it is; The snapshot of the spec-backed task holds no plan of its answer].
- [x] 5.2 A second fresh agent checks the draft: the proof again, each basis against the tree without the specs, and further good answers of its own.
- [x] 5.3 The adoption script and the owner's one command, rehearsed in a scratch world (design §8).

- [x] 5.4 New starting commits for `griddle-7-2` and `griddle-8` that repair the one test of the starting tree which passes only until 31 December 2026 (design §9, D20). Verify: each starting suite passes today and with the clock moved past that date, and the rehearsal's oracle grades do too [task-catalog: A start that does not turn red with the calendar].
- [x] 5.5 `test/fair-tasks.test.mjs`, both plans, the guide and `README.md` say what moved.

## 6. The whole change

- [x] 6.1 Run `npm test` and see every test pass. Check that no tracked or new file of this change names another repository of the owner's, and that none says what a behaviour of `griddle-8` is. Report both results.
