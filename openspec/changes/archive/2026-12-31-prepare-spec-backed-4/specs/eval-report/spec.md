# Spec Delta

## ADDED Requirements

### Requirement: A phase names its main measure
A phase that names a `control` MAY hold `mainMeasure`, with the value `behaviours` or `plantedFaults`; without the key it is `behaviours`. It names the measure of the one test of the living specs kept against withheld: the share of behaviours met, or the share of planted faults that a run's own tests notice. Any other value, and the key in a phase without a `control`, SHALL make the phase invalid. The report of a phase without the key SHALL be what it was before the key existed.

#### Scenario: Planted faults decide
- **WHEN** a phase with a `control` holds `"mainMeasure": "plantedFaults"`
- **THEN** the phase is valid, and the one test of its report compares the shares of planted faults noticed

#### Scenario: Behaviours by default
- **WHEN** the report of a phase with a `control` and no `mainMeasure` is written before and after this change from the same ledger
- **THEN** the two files are byte-identical

#### Scenario: A value that is neither
- **WHEN** a phase file holds `"mainMeasure": "cost"`
- **THEN** the phase is invalid, and the message names the key and the two values

#### Scenario: A main measure without a control
- **WHEN** a phase file holds `mainMeasure` and no `control`
- **THEN** the phase is invalid, and the message says that the key needs a `control`

## MODIFIED Requirements

### Requirement: The living specs kept against withheld
For a phase with a `control`, the report SHALL hold a section, after the comparison of the phase's `focusArm`, that sets the runs of the control's arms in the phase beside their runs in the control: per arm and task, the mean of the phase's main measure on each side with its number of runs, and one two-sided permutation test of the difference over all of them, in which the labels are dealt again inside each arm and task. The section SHALL name the measure in its sentence on the result and in the title of that table. With no run on one side it SHALL say so and test nothing.

#### Scenario: Eight runs against eight
- **WHEN** two arms have two runs of each of two tasks in the phase and two in its control
- **THEN** the section holds four rows of an arm and a task, one difference over all of them and one p-value

#### Scenario: The labels stay inside an arm and a task
- **WHEN** one arm meets a share of 1.0 with the specs and 0.9 without, and the other 0.6 and 0.5, in every run of both tasks
- **THEN** the p-value is 0.0015, the smallest these runs could reach, which a test that dealt the labels across both arms of a task would not give

#### Scenario: The section follows the main comparison
- **WHEN** the report of a phase with a `focusArm` and a `control` is written
- **THEN** the comparison of the `focusArm` comes first, and this section follows it

#### Scenario: The control has no rows yet
- **WHEN** the ledger holds runs of the phase and none of its control
- **THEN** the section says that the control has no run, and holds no p-value

#### Scenario: A control's own report is unchanged
- **WHEN** the report of the control phase is written
- **THEN** it is a smoke report and holds no such section

#### Scenario: The test is made on planted faults
- **WHEN** the phase's `mainMeasure` is `plantedFaults`, and every run with the specs noticed 0.9 of its planted faults and every run without them 0.8, while all of them met every behaviour
- **THEN** the difference of the test is +0.100, the sentence on the result and the table's title name planted faults noticed, and the p-value is 0.0015 for four strata of two runs against two

### Requirement: Which runs enter the test of the specs
A run SHALL enter that test when it is scored, or when it was capped or stalled and its row holds the result it left, as in a comparison of two arms under version 2 of the graders' rules. When the main measure is `plantedFaults` it SHALL enter only when it also has an observed result for planted faults. A run of any other status, and a run without a value of the main measure, SHALL be counted beside the table with its reason and SHALL enter nothing.

#### Scenario: A capped run of the control
- **WHEN** one run of the control was capped and its row holds 12 of 16 behaviours met
- **THEN** it enters the test with 0.75, and its stratum holds two runs on each side

#### Scenario: A run that failed in the harness
- **WHEN** one run of the control is a `harness_failure`
- **THEN** its stratum holds two runs against one, the run is counted beside the table, and the smallest p is that of the runs that entered

#### Scenario: A run whose planted faults were not measured
- **WHEN** the main measure is `plantedFaults` and one scored run of the phase has no result for planted faults
- **THEN** its stratum holds one run against two, the run is named beside the table as not measured, and it enters no measure of the section

#### Scenario: A run whose own suite is red
- **WHEN** the main measure is `plantedFaults` and the record of one run says `unobserved`, because its own suite is not green on its own code
- **THEN** the run is named beside the table with that reason and enters nothing

### Requirement: Three secondary measures in one family
Under that test the report SHALL give the same comparison, over the same runs, for three more measures, with p-values adjusted together by Holm, apart from the first test: the share of `established` behaviours met; planted faults noticed, or, when planted faults are the main measure, the share of behaviours met in their place; and, when `reviewedProblems` is `measure`, reviewed problems per answer. A run with no value for a measure leaves it alone. A measure one side lacks, or whose grid is incomplete in pass 1 or has no reference answer, SHALL be `unobserved` with its reason and leave the family.

#### Scenario: Three measures, one correction
- **WHEN** both sides record all three measures and `reviewedProblems` is `measure`
- **THEN** the section holds three adjusted p-values from one family of three, and the p-value of the first test is not adjusted with them

#### Scenario: The count is leads
- **WHEN** `reviewedProblems` is `leads`
- **THEN** the family holds two measures, and reviewed problems are shown for both sides without a p-value

#### Scenario: No run records established behaviours
- **WHEN** the tasks of the phase declare no `established` behaviour
- **THEN** that measure is `unobserved` with the reason and the family holds the others

#### Scenario: A capped run has no review
- **WHEN** a capped run of the control entered the first test with the result it left
- **THEN** it enters the share of `established` behaviours with what its row holds, and reviewed problems are compared without it, two runs against one in its stratum

#### Scenario: A task without a reference answer leaves the family
- **WHEN** `reviewedProblems` is `measure` and the grid of one task holds no reference answer
- **THEN** reviewed problems are `unobserved` with that reason, and the family holds two measures

#### Scenario: Behaviours stand beside planted faults
- **WHEN** the main measure is `plantedFaults`
- **THEN** the table of secondary measures holds the share of behaviours met, the share of `established` behaviours met and reviewed problems, and no row for planted faults
