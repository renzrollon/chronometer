# Spec Delta

## ADDED Requirements

### Requirement: An answer from a list is reviewed like a run
With `--answers <file>`, the review SHALL also review each listed answer but a `reference` one: a run directory in the stored shape, with an id, a task of the phase, a role and the models that wrote it. The rules for a run SHALL hold for its tree, calls, probes and `review.json`, written in its own directory, and for setting it aside when the review model wrote it or its models are not given. Its id, role and parent SHALL appear in no call.

#### Scenario: A listed answer is reviewed like a run
- **WHEN** a list names a `planted` answer of a task of the phase
- **THEN** it gets a review call and a second-reader call of its own, its tree is built by the rule for a run's tree, and its `review.json` is written in its own directory

#### Scenario: A reference answer is not reviewed
- **WHEN** a list names one `reference` and two `good` answers of a task
- **THEN** the reference answer is listed with the reason `reference`, no call is made for it, and the two others are reviewed

#### Scenario: The role of a listed answer reaches no call
- **WHEN** a list names an answer with the id `g10-out-B7`, the role `planted` and a parent
- **THEN** no file and no prompt of its calls holds the id, the role or the parent's id

#### Scenario: A listed answer written on the review model
- **WHEN** a listed answer names the review model among the models that wrote it
- **THEN** it is listed with the reason `judge-overlap`, no call is made for it, and the other listed answers are reviewed

#### Scenario: A list that fails its checks spends nothing
- **WHEN** a list names a task the phase does not hold
- **THEN** the review exits non-zero before any call and names the answer and the task

#### Scenario: A listed answer whose models are not known
- **WHEN** a listed answer gives no model that wrote it
- **THEN** it is listed with the reason `model-usage-unobserved`, no call is made for it, and a grid can still hold it as a column

### Requirement: A phase's pinned checklist is the one used
When the phase file holds `reviewChecklists`, an object from a task of the phase to the SHA-256 of that task's checklist, the review SHALL refuse before any call when the checklist file of a reviewed task has another hash, or when the object holds no hash for a reviewed task, naming the task. A phase without the key SHALL be reviewed as before. A phase whose `reviewChecklists` names a task it does not hold, or a value that is not 64 hexadecimal characters, SHALL be invalid.

#### Scenario: A checklist that changed after it was pinned
- **WHEN** a phase pins a hash for `T5` and the checklist file of `T5` has gained an item since
- **THEN** the review exits non-zero before any call and names `T5`, the pinned hash and the file's hash

#### Scenario: A task the pin leaves out
- **WHEN** a phase holds `T5` and `T6`, pins a hash for `T5` only, and the review is asked for both
- **THEN** it exits non-zero before any call and names `T6`

#### Scenario: A phase without the key is reviewed as before
- **WHEN** a phase file holds no `reviewChecklists`
- **THEN** the review uses the checklist the directory holds and stores its hash with each answer

#### Scenario: A pin for a task the phase does not hold
- **WHEN** `reviewChecklists` names `T9` and the phase's tasks do not
- **THEN** the phase is invalid, and the message names `reviewChecklists` and `T9`

## MODIFIED Requirements

### Requirement: One answer per call
`node bin/review.mjs <phase>` SHALL review each arm's latest scored run of each task of the phase, by `startedAt` and then ledger order, as the judge picks them, or every scored run of each arm and task when `--every-run` is given. Each answer SHALL have a review call of its own and a second-reader call of its own, and no call SHALL hold a file or a word of another answer.

#### Scenario: Six answers are reviewed apart
- **WHEN** a phase holds one task with six scored runs of six arms, and the review is asked for a dry run
- **THEN** it reports six answers and at most twelve calls, and each call's files come from one run only

#### Scenario: Both runs of an arm are reviewed
- **WHEN** one arm has two scored runs of a task and the review is given `--every-run`
- **THEN** both are reviewed, each with calls of its own, and neither is listed as `superseded`

### Requirement: A run that is not reviewed is listed
A run that is not `ok`, an earlier run of the same arm and task unless `--every-run` is given, a run whose `modelUsage` includes the review model or is not recorded, and a run with no stored diff SHALL NOT be reviewed. The command SHALL print each such run with its reason, and SHALL exit non-zero before any call when no answer is left to review. An answer of a list given with `--answers`, other than a `reference` one, is an answer left to review.

#### Scenario: An earlier run of the same arm is set aside
- **WHEN** one arm has two scored runs of a task and the review is not given `--every-run`
- **THEN** the later one is reviewed and the earlier one is listed as `superseded`

#### Scenario: A run on the review model is left out
- **WHEN** a run's `modelUsage` includes the review model
- **THEN** it is listed with the reason `judge-overlap`, no call is made for it, and every other answer is reviewed

#### Scenario: A run whose models are not known is left out
- **WHEN** a run holds no `modelUsage`, in its row or in its steps
- **THEN** it is listed with the reason `model-usage-unobserved`, and no call is made for it

#### Scenario: A capped run is not reviewed
- **WHEN** a run's status is `capped`
- **THEN** no call is made for it and no `review.json` is written for it

#### Scenario: Nothing is left to review
- **WHEN** every run of a phase is set aside, or the ledger holds no row of the phase, and no list is given
- **THEN** the command prints the reasons, says that no answer is left to review, and exits non-zero before any call

#### Scenario: A capped run stays out under the flag
- **WHEN** an arm has a scored run and a capped run of a task, and the review is given `--every-run`
- **THEN** the scored run is reviewed and no call is made for the capped one

#### Scenario: A phase with a list and no rows
- **WHEN** the ledger holds no row of the phase and the review is given a list of four `good` and `planted` answers
- **THEN** it reviews the four and does not refuse for the missing rows
