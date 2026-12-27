# Spec Delta

## ADDED Requirements

### Requirement: Unequal inputs are named
When rows of a phase record living specs `kept` for some arms and `withheld` for others, the report header SHALL name the tasks, both groups of arms and the directories in one statement. It SHALL say that a difference between the groups is the workflow and the specs together, and that two arms of the same group had the same inputs. The statement SHALL come from the rows, not from the phase file.

#### Scenario: Two groups
- **WHEN** a report is rendered for a phase whose rows on `griddle-7-2` record `kept` for `openspec` and `interlock` and `withheld` for `vibe` and `plan-mode`
- **THEN** its header names `griddle-7-2`, the two arms that started with `openspec` and the two that started without it, and says that a difference between the groups is the workflow and the specs together

#### Scenario: A phase that mixes targets
- **WHEN** a phase has rows on a kettle task, which record null, and on a griddle task, which record both states
- **THEN** the statement names the griddle task alone

#### Scenario: The phase file is not asked
- **WHEN** the same rows are rendered with a phase file that holds no `livingSpecsFor`
- **THEN** the statement and the label of the captions are the same

### Requirement: Unequal inputs label every caption
In a phase whose rows record both states, every table caption SHALL hold the label `unequal inputs`, after a `smoke` or `partial` label and before a label that the table adds itself, such as `chosen afterwards`. The label SHALL be on captions only: the `Status:` line and the sentence that a partial phase is left out of trends SHALL read as they would without it.

#### Scenario: A complete phase
- **WHEN** a report is rendered for a complete phase whose rows record both states
- **THEN** every table caption holds `unequal inputs`
- **AND** the `Status:` line reads `Status: complete`, and the header does not say that a partial phase is excluded from any cross-phase trend

#### Scenario: Beside a partial label
- **WHEN** such a phase hit its ceiling after 6 of 8 runs
- **THEN** every table caption holds `partial: ceiling reached after 6 of 8 runs; unequal inputs`, and the `Status:` line reads as it does for any partial phase

#### Scenario: Beside a label of the table's own
- **WHEN** a scored row of such a phase was written before the quality measures existed, so that its quality comparisons are `chosen afterwards`
- **THEN** the captions of those comparisons end with `(unequal inputs; chosen afterwards)` in a complete phase, and with `; unequal inputs; chosen afterwards)` after the partial label in a partial one
- **AND** every other caption ends with `unequal inputs)`

### Requirement: Rows of one group change no caption
When every row of a phase that records a state records `withheld`, the report header SHALL say that no arm that has a row started with the living specs on those tasks, SHALL NOT call the inputs equal, and no caption SHALL gain a label. When every such row records `kept`, or no row records a state, the report SHALL print nothing about living specs beyond its known confounds, and SHALL be byte-identical to the report before this change.

#### Scenario: Withheld from every arm
- **WHEN** a report is rendered for a phase whose rows all record `withheld`
- **THEN** its header says that no arm that has a row started with the living specs and names the tasks and the directories, and no table caption holds `unequal inputs`

#### Scenario: A phase from before the field
- **WHEN** a report is rendered from rows that hold no `livingSpecs`, with the same seed as before this change
- **THEN** the output is byte-identical to the report before this change

#### Scenario: Kept by every arm
- **WHEN** a report is rendered for a phase whose rows all record `kept`
- **THEN** its header holds no statement about unequal inputs, and its three known confounds read as before

## MODIFIED Requirements

### Requirement: Partial and smoke phases stay out of trends
A phase marked `partial` SHALL be reported with that label. Phase `phase-0`, and any phase whose file sets `smoke: true`, is a smoke phase: it SHALL be labelled `smoke` and shown with no headline table and no sign-flip tests. Partial and smoke phases SHALL both be excluded from any cross-phase trend.

#### Scenario: Partial label
- **WHEN** the phase hit its ceiling
- **THEN** the label of every table header for that phase begins with `partial: ceiling reached after <n> of <m> runs`, and a further label follows it only where another requirement asks for one

#### Scenario: Phase 0 is a smoke run
- **WHEN** the report renders `phase-0`
- **THEN** its header reads `smoke`, and it shows per-run rows with no headline table and no sign-flip test

#### Scenario: A phase file marks itself as smoke
- **WHEN** `node bin/report.mjs` renders `openspec-smoke`, whose phase file sets `smoke: true`
- **THEN** its header reads `smoke`, and it shows per-run rows with no headline table and no sign-flip test

#### Scenario: A phase without the flag is not a smoke run
- **WHEN** the report renders a phase other than `phase-0` whose file does not set `smoke: true`
- **THEN** it is reported as before, with its headline table

### Requirement: Known confounds in the header
Every report header SHALL state three known confounds:
- the kettle snapshot keeps the living `openspec/specs/`, which favours arms built on OpenSpec;
- the `interlock` arm measures Interlock's secondary `claude -p` host (`interlock-run --host claude`), not `/interlock:ship`;
- the griddle snapshots keep the repository's living `openspec/specs/` and its own instruction file, which was written for spec-first work and names commands of the `interlock` and `openspec` arms. A session note tells every arm that its workflow section does not apply.

When a row of the phase records living specs `withheld`, the third statement SHALL instead say that the griddle snapshots keep the repository's own instruction file, which was written for spec-first work and names commands of the `interlock` and `openspec` arms; that a session note tells every arm that its workflow section does not apply; that a second note tells an arm that started without the living specs that they are not in its copy; and that one test of the repository compares its code with a file of the living specs and is skipped when that file is absent, so that it can fail only for an arm that has the file.

#### Scenario: Confounds are printed
- **WHEN** a report is rendered for a phase in which no row records living specs `withheld`
- **THEN** its header contains all three statements

#### Scenario: The griddle statement follows the rows
- **WHEN** a report is rendered for a phase in which a row records living specs `withheld`
- **THEN** its header holds the first two statements and the replaced third, says that one test is skipped when the living specs are absent, and does not say that the griddle snapshots keep the living specs
