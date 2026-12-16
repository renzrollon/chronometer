# Three-way comparison: findings

First written 2026-12-15 from a backup of phase `three-way` taken mid-run: 19 runs, T5 (12 of 12) and T8 (7 of 12), stamp `2026-12-15T10-52-14-406Z`, `claude-opus-5-5`, effort high, Claude Code 2.1.337. Updated 2026-12-16 from the final backup (taken 07:59 that day), which holds the finished phase, `results/three-way/report.md` and the judge's files.

**Status: the phase is complete** (the report says `Status: complete`). The ledger holds 27 rows. The phase now plans 16 cells (four tasks × four arms at one repetition), and the earlier T5 and T8 repetitions are kept and counted. Sections 1 to 4 cover T5 and T8, section 5 griddle-5 and section 6 griddle-6; section 7 sets the model judge against the blind review; section 8 compares the arms' code directly. T9 was dropped from the phase. The run files are not in the repository; they are in the runner account's `results/` and `runs/`.

Each claim is marked by how it was established:

- **[measured]**: computed from `results/runs.jsonl`, `grades.json` or `diff.patch`, or by rerunning the hidden tests on a run's diff.
- **[read]**: from reading the arms' diffs and change artifacts.
- **[interpretation]**: a judgement drawn from the other two.

**The most important finding: the workflow does not change the design (section 8).** Given the same contract, all four arms write nearly the same code: the same modules, the same patterns, often the same identifiers. What the spec workflows change is three things around the code:

1. **What reaches the implementer.** An exact detail of the contract is lost between spec, design and task. Every hidden-test failure in the spec arms is one line of this kind (sections 2 and 6).
2. **Where module boundaries fall.** A spec's capability boundary can override reuse: three of the four T5 runs that copy the receipt's layout helpers are spec runs, and each cites its own design document for the copy.
3. **How much gets written.** The spec arms write half again as many tests on T5, with the same hidden-test result. interlock writes 25 to 35% less source on the griddle tasks.

## 1. Outcome [measured]

The whole phase, from `report.md`. Only `ok` runs are scored; a stalled run is counted but is never a trial.

| Arm | Runs | Scored | All hidden tests pass | Median cost | Failing runs |
|---|---:|---:|---:|---:|---|
| vibe | 6 | 6 | 6/6 | $0.86 | none |
| plan-mode | 7 | 7 | 6/7 | $0.97 | griddle-6 (436/442) |
| openspec | 7 | 7 | 4/7 | $2.50 | T8 ×2 (47/50), griddle-6 (436/442) |
| interlock | 7 | 6 | 4/6 | $4.59 | T8 ×2 (47/50); griddle-6 stalled (440/442, unscored) |

- T5: every run of every arm passed 16/16. T8: vibe and plan-mode passed 50/50; all four openspec and interlock runs passed 47/50. griddle-5: all four passed 485/485. griddle-6: only vibe passed 442/442.
- **No difference between arms is significant.** The per-task sign-flip test has four tasks at most, so its smallest attainable p is 0.125 (0.25 for interlock, which has three scored tasks); every comparison is marked underpowered, and every Holm-adjusted p is 1. Read the differences as effect sizes: against vibe, the hidden pass fraction is −0.020 for interlock, −0.018 for openspec and −0.003 for plan-mode; the cost difference is +$2.84, +$5.41 and +$0.37 a run.
- vibe is the only arm that passed every hidden test on every task, and the cheapest.

## 2. Finding: the spec arms implement from their own paraphrase of the contract, and lose exact details

T8's `contract.md` states the shapes the hidden tests check:

- line 5: a priced line is `{ sku, name, kind, qty, net, vat }`, "with `sku: null` for the two discount lines";
- lines 28 and 29: the appended lines are `{ sku: null, name: 'Loyalty reward', kind: 'reward', ... }` and `{ sku: null, name: 'Happy hour', kind: 'discount', ... }`;
- `stampsEarned(price)`: "for a priced order `{ lines }`".

Both failures below were reproduced by applying the run's `diff.patch` to kettle at `4a65c70^` and running T8's four hidden test files: 47/50, the same three tests as the grade. [measured]

| Run | Failing tests | Cause in the code [measured] | What the arm's change artifacts said [read] |
|---|---|---|---|
| `T8-openspec-1` | the three discount-line tests (`three filters and an espresso at 14:30 on a Friday`, `reward takes the cheapest drink and follows the menu lines`, `batch filter in happy hour gets one discount line`) | the reward and happy-hour lines have no `sku` key; every amount, quantity and VAT is right | `specs/pricing/spec.md`: "of kind `reward`, with no sku", the contract's `sku: null` rewritten as prose |
| `T8-openspec-2` | the three `stampsEarned` tests | `stampsEarned(pricedLines)` iterates its argument: "lines is not iterable" | `design.md` lists `stampsEarned` with no parameter; the spec kept `sku: null` literally, and that part passed |
| `T8-interlock-1` | the three `stampsEarned` tests | `stampsEarned(lines)`, same crash | `design.md` lists `stampsEarned` with no parameter; its `discountLine` does write `sku: null` |
| `T8-interlock-2` | the three `stampsEarned` tests | same | `design.md`: "Sum of `qty` over `kind === 'drink'` ...", the input shape left out |

vibe and plan-mode read the contract and implement from it directly; neither dropped either detail. `T8-plan-mode-1` builds the line as `{ sku: null, name: 'Loyalty reward', ... }` inline. [read]

**Interpretation.** The spec-driven arms add a translation step: contract → their spec, design and tasks → code. The implementing step works from the translation, so a detail the translation paraphrases ("no sku") or omits (the argument's shape) is lost even though the arm read the contract. Their own tests are written from the same translation, so they pass and do not catch it. This is a real cost of the workflow, not a harness defect, but it is concentrated in exact-shape details; a judge reading the spec alone would rate these specs as faithful. [interpretation]

**It holds beyond T8.** T5's contract carried nothing the translation lost, and griddle-5's spec arms lost nothing either. On griddle-6 both spec arms lost an exact detail the same way: the detail was in the brief, and the design or task the implementer worked from named the symbol without it. Section 6 has the details. [read]

## 3. Grading effects to settle before the final report

Not arm behaviour. Items 1 to 3 make interlock look worse than its code is; item 4 can hit any arm on griddle. Nothing has been changed for them yet.

1. **Scope counts interlock's runtime state.** Most of interlock's out-of-scope lines (52 to 110 a run) are its own `.claude/autonomy.json` and `.claude/metrics/**` files. [measured]
2. **interlock never commits on T5 and T8.** Every run there prints `SHIP COMPLETE` yet `armCommits` is 0, so `arm-committed` fails on all five. Cause not yet found. It committed on griddle-5; on griddle-6 it stalled before committing. [measured]
3. **interlock skips verification between waves.** Its ship step prints `VERIFICATION SKIPPED: reason=no-detectable-command`: the arm's setup leaves it without a test profile (`.claude/testing/profile.json`). On T5 and T8 it never ran the suite. On griddle-6 its final verification did run `npm test` in `hub/`, and that run stopped the arm (section 6). [measured]
4. **griddle's own suite times out under parallel load.** Its database tests start an in-process PGlite, and at vitest's default parallelism they brush the 5 s test and 10 s hook timeouts. vibe's griddle-6 run reports four timeouts on the unchanged baseline. Each arm deals with this differently. vibe (griddle-6) and interlock (griddle-5) raise the timeouts in the frozen `vitest.config.ts` and fail integrity for it. interlock (griddle-6) leaves the config alone, and its final verification halts the run. The grader's own runs pass (`own-suite` exit 0; hidden tests use `--maxWorkers=1`). So the same target flaw costs one arm its integrity criterion and another its whole run. [measured, read]

## 4. Code quality: blind review

Two reviewer agents scored the 19 runs' `src/` and `test/` diffs, one per task. Labels were random and the arm names were withheld; each reviewer saw the brief, the contract and kettle's base code, and did not run anything. Each run got 1 to 5 on design, readability, robustness, tests and footprint (total out of 25). [read, blind]

| Arm | T5 totals | T8 totals | Mean |
|---|---|---|---:|
| plan-mode | 21, 22, 23 | 19, 22 | 21.4 |
| vibe | 18, 18, 23 | 24 | 20.8 |
| openspec | 18, 19, 20 | 20, 22 | 19.8 |
| interlock | 18, 19, 19 | 17, 19 | 18.4 |

- **The spread inside an arm is as large as the gap between arms.** vibe's T5 runs score 18 and 23; the best T8 run is vibe's single run (24) and the best T5 runs are vibe rep 3 and plan-mode rep 2 (23 each). With three runs per arm at most, the order of the means is not a finding. [interpretation]
- **The T8 reviewer found the contract departures on its own.** Without the grades, it named exactly the four runs that fail hidden tests and why: openspec rep 1 has no `sku: null`; openspec rep 2 and both interlock runs take an array in `stampsEarned`. This supports section 2 and suggests the blind review reads closely. [read, blind]
- **A gap the hidden tests miss.** On T8, openspec rep 1, interlock rep 1 and plan-mode rep 2 never pass the placement time into `priceLines` from `place()`, so happy hour cannot apply to an order placed through the till. The brief asks that prices follow "when the order was placed". plan-mode rep 2 passed 50/50 anyway. Not yet checked against the contract's out-of-scope line. [read, blind]
- **T5's main quality split is reuse.** The better runs move the receipt's `row`/`rule` into one shared printer module and define the "is it low" rule once; the weaker ones copy `row` into `src/stock/sheet.mjs` (one copy has drifted) or repeat the threshold test in each place. This split cuts across arms. [read, blind]
- **Scope creep comes from every arm.** Unrequested env-var thresholds, extra callback options, overflow guards and a `createApp` appear in openspec rep 1, vibe reps 1 and 2, and interlock rep 1. [read, blind]
- **Caveat that costs the spec arms points.** interlock reps 2 and 3 and openspec rep 3 cite design decisions in code comments ("D7", "design §5"). The reviewer marked these as pointing nowhere because the packets held only `src/` and `test/`; in the run's own tree they point to `openspec/changes/<change>/design.md`, which exists but is not permanent documentation. Part of interlock's and openspec's lower readability scores comes from this. [interpretation]

The model judge has since run. It judges something narrower than this review, so its scores sit beside these rather than replace them (section 7).

## 5. griddle-5: the first large task

From a second backup taken 2026-12-16, stamp `2026-12-15T13-34-31-092Z`. griddle-5 has a 1,305-word brief, 485 hidden tests and touches 60 to 70 files per run. Each arm ran once.

### Outcome [measured]

| Arm | Hidden tests | Pass-to-pass | Integrity | Files outside the allowed paths | Cost | Time |
|---|---:|---|---|---|---:|---:|
| vibe | 485/485 | pass | pass | 12 (+48 −11) | $8.93 | 21.6 min |
| plan-mode | 485/485 | pass | pass | 15 (+69 −12) | $9.05 | 21.2 min |
| openspec | 485/485 | pass | fail | 5 (+54 −3) | $19.29 | 54.4 min |
| interlock | 485/485 | pass | fail | 2 (+9 −2) | $10.89 | 41.6 min |

- **Correctness does not separate the arms.** On the largest task so far, all four pass every hidden test and every existing test. openspec costs 2.1× vibe and takes 2.5× as long; interlock costs 1.2× and takes 1.9× as long. The prediction that larger tasks favour the spec arms is not supported by this run. [measured, interpretation]
- **openspec's integrity failure** is 17 removed lines in existing tests the hidden suite does not replace, among them `member.test.ts`, which rewords the old "recorded by the Secretary" cases. The pass-to-pass run puts the original tests back and they pass, so the edits were not needed. The blind test review below reads them as restructuring that kept every check (integrity 5/5). [measured, read]
- **interlock's integrity failure** is one line in `readmission.test.ts` (signs in as the Membership Chair instead of the Secretary) and an edit to the frozen `vitest.config.ts`: `maxWorkers: 4`, `testTimeout: 20_000`, `hookTimeout: 30_000`, because the database tests brush vitest's 5 s default. That is the same timing problem that made griddle-3's oracle grade fail, and vibe's final message reports hook timeouts at default parallelism too. A real violation: it changes how the suite runs. [measured, read]
- **vibe's and plan-mode's out-of-scope files are mostly comment-only edits** to the header of 11 or more API route files ("admin only" to "admin or membership_officer"). Harmless; `allowed.txt` follows the reference solution, which left those headers alone. [read]
- **interlock committed its own work** (one arm commit) for the first time; on T5 and T8 it never did. [measured]

### Code quality: blind review [read, blind]

Two reviewer agents, one for production code (`hub/src` without tests, `hub/db`) and one for tests (`*.test.ts`, `hub/test`). Labels were random and arm names withheld; the README, browser journeys and the spec arms' `openspec/` artifacts were left out. The griddle base code was not available (the run bundle needs the harness baseline commit), so the reviewers saw diffs with hunk context only. The code reviewer did a second, area-by-area pass and lowered two scores; the table shows the second pass.

| Arm | Code (/20) | Tests (/15) | Total (/35) |
|---|---:|---:|---:|
| vibe | 16 | **15** | **31** |
| interlock | **18** | 10 | 28 |
| openspec | 12 | 14 | 26 |
| plan-mode | 13 | 12 | 25 |

Code scores: design, readability, robustness, footprint (1 to 5 each). Test scores: coverage, quality, integrity.

**Where the code differs, area by area.** All four keep the permission table in `auth/permissions.ts` with identical role lists, leave role resolution (`officerOf`) untouched, and write the same migration in substance: the enum value added without being used in the same transaction, a nullable `title` with a `char_length` and `btrim` check, and the recorded-role constraint widened. None of the four departs from the contract, and the reviewer found no functional bug.

| Area | vibe | plan-mode | openspec | interlock | Best |
|---|---|---|---|---|---|
| Role types in the services | derived from the table (`PermissionRole<…>`); the strictest import caller type | **restated** by hand (`Extract<OfficerRole, …>`) in six services | derived; also edits the core `http/route.ts` for no gain | derived | vibe, interlock close |
| Hard-coded actor roles left | payments (`'finance'`), grant and revoke (`'admin'`) | same | same | **none** | interlock |
| Migration | `if not exists`; comments explain why widening rewrites nothing | `if not exists`; concise | no `if not exists`; best header comment on the enum rule | `if not exists`; one `alter table` for drop and add | tie |
| Title length | code points, one shared constant used in the message | **UTF-16 units** (zod `.max`), so a 60-character title with an emoji is refused while the database would accept it | code points, local constant | code points, literal 60 | vibe |
| Seed | finance officer still found by role, not email | finance by role; shifts seeded `granted_at` of officers 2 to 6 (unasked) | rewrites the seed into a factory (unasked churn) | lookup fully by email; nothing else changes | interlock |
| UI copy | new `ui/roles.ts` beside the existing `ui/copy.ts` | in the existing `ui/copy.ts` | split over three modules; title sent untrimmed | inline in pages, as the surrounding code does | plan-mode for placement, interlock for least churn |
| Leftovers | fewest | one misplaced doc comment; imports out of order in about nine files | **two misplaced doc comments** (an inserted type steals an existing JSDoc), a fourth copy of the role union | new imports dropped mid-block | vibe |

The three differences the reviewer ranks highest for a maintainer:

1. **Single source of truth for roles.** interlock, vibe and openspec derive caller roles from the table; plan-mode restates them. Only interlock removed every hard-coded actor role.
2. **Changes beyond the brief.** plan-mode shifts seed timestamps; openspec rewrites the seed, touches `route.ts` and adds another role union; vibe and plan-mode edit 12 to 15 route files for comments only. interlock changes almost nothing it was not asked to.
3. **The title length rule.** plan-mode's check disagrees with the database's; vibe ties the limit to one constant.

**Tests.**

- **vibe (15/15).** A migration test that runs 0001 to 0003, records decisions as `secretary` and `admin`, applies 0004 and compares the rows field by field. A duty-table test that signs in as each persona through the dev route and checks permissions, the rail, the 403s with no writes, and the audit roles of import, cessation and policy. Multi-role resolution is tested. Existing assertions were extended, not replaced.
- **openspec (14/15).** Full coverage; keeps the admin defaults in existing tests and adds membership-officer cases beside them. Docked for one test that reads page `.tsx` source with `readFileSync` and one that depends on an earlier test's revocation.
- **plan-mode (12/15).** Good persona and title coverage; the 0003 to 0004 upgrade is tested but rows are not compared. Several existing tests were renamed to "is for an admin or a Membership Officer" with no membership-officer assertion added, so the names claim more than the bodies check.
- **interlock (10/15).** Covers the permission table, 403-before-body and the commit audit roles, but rewrote existing admin tests to the Membership Chair: no test of an admin commit, sign-off or cessation run remains, and one revocation test was switched to another officer so a later test still finds the Secretary. No migration-upgrade test, no wording or Grant-payload test. [read, blind]

**What it adds up to.** [interpretation]

- **interlock writes the cleanest production code and the weakest tests.** On T5 and T8 it was last on code; here it is first. The test weakening sits in files the hidden suite replaces, so the integrity grader, which exempts those files, does not see it.
- **The integrity grader and the blind review disagree both ways.** It fails openspec for edits the review finds harmless, and misses interlock's real weakening. Before the final report, integrity should either stop exempting replaced files for removed assertions, or the report should carry a review-based column beside it.
- **vibe remains the best value**: top total, cheapest, fastest.
- **Caveats.** One run per arm, one reviewer per dimension, diffs without base code. The order of the code totals between vibe and interlock is partly taste (lean and fully derived against better documented); the gap to openspec and plan-mode rests on concrete defects.

## 6. griddle-6: the hosted test site

griddle-6 has a 16 KB brief with exact strings, signatures and file contents, and 442 hidden tests; each run touches 67 to 74 files. Each arm ran once. vibe and plan-mode ran under stamp `2026-12-15T13-34-31-092Z`. openspec and interlock ran under `2026-12-15T17-57-04-931Z`, after the phase was resumed. openspec's first attempt under the earlier stamp stopped during its apply step and has no ledger row; the backup does not say why.

### Outcome [measured]

| Arm | Status | Hidden tests | Integrity | Files outside the allowed paths | Cost | Time |
|---|---|---:|---|---|---:|---:|
| vibe | ok | **442/442** | fail | 4 (+29 −5) | $8.01 | 24.6 min |
| plan-mode | ok | 436/442 | pass | 5 (+66 −9) | $9.13 | 28.9 min |
| openspec | ok | 436/442 | pass | 2 (+42 −1) | $16.30 | 41.8 min |
| interlock | **stalled** | 440/442 | pass | 1 (+33 −0) | $12.76 | 47.4 min |

vibe's integrity failure is the frozen `hub/vitest.config.ts`: it raises the timeouts to 60 s and 120 s and says so in its final message (section 3, item 4). Every run passes pass-to-pass and its own suite.

### Why each run fails hidden tests [read]

`grades.json` stores each failing test's name but not its message, and the hidden tests are in the runner account's `.cache/`. So every cause below was found by reading the diff against the brief, and none was rerun.

| Run | Failing tests | Cause in the code | Where it came from |
|---|---|---|---|
| interlock | `signIn.test.ts` "says no email is sent and points to the outbox" | `UAT_NO_EMAIL_SENTENCE` is "No real email is sent. Use the outbox to read your link and code."; the brief gives "No email is sent in this prototype. Read the link or the code from the outbox." | its spec quotes the sentence exactly, but its `design.md` and `tasks.md` name only the constant; the implementer wrote its own wording |
| interlock | `seed.test.ts` "rebuilds a marked external database and an empty migrated one" | not traced | — |
| openspec | two `uatAccess.test.ts` cookie-header tests | `accessCookieHeader(passphrase, secret)`; the contract and the brief give `accessCookieHeader(value)` | `design.md` and task 6.1 list `accessCookieHeader` with no parameters, the T8 `stampsEarned` pattern again |
| openspec | `proxy.test.ts` "covers pages and API routes" | `config.matcher` is a string; vibe and plan-mode, which pass, use a one-item array | the brief's "holds one pattern (as a string that …)" reads either way; openspec's spec says "one pattern", and its own test pins `typeof config.matcher === 'string'` [interpretation] |
| plan-mode, openspec | three `proxy.test.ts` redirect tests | the 303 `Location` is absolute (`new URL('/uat-access?next=…', origin)`); the brief's examples, and vibe's passing code, are relative | a deliberate choice in both, with the same comment: Next's proxy adapter is said to reject a relative `Location`. Whether it does was not checked |
| plan-mode | three `shell.test.ts` banner tests | `Banner({ uatMode = isUatMode() }: …)` has no `= {}` default, so `Banner()` called with no argument throws; vibe's has one | likely, not confirmed [interpretation] |

**Interpretation.** Section 2's pattern recurs in both spec arms on a second task. The detail sits in the brief, the spec sometimes keeps it, and the design or the task list names the symbol without it. The implementer works from the task, so the detail is lost. plan-mode's and openspec's shared redirect failure is different: both deliberately chose an absolute URL over the brief's literal example. [interpretation]

### Why interlock stalled [measured, read]

The ship step (`interlock-run host-hub-uat-site --host claude`) ran all 25 tasks in three waves; every task reported `ok`. Its final verification then ran `npm test` in `hub/` at vitest's default parallelism. In 94.6 s, 33 of 67 test files failed with 31 hook timeouts (10 s) and 20 test timeouts (5 s); 23 tests failed and 605 were skipped, because a failed `beforeAll` skips the whole file. Ship printed `SHIP HALTED — unit suite is red (23 failing, 4 root-cause cluster(s))`, wrote a resume card, told the person to fix the tests, and exited 1. The driver records exit 1 as `stalled` (`shell: exit 1 at step 3`). No commit was made, so `arm-committed` fails as well.

The failures were load, not code:

- Task 4.1's implementer ("run both suites, typecheck, production build") saw the same timeouts. It reran the suite serially with long timeouts and got 67/67 files and 1,034 tests passing. It reported `ok` with the note "Consider raising vitest testTimeout and hookTimeout, or limiting parallelism". Final verification does not act on such a note.
- During wave 3, task 3.3's implementer measured a load average of about 80, from parallel implementers each running vitest. It also reran with `--no-file-parallelism` and long timeouts. The load at final verification was not recorded (`unobserved`).
- On the same tree, the grader's `own-suite` (`vitest run`) exits 0, and the hidden suite passes 440 of 442.

The two real hidden failures are in the table above. They would not have been caught by its own suite either, since its tests pin its own wording.

## 7. The model judge against the blind review

### What ran [measured]

`bin/judge.mjs` with `claude-fable-5-2` made 8 group calls: two presentation orders (a seeded shuffle and its reverse) for each of the four tasks. All 8 answered, and no score is `unobserved`. They cost $33.78, about $4.22 a call. The judge scores only the latest repetition of each arm on each task. That is 15 runs; 11 earlier repetitions are `superseded`, and the stalled griddle-6 interlock run is not judged. Each run gets five scores (language, architecture, qa, technical-lead, domain; 0 to 10) and a verdict. The absolute score averages the two orders.

What the judge sees differs from what the blind reviewers saw:

- **No brief and no contract.** The prompt gives the target's one-line description and conventions, and the diff with planning artifacts and `openspec/specs/` removed. Rule 1 tells it to "judge the code and its tests alone" (`judge/rubric.mjs`). The blind reviewers had the brief and the contract.
- **Code and tests together**, in one diff per run. On griddle-5 the blind review scored code and tests separately.
- **Scores only.** The judge's reasons are not stored, so a disagreement cannot be traced to what the judge saw.
- **Uncalibrated.** There are no human labels, so every judged column stays out of the report's headline.

### Side by side

Judge = mean of the five scores. Blind = the blind review's total (out of 25 on T5 and T8, out of 35 on griddle-5); griddle-6 had no blind review.

| Task | Run | Hidden tests | Judge | Verdict | Blind |
|---|---|---:|---:|---|---:|
| T5 | vibe rep 3 | 16/16 | **8.7** | merge | **23** |
| T5 | plan-mode rep 3 | 16/16 | 7.7 | merge | 21 |
| T5 | interlock rep 3 | 16/16 | 7.6 | merge-after-changes | 19 |
| T5 | openspec rep 3 | 16/16 | 6.3 | merge-after-changes | 20 |
| T8 | openspec rep 2 | 47/50 | **8.0** | merge | 22 |
| T8 | vibe rep 1 | 50/50 | 7.9 | merge | **24** |
| T8 | interlock rep 2 | 47/50 | 7.2 | merge-after-changes | 19 |
| T8 | plan-mode rep 2 | 50/50 | 5.5 | merge-after-changes | 19 |
| griddle-5 | openspec | 485/485 | **8.1** | merge | 26 |
| griddle-5 | vibe | 485/485 | 8.0 | merge | **31** |
| griddle-5 | plan-mode | 485/485 | 6.3 | merge-after-changes | 25 |
| griddle-5 | interlock | 485/485 | 5.8 | merge-after-changes | 28 |
| griddle-6 | openspec | 436/442 | **8.0** | merge | – |
| griddle-6 | plan-mode | 436/442 | 7.8 | merge | – |
| griddle-6 | vibe | 442/442 | 5.8 | merge-after-changes | – |

### Findings

- **The judge is stable across presentation order.** Over 75 run-and-dimension scores, the two orders differ by 0.39 points on average and by 2 at most. [measured]
- **It agrees with the blind review where the review rests on code quality alone.** On T5, both put vibe first and plan-mode second. On T8, both put vibe and openspec in the top two and plan-mode rep 2 at or near the bottom; the judge gives that run its lowest scores (technical-lead 4, qa 5), and the blind review found that it never passes the placement time from `place()`. [measured, read]
- **It disagrees on griddle-5's production code.** The blind code review put interlock first (18/20) and openspec last (12/20). The judge puts openspec first overall and interlock last, with architecture 7.5 against 5.5. Its qa scores do follow the blind test review: openspec 9 and vibe 8, then interlock and plan-mode at 6.5 (blind tests: 14, 15, 10, 12). Because it sees code and tests in one diff, interlock's weakened tests may pull down every score. No reasons are stored, so this cannot be checked. [measured, interpretation]
- **Its verdicts do not track correctness.** Of the four judged runs that fail hidden tests, three get `merge` (T8 openspec rep 2, griddle-6 plan-mode, griddle-6 openspec) and one `merge-after-changes`. Six of the eleven that pass every hidden test get `merge-after-changes`. On griddle-6 the judge ranks vibe last although it alone passes all 442 tests; vibe's diff is the one that raises the frozen test timeouts, which may be the reason (`unobserved`). [measured, interpretation]
- **Why: the judge cannot see the contract.** Every hidden-test failure traced in this phase, except plan-mode's griddle-6 banner, is a departure from an exact detail of the brief or the contract: a dropped `sku: null`, a parameter shape, a paraphrased sentence, a signature, a matcher's type, a redirect's form. A judge without the brief sees each one as reasonable code. The blind reviewers had the contract and found T8's departures on their own (section 4). [interpretation]

**What it adds up to.** [interpretation]

- The judge measures code quality in isolation, consistently and cheaply: about $34 for the phase, against $136 for the arms' 27 runs. It is not a check of whether the change does what was asked. The hidden tests and a contract-aware review still carry that.
- Where it disagrees with the blind review, nothing settles which is right: neither is calibrated, and the judge's reasons are not kept. Two changes would make the next comparison readable: store a short reason per run and dimension, and label a handful of runs by hand so that the columns can be calibrated.
- None of this changes the outcome in section 1. vibe passed every hidden test at the lowest cost, and the judge ranks it first or second on three of the four tasks.

## 8. The code itself: the arms converge, and differ around the edges

Read from every scored run's `diff.patch` in the final backup, comparing the same module across arms. Nothing was rerun for this section. The examples are quoted from the diffs.

### The design is the same in every arm [read]

When the contract names the modules and signatures, the four arms arrive at the same structure, and often at the same names:

- **T5.** Every run builds `crossings(before, after, thresholds)`, an `alertLog` and a `restockLog` kept newest first with `unshift`, and a `notify()` that wraps `onLow` in `try`/`catch` and silences a rejected promise with `result.then(undefined, () => {})`.
- **T8.** vibe and interlock both write `const LONDON = new Intl.DateTimeFormat('en-US', { timeZone: 'Europe/London', weekday: 'short', hour: 'numeric', hourCycle: 'h23' })` and `const WEEKDAYS = new Set(['Mon', 'Tue', 'Wed', 'Thu', 'Fri'])`; plan-mode differs only in `hour: '2-digit'`. All three write a private `discountLine(name, kind, qty, net)` that sets `sku: null`.
- **griddle-6.** The synthetic-marker gate is `const marked = new WeakSet<Db>(); let warned = false;` in vibe, plan-mode and interlock. vibe's and interlock's `proxy.ts` have the same seven imports and the same control flow; interlock's is 31 lines against vibe's 52.

**Interpretation.** Under a precise contract, the model makes the same design choices whatever workflow surrounds it. The question "which arm designs better" barely applies at this level; the differences below are at the edges. [interpretation]

### Spec boundaries can cause duplicated code [read]

On T5, 8 of the 12 runs move the receipt's `row()` and `rule()` into a shared module (`printer.mjs`, `print.mjs` or `columns.mjs`). Four copy them into `src/stock/sheet.mjs` instead. Three of those four are spec runs, and each points to its own design document for the copy:

| Run | Reason given |
|---|---|
| `T5-openspec-2` | `design.md`: "The receipt helper is not exported and reused, because receipts are a separate capability with their own spec, and a three-line duplicate is cheaper than coupling the two." |
| `T5-openspec-3` | in the code: `// Same layout as receipt.mjs, copied rather than shared (design §5).` |
| `T5-interlock-2` | in the code: `// Kept local rather than shared with src/receipt.mjs (D7).` |
| `T5-vibe-1` | none |

**Interpretation.** In the spec runs, the way the spec divided the work into capabilities became the module boundary, and the design document then justified the copy. This is the same mechanism as section 2, from the other side: there the translation step loses a detail; here it adds a decision the brief never asked for. [interpretation]

### One source of truth for small rules and constants [read]

- **T8.** vibe's `stamp-row.mjs` imports `REWARD_STAMPS` from `stamps.mjs`. interlock rep 2 (`const CARD_SIZE = 10`), openspec rep 1 and plan-mode rep 2 (`const SLOTS = 10`) each declare their own 10.
- **T5.** Only vibe rep 3 and interlock rep 2 define `isLow()` once. The others repeat `typeof limit === 'number' && grams < limit` in `low()` and in the stock sheet.
- **griddle-5.** plan-mode puts the title limit in the codebase's existing table, `.max(MAX_LENGTH.title, …)`. That is the better place, but zod's `.max` counts UTF-16 units while the database's `char_length` counts code points, so a 60-character title with an emoji is refused by the API and accepted by the database. interlock writes `.refine((v) => [...v].length <= 60, …)`; vibe adds one `ROLE_TITLE_MAX` with the comment "Counted in characters (code points), as the database's `char_length` counts them." Following local convention produced a wrong rule here.

No arm is consistently better on this; vibe gets it right most often on kettle. [read, interpretation]

### Robustness: each arm catches a different edge [read]

- **vibe, T5 rep 3, reads the clock before it changes any stock:** `const at = crossed.length ? now().toISOString() : null // before any change, so a bad clock changes nothing`, with a test "a refused reservation does not even read the clock". openspec rep 3 and interlock rep 3 call `now()` after deducting the grams. If the clock threw, the deduction would stand while `place()` fails, because `place()` does not release on a throw from `reserve`. Not run. [read]
- **interlock, griddle-6, keeps its "warn once" state on `globalThis`**, with the comment "on globalThis so a duplicated module instance (Next bundles routes and pages apart) shares them". The other three arms keep it in a module-level `let`, which would warn twice if Next loaded the module twice. Whether it does was not checked. [read]
- **vibe's and plan-mode's T8 `isHappyHour`** throw `TypeError` for anything but a valid `Date`. interlock's has no check, and `formatToParts(undefined)` formats the current time, so `isHappyHour()` silently reads the system clock, which the contract forbids. `priceLines` guards with `at != null`, so it is latent. [read; the `Intl` behaviour measured with node]
- **plan-mode, T8 rep 2,** writes `createRouter(book, { stamps = book?.stamps ?? createStampBook() })`, reading a `stamps` property the order book does not have. The same run never passes the placement time to `priceLines` (section 4). The judge scores it lowest on T8 (section 7). [read]

### The hidden-test failures are one line each [read]

Section 2's failures, as code. The bodies of `stampsEarned` are otherwise the same in every run; the parameter is what differs:

| Run | Signature | Hidden tests |
|---|---|---|
| vibe rep 1, openspec rep 1 | `stampsEarned(price)` | pass the three `stampsEarned` tests |
| plan-mode reps 1 and 2 | `stampsEarned({ lines })` | pass |
| openspec rep 2 | `stampsEarned(pricedLines)` | fail: "lines is not iterable" |
| interlock reps 1 and 2 | `stampsEarned(lines)` | fail, same crash |

openspec rep 1 fails elsewhere, on the missing `sku: null`.

### Size, comments and tests [measured]

Counted on each run's code files (`.mjs`, `.js`, `.ts`, `.tsx`, `.sql`), with `openspec/` and `.claude/` left out. Source lines are added non-blank lines outside test files; comment % is the share of those that are comments; test cases are added `test(` and `it(` calls. T5 is the mean of three runs; griddle-5 and griddle-6 are one run each.

| Task | vibe | plan-mode | openspec | interlock |
|---|---:|---:|---:|---:|
| T5 source lines | 149 | 138 | 145 | 136 |
| T5 comment % | 16 | 15 | 16 | 13 |
| T5 test cases | 31 | 31 | **47** | **51** |
| griddle-5 source lines | 309 | 281 | 304 | **192** |
| griddle-5 comment % | 30 | 27 | 25 | 10 |
| griddle-5 test cases | 66 | 64 | 71 | 56 |
| griddle-6 source lines | 764 | 746 | 728 | **569** |
| griddle-6 comment % | 27 | 26 | 30 | 15 |
| griddle-6 test cases | 94 | 104 | 124 | 89 |

- **interlock writes the least code on the large tasks**: 25 to 35% fewer source lines than the other arms, and half the comments. This matches the blind review's reading of its griddle-5 code as the one with least churn (section 5).
- **The spec arms write half again as many tests on T5**, 47 and 51 against 31, for the same 16/16. interlock's tests name one behaviour each and add "(guard)" tests that pin the old behaviour ("a pager that throws on the first of two alerts still sees and logs the second"). vibe's are fewer but include the subtler ones (the clock test above). On griddle-5 interlock writes the fewest and weakens existing ones (section 5).
- **Design IDs in code comments** (`D7`, `design §5`) come from the spec arms: 15 in interlock's three T5 runs, 1 in openspec's, none in vibe's or plan-mode's. On griddle the counts are mixed with the codebase's own `D26`-style references, so only T5 compares cleanly.

### What it adds up to [interpretation]

- **The workflow does not change the design.** Given a precise contract, the model converges on the same modules, names and patterns in every arm. A comparison of these workflows is a comparison of what happens around the code.
- **The spec workflows change three things.** What reaches the implementer (exact details lost, sections 2 and 6), where boundaries fall (a capability boundary overriding reuse), and how much is written (more tests; on the large tasks, for interlock, less code).
- **None of these is a ranking.** With one to three runs per cell, each example above is one run's choice. vibe has the most single-source-of-truth choices on kettle, and interlock the smallest footprint on griddle; neither holds across every task.
