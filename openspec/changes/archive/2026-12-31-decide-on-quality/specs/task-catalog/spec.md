# Spec Delta

## ADDED Requirements

### Requirement: The tasks of the fourth spec-backed comparison
`spec-backed-4` and its control SHALL run `griddle-10`, `griddle-11`, `griddle-7-3` and `griddle-8`. The room of each SHALL be read on planted faults noticed, by the rule of "A spec-backed task is tried with and without the living specs", with a fault at every site. Where no trial answer of a task is kept, its room SHALL be read from stored runs that answered the same request. The plan SHALL give, for each task, the answers read, where they come from, the lowest and the highest score and the decision, and SHALL say which tasks an arm has run before.

#### Scenario: A task whose trial answers are gone
- **WHEN** the trial answers of `griddle-7-3` are no longer there, and seven stored runs answered the same request as `griddle-7-2`
- **THEN** its room is read from those seven, and the plan says so

#### Scenario: The plan gives the figures of all four
- **WHEN** the plan of `spec-backed-4` is read
- **THEN** a table holds one row for each of the four tasks, and each decision is what the rule gives for the row's figures
