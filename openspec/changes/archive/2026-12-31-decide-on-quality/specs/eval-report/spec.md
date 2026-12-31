# Spec Delta

## ADDED Requirements

### Requirement: A phase names its plain side
A phase that names a `control` MAY hold `plainArms`, a list of its arms that work from a plain prompt. The key SHALL need `"mainMeasure": "plantedFaults"` and `livingSpecsFor`, without which every arm keeps the living specs. A phase with `"smoke": true` SHALL NOT hold it, because a smoke report has no such section. A name that is not an arm of the phase, one that `livingSpecsFor` lists and one that `onceFor` lists SHALL each make the phase invalid, with a message that names the key and the arm. The report of a phase without the key SHALL be what it was before the key existed.

#### Scenario: Two plain arms
- **WHEN** a phase with a `control` and planted faults as its main measure holds `"plainArms": ["vibe", "plan-mode"]`, and both run as often as `repetitions` says
- **THEN** the phase is valid, and its report holds the section of the spec workflows against plain prompting

#### Scenario: A plain arm that keeps the specs
- **WHEN** `plainArms` and `livingSpecsFor` both list `openspec`
- **THEN** the phase is invalid, and the message names `plainArms` and `openspec`

#### Scenario: A plain arm that runs once
- **WHEN** `plainArms` and `onceFor` both list `vibe`
- **THEN** the phase is invalid, and the message says that an arm of the plain side runs as often as `repetitions` says

#### Scenario: A plain side without what it needs
- **WHEN** a phase file holds `plainArms` and lacks `control`, `mainMeasure` or `livingSpecsFor`
- **THEN** the phase is invalid, and the message says what the key needs

#### Scenario: A plain side in a smoke phase
- **WHEN** a phase file holds `plainArms` and `"smoke": true`
- **THEN** the phase is invalid, and the message names `plainArms` and `smoke`

#### Scenario: A phase without the key
- **WHEN** the report of a phase without `plainArms` is written before and after this change from the same ledger
- **THEN** the two files are byte-identical

### Requirement: Spec workflows against plain prompting
For a phase with `plainArms` the report SHALL hold a section, before every other comparison, that sets all runs of the control against the runs of the plain arms in the phase. Both start without the target's living specs, and the section SHALL say so. Its primary test SHALL be a two-sided permutation test on test strength, the share of planted faults a run's own tests notice, in which the labels of the two sides are dealt again inside each task: every arrangement when there are at most 100,000, else 100,000 seeded samples. The section SHALL give each side's mean per task with its number of runs, the difference of the spec side minus the plain side, and the p-value. The difference SHALL weigh every task alike.

#### Scenario: Sixteen runs against sixteen
- **WHEN** two spec arms and two plain arms have two runs of each of four tasks
- **THEN** the section holds four rows, one a task, each with four runs a side, and one p-value from 100,000 samples with the seed named

#### Scenario: A difference between the tasks makes no result
- **WHEN** every run of one task scores 0.9 and every run of another 0.6, on both sides
- **THEN** the difference is 0 and the p-value is 1

#### Scenario: The same seed gives the same p
- **WHEN** the report is written twice from the same rows with the same seed
- **THEN** the section is byte-identical in both

### Requirement: Which runs enter the tests of the two questions
Each of these tests SHALL count every planned run of its sides. A run enters when it is scored, or was capped or stalled with the result it left, and holds a value of the measure. Every other planned run, one without a row included, SHALL be left out of that test and named with its phase, its run and the reason. A run SHALL NOT be left out because it left a behaviour unmet. It SHALL have no value of test strength when fewer than half of its faults could be judged, or when its score was taken with a limit in a phase that plants a fault at every site. The section SHALL name the runs that stay in with faults that could not be judged, and those with more than one fault in twenty decided by the time limit. When more than two of a side's planned runs are left out, the test SHALL NOT be made, and the section SHALL say why. Beside the primary test the section SHALL give the number of runs of each side that met every behaviour, and the same comparison over those runs alone, marked as description.

#### Scenario: A run that missed a behaviour
- **WHEN** one run of the spec side met 11 of 12 behaviours and has a score
- **THEN** it enters the primary test, and the count of complete runs of its side is one lower than its runs

#### Scenario: A red suite
- **WHEN** the record of one run says `unobserved`, because its own suite is not green on its own code
- **THEN** the primary test is made without it, and the section names the run with that reason

#### Scenario: Red tests of one changed file
- **WHEN** 50 of the 51 faults of a run could not be judged, because the tests of one changed file are red on the run's own code
- **THEN** the run is left out of the tests on test strength, and is named with how many could be judged

#### Scenario: A score taken with a limit
- **WHEN** the phase holds `everyFaultSite` and one record of the control was taken with at most 40 faults
- **THEN** that run is left out of the tests on test strength, with that limit as the reason

#### Scenario: An arm and task without a run on the other side
- **WHEN** neither run of one arm on one task has a score in the control, and both have one in the phase
- **THEN** all four are left out of the test of the living specs and named, and the row of that test counts none of them

#### Scenario: Three runs of a side are left out
- **WHEN** three of the sixteen planned runs of one side have no score
- **THEN** the primary test is not made, no p-value is printed for it, and the section says how many are left out on each side

#### Scenario: A run that was never made
- **WHEN** a planned run of the control has no row
- **THEN** it counts as left out, with the reason that it has no row

### Requirement: Four secondary tests in one family
The section SHALL make four secondary tests, with p-values adjusted together by Holm and apart from the primary test: the spec side against the plain side on faults found in review, on erosion and on the cloned share of added lines, each dealt inside a task, and the living specs kept against withheld on test strength, dealt inside an arm and a task. For each it SHALL give the runs and the mean of both sides, the difference, the p-value, the adjusted p-value, which direction is better, and whether it is supported at 0.05. A test that is not made SHALL keep its place in the family as if its p-value were 1, and SHALL print no p-value and the reason.

#### Scenario: Four tests, one correction
- **WHEN** all four tests are made and their p-values are 0.01, 0.02, 0.03 and 0.04
- **THEN** each adjusted p-value is 0.04 or more, and the p-value of the primary test is not adjusted with them

#### Scenario: The review is not done yet
- **WHEN** no list of faults found in review is there, and the other three p-values are 0.01, 0.5 and 0.6
- **THEN** the adjusted p-value of the first is 0.04, that of a family of four, and the row of the faults says that they are not counted yet

#### Scenario: One test of the specs, one p-value
- **WHEN** the report also holds the section of the living specs kept against withheld
- **THEN** the difference and the p-value of that test are the same in both sections

### Requirement: Faults found in review come from a frozen list
The report SHALL read the number of faults found in each answer from `results/<phase id>/review-faults/`: `faults.json` with one whole number for each blind id and with how many bugs were planted in the control answers and found, `key.json` from a blind id to a phase and a run, and `faults.sha256` with the hashes of both. It SHALL refuse a file whose hash does not match, a count that is not a whole number of at least 0, an answer without a key, a key without a count, a blind id that stands twice, a run that two answers name, a run that has no row, and a key that marks no answer as `planted`. When fewer than half of the planted bugs were found, the test on these faults SHALL NOT be made. An answer that the key marks as `planted` SHALL be skipped. Without the folder the measure SHALL be `unobserved`. The section SHALL print both hashes and how many planted bugs were found, and no word of what a fault is.

#### Scenario: A list that was changed after it was frozen
- **WHEN** one count in `faults.json` is changed and `faults.sha256` is not
- **THEN** the report is refused, and the message names the file and both hashes

#### Scenario: A key that was changed after it was frozen
- **WHEN** two entries of `key.json` are exchanged and `faults.sha256` is not written again
- **THEN** the report is refused, and the message names the file and both hashes

#### Scenario: The reviewers missed most planted bugs
- **WHEN** 11 of 24 planted bugs were found
- **THEN** the test on faults found in review is not made for that reason, and it keeps its place in the family

#### Scenario: A phase and its control hold the same run id
- **WHEN** the key names `griddle-8-openspec-1` of the phase and of its control
- **THEN** each run gets its own count

#### Scenario: A control answer with planted bugs
- **WHEN** the key marks one answer as `planted`
- **THEN** its count enters nothing, and the report is written

### Requirement: What the two questions leave to description
Under its tests the section SHALL give, marked as description and without a verdict: the living specs kept against withheld on the other three measures; the mean price, time, added code lines and lines out of scope of each side, with the ratio of the two prices; every arm of the phase ranked inside each task on each measure, with the mean of its ranks on each measure and overall; and, when `vibe` is a plain arm with two runs a task, the mean over tasks of the better of its two runs on test strength beside the spec side's mean, with the price of two such runs beside that of one spec-side run. It SHALL say which arms ran each task once and that they are ranked and never tested.

#### Scenario: Ties share a rank
- **WHEN** three of six arms have a cloned share of 0 on a task and the others more
- **THEN** each of the three gets rank 2 on that task and measure

#### Scenario: A lower value is better
- **WHEN** one arm has the lowest erosion of a task
- **THEN** its rank there is 1

#### Scenario: A measure that nobody has yet
- **WHEN** no answer has a count of faults found in review
- **THEN** the arms are ranked on the other three measures, and the table says so

### Requirement: The section words its result as the plan fixed it
When the primary p-value is below 0.05 the section SHALL say which side's tests are stronger on these tasks, with the size and the price ratio. It SHALL give the mean of each arm of both sides, and when the arms of the leading side do not all stand above every arm of the other, it SHALL say that the lead is not shared and SHALL claim nothing for the side as a whole. Otherwise it SHALL say that this design could show no difference in test strength, and, for sides of sixteen planned runs, how often it would show a true difference of 10, 8, 5 and 3 points. It SHALL say that no secondary test changes that reading, that the result speaks for the tasks of the phase alone, and the limits the plan names.

#### Scenario: A tie
- **WHEN** the primary p-value is 0.4
- **THEN** the section gives the difference and the p-value, says that no difference could be shown, gives the four power figures and does not claim equality

#### Scenario: One arm carries the lead
- **WHEN** `vibe` has a mean test strength of 0.6, the three other arms 0.8, and the primary p-value is below 0.05
- **THEN** the section gives the four means, says that the lead is not shared because `plan-mode` stands level with the spec arms, and does not say that the spec workflows leave the stronger tests

#### Scenario: The plain side is higher
- **WHEN** the plain side notices more and the primary p-value is 0.01
- **THEN** the section says that plain prompting leaves the stronger tests on these tasks

## MODIFIED Requirements

### Requirement: Three secondary measures in one family
Under that test the report SHALL give the same comparison, over the same runs, for three more measures, with p-values adjusted together by Holm, apart from the first test: the share of `established` behaviours met; planted faults noticed, or, when planted faults are the main measure, the share of behaviours met in their place; and, when `reviewedProblems` is `measure`, reviewed problems per answer. A run with no value for a measure leaves it alone. A measure one side lacks, or whose grid is incomplete in pass 1 or has no reference answer, SHALL be `unobserved` with its reason and leave the family.

In a phase with `plainArms` the test of the specs is one of the four secondary tests of another section. There this section SHALL name that section, SHALL give no verdict on its test, and SHALL describe the two shares of behaviours without a p-value and without a row for reviewed problems.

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

#### Scenario: The specs test in a phase with a plain side
- **WHEN** the report of a phase with `plainArms` is written
- **THEN** the section of the living specs gives the difference and the p-value of its test, says that it is one of four tests corrected together in the section of the spec workflows, and holds no other p-value

### Requirement: Quality comparisons are a family of their own
In a phase that holds `vibe` and is not a smoke phase, the report SHALL run the paired test of the comparison against `vibe`, for each other arm, on three measures: added code lines, erosion, and the cloned share of added lines. They are fixed here before `open-tasks` has a row, and SHALL NOT be changed for a phase that has rows. These tests SHALL form one Holm family of their own. A row written before the measures existed holds no quality field. When a phase holds such a scored row, the report SHALL label its quality comparisons `chosen afterwards` and say that the measures were picked after the phase had rows. A run pair with the measure `unobserved` or absent on either side SHALL be dropped from that test and counted.

In a phase with `plainArms` the report SHALL make none of these tests. It SHALL describe every pair of arms, those with `vibe` included, and name the section that tests erosion and the cloned share.

#### Scenario: Three arms against vibe give nine tests
- **WHEN** a phase holds `vibe`, `plan-mode`, `openspec` and `interlock`, with valid pairs in nine tasks
- **THEN** the quality table holds nine tests, every adjusted p-value is over those nine, and the smallest adjusted p-value a comparison can reach is 0.035

#### Scenario: A phase that ran before the measures were chosen
- **WHEN** the report renders `three-way`, whose rows hold no quality field, with measures from a regrade
- **THEN** its quality comparisons carry the label `chosen afterwards`

#### Scenario: A phase that ran after
- **WHEN** every scored row of a phase holds a quality field, whether its measures were taken or not
- **THEN** its quality comparisons do not carry the label

#### Scenario: A measure that never varies
- **WHEN** erosion is 0 in every scored run of a phase
- **THEN** each erosion comparison shows a mean difference of 0 and a raw p-value of 1, and still counts as one of the family's tests

#### Scenario: A five-task phase is underpowered
- **WHEN** an arm has valid pairs in 5 tasks
- **THEN** each of its quality comparisons prints a minimum attainable p-value of 0.0625 and the label `underpowered`, with its mean difference and interval as the result

#### Scenario: A smoke phase has no quality test
- **WHEN** the report renders a phase marked `smoke`
- **THEN** it holds the quality measures per task and arm, and no quality comparison

#### Scenario: A phase with a plain side
- **WHEN** the report renders a phase with `plainArms`, `vibe` and five other arms
- **THEN** the quality section describes all fifteen pairs with an interval and no p-value, and names the section of the spec workflows against plain prompting

### Requirement: Unequal inputs label every caption
In a phase whose rows record both states, every table caption SHALL hold the label `unequal inputs`, after a `smoke` or `partial` label and before a label that the table adds itself, such as `chosen afterwards`. The label SHALL be on captions only: the `Status:` line and the sentence that a partial phase is left out of trends SHALL read as they would without it. In a phase with `plainArms` the tables of the primary test, the four arms, the secondary tests, the runs left out and the price of both sides SHALL NOT hold the label, because both sides of the main question start without the living specs; the section SHALL say so.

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

#### Scenario: The main question of a phase with a plain side
- **WHEN** the report of a phase with `plainArms` is rendered, whose rows record both states
- **THEN** the table of the primary test holds no `unequal inputs`, the text above it says that the inputs of the two sides are equal, and the table of the ranked arms holds the label
