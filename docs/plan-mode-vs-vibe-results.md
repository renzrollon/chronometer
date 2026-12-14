# Plan mode against vibe: results and what to fix next

Written 2026-12-14 from phase `plan-mode-vs-vibe`: 30 runs, 2026-12-14 08:45 to 09:45 UTC, `claude-opus-5-5`, Claude Code 2.1.337.

- **vibe**: one prompt holding the task, straight to code.
- **plan-mode**: the same prompt in plan mode, then "the plan is approved, implement it".

Each claim is marked by how it was established:

- **[measured]**: computed from `results/runs.jsonl`, `grades.json` or `diff.patch`.
- **[read]**: from reading the source diffs. The reader knew which arm wrote each one, and did not run the code.
- **[interpretation]**: a judgement drawn from the other two.

## 1. Summary

1. **Correctness: no difference seen.** Both arms passed every hidden test in 15 of 15 runs. [measured]
2. **Cost: plan mode was dearer.** It cost 41% more and took 51% longer, and was dearer on all five tasks. [measured]
3. **Code quality: a small edge to plan mode.** It comes mostly from one task, T5. [read]
4. **Footprint: plan mode changes more.** It edits specs, bumps the version and refactors more often. The raw scope score hides this. [measured]
5. **The eval ran cleanly, but the tasks were too easy to separate the arms on correctness.** Harder tasks matter more than more repetitions. [interpretation]

**Working recommendation:** use vibe for small, well-specified jobs. Try plan mode when a change should reuse or reshape existing code. The second half rests on one task, so treat it as a hypothesis to test. [interpretation]

## 2. Results

### Outcome and cost [measured]

| | vibe | plan-mode | Difference |
|---|---:|---:|---:|
| Runs passing all hidden tests | 15/15 | 15/15 | none |
| Total cost, list price | $6.76 | $9.51 | +41% |
| Total run time | 22.7 min | 34.2 min | +51% |
| Source lines added per run | 118.0 | 119.1 | +1% |
| Tests written per run | 18.5 | 24.1 | +30% |
| Duplicated lines added per run | 1.5 | 0.0 | all from T5 |
| Complexity warnings added per run | 1.5 | 1.6 | about equal |
| Runs that edited `openspec/specs/` | 3/15 | 10/15 | |
| Changelog updated | 13/15 | 13/15 | none |
| README route table updated | 7/12 | 7/12 | none |

"Tests written" counts added lines that start a `test(` or `it(` call. It measures quantity, not quality.

### By task [measured]

| Task | Cost, vibe | Cost, plan | Extra cost | Extra time | Tests, vibe | Tests, plan |
|---|---:|---:|---:|---:|---:|---:|
| T1 sold-out list | $0.38 | $0.61 | +59% | +88% | 10.7 | 17.3 |
| T3 double-tap guard | $0.33 | $0.52 | +57% | +69% | 19.3 | 21.7 |
| T4 pickup board | $0.38 | $0.55 | +47% | +53% | 12.7 | 22.7 |
| T5 low-stock alerts | $0.58 | $0.77 | +32% | +40% | 24.3 | 26.3 |
| T8 stamps and happy hour | $0.58 | $0.72 | +24% | +29% | 25.7 | 32.7 |

- **The overhead was smaller on the dearer tasks**, falling from 59% to 24%. Planning may pay for itself better on larger work, but five small tasks cannot show that. [interpretation]
- **Planning was 47% of plan mode's cost**: $4.45 of $9.51. The implementation step cost $5.06, less than vibe's $6.76 for the whole job. [measured]

### How certain the numbers are

- **Cost:** the mean difference is +$0.183 per run, 95% interval $0.158 to $0.208. The Holm-adjusted p is 0.125. With five tasks the smallest possible raw p is 0.0625, so this test could not have reached 0.05. Read it as an effect size. [measured]
- **Correctness:** 15 passes out of 15 still allows a true failure rate of up to about 18% per arm (one-sided 95% bound, treating runs as independent). "No difference seen" is not "proven equal".

## 3. Code quality

| Task | Better | Why [read] |
|---|---|---|
| T1 | Plan mode, slightly | `vibe/3` accepts `constructor` as a menu item, so it can be marked sold out. The contract says an unknown item must be refused. The other five runs refuse it. |
| T3 | Tie | Nearly identical logic. `plan-mode/3` is more elaborate than the task needs. |
| T4 | Tie | If a "ready" event has an invalid time, `vibe/3`, `plan-mode/1` and `plan-mode/2` remove the order from PREPARING and then throw, so it leaves the board. The contract does not define this case. |
| T5 | **Plan mode** | See below. |
| T8 | Tie | Nearly the same code. No bug found in either arm. |

**T5 in detail:**

- **Reuse:** all three plan-mode runs moved the 34-column printer layout into one shared module. All three vibe runs copied it. [read] jscpd counts 7 to 8 new duplicated lines in each vibe run and none in plan mode. [measured]
- **Missed requirement:** the brief asks for low levels that can be set when the till starts, and for a way to notify something like a pager. `vibe/3` supports both inside the inventory module, but `serve()` offers no way to set either. The other five runs do. [read]
- **Shared weakness:** `vibe/3` and `plan-mode/3` do not handle a pager callback that fails asynchronously. The contract only covers one that throws. [read]

**Weight of evidence:** the T5 duplication split 3 to 3 and a tool confirms it, so it is the strongest quality finding. The other vibe slips are one run in three and could be chance. [interpretation]

## 4. Assessment of the eval

### What worked [measured]

- All 30 planned runs finished with status `ok`: no caps, stalls, harness failures or permission denials.
- The leakage audit found no run that reached the answer.
- Every plan-mode run produced a plan file and moved from plan mode to implementation.
- The arms alternated within each task, which limits drift over time.
- Cost recomputed from transcripts matched Claude Code's own figure to within $0.0001 on every run.

### What limits the conclusions

**The tasks hit the ceiling.** A 100% pass rate in both arms leaves nothing to compare. `docs/three-workflow-gaps.md` (E6) predicted this for most tasks.

**The contract does much of the planning.** Every arm receives the brief plus `contract.md`, which names the modules, functions and error types. That is needed so the hidden tests can import the code, but it removes design decisions that plan mode might have helped with. [interpretation]

**No human reviewed a plan.** Approval is automatic, so this measures planning alone, not a person catching a mistake in the plan.

**The hidden tests miss some requirements.** They passed both faulty vibe runs, T1 `vibe/3` and T5 `vibe/3`. For T1, T3, T4, T5 and T8 they never import `src/router.mjs` or `src/server.mjs`, although four of those contracts require the routes to be reachable through the router.

**The raw scope score hides a real difference.** Both arms score 3/15, for different reasons:

- All 24 failing runs edited `src/server.mjs`, which the allowed lists for T1, T4, T5 and T8 leave out. The contracts pass `headers` to handlers, and the original server does not forward them.
- All six T1 runs also edited `src/orders.mjs`. The brief requires refusing orders, so that edit is needed too.
- Ignoring only those two cases, **vibe passes 12/15 and plan mode 4/15**.
- What remains for plan mode is spec edits (10 runs), version bumps in `package.json` (5), the T5 receipt refactor (3) and `src/menu.mjs` edits (2). One run can have several.

Whether that is thoroughness or overreach depends on the project's rules. The target's `CLAUDE.md` asks for neither spec edits nor version bumps. The scope check also penalises the T5 refactor that section 3 counts as plan mode's best result. [interpretation]

**Three other signals are noisy:**

- **`integrity`:** the only failure (T5 `plan-mode/3`) is a false alarm. The run added names to an existing import line, and the grader flags any removed line in a baseline test file.
- **`arm-committed`:** 0/30, but neither arm was asked to commit, so it says nothing about them.
- **`outside_reads`:** 510 entries across all 30 runs. They reduce to 125 distinct values, and none is a file path: they are URL routes, regular expressions, HTML tags and text fragments.

## 5. Gaps and improvement options

Size: **S** is a small edit, **M** a few files with tests, **L** new capability or substantial run cost.

### Fix before the next phase

| # | Gap | Option | Size |
|---|---|---|---|
| 1 | Scope fails on required edits | Add `src/server.mjs` to the allowed lists of T1, T4, T5 and T8, and `src/orders.mjs` to T1 | S |
| 2 | Scope mixes different kinds of extra change | Report spec edits, version bumps and other source edits separately | M |
| 3 | `integrity` flags harmless import edits | Allow an import line that only gains names. Keep flagging removed or changed assertions | S |
| 4 | Hidden tests miss stated requirements | Add checks for routes through the router, inherited names such as `constructor`, and T5's start-up options. Prove them against the oracle first | M |
| 5 | The tasks are too easy | Add T9 and T10. T9 wires the features into the till and tests orders, router and till. T10 is the whole launch, with 15 hidden test files. Both exist but are in no shipped phase | M |
| 6 | Five tasks cannot reach significance | Use at least six. T1, T4, T5, T8, T9 and T10 would do, with a smallest possible p of 0.031 | S |

Changing a task or grader makes new results not directly comparable with these. Use a new phase id and keep this phase as it is. Stored diffs can be re-checked for items 1 to 3, but item 4 needs the code to run again on the runner.

### Improve the measurement

| # | Gap | Option | Size |
|---|---|---|---|
| 7 | Code quality has no blind score | Run the judge. The operator guide estimates $10 to $40 for this phase | S |
| 8 | Judge scores would be `uncalibrated` | Add human labels. `judge/calibration/` holds only a README today | M |
| 9 | `outside_reads` is mostly noise | Ignore route strings, regular expressions and markup inside shell commands | M |
| 10 | Planning cost is not reported | Add a per-step table. A resumed step's cost includes the earlier step, so subtract rather than add | M |
| 11 | `arm-committed` looks like a failure | Record `n/a` when the arm was not asked to commit | S |
| 12 | The guide overestimates this phase | It says $95 to $250 and 3 to 8 hours. Actual: $16.27 and about 1 hour. Update it, but size T9 and T10 from a smoke run | S |

### Questions this design cannot answer

| # | Question | Option | Size |
|---|---|---|---|
| 13 | Does plan mode help when the design is open? | Add tasks whose contract fixes only the outside behaviour, tested over HTTP or the router | L |
| 14 | Does human plan review add value? | Add an arm where a person edits or rejects the plan. It would no longer run unattended | L |
| 15 | Is planning worth more on larger tasks? | Compare the extra cost and pass rate on T9 and T10 with section 2 | M |

### Recommended order

1. Fix items 1, 3 and 11. They are small and remove misleading results.
2. Do items 2 and 4, so the next phase can see the differences found here by hand.
3. Run one smoke run per arm on T9 and T10 to set the caps.
4. Run the six-task phase, then the judge on that phase. The arms are more likely to differ there.

## 6. Sources

| What | Where |
|---|---|
| Run ledger | `results/runs.jsonl` |
| Generated report | `results/plan-mode-vs-vibe/report.md` |
| Per-run files | `runs/2026-12-14T08-45-25-492Z/<task>/<arm>/<rep>/` |
| Task briefs, contracts and allowed paths | `tasks/<task>/` |
| Grader rules | `graders/scope.mjs`, `graders/integrity.mjs`, `graders/conventions.mjs` |
| Earlier gap list | `docs/three-workflow-gaps.md` |

`runs/` and `results/` are ignored by git, so they exist only on the machines holding a copy. To reprint the report and the per-run lines:

```sh
node bin/report.mjs plan-mode-vs-vibe
node bin/summary.mjs plan-mode-vs-vibe
```

The scope re-count, planning share, test counts and spec-edit counts came from one-off scripts over the same files. They are not part of the harness.
