# Spec Delta

## MODIFIED Requirements

### Requirement: Per-run outcome and process lines
`node bin/summary.mjs <phase>` SHALL print, for each ledger row of that phase in ledger order:
- the run id, status and reason;
- an outcome line with the hidden tests passed out of total, and each criterion id with its status, a measurement that was taken reading `measured`;
- a process line with the list-price cost, wall-clock minutes, each step's permission mode in order, gate resumes and permission denials.

#### Scenario: A scored run
- **WHEN** the phase has an `ok` row with 9 of 9 hidden tests, cost 4.12 USD, 18 minutes, and steps in `plan` then `bypassPermissions`
- **THEN** the run's lines show `ok`, `hidden tests 9/9`, every criterion with its status, `$4.12`, `18 min` and `plan -> bypassPermissions`

#### Scenario: An absent value reads unobserved, never null
- **WHEN** a row's cost is unobserved with a reason, or its wall-clock or a count is missing
- **THEN** that field prints `unobserved` with the row's reason when it has one, and the output never contains `null` or `undefined`

#### Scenario: A measurement in a stored row
- **WHEN** a row written before this change records `complexity` as `pass`
- **THEN** its outcome line holds `complexity=measured`

### Requirement: Judge lines
For each row whose run directory holds a judge file, the summary SHALL print the absolute score per dimension that the file holds and the merge verdict. For a file of schema 2 it SHALL also print one line per dimension and answered order with the judge's reason and its place: the file and line when it is `anchored`, and otherwise the word `unanchored` or `no line given`; and one line per unmet requirement the judge listed, with its quote and `unquoted` when it is so marked, under a label that says the list is information only. It SHALL print the reasons and the claims of that row's own run only. When the judge's answer was unobserved, it SHALL print `score unobserved` with the judge's reason. It SHALL also print one line per friction event, with its kind and detail. For a row with no judge file, it SHALL print `not judged` with the row's status. When a judge file exists but cannot be used, because it cannot be read, is not JSON, or is on a schema other than 1 or 2, it SHALL print `score unobserved (judge.json unreadable: <reason>)` and SHALL NOT print `not judged`.

#### Scenario: A capped run is not judged
- **WHEN** a row is `capped` and its run directory has no judge file
- **THEN** its judge line reads `not judged (capped)`

#### Scenario: A judge exclusion is named
- **WHEN** a judge file records the run as excluded for `judge-overlap`
- **THEN** its judge line reads `score unobserved` and names `judge-overlap`

#### Scenario: A corrupt judge file is unobserved, not unjudged
- **WHEN** a `capped` row's run directory holds a `judge.json` that is not valid JSON
- **THEN** its judge line reads `judge: score unobserved (judge.json unreadable: ...)`, not `not judged (capped)`

#### Scenario: Reasons follow the scores
- **WHEN** a schema 2 judge file holds, for `design` in the forward order, the reason "restock validates, logs and formats in one function" at `src/inventory.mjs` line 88, anchored
- **THEN** the run's lines hold the six scores and the verdict, then a line with `design`, the order, that reason and `src/inventory.mjs:88`

#### Scenario: A reason on a deleted line
- **WHEN** a reason is anchored to a line the run removed, line 40 of `src/inventory.mjs` before the change
- **THEN** its line shows `src/inventory.mjs:40 (removed)`

#### Scenario: Another run's reasons are not printed
- **WHEN** a run was judged in a group of four, and its judge file holds the reasons and unmet claims for all four
- **THEN** the run's lines hold its own reasons and claims and none of the other three runs'

#### Scenario: An unmet claim is labelled
- **WHEN** a schema 2 judge file lists one unmet requirement with an `unquoted` quote
- **THEN** the run's lines hold that claim with its quote, the word `unquoted`, and the label that the list is information only

#### Scenario: A file of the earlier schema still reads
- **WHEN** a run directory holds a judge file of schema 1
- **THEN** its judge line shows the five scores and the verdict as before, and no reason line

## ADDED Requirements

### Requirement: Quality line
For each ledger row, the summary SHALL print one quality line with the added code lines, the touched functions, the largest cyclomatic and the largest cognitive complexity, erosion, and the cloned share of added lines, read from the same source as the report reads them. A measure that is `unobserved` or absent SHALL print as such with its reason. A row with no quality measures in either source SHALL print `quality: not measured` with the reason.

#### Scenario: A measured run
- **WHEN** a row records 84 added code lines, 6 touched functions, a largest cyclomatic value of 7, a largest cognitive value of 9, erosion 0 and a cloned share of 0.12
- **THEN** its quality line shows those six values

#### Scenario: A run that touched no function
- **WHEN** a row records 0 touched functions
- **THEN** its quality line shows erosion as absent with the reason `no touched function`, and never `0` or `null`

#### Scenario: A stored run without measures
- **WHEN** a row with no quality field has no regrade beside it
- **THEN** its quality line reads `quality: not measured` and says the row was graded before the measures existed

#### Scenario: A run that was not graded
- **WHEN** a `harness_failure` row holds both quality entries as `unobserved` because no grader ran
- **THEN** its quality line reads `quality: not measured` with that reason
