# Spec Delta

## ADDED Requirements

### Requirement: The open tasks from an existing runner
The guide SHALL hold a section, `The open tasks`, after the three-way one, for an operator whose runner has finished that section's preparation steps. Its steps SHALL run from fetching the new refs to the report, in the order the first scenario gives, and SHALL leave out nothing that the driver refuses a phase without.

#### Scenario: The steps are in order
- **WHEN** the guide test reads that section's command blocks
- **THEN** it finds, in this order: an update of the chronometer checkout to the latest `main` that refuses a diverged history; a fetch of kettle's tags; a fetch of griddle's tags from the new bundle into the existing griddle checkout; a `node bin/tasks.mjs precheck`, a `node bin/tasks.mjs oracle` and a `node bin/grade.mjs oracle` for each of the four open tasks; `node bin/doctor.mjs open-tasks-pilot`; `node bin/run.mjs open-tasks-pilot`; `node bin/report.mjs open-tasks-pilot`; `node bin/doctor.mjs open-tasks`; `node bin/run.mjs open-tasks`; `node bin/judge.mjs open-tasks`; and `node bin/report.mjs open-tasks`

#### Scenario: Griddle's new tag arrives as a bundle
- **WHEN** a reader reaches the step that brings the new refs
- **THEN** the guide says that griddle's tag comes with a new bundle, made as in the getting-the-code section, and gives the runner no URL for griddle
- **AND** it gives the command that fetches the bundle's tags into the griddle checkout the runner already has, not a clone, which would fail on the existing path

#### Scenario: The costs are marked as estimates
- **WHEN** a reader looks for what the phases cost
- **THEN** the guide gives about 11 USD for the pilot and about 120 USD for the comparison, and says both are scaled from the three-way runs and not measured

### Requirement: The pilot is read before the comparison
The guide SHALL tell the operator to read every behaviour that the pilot left unmet, in the run's own code, before starting `open-tasks`, and to decide whether the run or the test is wrong. A test that refuses a sensible answer SHALL be corrected, with a new commit in the target and new pins, before `open-tasks` has a row.

#### Scenario: The test was wrong
- **WHEN** the pilot's run answered a question the brief leaves open in another sensible way, and a hidden test refused it
- **THEN** the guide says that the owner widens the test in its draft and runs `adopt.mjs --again <id>`, which makes the new commit and pins and reruns the precheck, the oracle check and the oracle grade; then to commit the new pins, push a new kettle tag or carry a new griddle bundle, fetch it on the runner, and grade the pilot run again without paying for a new one
- **AND** it says that the new result is in that run's `grades.json` and in what `bin/grade.mjs` prints, and that the pilot's report keeps the old row

#### Scenario: The task was too easy
- **WHEN** `vibe` meets every behaviour of a task in the pilot
- **THEN** the guide says that the task cannot show a better arm on correctness, and gives the choice: leave it out of `phases/open-tasks.json` before that phase has a row, or keep it for cost and for code quality

#### Scenario: Nothing is tuned towards an arm
- **WHEN** a reader wants to change a test after `open-tasks` has rows
- **THEN** the guide says not to, because the arms would then be graded by a test that was fitted to their answers
