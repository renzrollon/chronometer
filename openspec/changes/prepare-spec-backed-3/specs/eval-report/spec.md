# Spec Delta

## ADDED Requirements

### Requirement: Reviewed problems in the report
When a grid of runs exists for a task of the phase, the report SHALL hold a section `## Reviewed problems` after the behaviours, from pass 1: per task and deciding run of the phase, its unmet behaviours by kind, its reviewed problems by class, its count and its `read-only` problems; per task and arm, the means over those runs with their number; and the numbers of probes accepted and admitted. A run not reviewed SHALL read `not reviewed`, never 0. A phase without a grid SHALL report as before.

#### Scenario: A reviewed phase
- **WHEN** a phase has a grid for one task with six deciding runs of six arms
- **THEN** the section holds a row per run with its counts by kind and class, a row per arm with its mean and `1 run`, and the line on probes

#### Scenario: A run that was not reviewed is no zero
- **WHEN** an arm of a phase without a `control` has two scored runs of a task and one of them was reviewed
- **THEN** the other reads `not reviewed`, and the arm's mean rests on one run and says so

#### Scenario: A phase without a grid reports as before
- **WHEN** the report of a phase that has no grid is written before and after this change from the same ledger
- **THEN** the two files are byte-identical

#### Scenario: A reference answer is in no row
- **WHEN** a grid holds a reference answer beside the runs of the phase
- **THEN** the tables of runs and of arms do not hold it

#### Scenario: The control's runs are in no row of this section
- **WHEN** the grid of a phase with a `control` holds the runs of both phases
- **THEN** the tables of this section hold the phase's own runs only, and no mean pools a run of the control with one of the phase

#### Scenario: The section quotes no claim
- **WHEN** the section is written for a grid whose problems carry claims and probes
- **THEN** it holds ids and numbers, and no claim and no line of a probe

#### Scenario: A smoke report has no such section
- **WHEN** the report of a smoke phase that has a grid is written
- **THEN** it holds no `## Reviewed problems` section

### Requirement: A run that does not decide is shown apart
A reviewed run of the phase that is no deciding answer of its grid SHALL be shown in a table of its own, under a line that says it was marked against the probes of the deciding runs only. One the grid left out for its review model SHALL be named under that table with both models and SHALL have no row. It SHALL enter no mean, no floor and no test of the report.

#### Scenario: Another arm's run beside the runs of the test
- **WHEN** a phase with a `control` holds a reviewed run of an arm that the control does not hold
- **THEN** that run stands in the table of its own with that line, and the per-arm table of the section holds no row for its arm

#### Scenario: A run left out for its review model
- **WHEN** the grid names a run of `vibe` as left out because another model reviewed it
- **THEN** the report names that run with both models under the table, and no table holds a row for it

### Requirement: An incomplete grid is shown as incomplete
While pass 1 of a task's grid is incomplete, the section SHALL say so above that task's tables, with the number of cells that were not run and of the runs and reviews it waits for. The reviewed problems, the counts and the number of admitted probes of that task SHALL then be `unobserved`, with that reason, in its tables and in every test of the report.

#### Scenario: A grid that was stopped half way
- **WHEN** the grid of a task holds the cells of four answers of eight
- **THEN** the section says that the grid is incomplete and how many cells were not run, and no p-value of the report rests on that task's reviewed problems

#### Scenario: A grid that waits for a review
- **WHEN** two of the eight deciding runs of a task have no finished review
- **THEN** the section says that the grid waits for two reviews, gives the unmet behaviours of the other runs, and gives their reviewed problems and counts as `unobserved`, never 0

### Requirement: The floors stand beside every gap
Under the per-arm table of reviewed problems the report SHALL give the two floors of the grid, each with the number of pairs it rests on, or `unobserved` with the reason. For each pair of arms with a mean it SHALL give the difference of their means of reviewed problems, marked `within the floors` when it is not larger than the larger observed floor and `no floor` when neither is observed. It SHALL test none of these differences.

#### Scenario: A gap inside the floor
- **WHEN** two arms differ by 0.5 reviewed problems and the floor of two runs of one arm is 1.0
- **THEN** the pair's line holds the difference and `within the floors`

#### Scenario: A gap above both floors
- **WHEN** two arms differ by 2.5 and the two floors are 1.0 and 0.5
- **THEN** the pair's line holds the difference and no mark, and no p-value

#### Scenario: No floor was measured
- **WHEN** neither floor of a task's grid is observed
- **THEN** every pair's line holds `no floor`

### Requirement: Reviewed problems are a measure only when the phase says so
A phase MAY hold `reviewedProblems` with the value `measure` or `leads`; without the key it is `leads`. Under `leads` the section of reviewed problems SHALL say under its heading that the count is information only, and the count SHALL enter no test of the report. Any other value SHALL make the phase invalid.

#### Scenario: Leads by default
- **WHEN** a phase file holds no `reviewedProblems` and a grid exists
- **THEN** the section says that the count is information only, and no p-value of the report rests on it

#### Scenario: A value that is neither
- **WHEN** a phase file holds `"reviewedProblems": "yes"`
- **THEN** the phase is invalid, and the message names the key and the two values

### Requirement: A phase names its control
A phase MAY hold `control`, the id of another phase. That phase file SHALL exist, hold only arms of this phase, none of them in the `onceFor` of either, keep the living specs for none of them while this phase keeps them for each, and equal this phase in tasks, repetitions, model, effort, CLI, permission mode, conditions, graders' rules, step caps and `reviewChecklists`. Otherwise the driver and the report SHALL refuse the phase, naming `control` and what differs.

#### Scenario: A control that fits
- **WHEN** a phase of six arms keeps the specs for two of them and names a control with those two arms, an empty `livingSpecsFor` and the same tasks, repetitions, pins and caps
- **THEN** both phases are valid

#### Scenario: A control with another task list
- **WHEN** the control holds one task and the phase holds two
- **THEN** the driver refuses the phase before any run and names `control` and `tasks`

#### Scenario: A control that keeps the specs for an arm
- **WHEN** the control's `livingSpecsFor` names one of its arms
- **THEN** the phase is refused, and the message names `control` and the arm

#### Scenario: A control with another checklist pin
- **WHEN** the phase pins a checklist hash for a task and its control pins another, or none
- **THEN** the phase is refused, and the message names `control` and `reviewChecklists`

#### Scenario: A control arm that runs once
- **WHEN** the phase's `onceFor` names an arm that its control holds
- **THEN** the phase is refused, and the message names `control`, `onceFor` and the arm

#### Scenario: A control that is missing
- **WHEN** a phase names a control whose file does not exist
- **THEN** the phase is refused, and the message names `control` and the file

### Requirement: The living specs kept against withheld
For a phase with a `control`, the report SHALL hold a section, after the comparison of the phase's `focusArm`, that sets the runs of the control's arms in the phase beside their runs in the control: per arm and task, the mean share of behaviours met on each side with its number of runs, and one two-sided permutation test of the difference over all of them, in which the labels are dealt again inside each arm and task. With no run on one side it SHALL say so and test nothing.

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

### Requirement: The test of the specs is exact where it can be
The p-value of that test SHALL come from every arrangement of the labels when there are at most 100,000 of them, and from seeded sampling above that. The section SHALL give the smallest p the runs could reach, and no p-value it prints SHALL be below it.

#### Scenario: Every arrangement is counted
- **WHEN** four strata, each an arm and a task, hold two runs on each side
- **THEN** the p-value is a count over 1,296 arrangements, and the smallest p is given as 0.0015

#### Scenario: A clean split in three strata of four
- **WHEN** both runs with the specs score above both runs without them in three strata, and all four runs are equal in the fourth
- **THEN** the p-value is 0.0093

#### Scenario: The same seed gives the same p
- **WHEN** the runs give more than 100,000 arrangements and the report is written twice with the same seed
- **THEN** the section is byte-identical in both, and it names the seed

### Requirement: Which runs enter the test of the specs
A run SHALL enter that test when it is scored, or when it was capped or stalled and its row holds the result it left, as in a comparison of two arms under version 2 of the graders' rules. A run of any other status SHALL be counted beside the table and SHALL enter nothing.

#### Scenario: A capped run of the control
- **WHEN** one run of the control was capped and its row holds 12 of 16 behaviours met
- **THEN** it enters the test with 0.75, and its stratum holds two runs on each side

#### Scenario: A run that failed in the harness
- **WHEN** one run of the control is a `harness_failure`
- **THEN** its stratum holds two runs against one, the run is counted beside the table, and the smallest p is that of the runs that entered

### Requirement: Three secondary measures in one family
Under that test the report SHALL give the same comparison, over the same runs, for the share of `established` behaviours met, for planted faults noticed and, when `reviewedProblems` is `measure`, for reviewed problems per answer, with p-values adjusted together by Holm, apart from the first test. A run with no value for a measure leaves it alone. A measure one side lacks, or whose grid is incomplete in pass 1 or has no reference answer, SHALL be `unobserved` with its reason and leave the family.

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

### Requirement: Unmet behaviours are named for both sides
The section SHALL give, for each side, how many of its runs in that test met every behaviour, and for each task the ids of the behaviours that runs left unmet, each with the number of runs of each side that did.

#### Scenario: Both sides at the ceiling
- **WHEN** eight of eight runs with the specs and seven of eight without met every behaviour
- **THEN** the section says 8 of 8 and 7 of 8, and names the one behaviour that one run left unmet

#### Scenario: Both sides miss the same behaviour
- **WHEN** two of four runs with the specs and two of four without left `B9` of a task unmet
- **THEN** the section gives `B9` with 2 of 4 on each side

### Requirement: The section says what its test does and does not show
The section SHALL say that its two sides are the same arms with and without the target's living-spec directories, that the runs of the control belong to another phase, with the dates of the first and last run of each side, and that a difference that is not shown is no proof that there is none. It SHALL give the difference observed whatever the p-value, and SHALL say that it speaks for the tasks of the phase and for no others.

#### Scenario: A tie is reported with its numbers
- **WHEN** the test's p-value is 0.4
- **THEN** the section gives the difference observed and the p-value, says that no difference is shown and that this is no proof of equality, and names the tasks it speaks for

#### Scenario: The two sides ran at different times
- **WHEN** the control's last run ended a day before the phase's first run began
- **THEN** the section gives both spans of dates
