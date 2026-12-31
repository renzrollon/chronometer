# Code quality: what is measured, and what it means

Hidden tests say whether a run's code works. This page is about the other question: what the code is like. It lists each measure, how to check one by hand, the published work behind the choice, and what the numbers cannot tell you.

Two things look at quality:

- **Computed measures** of the code a run added. They cost nothing and can be repeated.
- **A model judge** that scores six dimensions, `design` among them. It costs money, and nobody has yet checked it against people (see [The judge](#the-judge)).

No measure here is a verdict. A run that did less of the task adds fewer lines, so read every number beside the run's hidden result.

## What is measured

The measures cover production code only: `.js`, `.mjs`, `.cjs`, `.jsx`, `.ts`, `.mts`, `.cts` and `.tsx` files, outside `node_modules`, outside any `test` or `tests` folder, outside `*.test.*` and `*.spec.*` files, and outside the planning files a workflow writes.

| Measure | What it is | Compared between arms |
|---|---|---|
| Added code lines | added lines that hold code; blank lines and comment lines do not count | yes |
| Touched functions | functions that own at least one piece of an added code line | no |
| Cyclomatic complexity | 1, plus 1 for each place where the function can branch. Shown as the largest value, and as the number of touched functions above 10 with how many were above 10 before | no |
| Cognitive complexity | SonarSource's count of how hard a function is to follow; a branch inside a branch costs more. Shown as the largest value and the number above 15 | no |
| Erosion | the share of the complexity a run added that went into functions above 10 | yes |
| Cloned added lines | added lines that lie inside a copied block, as a count and as a share of the added lines | yes |

Three measures are compared with `vibe`: added code lines, erosion and the cloned share. They were fixed before `open-tasks` had a row. They are three so that a phase of nine tasks can still reach a result: three arms on three measures are nine tests, and the smallest adjusted p-value is 0.035. All six pairs of arms would be eighteen tests and could never go below 0.070, so a pair without `vibe` shows a difference and an interval and no p-value.

A phase under version 2 of the graders' rules (`graderRules: 2` in its file, as in `fair-tasks`) compares a fourth measure: the share of small planted faults that the arm's own tests notice. It describes the tests a run wrote, not its code. At most 40 faults are planted in a run, or one at every site when the phase says `everyFaultSite`. Three arms on four measures are twelve tests, and for nine tasks the smallest adjusted p-value is 0.047. All six pairs would be twenty-four tests and could never go below 0.094. `fair-tasks` has six tasks at most, and there it is at least 0.375, so in that phase these comparisons show the size of a difference and can never be significant. Its main comparison is a separate one ([the plan](fair-tasks-plan.md)).

A phase that names its plain side (`plainArms` in its file, as in `spec-backed-4`) makes none of these tests against `vibe`: with four tasks they could not go below 0.125. The report describes every pair of arms and tests two sides instead, the spec workflows against plain prompting, by dealing the runs again inside each task. The share of planted faults noticed decides. Erosion, the cloned share and the faults found in a review stand beside it, corrected together with the test of the living specs. The harness does not count those faults: it reads them from a frozen list, and they are not the [reviewed problems](#reviewed-problems) below. [The plan](spec-backed-4-plan.md) has the rules.

For `three-way` the rows came first and the measures second. Its comparisons carry the label `chosen afterwards`, and the cloned share was picked with copied helpers already seen in that phase.

The three older criteria, `duplication`, `unused-exports` and `complexity`, are whole-tree numbers. They stay as they were, so stored runs still read the same.

## Check one by hand

A run's numbers are in its `grades.json`, under `change-complexity` and `change-duplication`. The `detail` text gives the counts in words. The code is in `diff.patch` beside it.

**Added code lines.** In `diff.patch`, count the lines that start with `+` in production files. Leave out the `+++` header lines, blank lines and lines that hold only a comment. The middle lines of a template literal count.

**Touched functions.** For each added code line, find the innermost function around each word of it. `return rows.map(row => row.id)` touches two: the callback and the function around it. A function from which lines were only removed is not touched.

**Cyclomatic complexity.** Start at 1. Add 1 for each `if`, `? :`, loop, `case`, `catch`, `&&`, `||`, `??`, `?.` and default value. `default:` and `else` add nothing. A function inside another is counted on its own.

**Erosion.** Take each touched function.

1. Its mass is its cyclomatic complexity times the square root of its code lines. Its code lines include those of the functions inside it.
2. Its added mass is the mass now less the mass before the run, and never below 0. A new function had no mass before.
3. Erosion is the added mass of the functions above 10, divided by the added mass of all of them.

Example: a run adds a function of complexity 12 with 36 code lines, and one of complexity 2 with 16. The masses are 12 × 6 = 72 and 2 × 4 = 8. Erosion is 72 / 80 = 0.9.

Erosion is absent, not 0, when a run touched no function or added no complexity. The report says which.

**Cloned added lines.** Look for the added block elsewhere in the tree. `jscpd` reports a copy from 5 lines and 50 tokens on (its defaults). An added line counts once, however many copies it has. Code that was already duplicated before the run does not count.

## How erosion differs from the published measure

The measure comes from SlopCodeBench. There, a model wrote the whole codebase itself, step by step, and the share is taken over all of its functions.

Here a run edits code that others wrote. With the published definition, one added line in an old function of complexity 25 would give the run nearly all of that function's mass. Erosion would then say which old function a task leads to. So only the mass a run **added** counts. For new functions the two definitions agree.

A function's earlier version is found through the code the run left unchanged, so a rename, a new signature or a new indentation keeps it. A run that makes a function simpler earns nothing in erosion; it shows in the largest value and in the count above 10.

## What the research says

Three investigators searched on 2026-12-18. The marks say how well each source was checked:

- **fetched again**: opened a second time by the session that wrote the design;
- **read once**: read by one investigator;
- **unconfirmed**: the publisher's page could not be opened.

### Size

| Source | Shows | Does not show | Mark |
|---|---|---|---|
| Cynthia, Muttakin, Roy, [arXiv 2601.20109](https://arxiv.org/abs/2601.20109) | over 1,210 merged agent pull requests, differences in issue counts "largely disappear after normalizing by code churn" | that size itself is bad | fetched again |
| Chowdhury, Uddin, Holmes, [arXiv 2205.01842](https://arxiv.org/abs/2205.01842) | method size predicts later changes and bugs, over 785,000 Java methods | the same for JavaScript or for model-written code | read once |
| Landman et al., ICSME 2014 | complexity and lines are only moderately related per method, and strongly once summed per file | which of the two matters more | read once |

This is why size stands first in the table and is a result of its own. The other compared measures are shares, so a small change does not win them by being small.

### Complexity

| Source | Shows | Does not show | Mark |
|---|---|---|---|
| Muñoz Barón, Wyrich, Wagner, [arXiv 2007.12520](https://arxiv.org/abs/2007.12520) | cognitive complexity goes with the time people need to understand a snippet (r about 0.54) | the effect apart from size; the study does not control for it | read once |
| Lavazza et al., J. Syst. Softw. 2023 | reported to find cognitive complexity no better than older measures | anything we could check ourselves | unconfirmed |
| SlopCodeBench, Orlanski et al., [arXiv 2603.24755](https://arxiv.org/abs/2603.24755) | erosion tells runs of one model apart: a quality prompt lowered it by 34, 45 and 58 percent on three models. Its abstract says "up to a third" for erosion and verbosity together, which its own section 3.4 exceeds | the same on small changes in code that others wrote; it was measured on whole Python codebases | fetched again |

### Duplication

| Source | Shows | Does not show | Mark |
|---|---|---|---|
| SlopCodeBench (above) | its verbosity measure counts clone lines and also fell under the quality prompt | the effect of clones alone | fetched again |
| Juergens et al., [arXiv 1701.05472](https://arxiv.org/abs/1701.05472) | clones do harm when a later edit misses a copy | that every clone is harmful; this is disputed | read once |

### What computed measures miss

| Source | Shows | Does not show | Mark |
|---|---|---|---|
| MaintainCoder, Wang et al., [arXiv 2503.24260](https://arxiv.org/abs/2503.24260) | "static metrics fail to accurately reflect maintainability and even contradict each other"; changing the code later is a better test | a cheap replacement | fetched again |
| Hasan, Rabbi, Zibran, [arXiv 2601.21102](https://arxiv.org/abs/2601.21102) | accepted and rejected agent pull requests look alike on complexity, lint issues and security checks | what does separate them | read once |
| METR research note, 2026-03-10 | maintainers would not merge about a quarter of the agent patches that pass the tests; code quality is one reason | how large a part quality plays | fetched again |

### Model judges

| Source | Shows | Does not show | Mark |
|---|---|---|---|
| GoodCodeBench, Liu et al., [arXiv 2612.07307](https://arxiv.org/abs/2612.07307) | three judges with the surrounding code grade six dimensions; 91.4 percent of patches passed the tests and 48.9 percent passed every judge | that the judges agree with people on design | fetched again |
| Jin, Chen, [arXiv 2603.00539](https://arxiv.org/abs/2603.00539) | judges given the requirements reject correct code more often, and more so when asked to explain and fix | how often that happens here; the report counts it | read once |
| CodeJudgeBench, [arXiv 2507.10535](https://arxiv.org/abs/2507.10535) | comparing candidates works better than scoring one alone, and the order shown changes the answer | an order that is neutral | read once |
| Shi et al., [arXiv 2511.10865](https://arxiv.org/abs/2511.10865) | a rubric of concrete items raises agreement with people (kappa 0.29 without, 0.57 with) | the same for this rubric | read once |
| Mittal et al., [arXiv 2603.24586](https://arxiv.org/abs/2603.24586) | judges misalign with developers on most quality criteria and favour longer answers | by how much here; the report shows whether scores follow size | read once |
| Saad et al., [arXiv 2511.20933](https://arxiv.org/abs/2511.20933) | models are brittle on coupling when the question is open | the same for closed checks | read once |
| Rajan, [arXiv 2511.16708](https://arxiv.org/abs/2511.16708) | one call per dimension gave no gain | – | read once |

No study was found that checks a model judge against people on the design of a whole patch.

## The judge

The judge scores `language`, `architecture`, `qa`, `technical-lead`, `domain` and `design` from 0 to 10. It reads the diffs, the task's brief and contract, and the original version of each source file that changed. It gives one short reason per score, with a line of the diff, and the harness checks that the line exists.

It also lists the requirements it thinks a run missed. That list is information only. Hidden tests stay the measure of correctness.

The report shows four checks on the judge itself that need no person: how often its two orders agree, how often a reason points at a real line, how often it claims a missed requirement on a run that passed every hidden test, and whether its scores follow the size of a change.

A judged column enters the headline only after people have labelled runs. Its agreement must be at least 0.8, and the lower bound of that agreement at least 0.6. That takes 8 labelled runs or pairs when all agree, 12 with one miss and 16 with two.

## Reviewed problems

`node bin/review.mjs <phase id | phase.json> --ceiling-usd <n>` reviews each arm's latest scored run of a task. One call gives a verdict on each item of the task's checklist and lists concrete problems. A second call tries to disprove each problem, by a line of the code or by a test (a probe). The harness sets the status and writes `review.json` in the run directory. It gives no score.

It spends money only when run without `--dry-run`, which counts the answers and the calls and sends nothing. A paid review needs `--ceiling-usd`. Probes run only where `CHRONOMETER_DISPOSABLE_RUNNER=1`. Elsewhere they are stored, and the same command run there later runs them.

Each problem has one of six statuses:

| Status | Meaning |
|---|---|
| `dropped` | It has no valid checklist item or basis, no valid place, or is outside the change with no checklist item. |
| `refuted` | The second reader gave a reason and a line of the code against it. |
| `shown` | Its probe ran; a test failed by assertion and none failed in another way. |
| `not-shown` | Its probe ran and every test passed. |
| `read-only` | It was not refuted, and the second reader said no test can show it. |
| `undecided` | Anything else, such as a probe that did not load or a second call that failed. |

A checklist is `<task>.json`, written by hand before the review. It is read from `.cache/review/checklists/`, or from the directory that `--checklists` names. `node bin/clean.mjs --state --yes` removes the default folder, so keep the original elsewhere.

A review by itself counts nothing. `bin/summary.mjs` prints its lines, and no grade, ledger row or `judge.json` changes. The count is made from the stored reviews by the grid, below. `--every-run` reviews every scored run of a task, and `--answers <file>` also reviews answers that are no ledger runs.

## The count, the deciding answers, the floors and the cards

`node bin/grid.mjs <phase id | phase.json>` runs every accepted probe of a task's reviews on every answer of that task, the runs of the phase's `control` included. It calls no model. Probes run only where `CHRONOMETER_DISPOSABLE_RUNNER=1`; `--dry-run` counts the cells and says what the grid still waits for. It writes `results/<phase>/grid/<task>.json`, or `<task>.listed.json` with `--listed-only` for a grid of listed answers alone. The two kinds never mix.

**The deciding answers** are fixed, so that a count does not move with the budget. In a phase with a control they are the runs of the arms that the control holds, in both phases; in another grid of runs, every run; in a grid of listed answers, every one but the reference answer. Only a probe from the review of a deciding answer can be admitted. It is admitted when some deciding answer fails it, another passes it and the reference answer does not fail it. Otherwise it gets the first of these marks that applies:

| Mark | The probe |
|---|---|
| `outside` | comes from the review of an answer that does not decide |
| `incomplete` | waits for a run, a review or a cell |
| `disputed` | fails on the reference answer |
| `no-fail` | fails on no deciding answer |
| `no-pass` | passes on no deciding answer |

**The count** is of broken rules, not of probes. Probes under one checklist item are one rule, and a problem with no item is its own quote and path. A broken rule whose item names a behaviour the answer left unmet is that behaviour, found by both. The other broken rules are the answer's reviewed problems, and its count is its reviewed problems plus its unmet behaviours. While a pass of a grid is incomplete, every figure that rests on an admitted probe is `unobserved`, never 0. The report reads pass 1 and shows reviewed problems under `## Reviewed problems`.

**Two floors** say how far reviewed problems per answer move with no difference in input: the same answer in two passes, and two deciding runs of one arm in one phase. A run with the living specs and a run without are never a pair. The report marks a gap between two arms that is not above the larger floor.

**The cards** check the count against a person. `node bin/cards.mjs draw <phase>` draws problems that have a probe from pass 1 of the complete grids of runs, half that the grid counts and half that it does not, as far as there are any. It writes `cards.md`, `key.json` and `marks.json` under `results/<phase>/cards/`. The cards name no arm and do not say which were counted. Mark each one `real`, `not-real` or `unsure` in `marks.json`, then run `node bin/cards.mjs score <phase>`, which scores the two halves apart.

## Limits

- **10 and 15 are defaults, not findings.** SonarSource uses 10 for cyclomatic and 15 for cognitive complexity. 10 is also the cutoff of SlopCodeBench, which takes it from the Python tool Radon. ESLint's own default for cyclomatic complexity is 20. No study sets any of them.
- **Erosion is untested on small changes.** A run touches few functions, so its erosion can jump between 0 and a large share. Read it beside the count of touched functions. If it is 0 in every run, the comparison shows a difference of 0, and no other measure takes its place.
- **Copies between file types are missed.** `jscpd` compares within one format, so a copy from a `.ts` file into a `.tsx` file is not found.
- **`design` overlaps `architecture`.** Both ask about structure. When both scores rise, that is not two pieces of evidence.
- **A renamed file counts as new.** The diff is read without renames, so a renamed or moved function brings all of its lines and complexity with it.
- **8 agreeing answers are a floor, not proof.** They show that the judge is not useless: the true agreement is then at least 0.63, at 95 percent confidence. With 6, the bound is 0.54.

## What was left out, and why

- **A second task on each run's code**, to see how easy the code is to change. The research names this the best measure of maintainability. It costs model runs, so it is the recommended next change.
- **A judge from a second model family.** The harness calls one command-line tool.
- **Complexity per added line.** Nobody has validated it, and the ratio hides size.
- **Lint issue counts.** The differences between agents vanished with size in the study above.
- **The maintainability index, Halstead measures and dependency graphs.** Erosion is the only complexity measure the search found that tells runs of one model apart.
- **Unused exports on griddle.** `knip` runs code from the run, and the research gives unused exports no role.
- **Judging the `three-way` runs again.** It is paid, and without labels the scores would stay out of the headline. Regrading them is free: `node bin/grade.mjs phase three-way`.
