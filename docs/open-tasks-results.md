# Open tasks on Opus 5.6: findings

Written 2026-12-22 from phase `open-tasks-opus-5-6` (stamp `2026-12-22T03-13-42-776Z`): `claude-opus-5-6`, effort high, Claude Code 2.1.354, four arms, four tasks (T11, T12, griddle-5, griddle-7), one repetition, 16 runs. The format follows [three-way-results.md](three-way-results.md), called "the earlier phase" here. The run files are not in the repository.

T11, T12 and griddle-7 have loose briefs in an owner's own words, with hidden tests for stated and implied behaviours. griddle-5 has a long, exact brief.

Each claim is marked by how it was established:

- **[measured]**: computed from the ledger, the grades or the diffs, or by running code on a run's rebuilt tree.
- **[read]**: from reading diffs, planning files, transcripts or the harness.
- **[interpretation]**: a judgement drawn from the other two.

## 1. The short version

1. **The results table does not rank the arms.** Of 520 hidden tests, one separated them (T12's B2), and it tests one reading of an ambiguous sentence. Score that test and T11's B10 apart, and all four arms pass everything. (Section 3)
2. **The hidden tests missed the most serious defects.** griddle-7's brief has one thing that "must never happen": a Reset that wipes real members. All four arms pass its test. In harder cases, plan-mode and openspec wipe a person they should keep, and vibe changes the members' database before it refuses. (Section 5)
3. **Code quality separates the arms a little.** Two independent blind reviewers put interlock (30.3 of 35) and openspec (29.5) ahead of vibe (28.0) and plan-mode (27.9). The order differs by task and is nearly the reverse of the earlier phase, so it is not a ranking. (Section 4)
4. **The spec arms no longer lose details of the brief.** That was the earlier phase's main finding, and it does not hold here. (Section 6)
5. **interlock's two stalls come from the set-up, not from its code.** griddle's suite cannot pass on the runner at default parallelism. The harness caps its own graders for that reason and does not tell the arms. (Section 7)
6. **Price.** Against vibe, openspec costs 2.4 times as much and interlock 3.4 times. What that bought: about 2 points of 35 in review, about twice as many tests, and one serious defect caught before any code was written. (Sections 2, 4 and 5)

## 2. Outcome [measured]

| Arm | All hidden tests pass (scored runs) | Same, counting the stalled runs | Cost | Time | Blind review, mean of 35 |
|---|---:|---:|---:|---:|---:|
| vibe | 2 of 4 | 2 of 4 | $9.34 | 33 min | 28.0 |
| plan-mode | 2 of 4 | 2 of 4 | $11.90 | 40 min | 27.9 |
| openspec | 3 of 4 | 3 of 4 | $22.74 | 64 min | 29.5 |
| interlock | 1 of 2 | 3 of 4 | $32.19 | 116 min | 30.3 |

| Task | vibe | plan-mode | openspec | interlock |
|---|---|---|---|---|
| T11 | 11/12, $0.47 | 11/12, $0.63 | 11/12, $1.39 | 11/12, $2.48 |
| T12 | 11/12, $0.66 | 11/12, $0.89 | 12/12, $1.73 | 12/12, $3.03 |
| griddle-5 | 485/485, $4.18 | 485/485, $5.53 | 485/485, $9.76 | 485/485, $14.49, stalled |
| griddle-7 | 11/11, $4.03 | 11/11, $4.86 | 11/11, $9.86 | 11/11, $12.19, stalled |

- **No difference is significant, and none could be.** With four tasks the smallest possible p is 0.125.
- **Planning is a large share of the cost.** Planning steps take 47 to 62% of plan-mode's cost, 35 to 59% of openspec's and 57 to 73% of interlock's. On T11, interlock's spec alone costs 3.6 times vibe's whole run.
- **interlock's resolve step did nothing.** The spec step had already answered every open question in all four runs. [read]

## 3. What the hidden tests separated

### T12, B2: one sentence, two readings

The brief: "Buy ten drinks and the next one is free: the cheapest one on that order". B2 places an order of three drinks on a card with nine stamps and expects the full price.

| | vibe, plan-mode | openspec, interlock |
|---|---|---|
| Rule | drink by drink, also inside one order | the card must hold ten before the order |
| 11 espressos, empty card (net) | £25.00, one free | £27.50, card holds 11 |
| 22 espressos, empty card | **two** free | none free |
| 11 filters at 14:30, empty card | **£29.00** | £15.95 |
| Same, without the card | £15.95 | £15.95 |

[measured on all four trees]

- **Either reading can be defended.** One blind reviewer leaned towards the refused reading, the other favoured the accepted one by about 60 to 40. Both said to ask the owner. The grader audit calls the test unfair.
- **The harness's own rule speaks against B2.** The task catalog's spec says "A question the brief leaves open is not tested" (`openspec/specs/task-catalog/spec.md`). [read]
- **The refused reading does have costs.** It gives two free drinks on one order, against "the cheapest one", and showing a card can nearly double an afternoon price. B2 catches this by accident.
- **All four arms share a milder form.** With a full card, one espresso and five filters at 14:30 cost £14.50 net, against £9.75 without the card. No hidden test covers it. [measured]
- **Planning forced a decision, not the right one.** plan-mode wrote its rule down first ("Drink by drink, within an order too") and failed. Over all T12 runs on both models, openspec and interlock chose the accepted reading 4 of 4 times, vibe and plan-mode 2 of 5 (Fisher p 0.17). That is a hint, not a result. [measured, interpretation]

### T11, B10: a model difference, not a workflow difference

B10 wants a time on each low-stock warning. The brief never mentions one. The test cites the till's habit of dating the events it keeps, but the living spec asks for times only on order transitions. [read]

All four Opus 5.5 answers stored when a coffee went low, and pass. All four Opus 5.6 answers work the warning out from current stock, so they have no moment to report, and fail. plan-mode and interlock considered a clock and ruled it out in writing. [measured, read]

Another test of the same task, B9, accepts a list worked out from current stock. B10 then fails that same design.

### How the headline moves [measured]

Runs that pass every hidden test, under each reading of the two disputed tests:

| | vibe | plan-mode | openspec | interlock |
|---|---:|---:|---:|---:|
| As reported | 2 of 4 | 2 of 4 | 3 of 4 | 1 of 2 |
| Stalled runs counted by their hidden result | 2 of 4 | 2 of 4 | 3 of 4 | 3 of 4 |
| Same, without B10 | 3 of 4 | 3 of 4 | 4 of 4 | 4 of 4 |
| Same, without B2 | 3 of 4 | 3 of 4 | 3 of 4 | 3 of 4 |
| Same, without either | 4 of 4 | 4 of 4 | 4 of 4 | 4 of 4 |

B2 alone decides whether the spec arms lead. How the stalls are counted decides where interlock stands. These readings were chosen after the results were known, so they belong beside the reported line, not in its place.

## 4. Code quality: blind review

Two reviewer agents per task, each with its own random labels and no sight of the other. Scores are 1 to 5 on design, readability, robustness and footprint (code, /20) and on coverage, quality and integrity (tests, /15). They had the brief, the contract, the base code and the full trees, and ran code to confirm defects. The two stalled runs are included. [read, blind]

| Task | vibe | plan-mode | openspec | interlock |
|---|---:|---:|---:|---:|
| T11 | 28.5 | 31 | 29.5 | **31.5** |
| T12 | 27.5 | 28.5 | 30.5 | **32.5** |
| griddle-5 | 26 | 27 | **31** | 27 |
| griddle-7 | **30** | 25 | 27 | **30** |
| **Mean, /35** | 28.0 | 27.9 | 29.5 | 30.3 |
| Code, /20 | 15.8 | 15.1 | 15.4 | **16.6** |
| Tests, /15 | 12.3 | 12.8 | **14.1** | 13.6 |

- **The reviewers agree.** Of 112 paired scores, 71% are equal and 98% within one point. Of 168 comparisons between two arms, 5 are reversed. [measured]
- **That is agreement about these runs, not about the arms.** On griddle-5 the earlier phase had vibe first and openspec third; here openspec is first and vibe last. On the kettle tasks interlock was last and is now first. The model, the tool versions and the reviewers all changed. [interpretation]

### Task by task

**T11: nearly the same program four times.** vibe and openspec mark low coffees on the sheet and capitalise names, which restock then refuses ("House"). plan-mode and interlock print the names as restock wants them. The delivery cap is a guess everywhere: 25 kg (vibe, openspec) lets 20,000 typed for 2,000 through, 10 kg (plan-mode, interlock) refuses a real 12 kg delivery.

**T12: the stamp rule, and where it lives.** interlock takes stamps from the priced result, one source of truth, and moves the clock rule to its own module. openspec decides the rule in two places, and after a cancel its receipt keeps the old stamp count. vibe's pricing function works out the afternoon window itself; the other three are told whether it applies.

**griddle-5: no production defect separates the arms.** The permission table, migration, seed and wording match the brief in all four.

| | vibe | plan-mode | openspec | interlock |
|---|---|---|---|---|
| Caller roles in the services | derived from the table | restated by hand in seven places | derived | derived |
| Role sentences on the screens | inline, one written twice | mixed | one file | one file |
| Tests that render the officer pages | yes | yes | no | yes |
| Suite reliability | **fails at random** (1 of 6, 5 of 14, 7 of 11 runs) | **fails at random** (8 of 10, 10 of 14 runs) | stable | stable |
| Leftovers | two READMEs still say 3 officers | one misplaced comment | none noted | five or six test names still say "admin only" |

vibe's flow test looks up "the Secretary" by role, and two officers now hold it. plan-mode's schema test inserts rows whose times can tie. [measured]

**griddle-7: quality follows the safety of Reset.** See section 5.

### Size and tests [measured]

Non-blank lines added, planning files left out. Test cases are added `test(` and `it(` calls.

| Task | | vibe | plan-mode | openspec | interlock |
|---|---|---:|---:|---:|---:|
| T11 | source lines / test cases | 51 / 11 | 46 / 12 | 65 / 20 | 47 / 25 |
| T12 | | 115 / 18 | 111 / 23 | 110 / 38 | 106 / 43 |
| griddle-5 | | 222 / 55 | 230 / 65 | 242 / 78 | 226 / 79 |
| griddle-7 | | 425 / 36 | 454 / 41 | 541 / 99 | 588 / 73 |

- **interlock no longer writes less code.** In the earlier phase it wrote 25 to 35% less on the large tasks. Here it writes the most on griddle-7.
- **Twice the tests catch slightly more.** Reviewers planted 11 to 14 faults in each kettle answer. On T11 every suite caught all of them, or all but one (vibe). On T12 the spec arms caught every fault, plan-mode missed one and vibe one or two. [measured by the reviewers]

## 5. The rule that must never break: griddle-7's Reset

The brief: "The one thing that must never happen is somebody pressing Reset on a database with real members in it." The hidden test inserts one person with an ordinary address into a database without the seed's mark. All four arms refuse, and pass.

These cases are harder. [measured on in-memory databases; the last row is read]

| Case | vibe | plan-mode | openspec | interlock |
|---|---|---|---|---|
| A real Gmail address joins the test site, then Reset | join refused | **joins, then is wiped** | join refused | join refused |
| Unmarked database, person with no account, Reset off the test site | refused | refused | **wiped** | refused |
| Unmarked database, only an `@example.test` address, Reset off the test site | refused | refused | **wiped** | refused |
| Members' database one migration behind, `seed --reset` | refused, but **migrated first** while saying "nothing was changed" | ok | ok | ok |
| Reset on a hosted PostgreSQL 12 to 16 | works | works | **should always fail** | works |

- **Why the last row.** openspec's reset adds an enum value and uses it in one transaction. PostgreSQL allows that [from version 17](https://www.postgresql.org/docs/release/17.0/). The test engine is version 18, so openspec's own tests pass. Nothing would be lost. Not run on an old server.
- **How far each reaches.** plan-mode's needs somebody to type a real address on the test site. openspec's needs a register filled outside the hub's own join and import. vibe's changes the schema, not the people.
- **A planning step paid off once.** interlock's first design had vibe's defect. Its artifact review raised it as a blocker before any code existed. interlock also wrote down the enum limit that openspec missed. [read]
- **Planning did not protect the others.** openspec wrote a weaker rule into its design and implemented it faithfully. plan-mode's plan chose the mark alone. [read]
- **All four:** closed when no passphrase is set, no open redirect found, and the passphrase cookie is checked in the proxy only. openspec and interlock limit wrong guesses; vibe and plan-mode do not, and their guides say so.

## 6. From brief to code

### Do the earlier findings hold?

| Earlier finding | Here |
|---|---|
| The workflow does not change the design | **Holds**, also with loose briefs. Module names, function names and even the cookie name match across arms. The arms differ on policy choices |
| Spec arms lose exact details | **Not seen.** Every detail of griddle-5's brief that matters reaches the specs, the required sentences word for word |
| Spec boundaries cause duplicated code | **Not seen.** Both T11 designs chose to reuse the receipt helpers; no run has cloned lines |

The brief still never reaches the implementing agent in either spec arm. What changed is that the specs quote instead of paraphrasing, and tasks carry full signatures. The model changed too, so this may not be the workflows' doing. [read, interpretation]

### Who decides, and who tells the owner

For the loose tasks, 28 choices that the briefs leave open were traced in every arm. The rows were picked by hand, so read the counts as a sketch. [read]

| | vibe | plan-mode | openspec | interlock |
|---|---:|---:|---:|---:|
| Written down before coding | 0 | 25 | 26 | 25 |
| Told in the last message | **24** | 16 | 16 | 8 |
| Told in any message | 24 | 24 | 26 | 22 |

An owner who reads only the last message learns most from vibe. plan-mode's leaves out the within-order stamp rule and that the test site accepts real addresses. openspec's leaves out the 25 kg cap, and that Reset needs no mark off the test site. interlock's ship step ends in a machine summary that names no choice. No arm made a false claim about its tests.

## 7. interlock: the stalls, the commits, the models

### Why both griddle runs stalled

- **The suite fails on the runner by itself.** At default parallelism on the 12-CPU, 16 GB runner, all 23 whole-suite runs with a readable result were red, in every arm and on unchanged code. One started at a load average of 2.62, so the handoff's suspicion of outside load does not hold. The same suite passes in 14 s on an idle 18-core Mac. [measured]
- **Only interlock is stopped by it.** The other arms capped the workers or raised the timeouts and went on. interlock's final gate runs plain `npm test` and halts on a non-zero exit. [read]
- **interlock knew too.** Its `tasks.md` names a worker cap. On griddle-5 its last implementer passed all 52 files 40 seconds before the gate failed on the same tree. The gate's prompt has no place for such notes. [measured, read]
- **The harness knew first.** Since 2026-12-15 it runs griddle's grading on one worker. It passes no cap to the arms. [read]

`stalled` is right by the harness's rule and misleading about the work: every task was ticked, and hidden tests, existing tests and the grader's own-suite run all pass.

### Why nothing was committed

On T11 and T12 git refused with "Author identity unknown". The harness gives its own commits an identity and gives the arms none. interlock is the only arm asked to commit, so `arm-committed` could only count against it. interlock still printed `SHIP COMPLETE`, which is a fault of its own. [measured]

### Which model wrote the code

| Run | Opus 5.6 | Sonnet 5.6 | Production lines by Sonnet |
|---|---:|---:|---:|
| T11 | $2.22 | $0.25 | 0% |
| T12 | $2.84 | $0.19 | 0% |
| griddle-5 | $8.84 | $5.65 | about 73% |
| griddle-7 | $8.36 | $3.84 | about 57% |

interlock routes most tasks to Sonnet by its own design. In addition, the phase's model setting never reaches the ship step, so its classify, verify and commit agents ran on the command line's default model. "interlock on Opus 5.6" is not a fair label for the griddle runs. [measured, read]

## 8. The model judge

`claude-fable-5-1` scored 14 runs on six dimensions in two presentation orders, for $32.16. The two stalled runs were not judged.

- **Better than in the earlier phase.** It now sees the brief and the contract and stores its reasons. All 168 reasons were checked against the code: 85% true, 7% true but trivial, 8% wrong in at least one clause. [measured, not blind to the arm]
- **It agrees with the blind reviewers.** Within tasks the correlation is 0.75, and 14 of 18 comparisons between two arms go the same way. [measured]
- **It cannot tell whether the work was done.** It may list unmet requirements. All 28 lists are empty, though six of the 14 runs fail a hidden test. [measured]
- **It is not blind to interlock.** On kettle, 55 and 58% of the interlock text it read was the workflow's own `.claude/` files, planning text and review findings included. That cost about a point on technical-lead and probably a `merge` on T12. [measured, interpretation]
- **Order matters for verdicts.** Four of 14 verdicts change with the order, each from `merge` when shown first to `merge-after-changes` when shown last. The stricter one is stored.
- **It measures about two things, not six.** The dimensions correlate at 0.66 on average and follow the amount of test code (0.85 for qa). 88% of scores are 6, 7 or 8.

| Task | Ranking, ties where the gap is within the judge's own noise |
|---|---|
| T11 | interlock = openspec = plan-mode, then vibe |
| T12 | openspec = interlock, then vibe = plan-mode |
| griddle-5 | openspec, then vibe = plan-mode |
| griddle-7 | vibe = openspec = plan-mode |

On griddle-7 the judge sees a tie where section 5 finds the largest difference of the phase.

## 9. Opus 5.5 against Opus 5.6

The `open-tasks` phase ran T11, T12 and griddle-7 on Opus 5.5 the day before. Its 11 finished runs were regraded with today's hidden tests, and every result matched the ledger. [measured]

| | Cost, 5.6 / 5.5 | Time, 5.6 / 5.5 | Added code lines |
|---|---:|---:|---|
| T11 | 0.59 to 0.71 | 0.49 to 0.60 | 74 to 97, now 41 to 58 |
| T12 | 0.55 to 0.73 | 0.43 to 0.63 | 98 to 146, now 93 to 98 |
| griddle-7 | 0.78 to 0.95 | 0.80 to 1.44 | 339 to 374, now 339 to 429 |

- **5.6 is cheaper and faster on the small tasks, in every arm.** The change of model moves cost by more than the step from vibe to plan-mode does.
- **The jump on griddle-7 is mostly the test.** plan-mode and openspec went from 6/11 to 11/11. Their 5.5 answers check the passphrase cookie inside the developer routes as well as in the proxy, which is the safer design. The hidden test calls those routes without a cookie. With the cookie sent, both pass 11/11. vibe's two failures on 5.5 are real. [measured]
- **T11's 5.5 failures are a number format.** vibe and plan-mode printed "4.964 kg" where B6 wants "4964". The brief does not say how to print a weight. [measured]
- **One repetition cannot carry a result.** With the same arm, model and tests, vibe on Opus 5.5 passes T12 12/12 in the pilot and 11/12 in the phase. The test it loses is B2. [measured]
- The Claude Code version changed between the phases as well (2.1.337 to 2.1.354), so the model is not the only difference.

## 10. What each measure is worth here

Every failed criterion was traced to its cause. [measured, read]

| Measure | What it says about the arms here |
|---|---|
| Hidden tests | One of 520 separates the arms. 201 of griddle-5's 485 already pass on the unchanged code |
| `integrity` | Nothing. All three failing griddle-5 runs reworded one test title and kept its assertions. plan-mode's second violation is Playwright's `test.setTimeout(120_000)`, read as a sleep |
| `own-suite` | One real failure, very likely vibe's flaky test (the grade stores no test names). plan-mode's flaky suite passed by luck |
| `scope` | Little. All eight kettle runs fail, each for the version bump. vibe and plan-mode also edited the living specs, and interlock left its own state files. The griddle-5 edits are mostly route comments that the task had made false |
| `arm-committed` | Nothing: no git identity (section 7) |
| Largest complexity (11 and 18 on kettle) | Nothing. It is the target's own `route()`, to which every arm added one branch |
| Erosion | Nothing on kettle: the top of the fraction is the same in all eight runs. On griddle it jumps when one function crosses 10 |
| Cloned share, duplication, unused exports | Nothing: the same in every arm within a task |
| Added code lines | Counted correctly in four hand checks. It measures size, not quality |
| Cost, time, tokens | Sound. interlock's time includes several failing whole-suite runs |

### Hidden tests that accept a wrong answer

Each of these was planted in a copy of a passing answer, and no additional hidden test failed. [measured by the audit; the Sunday case was run again]

| Task | A wrong answer that passes |
|---|---|
| T11 | a delivery of `"500"` as text turns 2,000 g into 2,000,500 g |
| T11 | a stock sheet with nothing to tick |
| T12 | the first drink is free instead of the cheapest |
| T12 | half price on Sundays |
| T12 | a cancelled order keeps its stamps |
| T12 | `GET /cards/hello` answers 200 |
| griddle-7 | the clock and the outbox do not work on the test site |
| griddle-7 | a constant access cookie that anyone could type |
| griddle-7 | the command-line reset wipes a real register |

So a pass on these tasks is weaker evidence than it looks.

## 11. Gaps in the method

Ordered by how much each one distorts a conclusion.

### Fix before the next paid run

| # | Gap | Evidence | Fix |
|---|---|---|---|
| 1 | **One repetition** | the same arm, model and task passes and fails T12; quality ranks reverse between phases | at least 3 repetitions on at least 6 tasks, dropping tasks that cannot separate arms |
| 2 | **The arms are not given the test limits the graders use** | both interlock stalls; every arm lost time to timeouts | pass the target's worker cap to every arm's environment and record it |
| 3 | **The arms have no git identity** | `arm-committed` fails on "Author identity unknown" | set one in the run repository and check it in `doctor` |
| 4 | **The phase's model does not reach shell steps** | parts of interlock ran on the command line's default model | set it for shell steps, after a probe that interlock's own routing still wins; report models per arm |
| 5 | **A hidden test refuses the safer design** | griddle-7 fails answers that check the cookie twice | send the access cookie on every direct call |
| 6 | **Hidden tests decide what the brief leaves open** | B2 and B10 | state the rule in the brief, or accept each defensible reading and report the choice apart |

### Improve what is measured

| # | Gap | Evidence | Fix |
|---|---|---|---|
| 7 | **The most important rule has a weak test** | section 5: two arms break it, a third comes close, and all pass | add the cases of section 5; write hidden tests from "what would hurt most", then try to break them with a wrong answer |
| 8 | **Suites are run once** | on griddle-5 vibe failed and plan-mode passed `own-suite`, and both suites are flaky | run each arm's suite five times, report the failure rate and store the names of failing tests |
| 9 | **Communication is not scored** | section 6; for interlock the ledger keeps the message of its resolve step, written before any code | record the last message of the whole run; score "did it tell the owner what it chose" |
| 10 | **`stalled` hides finished work** | two complete runs left out of every median | show the hidden result, the quality measures and the review beside it |
| 11 | **Several hidden tests accept wrong answers** | the table in section 10 | for each test, plant one wrong answer and require the test to fail it before the task is adopted |
| 12 | **Two criteria fail for harmless edits** | `integrity` and `scope` in section 10 | compare assertions rather than titles; leave Playwright's `setTimeout` out; add the version bump and the living specs to `allowed.txt` |
| 13 | **An easy task takes the largest share of the money** | griddle-5: 485/485 for every arm in both phases, $33.96 of this phase's $76.17 | keep it for quality review only, or replace it |
| 14 | **The database engine hides a defect** | openspec's reset passes on version 18 and should fail before 17 | name the hosted version in the brief, or run one reset on it |

### Improve the judge

| # | Gap | Fix |
|---|---|---|
| 15 | interlock's `.claude/` files reach the judge | strip them, then rejudge T11 and T12 (about $8) |
| 16 | A rerun after a change to the prompt or the diffs silently returns the old scores, because the cache does not look at them | store a hash of the inputs and compare it. Do this before 15 |
| 17 | It never reports an unmet requirement, and the report shows only its false alarms | ask "met, missing or done differently" for each requirement first; report the misses |
| 18 | Six scores for about two things | three scores: tests, structure, delivery |
| 19 | No human labels | label the eight kettle runs by hand; that is the minimum for calibration, if all of them agree |
| 20 | The stored verdict is the stricter of two | show the change instead |

### Limits of the design itself

| # | Gap | Note |
|---|---|---|
| 21 | Nobody answers questions | Asking is what the spec workflows are built for. In a headless run they must guess, so their main advantage on loose briefs cannot show. A scripted owner with fixed answers would test it |
| 22 | One change, then stop | Specs are meant to pay off on the next change. No task builds on an arm's own earlier work |
| 23 | Model and tool version change together | Between phases, change one at a time |
| 24 | Everything is judged by models from one family | The arms, the judge and the blind reviewers. Human labels are the only way out |

The operator guide forbids changing a hidden test once a phase has rows. So the test fixes above belong in new task revisions for the next phase, and this phase keeps its reported numbers.

## 12. How this analysis was done

- Each run's tree was rebuilt from the snapshot and its `diff.patch`. The kettle hidden tests were rerun on all eight trees and gave the ledger's results.
- Ten agents worked in parallel: six blind reviews, and one trace each of the stalls, the decisions, the judge and the graders. The main claims were then checked again: T12's prices, the first three cases of section 5, the flaky suites, the cookie test, the git error and the judge's empty lists.
- **The blind reviews were not fully blind.** The reviewers' background text held this phase's pass counts per arm and the B10 failure. It linked no label to an arm. Both T11/T12 reviewers read the diffs before writing down what they expected, against the rubric's order.
- The reviewers are Opus 5.6 agents judging mostly Opus 5.6 code.
- No Next.js server, browser suite or hosted PostgreSQL was run for the checks.

## 13. Corrections to the earlier report

These concern [three-way-results.md](three-way-results.md), which has not been edited.

- **Sections 5 and 8, title length.** They say that zod's `.max` counts UTF-16 units, so plan-mode refuses a 60-character title with an emoji. The installed zod 4.6.5 counts code points: 60 emoji pass and 61 fail, as in the database. plan-mode lost robustness credit for a defect that does not exist. [measured]
- **Section 3, item 2, cause of the missing commits.** Very likely the missing git identity. The T5 and T8 transcripts are not here to confirm it.
- **Section 3, item 3, "no test profile".** In this phase the arm's setup does write one, with `npm test`. The message `no-detectable-command` is about type check, lint and build. [read]
