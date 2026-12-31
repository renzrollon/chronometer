# Spec Delta

## ADDED Requirements

### Requirement: A phase plants a fault at every site
A phase MAY hold `everyFaultSite`, whose only value is `true`. It lifts the limit on the faults planted per run (outcome-grading "Mutation score"). A phase and its control SHALL both hold it or both leave it out, and any other value SHALL make the phase invalid. Where the report's table of test strength holds scores taken with a limit and scores taken at every site, it SHALL say so as it does for two limits.

#### Scenario: The control lacks the key
- **WHEN** a phase holds `"everyFaultSite": true` and its control does not
- **THEN** the phase is refused, and the message names `control` and `everyFaultSite`

#### Scenario: A value that is not true
- **WHEN** a phase file holds `"everyFaultSite": 60`
- **THEN** the phase is invalid, and the message names the key

#### Scenario: Scores with a limit beside scores without one
- **WHEN** one run of a phase was measured at 40 faults and another at every site
- **THEN** the report says that the runs were not all measured with the same limit, and names 40 and every site

## MODIFIED Requirements

### Requirement: Mutation score
`node bin/mutation.mjs <phase | run-dir>` SHALL say how much an arm's own tests would notice. For each stored run it SHALL rebuild the tree the arm left, plant one small fault at a time in the production lines the arm added, run the arm's own tests, and write `mutation.json` beside `meta.json` with the faults planted, those noticed and the place of each one missed. It makes no model call, and it executes run code, so it SHALL refuse to run off a disposable runner.
- A fault SHALL change one token on one added line: a comparison, a logical operator, a sign, a boolean, a whole number, a negation, or a guard that never fires. None SHALL be planted in a string, a comment, a regular expression, an import or a type.
- An `interface` or `type` declaration SHALL be left out over every line it takes, on every Node. In a `.ts`, `.mts` or `.cts` file that Node can strip the types of, a type anywhere else SHALL be left out too: an annotation, a return type, an `as` assertion. Where Node cannot strip the file, a `.tsx` or one with an enum, only the declarations are left out.
- At most 40 faults per run SHALL be planted, chosen by a hash of what each one is, so the same code always gets the same faults. `--max` SHALL lower that number and never raise it: a value above 40 is a usage error, exit 2.
- For a run of a phase that holds `"everyFaultSite": true` a fault SHALL be planted at every site, with no limit, whether the command is given the phase or the run's directory. The record SHALL then hold `"max": null`. `--max` with such a phase is a usage error, exit 2.
- A run that has a `mutation.json` SHALL be left alone unless `--force` is given. In a phase that holds `"everyFaultSite": true` a run whose record does not hold `"max": null` SHALL be measured again without `--force`, and a line SHALL say why.
- Where the `meta.json` of a run directory names a phase whose file is not under `phases/`, the usual limit SHALL be used, and one line SHALL say so and why.
- An added file that is a symbolic link, or that lies behind one, SHALL be neither read nor changed. The record SHALL count these files as `skippedLinks`.
- On a `vitest` target the tests that reach the changed file SHALL run; on `node-test`, the arm's whole suite.
- A suite that is not green twice on the arm's own code, or an added change with nothing to plant a fault in, SHALL leave the score `unobserved` with the reason.
- Where several faults run at once, each in a tree of its own, the green runs SHALL run in every one of those trees at once too. A suite red in any of them is not green. The time limit of a run on a fault SHALL come from the slowest green run, so it is taken under the load it is applied under.
- A run on a fault that is ended by the time limit SHALL count as noticed, because a fault may make a loop never end. The record SHALL count these as `timeouts`, so a reader can see how much of a score the clock decided.
- SIGINT or SIGTERM SHALL end every test process under way, remove the scratch trees, write no `mutation.json` for the run under way, and exit 130 or 143.

#### Scenario: Two suites over the same code
- **WHEN** one arm's tests check the edges of a rule and another's check one value inside it, over the same source
- **THEN** both get the same faults, and the first suite notices more of them

#### Scenario: A red suite has no score
- **WHEN** the arm's own suite fails on the arm's own code
- **THEN** the score is `unobserved`, not 100%

#### Scenario: Literal types beside logic
- **WHEN** an arm adds a `.ts` file with an interface and a union of object types over several lines, a function that returns `200 | 404` as its type, an `as 5`, and an `if` with a comparison
- **THEN** faults are planted in the `if` and in the numbers the code returns, and none in the types

#### Scenario: A file whose types cannot be stripped
- **WHEN** an arm adds a `.tsx` file with an interface over several lines and a comparison
- **THEN** the comparison gets its faults and the interface gets none

#### Scenario: More faults than the cap
- **WHEN** the command is given `--max 41`
- **THEN** it exits 2 with a message that names 40, and measures nothing

#### Scenario: A suite that is red only under load
- **WHEN** faults run in four trees at once, and the arm's own suite fails in one of the four on the arm's own code
- **THEN** the score is `unobserved`

#### Scenario: A fault that makes a loop never end
- **WHEN** a planted fault makes the arm's code loop for ever and the run on it is ended by the time limit
- **THEN** the fault counts as noticed, and `timeouts` is 1

#### Scenario: A linked source file
- **WHEN** an arm adds a file under the production paths that is a symbolic link to a file outside the tree
- **THEN** no fault is planted through it, the file it leads to is never changed, and `skippedLinks` is 1

#### Scenario: An interrupt
- **WHEN** the operator presses Ctrl-C while the arm's tests run on a fault
- **THEN** no process of those tests is left, the scratch trees are gone, the run has no `mutation.json`, and the command exits 130

#### Scenario: A fault at every site
- **WHEN** a phase holds `"everyFaultSite": true` and a stored run of it added 60 places for a fault
- **THEN** 60 faults are planted, and the record holds `"max": null`, by the phase's name and by the run's directory alike

#### Scenario: A limit for a phase that has none
- **WHEN** the command is given a phase that holds `"everyFaultSite": true` and `--max 40`
- **THEN** it exits 2, says that scores taken with different limits cannot be compared, and measures nothing

#### Scenario: A run measured with a limit before
- **WHEN** a phase holds `"everyFaultSite": true`, one stored run of it has a `mutation.json` with `"max": 40` and another one with `"max": null`, and the command is given without `--force`
- **THEN** the first is measured again at every site, with a line that names its limit of 40, and the second is left alone

#### Scenario: A limited record in a phase without the key
- **WHEN** a stored run of a phase without `everyFaultSite` has a `mutation.json` with `"max": 40`, and the command is given without `--force`
- **THEN** the run is left alone

#### Scenario: A run whose phase file is gone
- **WHEN** the command is given a run directory whose `meta.json` names a phase, and `phases/` holds no file of that id
- **THEN** one line says that the usual limit of 40 is used and why, and the record holds `"max": 40`
