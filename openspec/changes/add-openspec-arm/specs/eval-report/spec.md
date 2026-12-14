# Spec Delta

## ADDED Requirements

### Requirement: The report says what workflow-complete covers
Under the table that shows the workflow-complete rate per arm, the report SHALL say that the criterion depends on the arm's recipe: an arm that names a task list is judged on every task being checked, and any other arm on its evidence files existing. The text SHALL be the same for every phase that has the table, so that the same ledger and seed still give a byte-identical report. A smoke report has no such table and SHALL NOT hold the text.

#### Scenario: A reader sees that the column is not one measure
- **WHEN** the report renders a phase that is not a smoke phase and lists `openspec` and `plan-mode`
- **THEN** the line under the per-arm table states both rules

## MODIFIED Requirements

### Requirement: Partial and smoke phases stay out of trends
A phase marked `partial` SHALL be reported with that label. Phase `phase-0`, and any phase whose file sets `smoke: true`, is a smoke phase: it SHALL be labelled `smoke` and shown with no headline table and no sign-flip tests. Partial and smoke phases SHALL both be excluded from any cross-phase trend.

#### Scenario: Partial label
- **WHEN** the phase hit its ceiling
- **THEN** every table header for that phase reads `partial: ceiling reached after <n> of <m> runs`

#### Scenario: Phase 0 is a smoke run
- **WHEN** the report renders `phase-0`
- **THEN** its header reads `smoke`, and it shows per-run rows with no headline table and no sign-flip test

#### Scenario: A phase file marks itself as smoke
- **WHEN** `node bin/report.mjs` renders `openspec-smoke`, whose phase file sets `smoke: true`
- **THEN** its header reads `smoke`, and it shows per-run rows with no headline table and no sign-flip test

#### Scenario: A phase without the flag is not a smoke run
- **WHEN** the report renders a phase other than `phase-0` whose file does not set `smoke: true`
- **THEN** it is reported as before, with its headline table
