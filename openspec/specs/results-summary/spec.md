# results-summary Specification

## Purpose
Gives an operator a plain-text, per-run reading of a phase, covering what each run produced and how it worked, without hand-written scripts over the ledger and judge files.

## Requirements

### Requirement: Per-run outcome and process lines
`node bin/summary.mjs <phase>` SHALL print, for each ledger row of that phase in ledger order:
- the run id, status and reason;
- an outcome line with the hidden tests passed out of total, and each criterion id with its status;
- a process line with the list-price cost, wall-clock minutes, each step's permission mode in order, gate resumes and permission denials.

#### Scenario: A scored run
- **WHEN** the phase has an `ok` row with 9 of 9 hidden tests, cost 4.12 USD, 18 minutes, and steps in `plan` then `bypassPermissions`
- **THEN** the run's lines show `ok`, `hidden tests 9/9`, every criterion with its status, `$4.12`, `18 min` and `plan -> bypassPermissions`

#### Scenario: An absent value reads unobserved, never null
- **WHEN** a row's cost is unobserved with a reason, or its wall-clock or a count is missing
- **THEN** that field prints `unobserved` with the row's reason when it has one, and the output never contains `null` or `undefined`

### Requirement: Judge lines
For each row whose run directory holds a judge file, the summary SHALL print the absolute score per dimension and the merge verdict. When the judge's answer was unobserved, it SHALL print `score unobserved` with the judge's reason. It SHALL also print one line per friction event, with its kind and detail. For a row with no judge file, it SHALL print `not judged` with the row's status. When a judge file exists but cannot be used, because it cannot be read, is not JSON, or is on another schema, it SHALL print `score unobserved (judge.json unreadable: <reason>)` and SHALL NOT print `not judged`.

#### Scenario: A capped run is not judged
- **WHEN** a row is `capped` and its run directory has no judge file
- **THEN** its judge line reads `not judged (capped)`

#### Scenario: A judge exclusion is named
- **WHEN** a judge file records the run as excluded for `judge-overlap`
- **THEN** its judge line reads `score unobserved` and names `judge-overlap`

#### Scenario: A corrupt judge file is unobserved, not unjudged
- **WHEN** a `capped` row's run directory holds a `judge.json` that is not valid JSON
- **THEN** its judge line reads `judge: score unobserved (judge.json unreadable: ...)`, not `not judged (capped)`

### Requirement: Independent of the working directory
The summary SHALL read the ledger and run directories from the harness root, not from the current directory. That root is this repository, or `CHRONOMETER_ROOT` when it is set. A phase given as a `phase.json` path SHALL be read where that path points, so a relative path resolves against the current directory; only the phase id is taken from it. Given a phase id, the output SHALL be the same from any working directory.

#### Scenario: Run from another directory
- **WHEN** `node /path/to/chronometer/bin/summary.mjs plan-mode-smoke` runs from `$HOME`
- **THEN** it prints the same lines as when run from the repository root

#### Scenario: A relative phase path is the operator's own
- **WHEN** `node bin/summary.mjs phases/plan-mode-smoke.json` runs from a directory with no `phases/` folder
- **THEN** it exits 1 and names the path it could not read, rather than looking under the harness root

### Requirement: Read-only, with clear refusals
The summary SHALL write nothing. It SHALL exit 1 with a message naming the ledger file and the phase id when the ledger is missing or holds no row for the phase. A malformed ledger line SHALL be reported with its file and line number.

#### Scenario: Unknown phase
- **WHEN** `node bin/summary.mjs no-such-phase` runs
- **THEN** it exits 1 and says the ledger has no row for `no-such-phase`

#### Scenario: Torn ledger line
- **WHEN** `results/runs.jsonl` has a line that is not valid JSON
- **THEN** it exits 1 and names the file and that line's number
