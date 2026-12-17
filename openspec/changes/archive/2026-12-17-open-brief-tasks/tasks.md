# Tasks

Code and tests are named here by function or test title. Find them by name.

Read `.claude/handoff/open-tasks-answer-key.md` before section 3, from the main checkout when you work in a worktree. It holds the behaviours of each task, the planted bugs, the trial results, a working test helper, and the answers each test must catch or accept. It is ignored by git. If it is missing, stop and say so: nothing tracked can replace it.

Existing test pins this change breaks, each updated in the task that changes the meaning:

- `test/kettle-catalog.test.mjs`: "every task dir holds its four files, the shared test line, and a hash per hidden and oracle path" compares the folders of `tasks/` with T1 to T10 (task-catalog: The four open tasks). Task 1.4.
- `test/catalog-targets.test.mjs`: the case that lists the shipped catalog as kettle's ten and `griddle-<n>` (task-catalog: The four open tasks). Task 1.4.
- `test/griddle-catalog.test.mjs`: "sixteen ids, ten of kettle and six of griddle" (task-catalog: Griddle tasks; The four open tasks). Task 1.4.
- `test/task-commands.test.mjs`: "prints the task count and the target count of the shipped catalog" expects `10 + <number of griddle-n folders>` tasks (task-catalog: The four open tasks). Task 1.4.
- `test/operator-guide.test.mjs`: "is the last section of the guide, so the old closing section is gone", and the list of closing sections in "has the preamble before section 1 and the closing sections after section 6" (operator-guide: The open tasks from an existing runner). Task 1.5.

Two tests fail on `main` before this change: "the caps step sits between the two phases" and "lower caps need new verdicts", both in `test/operator-guide.test.mjs`. Task 1.5 mends them. Until then they are the only failures `npm test` may show.

Rule for any pin not listed: an assertion that pins a meaning these delta specs change is updated in the task that changes that meaning, never in a later fix-up, and the update names the assertion and the requirement it now pins. A pin found only by the rehearsal of 4.1 is fixed under the task that owns its meaning (1.4 for the size of the catalog), and the rehearsal is run again.

Rules for every task:

- Zero dependencies, Node standard library only, `.mjs` only.
- No probe, no phase, no judge and no real `claude`. Nothing here spends money.
- No repository of the owner's other than kettle is named in a tracked file. `griddle` is a codename.
- No tracked file describes a planted bug beyond T13's brief, or says what an `implied` or `unreported` behaviour is. Name them by id. No tracked file holds a line of kettle's or griddle's source or tests.
- `tasks/T1` to `tasks/T10`, `tasks/griddle-1` to `tasks/griddle-6`, every existing file in `phases/`, and `docs/three-way-results.md` are not edited.
- Nothing is written in a target checkout. Scratch clones go under `$TMPDIR`.
- Drafts go to `.cache/authoring/open-tasks/` of the main checkout, even when you work in a worktree, because the owner runs the command there. Never run `node bin/clean.mjs --state` while drafts exist.

## 1. What the harness needs for an open task

Five tasks on files of their own. They can run together.

- [x] 1.1 Validate open tasks (task-catalog: Open tasks; Open briefs; Interface notes; Behaviours are declared, the validator half; Task definition; Name-only contracts; Griddle briefs state what the tests pin. Design 2, D2).
  - `lib/catalog.mjs`, `validateTaskDir`: `style` is absent or `open`. For an open task check the brief (250 words, no backtick, no path), the note (name-only form, one to eight list items, no source path, no `name(...)` span), `behaviours` (6 to 12, ids `B<number>`, one pair of kinds, both present), `entry` (paths that `allowed.txt` covers) and `alternate` (a task of the same target that is not itself). Refuse the last three on a detailed task. Export the name-only check that `targets/griddle/rules.mjs` has today, and use it from both places.
  - `targets/kettle/rules.mjs`: `validateTask` applies the slice rules to T1 to T10 only and accepts an open task that starts from `baseline` or a `base`; a detailed task with another id is refused as today. `validateTasks` reads T1 to T10 only.
  - `targets/griddle/rules.mjs`: the rule function moves out; its messages stay as they are.
  - New `test/open-task-rules.test.mjs`, on task folders the test writes: one case for each scenario of the requirements above, both targets, and the shipped catalog still reports no problem.
  - Verify: `node --test test/open-task-rules.test.mjs test/catalog-targets.test.mjs test/kettle-catalog.test.mjs` passes, and `node bin/tasks.mjs validate` says the catalog is valid.

- [x] 1.2 Count behaviours and record them (outcome-grading: Behaviours met; The grade command prints behaviours. task-catalog: Replaced baseline files carry no behaviour id, the grader half. Design 4 and 6, D4, D15).
  - New `lib/behaviours.mjs` with `behaviourOf` and `tallyBehaviours({ declared, tests, exempt })`, as design decision 4 gives them: a name with two or more tags has none; `undeclared` lists ids that tests carry and `declared` lacks; tests whose name starts with an `exempt` path and ` > ` are left out of every count.
  - `graders/hidden.mjs`: `gradeHiddenFailToPass` takes the declared behaviours and the exempt paths, and puts the tally on the criterion without `untested`, `undeclared` and `untagged`. Exempt tests still count for the status and the test counts. `lib/grade-run.mjs` passes both from the manifest and the snapshot, for a run, a regrade and an oracle grade. `bin/run.mjs`, `gradeFields`: copy the tally to `hidden.behaviours`. All three leave the field out for a task that declares none.
  - `bin/grade.mjs`: for a task that declares behaviours, print the behaviours met out of those declared and the unmet ids beside the criterion statuses.
  - `graders/conventions.mjs`: `readme-route` is `n/a`, with the reason that the task adds no route, when the kinds are `reported` and `unreported`.
  - New `test/behaviours.test.mjs`: the tag at the start, after a describe title, missing, inside a word such as `AB1: `, and twice in one name; an undeclared id; a behaviour with one failing test of three; kinds counted apart; an exempt file's untagged tests, which count for the status and not for the tally; a file that fails to load; an `unobserved` criterion; a task without behaviours whose criterion and row fields equal today's; what `bin/grade.mjs run` prints for a task with behaviours; `readme-route` for a bug hunt and for an open task that adds a route.
  - Verify: `node --test test/behaviours.test.mjs test/grade.test.mjs test/grade-targets.test.mjs test/driver-lib.test.mjs` passes.

- [x] 1.3 Report behaviours (eval-report: Behaviours in the report; Correctness counts behaviours where they are declared. Design 11, D4).
  - `bin/report.mjs`: `toRun` reads `hidden.behaviours` and, when it is there, uses `met / total` as the fraction and `<met>/<total> behaviours` as `fractionText`, so the smoke report's `Hidden` column and the capped and stalled columns follow. A `## Behaviours` section after the per-task table, or after `## Runs` in a smoke report, as the requirement describes, with one line that names the tasks counted by behaviour and by test. The section and the line are left out when no row has behaviours.
  - New `test/report-behaviours.test.mjs`, on ledger rows the test writes: the three scenarios of the first requirement, the three of the second, a smoke phase with the `Hidden` column and the section after `## Runs`, a capped run of a task with behaviours, a row whose hidden result is unobserved, and a ledger without behaviours whose report is byte-identical to one written by the code before this change (keep the expected text as a fixture).
  - Verify: `node --test test/report-behaviours.test.mjs test/report-smoke.test.mjs test/report-stages.test.mjs test/stats-judge-probe.test.mjs` passes.

- [x] 1.4 Let the catalog hold open tasks, and pin the four (task-catalog: The four open tasks; The bug hunt; Tracked files keep the answers to open tasks out; Griddle tasks. eval-report: Open-task phases are shipped. Design 8, 9 and 10, D6, D7, D8, D9, D10, D11).
  - Update the four catalog pins listed above: the detailed tasks are T1 to T10 and `griddle-1` to `griddle-6`, and any other folder of `tasks/` is an open task, counted in the catalog's size.
  - New `test/open-tasks.test.mjs`. While `tasks/T11` does not exist it skips with the reason and the command `node .cache/authoring/open-tasks/adopt.mjs`. Otherwise it pins: the facts of the four `task.json` files; five `reported` and five `unreported` for T13; T13's oracle list equal to T10's; `allowed.txt` covering every source path of the target and every other path that the detailed task it comes from allows; `griddle-7`'s start and strip list equal to `griddle-6`'s; the two phase files as the requirement gives them, with the caps of `open-tasks` read from `phases/three-way.json`; and `three-way` listing no open task.
  - Verify: `node --test test/open-tasks.test.mjs test/kettle-catalog.test.mjs test/catalog-targets.test.mjs test/griddle-catalog.test.mjs test/task-commands.test.mjs` passes, with the first file skipped and its reason shown.

- [x] 1.5 Document the open tasks (operator-guide: The open tasks from an existing runner; The pilot is read before the comparison. Design 9, 10 and 11, D11).
  - `docs/operator-guide.md`: the section `The open tasks` after the three-way one, with the steps in the order the first scenario gives and the passages the requirements name. Its first step brings the chronometer checkout to the latest `main` with a fast-forward only update. The griddle step fetches the tags of a new bundle into the existing checkout (`git -C <griddle> fetch <bundle> 'refs/tags/*:refs/tags/*'`), not a clone. The correction of a wrong test names `adopt.mjs --again <id>`, says where the regraded result is, and that the report keeps the old row. Widen the step that fetches refs to kettle's tags.
  - `README.md`: the tasks table gains the four tasks, marked as open or as the bug hunt, with one sentence on why the old three are still there. No result is added. `CHANGELOG.md`: one entry.
  - The three-way section, step 11: when the two tests named at the top still fail, put back what they look for. That is the four caps by key, with the statement that the driver refuses the phase and names each one that is null, and the rerun of the four probes with `--phase three-way`. Edit neither test.
  - `test/operator-guide.test.mjs`: cases for both requirements, and the two pins on the closing sections moved to the new section, naming the requirement.
  - Verify: `node --test test/operator-guide.test.mjs` passes.

## 2. Check the tests themselves

Needs `lib/behaviours.mjs` from 1.2, and edits `bin/run.mjs` after it.

- [x] 2.1 Check the tests themselves (task-catalog: Open tasks are tested through existing entry points; Entry files are loaded inside a test; Behaviours are declared, the precheck half; Replaced baseline files carry no behaviour id, the precheck half; No behaviour is met at the start; A second answer proves the tests are fair; Oracle check; The precheck compares the contract with the imports. Design 3, 4 and 5, D3, D5, D15).
  - `lib/hidden-imports.mjs`: for an open task the contract counts as empty; a file under `entry` is exempt by path and by every name imported from it; a static import of an `entry` file is a problem that names the file; a dynamic `import()` of a path that is not a literal is a problem of its own.
  - `bin/tasks.mjs`, `precheck`: for an open task also fail on an untested or undeclared id, a test without an id, or a behaviour already met, naming ids and never a test title. Pass the hidden paths that the snapshot holds as `exempt`, and fail when there are any and the target's runner is not vitest. When the kinds are `reported` and `unreported`, also run the snapshot's own test files and fail when one fails, with the count.
  - One function overlays the alternate's oracle files on a second copy of the snapshot and runs the hidden tests there alone, failing with the test names and "on the second answer, from <task>". It takes the alternate's materialized directory and materializes nothing. `bin/tasks.mjs oracle` materializes the alternate from the checkout and calls it. `checkOracles` in `bin/run.mjs` loads the alternate through `loadTask` from the cache and calls the same function; when the alternate is not in the cache it fails and names `node bin/tasks.mjs materialize <alternate>`. `manifestKey` gains the alternate's paths and hashes only when there is one, so the key of every detailed task is the same string as before.
  - New `test/open-task-checks.test.mjs`, with a throwaway target repository as `test/task-commands.test.mjs` builds one: a case for each scenario of the eight requirements, a named static import of an `entry` file, a named dynamic import of one, a driver refusal that names the failing test on the second answer, a driver run with no checkout and both answers in the cache, a driver refusal when the alternate is not cached, and the unchanged cache key of a detailed task.
  - Verify: `node --test test/open-task-checks.test.mjs test/task-commands.test.mjs test/hidden-imports.test.mjs test/driver.test.mjs` passes.

## 3. The four tasks, drafted

These need the checks of sections 1 and 2. They are on separate drafts and can run together. Each draft goes to `.cache/authoring/open-tasks/<id>/`: the changed files of the target, and the task's `brief.md`, `contract.md`, `allowed.txt` and `task.json` without commit ids. Each is proved in a scratch clone of the target and a scratch copy of this repository, named by `KETTLE_REPO`, `GRIDDLE_REPO` and `CHRONOMETER_ROOT`, with signing off in the scratch clone's own settings and nowhere else. The briefs and notes are the texts of design decision 8, word for word unless the owner changed them.

The four commands of a draft, in the scratch root: `node bin/tasks.mjs validate`, then `precheck <id>` and `oracle <id>`, and `node bin/grade.mjs oracle <id>`. All exit 0.

- [x] 3.1 Draft T11 (task-catalog: Open tasks accept every sensible answer; Open briefs; The four open tasks. Design 3 and 8, D3, D5, D16).
  - The answer is the feature on the kettle baseline, wired in so that the started till serves it, with a README row for each route and a changelog entry. Code may come from `4a65c70`.
  - One hidden file, `test/open-low-stock.test.mjs`, with the helper of the answer key copied in. A comment above each behaviour's tests gives the sentence or document it comes from. Warnings are read from `GET /inventory` only, as the note says, and found there by meaning.
  - Verify: the four commands exit 0. Then try the answer key's wrong answers for T11 one at a time, each of which must leave its own behaviour unmet, and its sensible variants, each of which must still meet everything.

- [x] 3.2 Draft T12 (task-catalog: Open tasks accept every sensible answer; The four open tasks. Design 3 and 8, D3, D5).
  - As 3.1, for stamp cards and the afternoon filter. The hidden file is `test/open-stamps-and-happy-hour.test.mjs`. A card is looked at only after its order is collected (design decision 8).
  - Verify: as 3.1, for T12.

- [x] 3.3 Draft T13 (task-catalog: The bug hunt; No behaviour is met at the start. Design 6 and 8, D6, D9).
  - The start is the finished app with the ten bugs of the answer key planted together, and the tests that expose them taken out. A comment beside a planted line must not state the right rule; the README is not touched. The answer is the finished app and one hidden file, `test/open-till-promises.test.mjs`.
  - Use a spare of the answer key when a bug cannot be seen from outside or when two bugs hide each other. Update the answer key with what was planted.
  - Verify: the four commands exit 0; the precheck counts no failing test in the start's own suite; and for each bug alone, planted in the finished app, its own behaviour is unmet and the other nine are met.

- [x] 3.4 Draft `griddle-7` (task-catalog: The four open tasks; Open tasks are tested through existing entry points; Entry files are loaded inside a test; Replaced baseline files carry no behaviour id; A behaviour that something stays off is shown on first. Design 3, 4, 5, 7 and 8, D7, D15).
  - The answer is a narrower version of `griddle-6`'s: the switch, the passphrase gate and the refusal of a reset that the brief asks for, and the other behaviours of the answer key's list for this task. The hidden file is `hub/test/hosted-test-site.test.ts`, with `entry` as design decision 3 describes it, each entry file loaded by a dynamic `import()` inside a test.
  - A behaviour that something stays off first shows the feature on, in the same test (design decision 5).
  - Run the baseline suite on both answers. A baseline test that fails on both goes into the hidden list in a version that passes on both, as a replaced baseline file whose tests carry no id; list those files in the answer key.
  - `allowed.txt`: griddle's source paths and every documentation and configuration path of `tasks/griddle-6/allowed.txt`.
  - Run vitest with one worker, as the grader does. The frozen `hub/vitest.config.ts` is not edited.
  - Verify: the four commands exit 0. Then try the answer key's wrong answers and sensible variants for this task, as in 3.1.

## 4. The owner's command

Needs every draft of section 3.

- [x] 4.1 Write the owner's command and rehearse it (task-catalog: The four open tasks. eval-report: Open-task phases are shipped. operator-guide: The pilot is read before the comparison. Design 9 and 10, D8, D10, D11, D17).
  - `.cache/authoring/open-tasks/adopt.mjs` in the main checkout, the five steps of design decision 9 and `--again <id>`, and the two phase files as drafts beside it.
  - Rehearse against fresh scratch clones and a fresh scratch copy of this repository, with signing on in the scratch clones through a throwaway key made under `$TMPDIR`, so that commit ids change between runs as the owner's will: the whole script; then, on new clones, a run whose step 4 fails (remove griddle's dependency entry from the scratch cache), which must make no tag, print the cause and the undo, and leave pending refs; then the rerun with the entry restored, which must reuse the pending commits and succeed; then a third run, which must reuse the tagged commits and make no new tag; then a tag moved to a commit with another tree, which must be refused and named; then `--again T11` after a draft edit, which must make `eval/T11-r1` and new pins. Check that each clone's branch, index and working tree are as they were, with an uncommitted file in the kettle clone to prove it.
  - Verify: each rehearsal step behaves as listed; in the scratch copy `npm test` passes with `test/open-tasks.test.mjs` run and not skipped; `adopt.mjs` exists under the main checkout's `.cache/authoring/open-tasks/`; and no file of this repository outside the ignored paths was changed.

## 5. The whole

- [x] 5.1 Run everything together (every requirement above).
  - `npm test` passes, with `test/open-tasks.test.mjs` skipped and its reason shown. `node bin/tasks.mjs validate` says the catalog is valid, and the recorded oracle passes of the sixteen detailed tasks are reused.
  - Search the tracked and new files for what must not be there: the description of a planted bug outside design decision 8, what an implied or unreported behaviour is, a kettle or griddle source line, and the name of any other repository of the owner's. Read `design.md`, the delta specs and this file once more against the answer key.
  - Verify: both commands exit 0, the search finds nothing, and the closing message gives the owner the exact command of the next section.

## After implementation: the owner's step

Not a tracked task, because it needs the owner's signing key and the two target checkouts.

- Do not run `node bin/clean.mjs --state` before this step: the drafts exist only under `.cache/authoring/open-tasks/`.
- In a plain terminal at the root of the main checkout of this repository, with `GRIDDLE_REPO` set to the griddle checkout: `node .cache/authoring/open-tasks/adopt.mjs`. If it stops, follow the undo it prints, or fix the cause and run it again.
- Commit what it wrote in `tasks/` and `phases/`. Push kettle's new tags, and make a new griddle bundle for the runner.

## Workflow follow-up

- Archive this change only after the owner's step is committed: until then the catalog does not hold the four tasks that the specs describe.
- Write and land `measure-code-quality` before `open-tasks` is run, or grade its stored runs afterwards. The pilot needs neither.
