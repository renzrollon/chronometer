# Design

## Context

See `proposal.md` for the motivation and `decisions.md` for each choice and its evidence (cited here as `D<n>`). The owner asked for one change (D1) and asked not to be asked in the session that wrote it, so the choices below were made from the stored results. On 2026-12-30 the owner then answered the four open ones: no head-to-head pairs (D3), a second run of the two spec workflows, with and without the specs (D28), a tie is reported as the result (D7), and the choice of the tasks is left to this change (D8). Two reviews of 2026-12-30 changed this text: the artifact gate, and an architect's reading the owner asked for.

What shapes the approach:

- **Why the arms tied.** Every arm met 12 of 12 on `griddle-8`. On `griddle-7-2` one implied behaviour did all the separating, and the living specs did not decide it: one arm met it without them, one missed it with them. Three ways of working gave the same score in every free trial. Six workflows on one model wrote the same architecture six times; they differed at the edges, in how small rules were kept and in their tests.
- **What two runs a side can test.** `withinTaskPermutationTest` deals arm labels again inside each task. Two arms on two tasks with two runs each have 36 arrangements, so p cannot go below 0.056. After Holm that is 0.33 for three arms with two runs each, and 0.11 in `spec-backed-3`, where two of the three run once and are not tested. The two spec workflows with and without the specs have four strata of 2 against 2, 1,296 arrangements, and can reach 0.0015.
- **The report reads one phase.** An arm cannot have both inputs in one phase, so the runs without the specs are a phase of their own, and nothing sets the two side by side today.
- **The base change stores, and counts nothing.** `add-answer-review` gives each problem a status with respect to the answer it was found in, and reviews only each arm's latest run. Its text is final; it is built first.
- **The catalog's kinds are closed in one place.** The tally and the report read whatever kinds a row holds; only the validator restricts them, and it allows 6 to 12 behaviours.
- **A trial was untracked.** Trees were built and graded by scripts in the ignored authoring area. The grading read a test file that did not load as "every behaviour met".
- **Neither spec workflow has ever run without the folder.** The control of the first comparison has no rows.
- **House rules.** Node standard library only, `.mjs` only, no target source tracked, no other repository of the owner's named, and no tracked file says what an implied or established behaviour is. Drafts, hidden tests, basis records, audits, checklists, grids and cards live under ignored paths or in the private targets repository.

## Goals / Non-Goals

**Goals:**

- One test, named before the first run, that can pass or fail with two runs per arm.
- Two tasks on which the living specs have work to do, chosen by how they are built and never by which input did better.
- A count of problems per answer that no model weighs, decided over a set of answers fixed in advance, with a measured statement of how far it can be trusted.
- Everything testable without a model call, and nothing paid for by building it.

**Non-Goals:**

- A new arm, a reviewer between spec and code, plan-mode with the specs, head-to-head pairs, a repair round for probes that do not load, search tools for the reviewer (D3, D36).
- Showing that one arm is better than another. At this size it cannot be shown, and the plan says so.
- Changing a recipe, a grader, the group judge, `judge.json`, a ledger row, or any phase or task that has rows.
- Running a paid command. The plan, the guide and the owner's one command are what this change leaves.

## Decisions

### 1. One test: the living specs kept against withheld (D4, D5, D6, D7, D51, D52)

The plan's one test compares the runs of `openspec` and `interlock` in `spec-backed-3`, where they keep the specs, with their runs in `spec-backed-3-control`, where they start without them: 8 runs against 8. The measure is the share of behaviours met, as before. Labels are dealt again inside each arm and task, so a difference between the two workflows, or between the two tasks, cannot produce a result. The test is two-sided: the first comparison gave no reason to assume the direction.

**The p-value is exact** (D51). The existing test samples 10,000 deals, and five seeds gave between 0.0009 and 0.0017 for a clean split whose true value is 0.0015: a report could print a p below the smallest one possible. With at most 100,000 arrangements every one is counted; above that the test samples, with its seed. A capped or stalled run enters with the result it left, as in a comparison of two arms under version 2 of the graders' rules; a run of another status enters nothing.

**What the test can show**, stated in the plan: both runs with the specs above both runs without, in all four strata, gives p = 0.0015; in three, 0.009; in two, 0.056, which is not shown. A difference has to repeat in at least three of the four strata, each an arm and a task.

Three measures stand beside it in one Holm family: the share of `established` behaviours met, planted faults noticed, and reviewed problems per answer when the review passed its check (§10). They answer what the first comparison left open: its two spec arms led on planted faults, and nothing said whether that was the workflow or the specs.

**What is said afterwards is fixed now** (D7). The section prints, for each side, how many runs met every behaviour and which behaviours runs left unmet, so the reading does not rest on a judgement. Only runs that entered the test are read. The rows are tried in this order, so one result has one reading:

| Outcome | Reading |
|---|---|
| p below 0.05, kept higher | On tasks built so that the specs could help, they helped these two workflows |
| p below 0.05, kept lower | The specs cost these workflows something here; the section names the behaviours |
| not shown, and on each side at most one of the runs that entered left a behaviour unmet, so seven of a full eight met every one | The tasks left no room. Nothing is learned about the specs, and the trial table says why the tasks were kept |
| not shown otherwise, and of the behaviours that at least two runs of a side left unmet there is at least one, and each was left unmet by the same share of the runs of its task that entered on both sides | The specs did not lead these workflows to the rules both sides missed |
| not shown otherwise | No difference shown; the observed difference is quoted. It is no proof of equality |

Example: two of four runs with the specs and all four without them leave `B9` unmet. Both sides missed it, but not equally often, so the last row is read and nothing is said against the specs.

**Single unmet behaviours are read late** (D52). The control runs first. If its unmet behaviours were read before the comparison, a hidden test could be repaired on what only runs without the specs showed. So the control is read at once only for whether its runs did their workflow and could be graded; single unmet behaviours are read when both phases are complete, for both alike.

The six-arm tables and the comparison of `interlock` with `vibe`, `plan-mode` and `openspec` stay in the report as description. Against `vibe` and `plan-mode`, which run once, the report gives the difference and tests nothing.

*Alternative.* The focus arm against three arms as the main test, as in both earlier plans. It cannot pass at this size, and paying for it again would repeat the first comparison.

### 2. The phases (D26, D27, D28, D33, D37, D46)

| Phase | Arms | Keep the specs | Tasks | Repetitions | Runs | Ceiling |
|---|---|---|---|---:|---:|---:|
| `spec-backed-control` (exists, `smoke`) | `openspec`, `interlock` | none | `griddle-7-2`, `griddle-8` | 1 | 4 | as shipped |
| `spec-backed-3-control` (`smoke`) | `openspec`, `interlock` | none | `griddle-10`, `griddle-11` | 2 | 8 | 200 |
| `spec-backed-3` | `vibe`, `plan-mode`, `openspec`, `interlock`, `spec-kit`, `superpowers` | `openspec`, `interlock` | the same | 2; 1 for the four other arms | 16 | 400 |

**The control of the first comparison runs first** (D46). It is the cheapest thing that can end the plan: if one of the two workflows cannot do its work without the folder, the test loses half its strata and cannot go below 0.056. Four runs on the old tasks, about $40, show it before anything else is paid for. Its rows count in nothing here. The phase file is not changed.

Model, effort, CLI, permission mode, conditions, graders' rules, step caps and the focus keys of the two new phases are those of `spec-backed`. The owner's limits hold: at most two runs per arm and task, and `spec-kit` and `superpowers` stay. The owner's brief had the six arms once each and the control once; the owner then approved a second run of the two spec workflows, with and without the specs, which the test needs in each stratum (D28). The four arms outside the test run once: their second runs would cost about $72 and buy description only.

Four keys are new, and all four are checked in `lib/phase.mjs`:

- `onceFor`: the arms that run each task once, whatever `repetitions` says (D55). `interleave` leaves them out of every round after the first, and the order of the other arms does not change. The driver's count of planned runs and the report's both come from `interleave`; today the report multiplies tasks, arms and repetitions (`bin/report.mjs:1547`). No arm of the control may be in it, since both sides of the test need the same number of runs. The pass^k column says of such an arm that no task has two scored runs, which is what it says today.
- `control`: the id of the phase that holds the same arms without the specs. `controlProblems(phase, controlPhase)` checks what `eval-report` "A phase names its control" lists, the checklist pins among them. The driver calls it in its first precondition and the report calls it before it reads the control's rows.
- `reviewedProblems`: `measure` or `leads`. It ships as `leads`. The owner sets `measure` after the check, before the first row, only when the five thresholds are met (D37). The phase test accepts either value.
- `reviewChecklists`: task to SHA-256, the same in both phases. Written by the owner's command at adoption (D26).

`phaseObjectOf` in `bin/report.mjs` carries `control` and `reviewedProblems` to the report; the review reads `reviewChecklists`, and the driver reads `onceFor`.

`phases/spec-backed-2.json` and `phases/spec-backed-2-control.json` are removed: they have no rows, and no code names their id. `docs/spec-backed-2-plan.md` stays, with a line at its top that says it was superseded before any run and by what, because it holds the trial record and the ruling on `griddle-7-2`, and `add-answer-review` cites it. `griddle-7-3` stays in the catalog; the `fair-tasks` phases run it (D27). The group judge is not run for this comparison: its scores are not used, and the review takes its place (D33).

### 3. The tasks (D2, D8, D9, D14, D34, D44)

Two new griddle tasks, `griddle-10` and `griddle-11`. `griddle-9` is the id of a draft that the second plan tried and left out, so it is not used again (D14).

**How a task is built** is what gives the specs work to do, and it is fixed before any candidate is written (D9):

- 14 to 20 behaviours. Twelve behaviours on which four arms met 11 or 12 gave one behaviour of resolution.
- At least four `implied`: the one behaviour that separated arms so far was implied.
- At least six `established`: they rest on what the code already does, not on the brief.
- At least four of those marked `own` (§5): the rule lives in a file the answer does not change, a living spec states it, and only code the answer itself writes keeps it.
- The request touches at least four living-spec capabilities, the living specs of the start do not describe the feature, and the start passes on any date (D34).

No behaviour rests on the specs alone (D2). Example: a living spec says who may do a thing, and no file outside the specs and no sentence of the brief says so. No hidden test and no checklist item checks it. An arm with the specs can only find sooner a rule that the code also keeps.

**Candidates, in the order they are tried** (D8). A reader who saw no result ranked five ideas by how many rules of the application a right answer must keep that are far from the feature's own files and are not kept for free by calling what exists:

1. An officer records a payment that a member made in person.
2. An officer corrects a member's contact details.
3. Reserve: several awaiting payments are confirmed or flagged at once, with a download. A loop over the existing call keeps every payment rule without the answer knowing it, so only the download carries rules of its own.

The reserve is written only when one of the first two is left out (D44). Merging two records is out: the application links duplicates and never merges them. The table of rules behind this order names behaviours, so it stays in the explore brief, which is ignored.

### 4. A third kind, and up to twenty behaviours (D10)

`lib/catalog.mjs`: a spec-backed task may hold 6 to 20 behaviours and may give the kind `established` beside `stated` and `implied`. Both kinds of the pair are still required. Every other task is validated as today.

The kind set is read in more places than it is checked, so each reader is covered by a test (the invariant sweep): `tallyBehaviours` (`lib/behaviours.mjs`), the hidden grader that passes the declared kinds on, the ledger row the driver writes, `behavioursOf` and `behaviourStats` in `bin/report.mjs`, `behavioursLine` in `bin/grade.mjs`, the precheck in `bin/tasks.mjs`, `lib/grade-run.mjs`, and `isBugHunt` in `graders/conventions.mjs`, which is keyed on the other pair. All of them already handle any kind; the tests pin that with a third one. No reader is keyed on `stated` or `implied` outside the validator.

### 5. Where a rule lives: the basis record, the audit, the answer with lines taken out (D11, D12)

The basis record of a task is a private file beside its draft. For each `established` behaviour it gains the file the rule rests on, whether that file is among the answer's files, and the audit's mark.

**`own`** needs a proof that the answer must keep the rule by itself: the reference answer with the lines that keep the rule taken out, and nothing added, leaves that behaviour unmet (D11). The two-way proof already asks for one planted wrong answer per behaviour; for an `own` behaviour that answer is this one. A rule that a call to an existing function keeps cannot have such a variant, which is exactly what excludes it.

**The audit** (D12): a checker who knows no result reads each behaviour and each checklist item against the living specs of the start and marks it `agrees`, `silent` or `contradicts`. One that the specs speak against is repaired or removed. This protects the arms that keep the specs, as the fairness rule protects those that do not. The plan gives the counts.

These lines-out answers are also the planted answers of §10.

### 6. Trials (D13, D15, D41, D43, D47, D48)

`node bin/trial.mjs`:

- `build --target <t> --start <dir> --brief <file> --contract <file> --out <dir> [--with-specs]` makes a trial tree: the start, less the target's living-spec directories unless `--with-specs`, less `.claude/`, with `REQUEST.md` and the target's dependency copy.
- `grade --target <t> --tree <dir> --hidden <dir> --behaviours <file>` copies the tree under `chronometer-trial/` in the system temporary directory, lays the hidden tests over the copy, runs them through the target's runner under `gradingEnv` with `TMPDIR` passed on, and tallies with `tallyBehaviours`. A behaviour no test of which ran is unmet, and a file that did not load is named (D15). The tree itself is left as it was, and the result is written beside it. An interrupt ends the test run and removes the copy. It runs only where the run-code gate allows (D43).
- `pack --task <id> --tree <dir> --out <dir>` and `pack --task <id> --reference --out <dir>` turn a tree, or the task's reference answer, into a run directory in the stored shape: the snapshot as the baseline, one commit, `meta.json`, `run.bundle` and `diff.patch`. It leaves out `REQUEST.md` and every hidden test path of the task. Its commit is built under `chronometer-trial/` in the system temporary directory.

`build` and `grade` work on a draft, before the task is adopted; `pack` needs the adopted task's snapshot.

**A packed answer is never an oracle run** (D48). `buildOracleRun` is the model for the shape, but it marks its record so that the run-code gate lets it through, because an oracle run holds only hash-verified files of the target. A packed answer is code a model wrote, the reference answer included once it is copied out of the bundle, so `pack` writes no such mark, and the grid takes no exemption from any record.

**The rule** (D13). Six trial answers per candidate: three ways of working, with and without the specs. A candidate leaves only when all six are complete. It is never chosen, dropped or changed because one input did better: that would fit the tasks to the hypothesis. A trial also under-predicts the arms: in the last round three trial answers missed a behaviour that three arm runs met, so a trial cannot show that a task separates, only that it does not. One revision per candidate, by a reviser who sees the answers under letters. Three candidates. With fewer than two adopted, `tasks/griddle-11/` does not exist, the driver refuses both phases, and the plan reports the trials: with one task the test cannot go below 0.056.

The agents of a trial are started by the session that works on this change, one fresh agent per answer on the arms' model; the harness starts none and bills nothing (D41). Their answers are graded in that session, on the owner's machine and inside its sandbox, with `CHRONOMETER_DISPOSABLE_RUNNER=1` set for the grading commands only. The last round's grading script ran its hidden tests in that session's temporary folder, and the owner committed the plan with those scores (D47). The check and the grid run on the runner.

### 7. The review, widened (D16, D17, D30, D54)

Three changes to `bin/review.mjs`, which `add-answer-review` adds. That change's text is final, so the selection is widened in its own two requirements:

- `--every-run` reviews every scored run of an arm and task. Without it the selection is the judge's, as before. Its design keeps the selection in one function, `answersOf`.
- `--answers <file>` names answers that are no ledger runs. `lib/answers-list.mjs` reads the list:

  ```json
  { "schema": "chronometer.answers/1",
    "answers": [
      { "id": "g10-ref", "task": "griddle-10", "dir": "g10-ref", "role": "reference" },
      { "id": "g10-out-B7", "task": "griddle-10", "dir": "g10-out-B7", "role": "planted", "parent": "g10-ref", "models": ["claude-opus-5-6"] } ] }
  ```

  A directory is in the stored shape, so the blind tree, the probe run and `review.json` need no second path. Id, role and parent reach no prompt. A listed answer has no ledger row, so it names the models that wrote it, and the rule that sets aside a run written on the review model holds for it too: the good and planted answers of the check are therefore written on the arms' model (D17). The reference answer is never reviewed, because it decides nothing: a probe from its review could count for nobody. With a list, a phase without rows still has answers left to review. An answer whose models are not given is never reviewed either.
- A phase's `reviewChecklists` is enforced before any call.

**What is reviewed** (D16). Under this plan the review covers the sixteen runs of the test: every run of the control, and every run of `openspec` and `interlock` in the comparison. The runs of the other four arms are not reviewed. If the owner reviews one later, it is marked against the probes of the sixteen and changes nothing for them (§9).

**One review model** (D54): the plan names it, and every review command of the guide passes it with `--review-model`, so the two phases are not reviewed by different models. The grid takes the model from the stored reviews and refuses a pass whose deciding answers name two. A run of another arm that was reviewed by another model is left out and named, so it still changes nothing for the sixteen.

The base change already requires a probe's path to match the target's test file patterns, so nothing is added here for it (D30).

### 8. The grid (D18, D39, D45)

`node bin/grid.mjs <phase> [--tasks a,b] [--answers file] [--listed-only] [--probe-timeout-minutes n] [--dry-run] [--rerun]`. `--help` prints these and reads nothing.

For each task it collects the answers (the phase's runs with a finished review, those of its `control`, and the listed answers) and every accepted probe of their reviews. It then runs the probes of the task on each answer through `runProbes` of `lib/probe.mjs`, which takes one stored answer and a list of probes. `runProbes` does not apply the probe policy, so the grid calls `probeProblem` for each probe and answer first; a probe the policy refuses for an answer is `undecided` there. The gate, the environment, the time limit and how copies are made and removed are the base's. The result of a probe on its own answer is taken from `review.json` where the review ran it. It calls no model.

**A finished review** (D56) has both its calls. `review.json` is written after each call, and `bin/review.mjs` stops before a call that would pass the ceiling, so a record can hold an `ok` review call, its problems and no second-reader call. Such a run has no probe yet and looks like one without a problem. It is no column until its review is finished; the same review command makes only the missing call. An answer whose problems were all dropped, or that has none, needs no second call.

There are two kinds of grid, and they never mix:

- **A grid of runs**, `results/<phase>/grid/<task>.json`: the runs, and from a list only reference answers.
- **A grid of listed answers**, `<task>.listed.json`, with `--listed-only`: the answers of the check. A planted or trial answer beside the runs is refused, so a probe written for a planted answer can never count against an arm.

The control's answers stand in the comparison's grid because the count is compared across the two phases: a probe from either side must have been run on both (D39).

`lib/grid-file.mjs` is the one place that names `chronometer.grid/1`, in the shape of `lib/judge-file.mjs`. `results/` is ignored, and a grid belongs to no single run (D18). The file holds, per pass, each probe by where it came from and the hash of its text, each cell with state, reason and milliseconds, the marks, the counts and the tallies; the probe's text stays in `review.json`. A cell that has not been run is stored as `unobserved`. When its probe comes from a deciding answer's review and it belongs to a deciding answer or to the reference answer, its pass is incomplete. A run that does not decide blocks nothing, neither by its cells nor by the probes of its review. Before a cell, on the runner, the grid checks that the probe can be placed: `resolveInTree` accepts the probe's folder and the target's frozen files, the folder is a directory or absent, and no frozen path is a directory. `runProbes` would report such an answer as never started on every rerun, so the grid stores that cell as `undecided` and done.

**Interrupt.** On a signal the command ends the cell under way with every process it started, removes the copies and keeps the cells that were done, as the base change does for the review.

**Cleanup** (D45). `bin/clean.mjs` refuses to delete while `bin/grid.mjs`, `bin/trial.mjs` or `bin/cards.mjs` is running, as the base change makes it refuse for `bin/review.mjs`: a cleanup with `--state` would otherwise remove the runs a grid reads and the grid it writes. The cells' copies are the review's scratch, which the cleanup already lists; `chronometer-trial` is added to the list.

**Time.** A cell is one start of the target's runner on a fresh copy. Eight runs and one reference answer per task, with up to twenty probes each, are up to about 1,500 cells per task. The dry run prints the number and what the grid still waits for, the stored milliseconds of the check give the time per cell, and a stopped grid goes on where it stopped.

*Alternative.* Cells inside each `review.json`. A cell belongs to two answers, and a rerun of one review would have to rewrite the files of the others.

### 9. Admission and the count (D19, D20, D21, D49, D50)

`lib/review-grid.mjs` is pure: cells in, marks and counts out.

**The answers that decide are fixed** (D49). An answer's count depends on which other answers a probe is tried on, so that set may not move with the budget. In the comparison it is the eight runs of the test on that task, sixteen over both tasks; in another grid of runs, every run; in a grid of listed answers, every one but the reference answer. Only a probe written in the review of a deciding answer can be admitted. The reference answer decides nothing by itself: it can only dispute a probe. Example: a probe fails on all eight runs and is `no-pass`. A run of `vibe`, reviewed later, passes it. Nothing changes: that run does not decide. In the comparison the grid of runs of a task is incomplete, and admits nothing, until all eight runs have a ledger row and each that the review would not set aside with `--every-run` has a finished review; every probe is marked `incomplete` until then. Example: the ceiling stops the review after twelve of sixteen answers. Counting then would give twelve runs a count that changes when the other four are reviewed. A call that can never be sent, because a name of an arm would show in it, leaves that task's count `unobserved` for good: the plan's one test does not need the count. A grid of listed answers waits for no run, so the check can be read before either phase has a row.

**An incomplete pass gives no figure** (D57). It admits nothing, too little, or a probe that the reference answer would still dispute. Every answer would then show too few or too many problems, and two runs of one arm could differ by 0. Every figure that rests on an admitted probe is therefore `unobserved`, never 0: reviewed problems, counts, floors, what both found, planted and good answers. Each pass is judged by itself, and the report reads pass 1.

**Admission** (D19). A probe counts only when it tells answers apart: one deciding answer `fails`, another `passes`, the reference answer does not fail. "Fails everywhere" is more often a probe that asserts something nobody was asked for than a defect every answer shares; such probes are listed under `no-pass` and count for nobody. The marks are tried in a fixed order: `outside`, `incomplete`, `disputed`, `no-fail`, `no-pass`. For `measure`, each task's grid must hold a reference answer.

**The unit is a broken rule, not a probe** (D20). Several reviews write several probes for one defect, and a count by probe would weigh a defect by how often it was found. A problem's key is its checklist item, or its own basis: the quote, and the path where it has one. Example: two probes under `C4`, from the reviews of two answers, both fail on a third answer; that answer breaks one key.

**A reviewed problem is what the hidden tests did not already count** (D50). A broken key whose item names a behaviour the answer left unmet is that behaviour, found by both. The other keys an answer breaks are its reviewed problems. Its count is its reviewed problems plus its unmet behaviours. Example: an answer leaves `B12` unmet and breaks only `C9`, which names `B12`: no reviewed problem, count 1. The floors, the gaps between arms, the thresholds and the third secondary measure all use reviewed problems in this one sense.

**Classes** (D21): `stated`, `implied`, `established` for unmet behaviours, from the manifest; `request`, `code` for reviewed problems, from the basis. No weight, no severity.

A coarse key can hide a second defect in the same file. That errs toward a lower count, which is the side this instrument should err on.

### 10. Floors, and the check before any paid run (D22, D23, D24, D42, D53)

**Two floors** (D22), both over reviewed problems per answer: the same answer in two passes, and two deciding runs of one arm in one phase. A run with the specs and a run without are never a pair: their difference is the effect, not noise. The report marks every gap between two arms that is not above the larger floor.

**The check** (D23) runs before the control and costs model calls, so the owner runs it:

| Set | Answers | Grid | Gives |
|---|---|---|---|
| The stored runs of `griddle-7-2` in `spec-backed`, with `--every-run` and without the arm whose graded misses the second plan ruled a fault of the test; the packed reference answer of `griddle-7-2` stands beside them as the guard | 6 | of runs | whether the review finds again the unmet behaviours the ledger holds; the cards; the second floor |
| Listed answers of `griddle-10`, under `spec-backed-3`, which holds the task and pins its checklist: two good answers and five answers with lines taken out; the reference answer stands beside them as the parent and the guard | 7 | of listed answers | how many planted answers are found; how many reviewed problems good answers get |

One pass. A second pass gives the first floor and is not needed by any threshold; it is an option.

Five thresholds, fixed in the plan. They are defaults: no stored figure sets them. A threshold is read only when every review of its set is finished and its grid is complete; one that cannot be read is not met.

1. At least 6 of every 10 accepted probes reach a pass or an assertion failure on the answer they were written for, in each of the two grids by itself.
2. At least half of the planted answers are found (listed answers).
3. At least half of the unmet behaviours the ledger holds for the six stored runs are found by the review too (runs of `griddle-7-2`). Planted answers take out rules the checklist was written from, so this is the harder test: real misses, and a checklist written without them in view.
4. The two good answers hold at most two reviewed problems together (listed answers).
5. Of the counted cards the owner decides at least six, and marks at least three quarters of those `real` (runs of `griddle-7-2`). With fewer than six counted problems to draw from, this threshold is not met, and the plan says that the reason is the number of counted problems and not the owner's marks.

If one fails, `reviewedProblems` stays `leads`: the count is printed as information and is in no test. The comparison runs all the same.

**Cards** (D24). `node bin/cards.mjs draw` writes `cards.md`, `key.json` and an empty `marks.json` under `results/<phase>/cards/`; `score` reads the marks. A card is a problem of pass 1 with a probe, together with the answer whose review wrote it; it is counted when that answer fails the problem's admitted probe. Problems without a probe are not drawn, since a card without a probe would show that it was not counted. The two halves are scored apart: the counted half says how often a counted problem is real, and the threshold rests on it alone; the other half is reported and mixes two things, problems that are not real and real ones the grid could not admit. The text of a card comes from the blind copy, so it holds no arm's name. About half an hour for 16.

**Checklists** (D42) are written by an agent that knows no arm's result: for the new tasks from the basis record, for `griddle-7-2` from its brief, its start and its behaviours, in the form the review's validator accepts (a `code` basis carries a quote of its file). The new tasks' hashes are pinned; `spec-backed` has rows and its phase file is not touched.

**How the private inputs reach the runner** (D53). The owner's command publishes the checklists, the packed answers and their lists in the private targets repository, under `review/`, beside the bundle. The guide copies that folder into `.cache/review/`. The stored runs of `spec-backed` must lie under `runs/`, with their rows in `results/runs.jsonl`, on the machine where the check runs, and the setup of `spec-backed-control` builds the snapshots of the old tasks there.

### 11. The report (D25, D40)

Two sections, each omitted when it has no input, so every earlier report stays byte for byte:

- **`## Living specs: kept against withheld`**, after the comparison of the phase's `focusArm`, which a living requirement puts before any other comparison. `lib/report-specs.mjs` builds it from the phase's rows and the control's. `lib/stats.mjs` gains an exact permutation test over strata the caller names; `withinTaskPermutationTest` and its callers are unchanged. The section names the unmet behaviours of both sides.
- **`## Reviewed problems`**, after the behaviours. `lib/report-review.mjs` builds it from the grids of runs. It holds the phase's own deciding runs; the control's runs appear only in the section above. A reviewed run that does not decide stands in a table of its own. It reads pass 1. An incomplete grid is shown as incomplete, gives no reviewed problem and no count, and enters no test. It prints ids and numbers and no claim, so a report can be shown without a line of a target's source (D40).

Both use `table()` with the caption label. The report loads the control's rows with their mutation results, and the grids, beside what it loads today.

### 12. The plan and the guide (D29, D31, D35, D38)

`docs/spec-backed-3-plan.md` is fixed before the first run and pinned by `test/spec-backed-3.test.mjs`. Its sections: what the first comparison could not answer and what this one does about each; the one question, its test and what the test can show; the tasks, with every candidate tried and both groups' scores, the sizes and the audit's counts; what runs, the control of the first comparison first; what is measured; what counts as a result (§1); the check, its sets and its thresholds; the review model; who knew what; the limits.

**Who knew what** (D31):

| Who | Knew | Did not know |
|---|---|---|
| Whoever ranked the candidates | the application's code and living specs | any result, any hidden test |
| Authors and checkers of tasks, checklists and planted answers | the request, the start, the rules of this change | how any arm did on any task |
| Whoever wrote the plan, the phases and the harness | every result of `spec-backed` | nothing |

**Estimates** (D29), scaled from the 13 rows of `spec-backed` and its four judge calls: the control of the first comparison about $40, the check about $70, the control about $80, the comparison about $150, the review of the sixteen answers of the test about $90. About $430 in all, of which the test itself needs about $250. The price of a review is inferred at about $5.50 an answer; a judge call cost $6.58, so a review may cost twice that. The dry run and the first calls of the check give the price, and every paid command has a ceiling.

**Limits the plan names:**

- The control runs before the comparison, so the two sides differ in time as well as in input.
- What is withheld is the target's whole `openspec/` folder, its archived changes included, not only the living specs.
- The tasks were built so that the specs could help.
- The audit takes out every check on which the specs and the code disagree, so a wrong spec can hardly cost a run anything here. A lower score with the specs would have to come from distraction.
- Comments and `CLAUDE.md` carry many rules to a run without the specs.
- Reviewer, second reader, trial agents and arms are models of one family.
- A hidden test that refuses a sensible answer is found only when both phases are complete, and then costs both phases again, about $230. The stored runs are not graded again with a corrected test: the ledger's rows are the record the report reads, and they are never rewritten.

A hidden test that is repaired after the control has rows ends both phases under their ids, because the control's runs are part of the test (D38).

`docs/operator-guide.md` is rewritten around the two phases (D35), with the control of the first comparison and the check before them, and without the group judge.

### 13. Authoring, and the owner's one command (D32)

Under `.cache/authoring/spec-backed-3/`, nothing tracked: the briefs for the author, the checker and auditor, the checklist writer, the trial agents and the reviser; the drafts, basis records, proofs and trial answers; `pack-check.mjs`; `adopt.mjs` and `finish.sh`, copied from the last round and rehearsed in a scratch world.

`finish.sh` is the owner's one command. It adopts the tasks (signed commits and tags in the target's repository) and writes `tasks/griddle-10/` and `tasks/griddle-11/`. It runs `pack-check.mjs`, which packs the reference answer of each new task and of `griddle-7-2` and the good and planted answers of `griddle-10`, and writes three lists: the listed answers of the check, the reference answer of `griddle-7-2` for the check's grid of runs, and the two reference answers that the comparison's grid takes. It pins the checklists' hashes in both phase files, commits on a branch, publishes the bundle and the `review/` folder, and opens a pull request. It merges nothing and spends nothing. Until it has run, the tests that need the two task folders skip, as they did for `griddle-8`.

### 14. Files

| New | Holds |
|---|---|
| `bin/grid.mjs` | arguments, the refusal pass, the loop over tasks and answers, the interrupt, the summary |
| `lib/review-grid.mjs` | keys, deciding answers, marks, counts, classes, floors, planted and good answers |
| `lib/grid-file.mjs` | the schema, read and write |
| `lib/answers-list.mjs` | reading and checking a list of answers |
| `bin/trial.mjs`, `lib/trial.mjs` | build, grade, pack |
| `bin/cards.mjs`, `lib/cards.mjs` | draw, score |
| `lib/report-specs.mjs`, `lib/report-review.mjs` | the two report sections |
| `phases/spec-backed-3.json`, `phases/spec-backed-3-control.json` | §2 |
| `docs/spec-backed-3-plan.md`, `test/spec-backed-3.test.mjs` | §12 |

Changed: `bin/review.mjs`, `lib/catalog.mjs`, `lib/phase.mjs`, `lib/stats.mjs`, `bin/run.mjs`, `bin/report.mjs`, `bin/clean.mjs`, `docs/operator-guide.md`, `README.md`, `docs/code-quality.md`, `CHANGELOG.md`, `docs/spec-backed-2-plan.md`, `docs/spec-backed-plan.md`, and the tests that name the next run. Removed: the two phase files of `spec-backed-2`.

## Risks / Trade-offs

- [A tie is still the likely result] → The plan says so, says which kind of tie it is from numbers the report prints, and what each kind means. A tie on tasks built to favour the specs is worth reporting, which a tie on a saturated task was not.
- [A workflow cannot work without the folder] → Four runs of the first comparison's control show it for about $40, before anything else.
- [The control runs first, so kept and withheld differ in time] → Same pins; the guide runs the two back to back; the section prints both spans of dates.
- [The tasks favour the specs by construction] → That is the claim being tested, and the plan says that it speaks for these two tasks only. The audit keeps the specs from being punished; the fairness rule keeps their absence from being punished.
- [No candidate passes its trial] → Then nothing is paid for, and the trial table is the result.
- [The review fails its check] → The count is printed as leads; the one test does not need it.
- [A probe encodes one design choice] → It must pass on another deciding answer and on the reference answer, and the owner's cards sample what was counted.
- [A hidden test turns out to refuse a sensible answer] → The two-way proof, the audit and six trial answers come before any paid run. If it still happens, both phases run again under new ids, about $230.
- [A review costs twice its estimate] → Ceilings on every review command; the check, with 13 answers, gives the price before the sixteen are reviewed.
- [The grid is long] → It is resumable, its dry run gives the number of cells, and it costs no model call.
- [The change is wide: seven capabilities] → The owner asked for one change. The tasks are in sections that build on each other, and the harness part can ship before the authoring part.
- [Authoring cannot be done by a ship run, whose lanes start no agents of their own] → Section 6 of the tasks is one box of five steps, after the whole-change check. A ship run leaves that box open and commits the rest. Five open boxes would have stopped it before its commit, because it halts above two failed tasks.

## Migration Plan

`add-answer-review` is built first; this change edits its `bin/review.mjs` and calls its `lib/probe.mjs` and `lib/review-file.mjs`. New files and four optional phase keys; a phase without them validates and reports as before. Removing the two `spec-backed-2` phase files loses no row. Undoing the change is removing its files and restoring those two; no stored file of an earlier phase is touched.

## Open Questions

- Whether a second pass over the stored runs is worth its price, once the check has shown how the first pass did. It changes nothing that is built: `--pass 2` exists.
