# Judge calibration labels

Human labels for checking the judge (spec: `judged-grading`, "Calibration"). The labels file is `judge/calibration/labels.jsonl`, with one JSON object per line. `readLabels` in `lib/judge-prep.mjs` reads it and refuses a bad line, naming its line number. If the file is absent, there are no labels, and every judged column is `uncalibrated`.

## One label

```json
{"task": "T1", "rep": 2, "dimension": "architecture", "runs": ["<run id X>", "<run id Y>"], "winner": "A", "scores": {"<run id X>": 7, "<run id Y>": 5}, "verdicts": {"<run id X>": "merge", "<run id Y>": "merge-after-changes"}}
```

| Field | Meaning |
|---|---|
| `task` | The task id, such as `T1`. |
| `rep` | The repetition, an integer from 1. Both runs share it. |
| `dimension` | One of `language`, `architecture`, `qa`, `technical-lead`, `domain`. |
| `runs` | The two run ids, in the order the labeller saw them. The first run is `A` and the second is `B`. |
| `winner` | `A`, `B` or `tie`, for this dimension. |
| `scores` | Each run's 0–10 integer score on this dimension, keyed by run id. |
| `verdicts` | Each run's would-you-merge verdict, keyed by run id: `merge`, `merge-after-changes` or `reject`. |

Label from the same stripped, scrubbed diffs the judge sees, not from the arm names. A run's verdict covers the whole run rather than one dimension. When a run appears in several labels, only its first verdict, and its first score on each dimension, is used.

## What is reported

`calibrate` compares the labels with the judge's results:

| Column | Agreement measure | Gated at 0.8 |
|---|---|---|
| Pairwise winner, per dimension | Exact agreement. If the judge stored the pair in the other run order, its `A` and `B` are swapped back first. | yes |
| 0–10 score, per dimension | Within-one-point agreement. A judge 7 against a human 8 counts as agreeing. | yes |
| 0–10 score, per dimension | Quadratic-weighted kappa | no, reported only |
| Merge verdict, across runs | Exact agreement | yes |

A column is `calibrated` when it has at least one matched label and its gated measure is at least 0.8. Otherwise it is `uncalibrated`, and it stays out of the headline table. A label with no matching judgment, such as a pair that was never judged or a run with no parsed absolute score, is left out of that column's count.
