# Spec Delta

## ADDED Requirements

### Requirement: A phase names the arms that run once
A phase MAY hold `onceFor`, a list of its arms that run each task once, whatever its `repetitions` says. The list SHALL be non-empty, SHALL repeat no name, and SHALL leave at least one arm of the phase out; otherwise the phase is invalid and the message names `onceFor`. The number of planned runs that the driver and the report give SHALL be the number of runs in the driver's order. A phase without the key SHALL run as before.

#### Scenario: An arm the phase does not hold
- **WHEN** `onceFor` names an arm that is not one of the phase's arms
- **THEN** the phase is invalid, and the message names `onceFor` and the arm

#### Scenario: Every arm is named
- **WHEN** `onceFor` holds every arm of the phase
- **THEN** the phase is invalid, and the message says to set `repetitions` to 1 instead

#### Scenario: The planned runs of a partial phase
- **WHEN** a phase of six arms, two tasks and two repetitions names four arms in `onceFor`, and its report is written as partial after ten runs
- **THEN** the report says 10 of 16 runs

## MODIFIED Requirements

### Requirement: Interleaved order, concurrency one
The driver SHALL run the matrix task by task. Within each task it SHALL cycle through every arm once per repetition round, rotating which arm goes first in each round; an arm in the phase's `onceFor` SHALL run in the first round only. It SHALL never run two runs at the same time.

#### Scenario: Order for two tasks, three arms, two repetitions
- **WHEN** the matrix is T1, T3 × A, B, C × 2
- **THEN** the run order is T1: A B C, B C A; then T3: A B C, B C A

#### Scenario: Arms that run once
- **WHEN** the matrix is T1 × A, B, C, D × 2 and `onceFor` holds A and D
- **THEN** the run order is A B C D, then B C
