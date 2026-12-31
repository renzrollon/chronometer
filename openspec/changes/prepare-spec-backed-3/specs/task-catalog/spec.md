# Spec Delta

## ADDED Requirements

### Requirement: The tasks of the third spec-backed comparison
The catalog SHALL hold `griddle-10` and `griddle-11`, two spec-backed open tasks that each ask for a new feature of griddle. Each SHALL declare 14 to 20 behaviours, at least four of them `implied` and at least six `established`, under at least four living-spec capabilities. The living specs of its start SHALL NOT describe the feature it asks for. The plan of the phases that run them SHALL state these numbers. The rules of the other open tasks hold for both.

#### Scenario: The size of a new task
- **WHEN** `tasks/griddle-10/task.json` is read
- **THEN** it declares 14 to 20 behaviours, at least four of the kind `implied` and at least six of the kind `established`, and at least four capabilities under `specBacked`

#### Scenario: The specs of the start do not hold the answer
- **WHEN** the snapshot of `griddle-11` is built and its audit is read
- **THEN** the snapshot holds no change folder of the answer, and the audit's record says that no living spec of the start describes the feature the brief asks for

#### Scenario: The plan states what the manifests hold
- **WHEN** the plan of `spec-backed-3` and the two manifests are compared
- **THEN** the plan's numbers of behaviours, of `implied` and of `established` behaviours equal the manifests'

### Requirement: An established rule that the answer must keep by itself
At least four `established` behaviours of each of the two tasks SHALL be marked `own` in the basis record. A behaviour is `own` when the file its rule rests on is none the reference answer adds or changes, a living spec of the start states the rule, and the reference answer with the lines that keep it taken out, and nothing added, leaves that behaviour unmet. The record SHALL give, for every `established` behaviour, that file, whether it is among the answer's files, and the audit's mark.

#### Scenario: A rule that reuse keeps for free is not own
- **WHEN** the reference answer calls the application's existing function for its feature and meets a behaviour without a line of its own for that rule
- **THEN** the behaviour is not marked `own`

#### Scenario: The answer with the lines taken out
- **WHEN** the lines that keep an `own` behaviour are taken out of the reference answer and nothing is added
- **THEN** the hidden tests leave that behaviour unmet on the result

#### Scenario: A rule in a file the answer changes is not own
- **WHEN** the file an `established` behaviour rests on is in the task's list of answer files
- **THEN** the behaviour is not marked `own`

### Requirement: The living specs are audited against each behaviour
Before a spec-backed task is adopted, someone who knows no arm's result SHALL read each behaviour, and each item of the task's review checklist, against the living specs of the task's start and mark it `agrees`, `silent` or `contradicts`. One marked `contradicts` SHALL be repaired or taken out, so that no answer is failed, and no problem is counted, for following a living spec. The marks live with the basis record; the plan SHALL give how many behaviours of each task carry each mark.

#### Scenario: A behaviour a living spec speaks against
- **WHEN** the audit finds that a living spec states the opposite of what a behaviour's test expects
- **THEN** the behaviour is repaired or taken out before the task is adopted, and the two-way proof is made again

#### Scenario: A checklist item a living spec speaks against
- **WHEN** an item of the task's checklist rests on a file whose rule a living spec states differently
- **THEN** the item is taken out before the checklist is pinned

#### Scenario: A rule the specs and the code state differently
- **WHEN** the living specs say that one role may do a thing and the code lets another role do it
- **THEN** no behaviour and no checklist item of the task decides which of the two an answer follows

#### Scenario: The plan gives the audit's counts
- **WHEN** the plan of `spec-backed-3` is read
- **THEN** it gives, for each task, how many behaviours are marked `agrees` and `silent`, and says that none is marked `contradicts`

### Requirement: A spec-backed task is tried with and without the living specs
Before a spec-backed task joins a comparison, at least three fresh agents SHALL answer it from a tree without the living-spec directories and three from a tree with them, each group in three different ways of working. The task SHALL be left out only when every one of them meets every behaviour. It SHALL NOT be chosen, left out or changed because one input's answers did better. The plan SHALL list each candidate tried with both groups' scores.

#### Scenario: Six complete answers
- **WHEN** all six trial answers of a candidate meet every behaviour
- **THEN** the candidate joins no phase, and the plan names it with its scores

#### Scenario: The answers with the specs did better
- **WHEN** the three answers with the specs meet more behaviours than the three without
- **THEN** the task stays as it is, and the plan gives both scores as what the trial showed and not as a result

#### Scenario: One group is complete and the other is not
- **WHEN** the three answers without the specs meet every behaviour and one answer with them does not
- **THEN** the task is kept, because not every trial answer is complete

### Requirement: Three candidates, one revision each
The candidates for the two tasks SHALL be tried in the order the plan fixes before the first trial, and at most three SHALL be tried. A candidate MAY be revised once after its trial, by someone who is told neither which input nor which way of working each trial answer had, and SHALL then be tried again with new agents. When fewer than two candidates are adopted, no phase of the comparison SHALL start, and the plan SHALL report the trials as the result.

#### Scenario: A candidate that every answer completes twice
- **WHEN** all trial answers of a candidate are complete, and all trial answers of its one revision are complete too
- **THEN** the candidate is left out and the next one in the plan's order is tried

#### Scenario: Only one candidate is adopted
- **WHEN** three candidates were tried and one was adopted
- **THEN** `tasks/griddle-11/` does not exist, the driver refuses both phases for the missing task, and the plan reports the trials as the result

#### Scenario: The reviser does not know the inputs
- **WHEN** a candidate is revised after its trial
- **THEN** the reviser reads the trial answers under letters, and nothing it is given says which answer had the living specs or how its agent was told to work

### Requirement: A trial answer is built and graded by the harness
`node bin/trial.mjs build` SHALL make a trial tree from a starting tree, a brief and an interface note, with the target's dependencies and without its living-spec directories unless `--with-specs` is given. `grade` SHALL run given hidden tests on a trial answer under the grading environment, only on a disposable runner, and SHALL count a behaviour as met only when a test of it ran and all its tests passed. Neither SHALL call a model, write a ledger row or need an adopted task.

#### Scenario: A tree without the specs
- **WHEN** a trial tree is built from a start that holds a living-spec directory, without `--with-specs`
- **THEN** the tree holds no file under that directory and no `.claude/` folder, and its `REQUEST.md` holds the brief and the interface note

#### Scenario: A tree with the specs
- **WHEN** the same tree is built with `--with-specs`
- **THEN** it holds the living-spec directory as the start has it, and nothing else differs

#### Scenario: A test file that does not load
- **WHEN** a hidden test file fails to load in a trial tree
- **THEN** every behaviour that only that file tests is unmet, and `grade` says that the file did not load and exits non-zero

#### Scenario: A skipped test meets nothing
- **WHEN** the only test of a behaviour is skipped
- **THEN** that behaviour is unmet

#### Scenario: Off the runner, no trial is graded
- **WHEN** `grade` runs without `CHRONOMETER_DISPOSABLE_RUNNER=1`
- **THEN** it runs no code of the trial tree and says so

#### Scenario: A trial leaves no record in the ledger
- **WHEN** a trial tree is built and graded
- **THEN** the ledger holds no new row, no model was called, and the result is a file beside the trial tree

### Requirement: Grading leaves a trial tree as it was
`grade` SHALL run in a copy of the trial tree, under `chronometer-trial/` in the system temporary directory, and SHALL leave the tree as it found it, with no hidden test and no result file in it. It SHALL write its result beside the tree. On an interrupt or a termination signal it SHALL end its test run with every process it started and remove the copy.

#### Scenario: A graded tree holds no hidden test
- **WHEN** a trial tree has been graded
- **THEN** every file of the tree is what it was before, and the tree holds no hidden test and no result file

#### Scenario: A grading that is interrupted
- **WHEN** `grade` is interrupted while the hidden tests run
- **THEN** no process it started is running, its copy is gone, and it exits non-zero

### Requirement: A trial tree becomes an answer the review can read
`node bin/trial.mjs pack` SHALL turn a tree that answers an adopted task into a run directory in the stored shape: the task's snapshot as the baseline and one commit with the tree's differences, less `REQUEST.md` and every hidden test path of the task. With `--reference` it SHALL pack the task's reference answer without its hidden tests. The record SHALL carry no mark that exempts a run from the run-code gate. A packed answer SHALL rebuild to the tree it was packed from, less what was left out.

#### Scenario: A packed answer rebuilds
- **WHEN** a trial tree is packed and the result is rebuilt as a stored run is
- **THEN** the rebuilt tree equals the trial tree, file for file, apart from the dependency folder and `REQUEST.md`

#### Scenario: The reference answer holds no hidden test
- **WHEN** the reference answer of a task is packed
- **THEN** the packed tree holds the answer's files and no hidden test of the task

#### Scenario: A tree that still holds a hidden test
- **WHEN** the tree given to `pack` holds a file at a hidden test path of the task
- **THEN** the packed answer holds no file at that path

#### Scenario: A packed answer is not exempt from the gate
- **WHEN** a packed answer, the reference answer among them, is graded with `node bin/grade.mjs` without `CHRONOMETER_DISPOSABLE_RUNNER=1`
- **THEN** no code of it is executed, because its record does not mark it as an oracle run

#### Scenario: A task that is not adopted
- **WHEN** `pack` is given a task that has no folder under `tasks/`
- **THEN** it exits non-zero and names the task

## MODIFIED Requirements

### Requirement: Behaviours are declared
An open task SHALL list 6 to 12 behaviours in `task.json` under `behaviours`, from an id (`B1`, `B2` and so on) to its kind: `stated` and `implied`, or, for planted bugs, `reported` and `unreported`. A task uses one pair and both its kinds. A spec-backed task MAY list up to 20, and MAY give the kind `established` beside `stated` and `implied`, for a behaviour that rests on what the tree without the living-spec directories establishes and not on the brief. Each hidden test SHALL carry one id at the start of its title, except in a replaced baseline file, and no describe title SHALL carry one.

#### Scenario: A list of behaviours passes
- **WHEN** `task.json` gives `B1` to `B8`, five of them `stated` and three `implied`
- **THEN** the validator reports no problem for it

#### Scenario: Mixed pairs are refused
- **WHEN** `task.json` gives one behaviour as `stated` and another as `unreported`
- **THEN** validation fails for that task and names the two pairs

#### Scenario: A behaviour nobody tests is refused
- **WHEN** the hidden tests of an open task hold no test for a declared behaviour, or a test whose id is not declared or is missing
- **THEN** the precheck exits non-zero and names the id, or counts the tests without one

#### Scenario: A tag in a describe title is refused
- **WHEN** a describe title of a hidden test file holds `B3: `
- **THEN** the tests under it count as tests without an id, and the precheck exits non-zero

#### Scenario: A spec-backed task with established behaviours
- **WHEN** a spec-backed task gives sixteen behaviours, five `stated`, four `implied` and seven `established`
- **THEN** the validator reports no problem for it, and a graded run's tally holds a count for each of the three kinds

#### Scenario: Twenty-one behaviours are refused
- **WHEN** a spec-backed task gives twenty-one behaviours
- **THEN** validation fails for that task and names the limit of twenty

#### Scenario: A third kind on a task that is not spec-backed
- **WHEN** an open task without `specBacked` gives one behaviour as `established`, or gives thirteen behaviours
- **THEN** validation fails for that task and says that only a spec-backed task may

#### Scenario: Established behaviours alone are refused
- **WHEN** a spec-backed task gives `established` and `stated` behaviours and none that is `implied`
- **THEN** validation fails for that task, because a task uses both kinds of its pair

### Requirement: The spec-backed task
The catalog SHALL hold `griddle-8`, the first spec-backed task: an open task taken from griddle's history. Its answer SHALL list more source files than the answer of any griddle task that ran before it, and its behaviours SHALL fall under at least four living-spec capabilities. The plan of the phases that run it SHALL state both numbers. The rules of the other open tasks hold for it. It is not the only spec-backed task: see "The tasks of the third spec-backed comparison".

#### Scenario: Larger than the tasks before it
- **WHEN** `tasks/griddle-8/task.json` is read
- **THEN** its `oracle` lists more than the 21 files of `griddle-5`, and its `specBacked.capabilities` holds at least four names
