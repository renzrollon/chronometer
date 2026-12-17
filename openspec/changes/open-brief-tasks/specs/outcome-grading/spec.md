# Spec Delta

## ADDED Requirements

### Requirement: Behaviours met
For a task that declares behaviours, hidden fail-to-pass SHALL also record which of them the run met. A behaviour is met when at least one hidden test carries its id and every test that does passes. The grader SHALL record the number met and declared, the same two numbers for each kind, and the ids that are unmet. The criterion's status, its test counts and its verdict stay as they are. The driver SHALL copy these numbers and ids to the run's ledger row.

#### Scenario: One failing test of three leaves a behaviour unmet
- **WHEN** two of the three tests of `B2` pass and every other hidden test passes, on a task with eight behaviours
- **THEN** the run records 7 of 8 behaviours met and `B2` as unmet, and the criterion is `fail`

#### Scenario: Kinds are counted apart
- **WHEN** a bug hunt run fixes all five reported bugs and two of the five unreported ones
- **THEN** it records 7 of 10, with 5 of 5 `reported` and 2 of 5 `unreported`

#### Scenario: A till that does not start meets nothing
- **WHEN** the app of a run cannot be loaded, so that the hidden file reports one failure and no test title
- **THEN** every declared behaviour is unmet, and the detail gives the error as it does today

#### Scenario: Hidden tests that did not run
- **WHEN** hidden fail-to-pass is `unobserved`
- **THEN** no behaviour is recorded as met or unmet, and the reason is the criterion's own

#### Scenario: A replaced baseline file is not a behaviour
- **WHEN** a run of `griddle-7` fails a test of a replaced baseline file and meets every behaviour
- **THEN** it records every behaviour as met, and the criterion is `fail` (task-catalog: "Replaced baseline files carry no behaviour id")

#### Scenario: A task without behaviours grades as before
- **WHEN** a stored run of T5 is graded before and after this change
- **THEN** its criteria and its ledger fields are the same

### Requirement: The grade command prints behaviours
For a task that declares behaviours, `bin/grade.mjs` SHALL print the behaviours met out of those declared and the unmet ids, beside the criterion statuses it prints today.

#### Scenario: A regrade shows behaviours
- **WHEN** `node bin/grade.mjs run <run-dir>` regrades a run of T11
- **THEN** it prints the behaviours met out of those declared and the unmet ids, and writes them to the run's `grades.json`
