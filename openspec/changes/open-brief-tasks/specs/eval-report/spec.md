# Spec Delta

## ADDED Requirements

### Requirement: Behaviours in the report
For each task and arm whose rows record behaviours, the report SHALL show a table with the number of scored runs, the mean number of behaviours met out of those declared, the same for each kind, and how many scored runs left each id unmet. A phase whose rows record none SHALL have no such table.

#### Scenario: Stated and implied are side by side
- **WHEN** two scored runs of an arm on T11 meet 10 and 8 of 11 behaviours, and 6 of 6 stated ones each
- **THEN** the arm's row shows 9.0 of 11 in all, 6.0 of 6 `stated` and 3.0 of 5 `implied`

#### Scenario: A behaviour that every arm misses stands out
- **WHEN** no scored run of any arm meets `B7` of a task
- **THEN** the table shows, for each arm, that all its scored runs left `B7` unmet

#### Scenario: An old phase reports as before
- **WHEN** the report of `three-way` is written before and after this change from the same ledger
- **THEN** the two files are byte-identical

### Requirement: Correctness counts behaviours where they are declared
Where this report uses a run's hidden pass fraction, it SHALL use the share of declared behaviours met for a row that records behaviours, and the share of hidden tests passed for any other row. Pass@1 stays the all-or-nothing result of the hidden tests. The report SHALL say which tasks are counted by behaviour.

#### Scenario: A behaviour with many tests weighs as much as one with few
- **WHEN** a run fails all six tests of one behaviour and meets the other nine, which have one test each
- **THEN** its hidden pass fraction is 0.9, not 9 of 15

#### Scenario: Every hidden column shows behaviours for such a row
- **WHEN** a smoke report holds a run of T11 that met 7 of 11 behaviours, and a capped run of T11
- **THEN** the `Hidden` column shows `7/11 behaviours` for the first, the capped run's hidden result is given in behaviours too, and the `## Behaviours` section follows `## Runs`

#### Scenario: The comparison says what it counted
- **WHEN** a phase holds T11, which declares behaviours, and `griddle-5`, which does not
- **THEN** the report says that T11 is counted by behaviour and `griddle-5` by test

### Requirement: A task is counted on one basis
A row that records no behaviours, of a task another row of which records them, SHALL have an `unobserved` hidden pass fraction, with the reason, rather than its share of tests passed, so that no mean of one task mixes the two bases.

#### Scenario: A row without a tally is not counted by test beside rows with one
- **WHEN** one run of T11 records 5 of 11 behaviours met and another run of T11 records no valid tally and 4 of 4 hidden tests passed
- **THEN** the second run's hidden fraction is `unobserved`, with the reason, and the arm's mean for T11 is 5 of 11

### Requirement: Open-task phases are shipped
The harness SHALL ship `open-tasks-pilot` and `open-tasks`, each with one repetition, every cap set, and the model, effort, CLI pin and permission mode of `three-way`. The pilot SHALL list `vibe` alone on the four open tasks, with `smoke: true`. The comparison SHALL list the four arms of `three-way` on the four open tasks and `griddle-5`, the task that keeps a detailed contract.

#### Scenario: The pilot is four runs
- **WHEN** `phases/open-tasks-pilot.json` is read
- **THEN** it validates with every cap positive, its matrix holds four runs, its ceiling is 120 USD, and a report of it is labelled `smoke`

#### Scenario: The comparison is twenty runs
- **WHEN** `phases/open-tasks.json` is read
- **THEN** it validates, its matrix of four arms and five tasks holds twenty runs, and its per-step caps, gate limit and ceiling equal those of `three-way`

#### Scenario: The published phases are left alone
- **WHEN** `phases/three-way.json` and `phases/three-way-smoke.json` are read after this change
- **THEN** they are as they were, and neither lists an open task
