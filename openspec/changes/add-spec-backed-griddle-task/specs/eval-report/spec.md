# Spec Delta

## ADDED Requirements

### Requirement: The arms a phase's main comparison is made against
A phase that names a `focusArm` MAY also name, under `focusAgainst`, the arms that comparison is made against. The family SHALL then hold those arms in place of every other arm. The section's heading SHALL name them, and its text SHALL name the arms of the phase that the family leaves out. Those arms stay in every other table of the report.

#### Scenario: A family that leaves some arms out
- **WHEN** `spec-backed` has seven arms, names `interlock` as its `focusArm` and names `vibe`, `plan-mode` and `openspec` under `focusAgainst`
- **THEN** the report's first comparison table holds six rows, Holm's correction runs over those six, the heading names the three arms, and the text says that `spec-kit`, `superpowers` and `mattpocock` are not in this family

#### Scenario: The arms left out are still compared elsewhere
- **WHEN** the same phase is reported
- **THEN** the sign-flip comparisons and the per-arm tables hold all seven arms

### Requirement: A phase's list of compared arms is checked
Phase validation SHALL refuse a `focusAgainst` that comes without `focusArm`, is not a list, is empty, repeats a name, names the `focusArm`, or names an arm that is not in the phase. The report of a phase without the key SHALL be byte-identical to what it was.

#### Scenario: A list that names the arm itself
- **WHEN** a phase names `interlock` as `focusArm` and lists `interlock` under `focusAgainst`
- **THEN** phase validation refuses the phase and names `focusAgainst`

#### Scenario: A list without the arm it belongs to
- **WHEN** a phase sets `focusAgainst` and no `focusArm`
- **THEN** phase validation refuses the phase and names `focusAgainst`

#### Scenario: A phase without the key
- **WHEN** `fair-tasks`, which names a `focusArm` and no `focusAgainst`, is reported
- **THEN** its family holds every other arm and the report is as before
