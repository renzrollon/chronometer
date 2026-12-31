# problem-count Specification

## Purpose
Counts, per answer, the problems that a challenge did not remove: every probe a review stored is run on every answer of its task, a probe counts only when it tells a fixed set of answers apart, and an answer's count is its reviewed problems and its unmet behaviours, each once. It also measures how far that count can be trusted.

## Requirements

### Requirement: Every probe is run on every answer of its task
`node bin/grid.mjs <phase>` SHALL, for each task of the phase, run every probe that a review of that task stored and the probe policy accepted, on every answer of the grid: the runs of the phase and of the phase its `control` key names that have a finished review, and the answers of a list given with `--answers`. It SHALL make no model call. On its own answer a probe's stored result SHALL be taken, and a probe the review stored without running SHALL be run.

#### Scenario: Six answers and ten probes
- **WHEN** a task has six reviewed answers and their reviews stored ten accepted probes
- **THEN** the grid of that task holds sixty cells, one per probe and answer

#### Scenario: No model is called
- **WHEN** the command runs with no `claude` on the `PATH` and no authentication variable set
- **THEN** it runs every cell and writes the grid

#### Scenario: A probe that its own answer passes
- **WHEN** a probe passed on the answer it was written for, and another answer of the task fails it by assertion
- **THEN** the grid holds both results, and the first is the one `review.json` stored

#### Scenario: A probe that waited in the review
- **WHEN** a review stored a probe without running it, because it ran off a disposable runner, and the grid runs on one
- **THEN** the grid runs that probe on its own answer as on the others

#### Scenario: The control's answers stand in the same grid
- **WHEN** a phase names a control, and both phases hold reviewed runs of one task
- **THEN** every probe from a review of either phase has a cell for every reviewed run of both

#### Scenario: A probe the policy refused has no row
- **WHEN** a review stored a probe that the probe policy refused
- **THEN** the grid holds no cell for it and counts it among the probes that were not accepted

### Requirement: A review is finished when both its calls are
In a pass, the review of an answer SHALL be finished when its review call is stored and `ok`, and its second-reader call is stored and `ok` or no problem was left to send to one. A run without a finished review SHALL be no column of the grid, and the grid SHALL name it with the reason. A listed answer without one SHALL stay a column.

#### Scenario: A run whose review gave no answer is no column
- **WHEN** the review call of a run is stored as `unobserved`
- **THEN** the grid holds no column for that run and names it with the reason

#### Scenario: A review that stopped between its two calls
- **WHEN** the ceiling stopped the review of a run after its first call, so that its `review.json` holds three problems and no second-reader call
- **THEN** the grid holds no column for that run and names it with the reason that the second reader was not asked

#### Scenario: A review with nothing to challenge
- **WHEN** the review call of a run is `ok` and listed no problem, or only problems that were dropped
- **THEN** its review is finished without a second call, and the grid holds a column for it

### Requirement: A cell is run as a probe is run
Each cell SHALL be run as `answer-review` runs a probe: on the rebuilt answer with the text the answer wrote, under the grading environment and the probe's time limit, only on a disposable runner, whatever the answer's record says, and no copy SHALL be left afterwards. A cell SHALL be `fails`, `passes` or `undecided` by the rule that reads a probe's result, or `unobserved` where it was not tried.

#### Scenario: Off the runner, cells wait
- **WHEN** the command runs without `CHRONOMETER_DISPOSABLE_RUNNER=1`
- **THEN** no code of any answer, a run or a listed one, is executed, every cell that was not stored before is `unobserved` with that reason, one whose probe cannot be placed among them, and a later invocation on a disposable runner runs them

#### Scenario: A record cannot exempt an answer
- **WHEN** the record of a listed answer carries the mark that exempts a task's oracle run from the run-code gate, and the command runs off a disposable runner
- **THEN** no code of that answer is executed

#### Scenario: A cell runs without the token
- **WHEN** the command runs with an authentication variable set and a probe prints its environment
- **THEN** the probe's environment holds no authentication variable

#### Scenario: A probe that does not load in another answer
- **WHEN** a probe fails in one answer because a module cannot be resolved there
- **THEN** that cell is `undecided`, never `fails`

#### Scenario: Nothing of a cell run is left behind
- **WHEN** the cells of an answer are done, by passing, failing or timing out
- **THEN** no copy of that answer exists any more

### Requirement: A probe that cannot be placed is undecided
A probe SHALL be `undecided` on an answer, with the reason, when the answer already holds its path, or when the answer's own tree makes it impossible to restore a frozen file of the target or to place the probe, as a test folder that is a link out of the tree does. Nothing SHALL be replaced or written through a link. Such a cell is done: it SHALL NOT leave the pass incomplete.

#### Scenario: An answer that already holds the file
- **WHEN** a probe's path is that of a file one answer of the task added
- **THEN** that cell is `undecided` with the reason, the answer's file is what the answer wrote in every copy, and the probe still runs on the other answers

#### Scenario: A test folder that leads out of the tree
- **WHEN** one deciding answer replaced its test folder by a link that leads out of the tree, and every other cell is done
- **THEN** its cells are `undecided` with that reason, nothing is written through the link, and the pass is complete

### Requirement: The grid is stored and a cell is not run twice
The grid of a task SHALL be `results/<phase>/grid/<task>.json`, schema `chronometer.grid/1`, written whole after each answer's cells as a new file that takes the old one's place. For each pass it SHALL hold each probe by the answer, pass and problem it came from and the hash of its text, and each cell's state, reason and duration. A stored cell SHALL be reused when the probe's text and the answer's head are unchanged, unless `--rerun` is given. A file of another schema SHALL refuse the command.

#### Scenario: Running twice runs nothing
- **WHEN** the command runs again over a grid whose cells are all stored
- **THEN** it runs no cell and the file holds what it held

#### Scenario: A probe whose text changed
- **WHEN** a review was asked again and stored another text for a problem's probe
- **THEN** the cells of that probe are run again and the others are reused

#### Scenario: An interrupted grid keeps its cells
- **WHEN** the command is stopped after the cells of its second answer
- **THEN** the file holds the cells of two answers, the cells of the others are `unobserved`, and a rerun runs the rest

#### Scenario: A grid of another schema is not overwritten
- **WHEN** `results/<phase>/grid/<task>.json` holds a schema the command does not know
- **THEN** the command exits non-zero, names the file and leaves it unchanged

### Requirement: An interrupt ends the cell and keeps the rest
On an interrupt or a termination signal the command SHALL end the cell under way with every process it started, remove the copies it made, keep every cell that was done, and exit non-zero.

#### Scenario: A grid stopped inside a cell
- **WHEN** the command is interrupted while the tests of a probe run
- **THEN** no process that probe started is running, no copy of an answer is left, the file holds the cells that were done, the cell under way is `unobserved`, and the exit code is not 0

### Requirement: The answers that decide are fixed
A probe's mark SHALL be decided over the deciding answers of its grid, and only a probe from the review of one of them SHALL be admitted. In the grid of a phase with a `control` they are the runs of the control's arms in both phases; in another grid of runs, every run; in a grid of listed answers, every listed answer but the reference answer. The reference answer can only dispute a probe. Any other answer SHALL be marked against the admitted probes and SHALL change no mark.

#### Scenario: A later review changes no count
- **WHEN** a probe fails on all eight runs of the control's arms of a task, the reference answer passes it, and a run of another arm of the phase, reviewed later, passes it
- **THEN** the probe stays `no-pass`, and no count of the eight changes

#### Scenario: A probe from another arm's review is not admitted
- **WHEN** a probe was written in the review of a run that does not decide, fails on that run and fails on one deciding run
- **THEN** its mark is `outside` and it counts for no answer

#### Scenario: A run that does not decide is marked against the others' probes
- **WHEN** a run that does not decide fails an admitted probe under `C4`
- **THEN** the grid says that it breaks `C4`, and marks its figures as taken against the deciding answers' probes only

### Requirement: A grid waits for every deciding run
In a phase with a `control`, each pass of a task's grid of runs SHALL be incomplete until every planned run of the control's arms in both phases has a ledger row, and each of them that `--every-run` does not set aside has a finished review. It SHALL say how many runs and reviews it waits for, and SHALL admit no probe until then. A grid of listed answers SHALL wait for no run.

#### Scenario: A deciding run that was not reviewed yet
- **WHEN** six of the eight runs of the control's arms of a task have a finished review, and the review of the two others stopped at its ceiling
- **THEN** the grid of that task is incomplete, says that it waits for two reviews, and marks every probe of the six `incomplete`

#### Scenario: A phase that still has runs to make
- **WHEN** the control holds its four runs of a task, all reviewed, and the phase holds three of its four
- **THEN** the grid of that task is incomplete, says that it waits for one run, and admits no probe

#### Scenario: A run the review sets aside is not waited for
- **WHEN** one of the eight runs was capped, so that the review sets it aside
- **THEN** the grid is complete with seven deciding runs, and says so

#### Scenario: A grid of listed answers waits for no run
- **WHEN** a phase with a `control` has no ledger row, and the command runs with `--listed-only` over a list whose reviews are finished
- **THEN** the grid of listed answers is complete, and a planted answer whose own probe fails on it and passes on its parent and on the other answers is found

### Requirement: An incomplete pass gives no figure
A pass of a grid SHALL be incomplete while it waits, or while a probe from a deciding answer's review has an `unobserved` cell on a deciding answer or on the reference answer. Every figure that rests on an admitted probe SHALL then be `unobserved` with that reason, in the file and in print: reviewed problems, counts, floors, admitted probes, `found by both`, `hidden only`, planted and good answers. What needs no admitted probe SHALL still be given, and no figure of another pass SHALL change.

#### Scenario: An incomplete grid gives no zero
- **WHEN** one cell of a probe on a deciding answer was not run, and an answer with one unmet behaviour fails no admitted probe
- **THEN** its reviewed problems and its count are `unobserved` with the reason, and so are both floors and the number of behaviours found by both; its unmet behaviour is given without `hidden only`

#### Scenario: The reference answer's cells were not run
- **WHEN** every cell of the deciding answers is done, and the command was stopped before the cells of the reference answer
- **THEN** the pass is incomplete, every probe that those cells belong to is marked `incomplete`, and no reviewed problem, count or floor is given

#### Scenario: A cell of a run that does not decide
- **WHEN** the only cells that were not run are those of a run that does not decide
- **THEN** the pass is complete and gives its figures, and that run's own are `unobserved`

#### Scenario: Probes of a later review do not reopen a pass
- **WHEN** a pass is complete, and a later review of a run that does not decide adds five probes that were not run on the eight deciding answers
- **THEN** the pass stays complete with the same figures, and the five are marked `outside`

#### Scenario: A second pass over some of the runs
- **WHEN** pass 1 is complete over the eight deciding runs of a task, and pass 2 holds reviews of three of them
- **THEN** pass 1 gives its counts and the second floor, and the first floor is `unobserved` with the reason that pass 2 is incomplete

### Requirement: One model reviewed a pass
In a pass, the finished reviews of the deciding answers SHALL name one review model, which SHALL decide the runs that are set aside as written by it. When they name two, the command SHALL refuse before any cell, naming both and a run of each. A run that does not decide and was reviewed by another model SHALL be named and SHALL add no column and no probe. The first floor SHALL be `unobserved` when two passes name different models.

#### Scenario: Two review models in one pass
- **WHEN** the runs of the control were reviewed with one model and those of the phase with another
- **THEN** the command exits non-zero before any cell and names both models and a run of each

#### Scenario: Another arm's run reviewed by another model
- **WHEN** the deciding runs were reviewed with one model, and a run that does not decide with another
- **THEN** the grid holds no column for that run and names it with both models, and nothing of the deciding runs changes

#### Scenario: Two passes by two models
- **WHEN** pass 1 was reviewed with one model and pass 2 with another, both complete
- **THEN** the first floor is `unobserved` with the reason that it would measure two models

#### Scenario: A run the review model wrote is not waited for
- **WHEN** the `modelUsage` of one of the eight deciding runs holds the model that the stored reviews of the seven others name
- **THEN** the grid is complete with seven deciding runs, and says so

### Requirement: A probe is admitted only when it tells answers apart
Within one pass, a probe SHALL be admitted when, among the deciding answers, one `fails` it, another `passes` it, and the reference answer does not `fail` it. Otherwise it SHALL carry the first mark that applies of `outside` (no deciding answer's review wrote it), `incomplete` (its cell on a deciding answer or on the reference answer is `unobserved`, or the pass waits), `disputed` (the reference answer fails it), `no-fail` and `no-pass`, and SHALL count for no answer.

#### Scenario: Fails on one, passes on five
- **WHEN** a probe fails by assertion on one deciding answer and passes on the five others
- **THEN** it is admitted

#### Scenario: Every answer fails it
- **WHEN** every deciding answer of the task fails a probe by assertion, and the reference answer passes it
- **THEN** it is marked `no-pass` and counts for no answer

#### Scenario: No answer fails it
- **WHEN** a probe passes on every deciding answer on which it ran, or is `undecided` on all of them
- **THEN** it is marked `no-fail` and counts for no answer

#### Scenario: The reference answer fails it
- **WHEN** a probe fails on two deciding runs, passes on three, and fails on the task's reference answer
- **THEN** it is marked `disputed` and counts for no answer

#### Scenario: A cell that was not run
- **WHEN** one cell of a probe on a deciding answer is `unobserved`
- **THEN** the probe is marked `incomplete`, whatever its other cells hold, it counts for no answer, and the grid of that task is marked incomplete with the number of such cells

#### Scenario: Undecided cells decide nothing
- **WHEN** a probe fails on one deciding answer, passes on one and is `undecided` on four
- **THEN** it is admitted, and the four answers have no result for it

### Requirement: An answer's count is its reviewed problems and its unmet behaviours
A problem's key SHALL be its checklist item, or else its own basis: the quote with white space folded, and the path where the basis has one. An answer breaks a key when it `fails` an admitted probe filed under it. A broken key whose checklist item names a behaviour that the answer's ledger row leaves unmet is that behaviour, found by both. The reviewed problems of an answer SHALL be the other keys it breaks, and its count SHALL be its reviewed problems plus its unmet behaviours.

#### Scenario: Two reviews, one defect
- **WHEN** two admitted probes under `C4`, written in the reviews of two answers, both fail on a third answer
- **THEN** the third answer breaks one key, and its count rises by one

#### Scenario: A miss the review also found
- **WHEN** an answer's row leaves `B12` unmet, and the only key it breaks is `C9`, whose item names `B12`
- **THEN** it has no reviewed problem, its count is 1, and `B12` is marked as found by both

#### Scenario: A miss the review did not find
- **WHEN** an answer's row leaves `B5` unmet and it breaks no key whose item names `B5`
- **THEN** `B5` is counted and marked `hidden only`

#### Scenario: A problem the hidden tests did not see
- **WHEN** an answer met every behaviour and breaks `C3`, whose item names none
- **THEN** it has one reviewed problem and its count is 1

#### Scenario: One quote, written twice
- **WHEN** two problems without a checklist item carry the same quoted sentence, one with a line break inside it
- **THEN** they share one key

#### Scenario: A listed answer has no unmet behaviour
- **WHEN** a listed answer, which has no ledger row, breaks two keys
- **THEN** it has two reviewed problems and its count is 2

### Requirement: A class comes from the basis and no model sets it
Each counted problem SHALL carry one class: `stated`, `implied` or `established` for an unmet behaviour, by its kind in the task's manifest; `request` or `code` for a reviewed problem, by the kind of its basis. No model SHALL be asked for a class, a severity or a weight, and every problem SHALL count as one.

#### Scenario: The classes of one answer
- **WHEN** an answer leaves a `stated` and an `established` behaviour unmet, and has one reviewed problem with a `request` basis and one with a `code` basis
- **THEN** its count is 4: one `stated`, one `established`, one `request` and one `code`

#### Scenario: The count is not weighted
- **WHEN** one answer has two `code` problems and another has one `stated` problem
- **THEN** their counts are 2 and 1, and the grid gives no figure that weighs one class above another

### Requirement: What is not counted is still listed
For each task and pass the grid SHALL give how many problems were dropped, refuted, undecided and `read-only`, how many probes were accepted, reached a result on the answer they were written for and carry each mark, and how many unmet behaviours of its runs were found by both. A `read-only` problem SHALL be listed for its answer and SHALL count for nothing. The command SHALL print these numbers, the counts and the floors when it ends.

#### Scenario: A problem no test can show is listed and not counted
- **WHEN** a problem of an answer is `read-only`
- **THEN** the answer's entry lists it under `read-only`, and its count does not change

#### Scenario: The share of probes that ran
- **WHEN** ten probes were accepted and four of them did not load on the answer they were written for
- **THEN** the grid says that six of ten reached a result there

#### Scenario: Misses the review found again
- **WHEN** the runs of a grid leave six behaviours unmet between them, and four of those are found by both
- **THEN** the grid says four of six

### Requirement: Two floors are measured
The grid SHALL give two floors over reviewed problems per answer: for answers with two passes, the mean absolute difference between the passes, each pass admitted and counted by itself; and, within pass 1, for each phase, arm and task with two deciding runs, the mean absolute difference between the two. A mean the grid gives for an arm SHALL be over the runs of one phase, arm and task. A floor with no pair to measure SHALL be `unobserved` with the reason, never 0.

#### Scenario: The same answer twice
- **WHEN** an answer has two reviewed problems in pass 1 and four in pass 2
- **THEN** it adds a difference of 2 to the first floor

#### Scenario: Two runs of one arm
- **WHEN** an arm's two runs of a task in one phase have one and three reviewed problems in pass 1
- **THEN** that arm and task add a difference of 2 to the second floor

#### Scenario: Kept and withheld runs are never a pair
- **WHEN** an arm has one deciding run of a task in the phase and one in its control
- **THEN** the two add nothing to the second floor, and no mean holds both

#### Scenario: No second pass
- **WHEN** no answer of a grid has a second pass
- **THEN** the first floor is `unobserved`, with the reason that no answer was reviewed twice

### Requirement: Answers from a list
`--answers <file>` SHALL name answers that are no ledger runs, each with an id, a task of the phase, a run directory, the models that wrote it where known, and a role: `reference`, `good`, `planted` with its `parent`, or `trial`. With `--listed-only` the grid SHALL hold them alone, stored apart as `<task>.listed.json`; without it a list SHALL hold reference answers only. A listed answer SHALL enter no figure of an arm. A list that fails a check SHALL refuse the command before any cell.

#### Scenario: A reference answer beside the runs
- **WHEN** a list names the reference answer of a task whose runs were reviewed
- **THEN** the grid of runs holds a column for it, no figure of an arm counts it, and the ledger holds no row for it

#### Scenario: A grid of listed answers alone
- **WHEN** the command runs with `--listed-only` and a list of eight answers of a task whose phase has reviewed runs
- **THEN** the grid holds eight columns and no run, it is written to `<task>.listed.json`, and `<task>.json` is what it was

#### Scenario: A planted answer beside the runs is refused
- **WHEN** a list holds a `planted` answer and the command runs without `--listed-only`
- **THEN** it exits non-zero before any cell and names the answer and the flag

#### Scenario: A list that names a task the phase lacks
- **WHEN** a list holds an answer of a task that is not in the phase
- **THEN** the command exits non-zero before any cell and names the answer and the task

#### Scenario: A planted answer without its parent
- **WHEN** a `planted` answer names a parent that the list does not hold
- **THEN** the command exits non-zero before any cell and names both ids

#### Scenario: Two reference answers
- **WHEN** a list holds two `reference` answers of one task
- **THEN** the command exits non-zero before any cell and names the task

### Requirement: Planted answers measure the review
In a grid of listed answers, for each `planted` answer the grid SHALL say whether it was found: whether a probe that came from its own review is admitted, fails on it and passes on its parent. For each `good` answer it SHALL give its reviewed problems. Both SHALL be given per pass, with the numbers of answers they rest on. An answer without a finished review SHALL be `unobserved` there and SHALL be in neither number.

#### Scenario: A planted answer that was found
- **WHEN** the review of a planted answer wrote a probe that fails on it and passes on its parent and on the reference answer
- **THEN** the planted answer is found

#### Scenario: A probe that also fails on the parent
- **WHEN** the only probe from the review of a planted answer fails on it and on its parent
- **THEN** the planted answer is not found

#### Scenario: A planted answer the review listed nothing for
- **WHEN** the review of a planted answer listed no problem
- **THEN** it is not found, and it counts among the planted answers

#### Scenario: A planted answer whose review did not finish
- **WHEN** the second reader's call for one of five planted answers failed
- **THEN** that answer is `unobserved` and not counted as missed, and the figure rests on four

#### Scenario: A good answer with a broken key
- **WHEN** a `good` answer fails an admitted probe under `C6`
- **THEN** the grid gives one reviewed problem for it

### Requirement: Cards for a blind reading
`node bin/cards.mjs draw <phase>` SHALL write 16 cards, or as many as `--count` gives, each a problem that has a probe, with the answer whose review wrote it: half counted, where that answer fails the problem's admitted probe, and half not, chosen and ordered by a shuffle whose seed it stores. A card SHALL hold the claim, the basis, the place with the lines around it and the probe's text, from the blind copy, and no arm, run id, answer id, status or mark; a key file apart SHALL hold those.

#### Scenario: A card says nothing of the verdict
- **WHEN** cards are drawn from a grid whose answers come from four arms
- **THEN** the file of cards holds no id of an arm, no run id, no answer id, no status and no mark, and the key file holds them for every card

#### Scenario: Every card has a probe
- **WHEN** a grid holds refuted, dropped and `read-only` problems beside problems with a probe
- **THEN** none of the first three is drawn, so no card lacks a probe's text

#### Scenario: The order gives nothing away
- **WHEN** sixteen cards are drawn
- **THEN** counted and uncounted problems are mixed in the order of the shuffle, and no heading or number tells them apart

#### Scenario: The same seed draws the same cards
- **WHEN** the command runs twice with the same seed over the same grid
- **THEN** the two files of cards are byte-identical

#### Scenario: Fewer problems than cards
- **WHEN** a grid holds five counted problems and twenty that are not
- **THEN** five and eight are drawn, and the command says how many of each it found

### Requirement: Cards come from a complete grid
`node bin/cards.mjs draw <phase>` SHALL draw from pass 1. When pass 1 of a grid it reads is incomplete, it SHALL refuse, naming the task and what is missing, and SHALL write nothing.

#### Scenario: Cards from an incomplete grid
- **WHEN** `node bin/cards.mjs draw` runs over a grid with cells that were not run
- **THEN** it exits non-zero, names the task and what is missing, and writes no card

### Requirement: A reader's marks are scored by half
`node bin/cards.mjs score <phase>` SHALL read one mark per card: `real`, when the reader finds that the answer has the problem, `not-real`, or `unsure`, which a card without a mark also is. It SHALL print, for the counted half, how many decided cards are `real`, and for the other half how many are `not-real`, each with its `unsure`, and SHALL store that beside the cards. It SHALL give no figure over both halves. Any other mark SHALL refuse the command, naming the card.

#### Scenario: Marks are scored by half
- **WHEN** a reader marked the eight counted cards as six `real`, one `not-real` and one `unsure`, and the eight others as seven `not-real` and one `real`
- **THEN** `score` prints 6 of 7 real with 1 unsure for the counted half and 7 of 8 not real for the other, and no figure over all sixteen

#### Scenario: A card that was not marked
- **WHEN** two of sixteen cards hold no mark
- **THEN** `score` counts both as `unsure`, in the half each belongs to

#### Scenario: A mark that is none of the three
- **WHEN** the marks hold `maybe` for one card
- **THEN** the command exits non-zero, names the card and stores nothing

### Requirement: The grid changes no grade and no review
No ledger row, `grades.json`, `judge.json` or `review.json` SHALL be changed by the grid or by the cards, and a problem's status in `review.json` SHALL stay what the review stored.

#### Scenario: A gridded run keeps its files
- **WHEN** the grid counts three problems for a run that passed every hidden test
- **THEN** the run's ledger row, its `grades.json`, its `judge.json` and its `review.json` are byte for byte what they were

### Requirement: The grid refuses before it runs
Before any cell, the command SHALL refuse, naming what is missing: a `--tasks` name the phase does not hold, a snapshot that is not built, a stored record that cannot be rebuilt, a `review.json` that cannot be used, or a list that fails its checks. `--dry-run` SHALL print the answers, probes and cells of each task and what it waits for, and SHALL run and write nothing. The command SHALL read phases, tasks, snapshots, runs and the ledger under the harness root the driver uses.

#### Scenario: A dry run runs nothing
- **WHEN** the command runs with `--dry-run` over a task with six answers and ten probes
- **THEN** it prints six answers, ten probes and sixty cells, runs no cell and writes no file

#### Scenario: The dry run says what the grid waits for
- **WHEN** of the eight planned deciding runs of a task one has no row, one was capped and one has a review without its second call, and the command runs with `--dry-run`
- **THEN** it says that the grid waits for one run and one review, names both, names the capped run apart as set aside with its status, and writes no file

#### Scenario: A task the phase does not hold
- **WHEN** `--tasks` names a task that is not in the phase
- **THEN** the command exits non-zero before any cell and names the task

#### Scenario: A snapshot that is not built for the grid
- **WHEN** the snapshot of a task with reviewed runs does not exist
- **THEN** the command exits non-zero before any cell and names the task and the command that builds the snapshot

#### Scenario: A reviewed run that cannot be rebuilt
- **WHEN** the run directory of a reviewed run holds no `run.bundle`
- **THEN** the command exits non-zero before any cell and names the run and the file

#### Scenario: A review file that cannot be read
- **WHEN** the `review.json` of one reviewed run is not JSON
- **THEN** the command exits non-zero before any cell and names the run and the file

#### Scenario: A grid under another harness root
- **WHEN** `CHRONOMETER_ROOT` names a root with its own phase, tasks, runs and ledger, and the command runs with `--dry-run`
- **THEN** it counts the cells of that root's runs and reads no task or run of this repository
