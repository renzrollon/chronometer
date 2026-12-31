# Spec Delta

## MODIFIED Requirements

### Requirement: The tasks of the third spec-backed comparison
The catalog SHALL hold `griddle-10` and `griddle-11`, two spec-backed open tasks that each ask for a new feature of griddle. They were written for the third spec-backed comparison, which left them out, and are adopted for the fourth. Each SHALL declare 14 to 20 behaviours, at least four of them `implied` and at least six `established`, under at least four living-spec capabilities. The living specs of its start SHALL NOT describe the feature it asks for. The plan of the phases that run them SHALL state these numbers. The rules of the other open tasks hold for both.

#### Scenario: The size of a new task
- **WHEN** `tasks/griddle-10/task.json` is read
- **THEN** it declares 14 to 20 behaviours, at least four of the kind `implied` and at least six of the kind `established`, and at least four capabilities under `specBacked`

#### Scenario: The specs of the start do not hold the answer
- **WHEN** the snapshot of `griddle-11` is built and its audit is read
- **THEN** the snapshot holds no change folder of the answer, and the audit's record says that no living spec of the start describes the feature the brief asks for

#### Scenario: The plan states what the manifests hold
- **WHEN** the plan of `spec-backed-4` and the two manifests are compared
- **THEN** the plan's numbers of behaviours, of `implied` and of `established` behaviours equal the manifests'

### Requirement: A spec-backed task is tried with and without the living specs
Before a spec-backed task joins a comparison, at least three fresh agents SHALL answer it from a tree without the living-spec directories and three from a tree with them, each group in three different ways of working. The trial SHALL be read on the main measure of that comparison, by a rule that reads no label of an answer and that is written down before an answer is measured. Where the main measure is the share of behaviours met, the task SHALL be left out only when every answer meets every behaviour. Where it is planted faults noticed, the task SHALL be left out only when the scores leave no room: fewer than four of every six answers have an observed score, or the scores span less than 0.10, or more than half of them reach 0.95. It SHALL NOT be chosen, left out or changed because one input's answers did better. The plan SHALL list each candidate tried with both groups' scores.

#### Scenario: Six complete answers
- **WHEN** all six trial answers of a candidate meet every behaviour, and the main measure of the comparison is the share of behaviours met
- **THEN** the candidate joins no phase of that comparison, and the plan names it with its scores

#### Scenario: The answers with the specs did better
- **WHEN** the three answers with the specs meet more behaviours than the three without
- **THEN** the task stays as it is, and the plan gives both scores as what the trial showed and not as a result

#### Scenario: One group is complete and the other is not
- **WHEN** the three answers without the specs meet every behaviour and one answer with them does not
- **THEN** the task is kept, because not every trial answer is complete

#### Scenario: Complete answers whose tests differ
- **WHEN** every trial answer of a task meets every behaviour, their shares of planted faults noticed run from 0.75 to 0.98, and two of six reach 0.95
- **THEN** the task may join a comparison whose main measure is planted faults noticed, and that plan says that every trial answer was complete

#### Scenario: Tests that leave no room
- **WHEN** four of six trial answers of a task notice 0.95 or more of their planted faults
- **THEN** the task joins no comparison whose main measure is planted faults noticed

#### Scenario: The rule reads no label
- **WHEN** the scores of the trial answers are read for room
- **THEN** the rule is applied to all answers of the task together, and which of them had the living specs changes nothing

### Requirement: Three candidates, one revision each
The candidates for the two tasks SHALL be tried in the order the plan fixes before the first trial, and at most three SHALL be tried. A candidate MAY be revised once after its trial, by someone who is told neither which input nor which way of working each trial answer had, and SHALL then be tried again with new agents. When fewer than two candidates are adopted, no phase of the comparison SHALL start, and the plan SHALL report the trials as the result. A candidate that one comparison left out MAY be adopted for a later comparison with another main measure, unchanged; the plan of that comparison SHALL say which comparison left it out and why.

#### Scenario: A candidate that every answer completes twice
- **WHEN** all trial answers of a candidate are complete, and all trial answers of its one revision are complete too
- **THEN** the candidate is left out and the next one in the plan's order is tried

#### Scenario: Only one candidate is adopted
- **WHEN** three candidates were tried and one was adopted
- **THEN** the driver refuses both phases for the missing task, and the plan reports the trials as the result

#### Scenario: The reviser does not know the inputs
- **WHEN** a candidate is revised after its trial
- **THEN** the reviser reads the trial answers under letters, and nothing it is given says which answer had the living specs or how its agent was told to work

#### Scenario: A task left out on behaviours is adopted for its tests
- **WHEN** a candidate was left out because every trial answer was complete, and a later comparison decides on planted faults noticed
- **THEN** its request, its start, its reference answer and its hidden tests are adopted as they were, and the later plan names the earlier comparison and its reason
