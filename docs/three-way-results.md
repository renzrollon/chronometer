# Three-way comparison: interim findings

Written 2026-12-15 from a backup of phase `three-way` taken mid-run: 19 runs, T5 (12 of 12) and T8 (7 of 12), stamp `2026-12-15T10-52-14-406Z`, `claude-opus-5-5`, effort high, Claude Code 2.1.337.

**Status: interim. The phase is still running at one repetition** (rep 2 and 3 exist for T5 and T8 only). Every number here may move once T9 and the griddle tasks land. The run files are not in the repository; they are in the runner account's `results/` and `runs/`.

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
