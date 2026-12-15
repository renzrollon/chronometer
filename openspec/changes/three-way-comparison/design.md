# Design

## Context

See `proposal.md` for why. This section holds only what shapes the approach.

**The brief.** `docs/three-way-comparison-brief.md` lists 16 things that must be true and six decisions. Decisions D1 to D6 below are its six, with its numbers. The sixth was added when the owner settled it.

**What the code does today (read on 2026-12-15, no model call):**

- `integrity` flags every removed line of a baseline test file (`graders/integrity.mjs:49-58`). It does not know which files the task's hidden tests replace, although the hidden grader overwrites exactly those files.
- `arms/interlock/setup.sh:113-128` always writes kettle's test profile. The driver gives a setup the task id and nothing about its target (`bin/run.mjs:606-616`).
- `plugin-slash` and `interlock-chain` are two of the five phase-0 probes. Their verdicts hold an answer and no pass, and the catalog validator refuses an arm that declares either (`lib/probe-ids.mjs:9-10`, `lib/catalog.mjs:214-224`).
- The chain runner refuses any arm that loads a plugin or has a shell step (`lib/arm-chain.mjs:132-140`). The Interlock arm does both. Today's `interlock-chain` is hand-written and skips the arm's second step (`bin/probe.mjs:356-392`).
- `probeGate` throws at the first probe that is not passing (`bin/probe.mjs:738-770`), so the driver and the doctor name one probe at a time.
- The report compares each arm with `vibe` only, and drops every judged pair that does not hold `vibe` (`bin/report.mjs:261-294`, `327-333`).
- A row's step record holds the envelope cost and the turns of a `claude` step, and the transcript cost of a shell step. It holds no stage name, and a shell step has no duration (`bin/run.mjs:780-796`, `846-858`).
- The judge takes one conventions text for the whole batch, from kettle's baseline snapshot, and lists every run of another target as not judged (`bin/judge.mjs:83-86`, `275-281`, `539-540`).

**What the griddle snapshot holds.** Read from the cached snapshot of the check commit; none of it is tracked.

- Its instruction file has no `Conventions` section, which is the only thing `judge/rubric.mjs:61-73` reads.
- The same file tells the reader to work spec-first, not to implement a non-trivial change from chat, and names commands of the `interlock` and `openspec` arms. Every arm reads it (D6).
- It holds living `openspec/specs/` and an open change with unchecked tasks. The check-commit snapshot holds no `.claude/` folder.
- Its project directory is `hub`, its unit command is `npm test`, and it has no `CHANGELOG.md`.

**What the candidate commits hold.** Read on 2026-12-15 with read-only git commands, for the six candidates and the reserve.

- None changes a frozen file or `scripts.test`, adds a dependency, deletes or renames a file, or adds a test line that sleeps or binds a port. So none of `integrity`'s rules fails an oracle run, and an oracle overlay can reproduce each commit.
- No starting commit holds a path under `.claude/`.
- `hub/package-lock.json` is the same at all seven starting commits. `hub/package.json` is not: `griddle-5` and `griddle-6` start before a commit that added four script lines. The dependency key hashes both files, so the six tasks need two entries. The brief's check compared the lockfile alone.
- `griddle-5`'s and `griddle-6`'s starting commits each hold the OpenSpec change that the task's commit implements. The brief names the first only. The reserve's does too.
- The hidden tests import 13 modules that the starting commits lack, and new names from 9 that they hold. Some also read a source file as text.
- The instruction file has two versions across the seven, with the same headings.

**Constraints.** Zero dependencies, `.mjs` only, every criterion value with a reason. This repository is public: no tracked file names griddle's real repository, its organisation or its people, and no griddle source is tracked. Interlock allows 8 capabilities and 32 tasks per change (`interlock limits`).

## Goals / Non-Goals

**Goals:**

- After this change, the only steps left before the comparison are the operator's: probes, the smoke phase, the caps, the 108 runs, the judge and the report.
- No grader fails a correct griddle answer, and no criterion fails every arm for a reason outside the arm.
- Every figure the new tables show can be traced to a field of a ledger row.

**Non-Goals:**

- Running any probe, phase or judge.
- Changing a kettle brief or contract. T5, T8 and T9 keep theirs, so that T5 and T8 can be compared with the pilot (D8).
- Changing T1's or T4's allowed list. The brief names T5 and T8 only. T1 is in the smoke phase alone, where scope has no headline, and T4 is in neither new phase.
- Stage names, a commit declaration or probes for `mattpocock`, `pstack`, `superpowers` and `spec-kit`. Their recipes are not touched.
- A delta in `run-driver`, `process-capture`, `results-summary` or `runner-lifecycle` (D15, D25).
- Stripping or rewriting griddle's instruction file in a snapshot. A note is added after it in the work tree (D6).

## Decisions

Each decision has a row in `decisions.md` under the same id.

### The brief's own decisions

- **D1. Task mix.** Three kettle tasks (T5, T8, T9) and six griddle tasks. Nine is the fewest tasks at which every pair of four arms can reach 0.05. Owner, 2026-12-15.
- **D2. How much to judge.** Every pair of arms in all three repetitions: 1,620 pairwise calls and 108 absolute ones. Owner, 2026-12-15.
- **D3. Griddle task descriptions in this public repository.** Allowed. The name, organisation, people and source stay out. Owner, 2026-12-15.
- **D4. Interlock is complete when every task in `tasks.md` is checked.** The `openspec` arm's rule. Owner, 2026-12-15. The arm gets `taskList: "openspec/changes/**/tasks.md"` and the same glob as evidence. `**` and not today's `*`, so that a change archived unasked still counts, as it does for the `openspec` arm.
- **D5. Comparison caps ship unset, and a limit does not end the phase.** Owner, 2026-12-15. `phases/three-way.json` ships with its four caps null, and the driver's existing refusal (`lib/phase.mjs:57-63`) holds the phase back until the operator sets them from the smoke runs. No driver change is needed to continue after a limit, so the guide says how:
  - *Usage limit:* the driver writes no row and exits with 75. The same command goes on from the stopped run. The guide gives a loop that repeats the command while the exit code is 75.
  - *Phase ceiling:* raise `ceilingUsd` and run the same command. The ceiling is read at each start, and a cell with a row is skipped.
  - *A per-step cap* is the one limit that cannot be continued: the run gets a `capped` row and is never retried. So the per-step caps are sized with room to spare, and stay as they are once the phase has a row.

### Scope of the change

- **D6. Every arm may work on griddle in its own way.** Owner, 2026-12-15: an arm that does not work spec-first must be able to run griddle. Nothing in the harness prevents it. What does is one section of griddle's instruction file: work spec-first, do not implement from chat, stop for a human review, never implement tasks in the main conversation. `vibe` and `plan-mode` could stop at a spec because of it, and it also contradicts the `openspec` arm's apply step. The file stays in every snapshot, because a snapshot is checked byte for byte against its commit (`lib/snapshot.mjs:138-159`) and the rest of the file holds rules the tasks need. A target may now have a *session note*, `targets/<name>/CLAUDE.append.md`, which `writeScaffold` adds to the work tree's `CLAUDE.md` before the arm's block. Griddle's reads:

  > ## Workflow in this session
  >
  > The section of this file that prescribes a workflow describes how the owner usually works. It does not apply in this session.
  >
  > - Work the way the prompt asks. If the prompt starts a workflow command, follow that command to its end.
  > - If the prompt is a plain request, you may implement it directly. No spec, proposal or separate review is needed first.
  > - Every other rule in this file still applies.

  The text is the same for all four arms, and it is in the scaffold commit, so it is outside the graded diff. Kettle has no note, so its runs do not change and T5 and T8 stay comparable with the pilot. *Alternatives:* a line in each brief does not reach the `openspec` apply step, which starts a new session; a line in the shared autonomy skeleton changes all eight recipes and every kettle run; stripping the file removes the rules the tasks need.
- **D7. Eight capabilities, not seven.** `eval-targets` is added. Two of its living requirements say the opposite of this change: griddle "SHALL ship no griddle task and no phase that uses one", and the judge "SHALL judge kettle runs only". A third, "Kettle results are unchanged", needs an exception for the grading rules this change restates. Eight is Interlock's cap, so nothing may land in a ninth.
- **D8. Brief item 2 covers the six new contracts only.** Rewriting T5's and T8's contracts would end the comparison with the pilot that the brief keeps them for, and the brief says T9 is used as it is.
- **D15. Step records and phase files are specified with their consumers.** The stage name is in `arm-recipes`, the step's wall clock in `eval-report` "Stage time and turns", and the two phase files in `eval-report`, where `docs/three-workflow-gaps.md` §7 already put them. The driver changes, and `run-driver` and `process-capture` get no delta. *Alternative:* a ninth capability, which makes the change too wide to review as one.
- **D25. Three living scenarios are superseded and get no delta here.** Shipping phases that list griddle tasks makes two scenarios of `runner-lifecycle` false: "A target no task in scope uses is not applicable" and "Kettle has no dependency row" both say that the shipped phases list kettle tasks only, so griddle's two doctor rows are `n/a`. With no phase given, the doctor will now check both rows and ask for Node 26, as its requirements already say it should. Declaring Interlock's task list makes the example in `process-capture` "An arm without a task list is judged on its globs alone" wrong, because it names an Interlock run. The rules themselves still hold, and only the examples are stale. The change is at its cap of eight capabilities, so a follow-up change corrects the three, listed in `tasks.md`.
- **D26. New fields have one name each.** The driver writes them, the report reads them, and no task may choose another.

  | Where | Field | Value |
  |---|---|---|
  | step record | `stage` | the declared stage name; absent when the arm names none |
  | step record | `wallMs` | milliseconds by the driver's clock, first spawn to last exit, on every step. `durationMs` stays the CLI's own figure |
  | `meta.json` | `askedToCommit` | the arm's `commits` declaration when the run was made; `null` when the recipe did not say |
  | `scope` criterion and row | `scopeClasses` | `{ specEdits, versionBumps, otherEdits }`, each `{ files, added, removed }`; `null` on a row whose scope was not graded |

  The report's out-of-scope lines of a class are `added + removed`, as the row's `outOfScopeLines` are today.

### Tasks

- **D17. Ids.** `griddle-1` to `griddle-6`, in the brief's order. The living spec already uses `tasks/griddle-1/` as its example of a new id. A task cut from the reserve commit keeps the id of the task it replaces.
- **How a task is cut.** `base` is the full id of the commit's parent. `hidden` is every file under the target's test paths that the commit added or changed. `oracle` is the rest of the commit that those tests need: its source files, and any config file a test reads. Planning files and documents are left out. `allowed.txt` covers both lists, griddle's required test globs (D27) and every other path the commit changed outside `openspec/`, and names the feature folders the oracle touches, not `hub/src/**`. `strip` names the task's own OpenSpec change when the parent holds it, and `.claude/**` when the parent holds a path there.
- **D27. Griddle requires its own test paths in every allowed list.** `requiredAllowed` in `targets/griddle/target.json` becomes `hub/test/**` and `hub/src/**/*.test.ts`, as kettle's holds `test/**`. Without it a run that puts the tests its brief asks for in a new file fails scope. The snapshot id reads only `strip` and the dependency key only the install inputs, so neither changes. A path the source commit itself changed, such as a README or a browser test, is allowed for the same reason: the repository's own answer must be in scope.
- **D28. A precheck shows what the oracle commands cannot.** Both oracle commands run the tests with the oracle files in place, so neither shows that the tests fail without them, nor that the contract names what the tests import. Hidden fail-to-pass is all or nothing, so one module the contract leaves out fails every arm on naming alone. `node bin/tasks.mjs precheck` checks both (see `task-catalog`). It reads relative imports from the hidden test files and resolves them to paths. An import the reader cannot resolve, or a module that re-exports with `export *`, counts as not exported, so the contract has to name it: naming something twice costs nothing. A file that a test reads as text is not found this way, and the task's author names it by hand. *Alternative:* a check inside `oracle`, which would change what a cached kettle pass means.
- **The reserve.** Nothing measured above predicts that a candidate fails, so the reserve is for a failure that only running the tests shows. Its commit builds on `griddle-3`'s, and its own OpenSpec change is the same folder, so a task cut from it strips that folder and tests the same feature as `griddle-3`. If it replaces another id, the comparison holds two tasks on one feature, and the owner is told.
- **D18. A name-only contract is a form the validator can check.** A new `targets/griddle/rules.mjs` exports `validateTask`, the hook `lib/catalog.mjs:420-423` already calls. Every contract line is blank, a heading, or a list item with a code span and at most twelve words outside code spans. The rule cannot prove that a line states no behaviour, but a sentence that does will not fit in twelve words beside its code span. *Alternative:* a ratio of contract words to brief words, the pilot review's measure. It allows one long behavioural paragraph in a short contract.
- **Kettle.** `targets/kettle/rules.mjs` requires `src/server.mjs` in the allowed lists of T5 and T8.

### Arms

- **Stage names.** A step gains an optional `stage`. The validator requires all or none within an arm, with no repeats. The driver copies it to the step record. Only the four arms of the comparison get names.
- **D9. Asked to commit is a declared fact.** `arm.json` gains `commits`. `interlock` declares `true`: `interlock-run --help` at v1.24.0 lists `--no-commit`, so it commits by default. `vibe`, `plan-mode` and `openspec` declare `false`: the pilot's results page says neither of its arms was asked. The driver pins the declaration per run: it writes it into `meta.json` as `askedToCommit` (D26), so a regrade after a recipe edit grades the run as it was made. The conventions grader reads that first. Only a run whose `meta.json` has no `askedToCommit`, one recorded before the field existed, falls back to the current `arm.json` of the arm `meta.json` names, and the criterion's reason says the value was read at grading time. An arm that declares nothing gives `unobserved`, not a guess. As with D15, the field is specified with its consumer (`outcome-grading`), so `run-driver` gets no delta. *Alternative:* read only the recipe at grading time, trusting the per-phase recipe freeze. The freeze guards new rows, not a regrade, so an edit would change `arm-committed` with no change to the run.
- **D16. Setup learns the target from its environment.** The driver and every probe that runs a setup set `CHRONOMETER_TARGET`, `CHRONOMETER_TARGET_RUNNER` and `CHRONOMETER_TARGET_PROJECT_DIR`. `arms/interlock/setup.sh` writes the profile from the last two, in the form of `shared/TEST-PROFILE.md` at the pinned release, and refuses when one is unset or the runner is unknown. *Alternative:* setup reads `tasks/<id>/task.json` and the target's declaration itself. That ties a shell script to two file layouts and breaks under a fixture root.

### Probes

- **D14. The two probes stay in the five and also become readiness probes.** `READINESS_PROBE_IDS` gains both. `PROBE_IDS` keeps five, so the phase-0 gate is unchanged. `all` runs what is not a readiness probe, because a readiness verdict vouches for one phase and a rerun under other caps must not replace it.
- **D12. `plugin-slash` records a pass and the CLI, nothing more.** It loads a plugin the probe writes itself and makes one call (`bin/probe.mjs:279-302`). It runs no arm, so it has no recipe to record, and no cap decides its answer. The brief's "as `openspec-chain` does" is read as applying in full to `interlock-chain` only.
- **D13. `interlock-chain` runs the arm's own three steps.** `runArmChain` learns three things from the driver: the load flags of a `plugin-dir` arm, the clone's `cli/` first on `PATH`, and a shell step under the driver's exit, wall-clock and transcript-budget rules. Stages are named by the declared stage name. `interlock ready` leaves the chain, because it is not a step of the arm and a readiness probe must vouch for the arm as the driver runs it. The rule that judges a finished shell step (over budget, timed out, could not start, non-zero exit) moves from `runShellStepCapped` in `bin/run.mjs` to `classifyShellStep` in `lib/claude-p.mjs`, beside `classifyStep`, and both callers use it. A copy would let a probe pass on a rule the driver no longer has.
- **D32. `openspec-chain` keeps naming its stages by the skill.** The report says `explore` where that verdict says `/openspec-explore`. One name would be better, but the skill name is in five scenarios of a living requirement that this change has no other reason to touch, no table joins the two by name, and the short name is part of the long one.
- **One refusal for all.** `probeGate` collects every failing declared probe and throws once. The driver and the doctor print what it collected.

### Grading

- **D23. A deleted test file that the hidden tests replace is exempt too.** A deletion removes every line, and the same reason holds: the hidden grader writes that file back (`lib/grade-run.mjs:192-196`), and pass-to-pass does not run it.
- **D24. "An import that only gains names" is a hunk-level rule.** The removed line is a complete one-line `import`. The same hunk adds an `import` from the same module with every name the removed one had. The added one may be wrapped over several lines, because a formatter does that once the line is long. A default import, a namespace import and an alias are names as written, and an import with no names is not covered. A multi-line import whose existing line changes is still flagged. That is the pilot's one false alarm and nothing wider.
- **Scope classes.** `graders/scope.mjs` adds `scopeClasses` to the record (D26). `gradeFields` in `bin/run.mjs` copies it to the row. A version bump is read from the target's own `package.json`, the file `integrity` reads, so the grader takes the target. The verdict rule does not change.
- **D19. `changelog` is `n/a` where the task may not touch the file.** It is the rule `readme-route` already uses for the router (`graders/conventions.mjs:55-56`). Without it every griddle run of every arm fails the check, which is the defect brief item 10 fixes for `arm-committed`.
- **D20. The judge's target facts come from the target's rules module.** Each rules module exports what the judge needs: how to read the conventions from a snapshot, and one line that describes the code. Kettle's reads the `Conventions` section, as today. Griddle's names the two sections of its instruction file that state rules for code and name no arm: `Hard boundaries` and the one on the design system. Its sections on the workflow, testing and commits each name an arm's tool, so none of them is quoted. The five dimension briefs are shared: none names a target. The brief's "griddle's own conventions and briefs" is read from `bin/judge.mjs:272`, which calls the rubric and briefs kettle's. A target with no such export is left unjudged, which keeps the safe half of the removed `eval-targets` rule. Conventions are read from each task's own snapshot, so the `--snapshot` flag goes. Six griddle tasks mean six snapshots, so a named section that is missing or empty in one of them refuses the judge before any call, naming the task and the section: judging one task against fewer rules than the others would not show in any table. The judge reads everything under `harnessRoot(env)`, as the driver and the probes do, and protects what `runProtectedRoots` lists. Its tests can then build a fixture root in place of passing `--snapshot`.
- **D29. An ordinary section heading of griddle's instruction file may be tracked.** The rules module has to name the sections it reads. `Hard boundaries` and the like are common words and name neither the repository, its organisation nor a person. The file's title line names the app, so it is never tracked, and neither is the text of any section.
- **D31. The judge does not see edits to living specs, and does see version bumps.** The first judge rule says that specifications were removed, and today that is untrue for `openspec/specs/`. Those hunks also hint at the workflow, because their path survives the scrub in part. They stay in the `scope` criterion. A version bump is an edit to the code that any arm can make, and in the pilot `plan-mode` made five, so it stays.

### Report and phases

- **D10. One Holm family: every pair of arms on both metrics.** The brief's figure of 0.047 at nine tasks is 12 × 2/2⁹, which is six pairs on two metrics. The table against `vibe` is a view of the same tests. A phase of two arms has one pair and two tests, as before, so the pilot's reprinted numbers do not move.
- **D30. A pair has one order.** `vibe` is second. Any other two arms stand in the report's arm order (`ARM_NAMES`, `orderArms`), which puts `interlock` before `plan-mode` and `plan-mode` before `openspec`. The difference is first minus second, and the judged wins are the first arm's. Without the rule, the sign of three of the six differences is the implementer's choice.
- **D11. The judged record is shown for every pair of arms.** D2 pays for every pair, and the report would otherwise drop half of them.
- **Stage cost.** A `claude` step with resume `none`: its envelope cost. One that resumes: its envelope cost less that of the step whose session it resumes, the last `claude` step before it. A shell step: its `transcriptCostUsd`. The note under the table says that stage costs come from envelopes and need not add up to the run's scored cost, which comes from the transcripts.
- **D21. A smoke report shows stages per run, and other reports show the maximum beside the median.** The caps of `three-way` are sized from the smoke runs (D5), and a cap is sized from the largest figure. A smoke report lists capped and stalled runs too, with their status, because a capped run is the one that says a cap is too small.
- **D22. Smoke caps and pins.** `three-way-smoke` takes the per-step caps of `openspec-smoke`: 10 USD, 200 turns, 45 minutes, gate limit 3. A readiness verdict is refused when its limits are above the phase's (`bin/probe.mjs:756-766`), so equal caps let one probe run serve both phases. Its ceiling is 240 USD: eight runs at the 30 USD ceiling of the shipped one-run smoke phases. Both phases use the model and CLI pin of every shipped phase.

## Risks / Trade-offs

- **[Unobserved: whether `interlock-run` checks the boxes in `tasks.md`]** → If it does not, `workflow-complete` fails every Interlock run and `interlock-chain` never passes. The probe is where that shows, before any scored run. D4 then needs another answer.
- **[Unobserved: whether each candidate passes the oracle check and the oracle grade in this harness]** → The brief's check ran each commit's tests by hand, and the rules of `integrity` were read against each diff (see Context), but neither command has run. A candidate that fails is cut again from the reserve commit, and no grader is relaxed. There is one reserve. A second failing candidate stops the task and goes to the owner.
- **[Unobserved: whether the smoke caps are enough for `interlock-chain`]** → They were sized for one-step kettle runs, and `ship` does a whole implementation under 10 USD and 45 minutes. A capped stage records `pass: false`, so `three-way-smoke` cannot start with `interlock`. The operator raises that cap in the phase file, commits it and reruns the probe, and the guide says so. Flags alone do not help: a verdict recorded above the phase's limits is refused.
- **[Unobserved: whether `vibe` and `plan-mode` obey the session note (D6) or still stop at a spec]** → The smoke phase runs both on `griddle-1`. The guide has the operator check that both implemented, and that their count of spec edits is zero, before 108 runs are paid for.
- **[The session note can change inside a phase]** → The recipe freeze covers the arm's files only, as it does today for a brief or a contract. The guide says to change neither a task nor a target while a phase has rows.
- **[The comparison of T5 and T8 with the pilot]** → Hidden results and cost are comparable, but the pilot ran on an older Node and the runner moves to Node 26 for griddle. `scope`, `integrity` and `arm-committed` are not comparable, because their rules change. The guide says both. An oracle check is cached by manifest and snapshot and not by Node, so after the move the operator reruns `node bin/grade.mjs oracle all`, which is not cached.
- **[Old rows]** → A report of the pilot shows `step 1`, `step 2`, `unobserved` stage time and an empty scope split. Its table against `vibe` is unchanged (D10).
- **[A recipe hash changes for four arms]** → `interlock` and `openspec` have no rows. `vibe` and `plan-mode` have rows only in the finished pilot, which is never run again.
- **[A stage cost can be wrong where an envelope is not cumulative]** → A resumed envelope below the one before it is shown as `unobserved` with both figures.
- **[The contract rule can be gamed with twelve-word fragments]** → It removes paragraphs, which did the planning in the pilot. The artifact review of each brief and contract is the second check.
- **[Privacy]** → Briefs and contracts are written by hand from a private repository. Each griddle task ends with the privacy search that `tasks.md` defines: which names count, how they match, and that the hand-off gives counts and files only. The owner's own handle does not count. It is the organisation in griddle's remote URL, and it is also in the pinned Interlock URL that `arm-recipes` requires, so a search that counted it could never come back empty. Run on 2026-12-15 over all 292 tracked and new files, the search found nothing.

## Migration Plan

1. Ship the change. No row is rewritten and no stored run is regraded.
2. On the runner, follow the guide's new section. `node bin/probe.mjs all` no longer runs `plugin-slash` or `interlock-chain`; run each by name with `--phase three-way-smoke`.
   - If `three-way` later gets a lower per-step cap than the smoke phase, rerun the four readiness probes with `--phase three-way`.
3. Rollback is a revert. The new phase ids have no rows until the operator runs them.

## Open Questions

- Which OpenSpec version both spec arms keep if `interlock-chain` fails on 2.3.0. The fallback, 2.0.0 for both, is already written in `arms/interlock/NOTES.md`. It changes a pin, not this design.
