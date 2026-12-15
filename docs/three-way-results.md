# Three-way comparison: interim findings

Written 2026-12-15 from a backup of phase `three-way` taken mid-run: 19 runs, T5 (12 of 12) and T8 (7 of 12), stamp `2026-12-15T10-52-14-406Z`, `claude-opus-5-5`, effort high, Claude Code 2.1.337.

**Status: interim. The phase is still running at one repetition** (rep 2 and 3 exist for T5 and T8 only). Sections 1 to 4 cover T5 and T8; section 5 covers griddle-5. griddle-6 is still running, and T9 has been dropped from the phase. The run files are not in the repository; they are in the runner account's `results/` and `runs/`.

Each claim is marked by how it was established:

- **[measured]**: computed from `results/runs.jsonl`, `grades.json` or `diff.patch`, or by rerunning the hidden tests on a run's diff.
- **[read]**: from reading the arms' diffs and change artifacts.
- **[interpretation]**: a judgement drawn from the other two.

## 1. Outcome so far [measured]

| Arm | Runs | All hidden tests pass | Avg cost | Avg time |
|---|---:|---:|---:|---:|
| vibe | 4 | 4/4 | $0.85 | 3.0 min |
| plan-mode | 5 | 5/5 | $0.97 | 3.5 min |
| openspec | 5 | 3/5 | $2.35 | 6.9 min |
| interlock | 5 | 3/5 | $4.42 | 12.8 min |

T5: every run of every arm passed 16/16. T8: vibe and plan-mode passed 50/50; all four openspec and interlock runs passed 47/50.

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

**Open question.** Whether this holds beyond T8. T5's contract carried nothing the translation lost. Check T9 and the griddle tasks for the same pattern before generalising.

## 3. Grading effects to settle before the final report

Not arm behaviour; each makes interlock look worse than its code is. Nothing has been changed for them yet.

1. **Scope counts interlock's runtime state.** Most of interlock's out-of-scope lines (52 to 110 a run) are its own `.claude/autonomy.json` and `.claude/metrics/**` files. [measured]
2. **interlock never commits.** Every run prints `SHIP COMPLETE` yet `armCommits` is 0, so `arm-committed` fails on all five. Cause not yet found. [measured]
3. **interlock verifies nothing.** Its ship step prints `VERIFICATION SKIPPED: reason=no-detectable-command`: the arm's setup leaves it without a test profile (`.claude/testing/profile.json`), so it never runs the suite. [measured]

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

The model judge (`bin/judge.mjs`, pairwise and blind, in the runner account) has not been run yet; its scores replace these once it has.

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
