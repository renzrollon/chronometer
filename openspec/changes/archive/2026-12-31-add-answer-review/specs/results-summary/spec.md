# Spec Delta

## ADDED Requirements

### Requirement: Review lines
For each row whose run directory holds a `review.json`, the summary SHALL print, per pass, one line with the checklist items met, unmet and unclear, the problems by status and the cost, then one line per problem that is `shown`, `read-only`, `undecided` or `refuted`: its id, its status, its checklist item or kind of basis, its claim and its place. A `not-shown` or `dropped` problem SHALL be counted and not printed. A row with no `review.json` SHALL get no review line.

#### Scenario: A reviewed run
- **WHEN** a run's `review.json` holds one pass with 8 items, of which 6 are met, 1 unmet and 1 unclear, and five problems: one `shown`, one `refuted`, one `read-only`, one `not-shown` and one `dropped`
- **THEN** the run's lines hold the three item counts, the five counts by status and the cost, then one line each for the `shown`, the `read-only` and the `refuted` problem with its claim and its place, and no line for the other two

#### Scenario: A run that was never reviewed prints as before
- **WHEN** a row's run directory holds no `review.json`
- **THEN** the run's lines are what they were before this change, with no review line

#### Scenario: Two passes
- **WHEN** a `review.json` holds pass 1 and pass 2
- **THEN** the run's lines hold the counts and the problems of each pass under its number

### Requirement: A problem's line says why
The line of an `undecided` problem SHALL give its reason. The line of a `refuted` problem SHALL give the second reader's reason and place, so that a wrong refutation can be seen.

#### Scenario: A refuted problem shows why
- **WHEN** a problem is `refuted` with a reason and the place `src/menu.mjs`, line 40
- **THEN** its line holds its claim, that reason and `src/menu.mjs:40`

#### Scenario: A problem that waits for its probe
- **WHEN** a problem is `undecided` because its probe was not run
- **THEN** its line says `undecided` and gives that reason

### Requirement: An unusable review file is said to be so
When the review call of a pass was unobserved, the summary SHALL print `review unobserved` with the pass and the call's reason, and no counts for that pass. When the second reader's call was, it SHALL print the lines of the pass and `second reader unobserved` with the call's reason. When a `review.json` cannot be read, is not JSON or is of a schema other than `chronometer.review/1`, it SHALL print `review unobserved (review.json unreadable: <reason>)`.

#### Scenario: A call that gave no reply
- **WHEN** the review call of a pass is stored as `unobserved` because it reached its turn bound
- **THEN** the run's lines hold `review unobserved` with that reason, and no item counts for that pass

#### Scenario: The second reader gave no reply
- **WHEN** a pass holds the item verdicts and two problems, and its second call is stored as `unobserved` because it timed out
- **THEN** the run's lines hold the item counts, both problems as `undecided`, and `second reader unobserved` with that reason

#### Scenario: A corrupt review file
- **WHEN** a run directory holds a `review.json` that is not valid JSON
- **THEN** the run's lines hold `review unobserved (review.json unreadable: ...)`

### Requirement: An absent value never prints as null
In the review lines, an absent value SHALL never print as `null` or `undefined`: a cost that was not observed prints as `unobserved`, and a place with no line prints as its path alone. A claim, a quote or a reason SHALL print as it is stored, whatever words it holds.

#### Scenario: A cost that was not observed
- **WHEN** a call's envelope held no cost
- **THEN** the cost on the pass's line reads `unobserved`

#### Scenario: A claim that names a value
- **WHEN** a `shown` problem has the claim `the total is null when the order is empty` and a place with no line
- **THEN** its line holds the claim word for word and the path alone, with nothing in place of the line
