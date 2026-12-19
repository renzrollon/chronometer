# Spec Delta

## MODIFIED Requirements

### Requirement: Static deltas
For each static tool the task's target lists, the grader SHALL run it on both the grading-base tree and HEAD, at the version pinned in `graders/static-tools.json`: duplication (`jscpd`), unused exports (`knip`) and per-file maximum cyclomatic complexity (`eslint` `complexity`, using this repository's own config). Duplication and complexity SHALL cover the JavaScript and the TypeScript of a tree. It SHALL record the base value, the head value, the delta and the observed tool versions. A tool whose reported version differs from its pin SHALL be `unobserved`, with both versions in the reason. A tool the target does not list SHALL be `unobserved` with the reason `not configured for target <name>`. Kettle lists all three. Griddle lists `eslint` and `jscpd`.

#### Scenario: Version recorded beside the value
- **WHEN** a static delta is recorded
- **THEN** the criterion records the base value, the head value and the delta, and its detail includes the tool name and the version string the tool printed

#### Scenario: A drifted tool is not graded
- **WHEN** `graders/static-tools.json` pins eslint 10.12.0 and `eslint --version` reports another version
- **THEN** the complexity criterion is `unobserved`, and its reason names both versions

#### Scenario: A tool the target is not set up for
- **WHEN** a run of a task on a target that lists no static tools is graded
- **THEN** duplication, unused exports and complexity are each `unobserved` with the reason `not configured for target <name>`, and no tool is run

#### Scenario: Griddle is measured without knip
- **WHEN** a run of a griddle task is graded with `eslint` and `jscpd` at their pins
- **THEN** duplication and complexity each record a base value, a head value and a delta over its TypeScript, and unused exports is `unobserved` with the reason `not configured for target griddle`

#### Scenario: Kettle's whole-tree numbers do not move
- **WHEN** a stored kettle run, graded before this change with every tool at its pin, is graded again with every tool and lint package at its pin
- **THEN** duplication, unused exports and complexity record the same base value, head value and delta as before

## ADDED Requirements

### Requirement: Measurement criteria read measured
`artifacts`, `duplication`, `unused-exports`, `complexity`, `change-complexity` and `change-duplication` are measurements: they record values and judge nothing. Wherever the harness prints the status of a criterion, a measurement that was taken SHALL print `measured`, and SHALL NOT be shown as a pass or counted in a pass rate. A measurement that was not taken stays `unobserved` with its reason. The stored record of a criterion keeps its form, so a row written before this change reads the same way. The ids are one list, in `lib/change-quality.mjs`, which every place that prints a status or counts criteria reads.

The tally of a graded run SHALL count the measurements apart from the criteria that judge: a measurement that was taken under `measured`, one that was not under `unmeasured`, and neither under `met`, `applicable` or `unobserved`. A tally that holds no `measured` count was written before this change, and its `met` counts each measurement that was taken.

#### Scenario: The grade command prints measured
- **WHEN** `node bin/grade.mjs run <run-dir>` grades a run whose six measurements were all taken
- **THEN** its line holds `artifacts=measured`, `duplication=measured`, `unused-exports=measured`, `complexity=measured`, `change-complexity=measured` and `change-duplication=measured`, and `pass` follows none of those six ids

#### Scenario: A measurement that was not taken keeps its reason
- **WHEN** `jscpd` is not on `PATH`
- **THEN** `duplication` and `change-duplication` are `unobserved` with the reason `jscpd not found on PATH`, and neither prints `measured`

#### Scenario: The tally counts measurements apart
- **WHEN** a graded run has four criteria that judge (one `pass`, one `fail`, one `unobserved` and one `n/a`) and six measurements, of which four were taken
- **THEN** its tally holds 1 met of 3 applicable, 1 not applicable and 1 unobserved, with 4 measured and 2 unmeasured

### Requirement: Production code of a change
The per-change measures SHALL cover production code only: files named `*.js`, `*.mjs`, `*.cjs`, `*.jsx`, `*.ts`, `*.mts`, `*.cts` or `*.tsx`, outside `node_modules`, outside the canonical artifact paths, and outside test code (a path under a `test` or `tests` directory, or a file named `*.test.*` or `*.spec.*`). An added line is a line that the run's diff against the grading base adds to such a file. A code line is a line that is not blank and that any part of a token covers; a comment is not a token. An added code line is an added line that is a code line.

#### Scenario: Tests do not move the measures
- **WHEN** two runs add the same production lines, and one of them also adds 300 lines under `test/`
- **THEN** both record the same added lines, added code lines, touched functions and cloned added lines

#### Scenario: Blank lines and comments are not code
- **WHEN** a run adds 10 lines to `src/menu.mjs`, of which 2 are blank and 3 hold only a comment
- **THEN** it records 10 added lines and 5 added code lines

#### Scenario: A template literal of several lines is code
- **WHEN** a run adds a template literal that starts on one line, holds a query of 4 lines with 1 blank line between them, and ends on a line of its own
- **THEN** it records 7 added lines and 6 added code lines

#### Scenario: Other file types are not counted
- **WHEN** a run adds 40 lines to a `.sql` migration and 12 lines to `src/roles.ts`
- **THEN** it records 12 added lines

### Requirement: Touched functions
The grader SHALL treat as a function each function declaration, function expression, arrow function, method, getter, setter and constructor in production code at HEAD. A function that is the direct value of a method, an accessor, a class field or an object property starts where that definition starts. Its code lines are the code lines from its first line to its last. A class field initializer and a class static block are not functions, and their complexity SHALL be in no per-change measure.

A run touches a function when its diff adds a code line that holds a token whose innermost enclosing function is that function. So a line may touch several functions, and an added blank or comment line touches none. A function from which the run only removed lines SHALL NOT count as touched.

#### Scenario: A line inside a callback touches the callback
- **WHEN** a run adds one line inside an arrow function that is passed as an argument inside `renderSheet`, and adds no other line to `renderSheet`
- **THEN** the arrow function is touched and `renderSheet` is not

#### Scenario: A one-line callback does not hide the function around it
- **WHEN** a run adds the line `return rows.map(row => row.id)` to `renderSheet`
- **THEN** `renderSheet` and the arrow function are both touched

#### Scenario: A comment touches nothing
- **WHEN** a run's only added line in `reserve` is a comment
- **THEN** `reserve` is not a touched function

#### Scenario: A class with fields is measured
- **WHEN** a run adds a class with the field `items = []`, the field `handler = (x) => { if (x) return 1 }` and a static block that holds an `if`
- **THEN** the arrow function of `handler` is the one touched function, with cyclomatic complexity 2, and `change-complexity` is not `unobserved`

#### Scenario: A removal alone touches nothing
- **WHEN** a run deletes three lines from `reserve` and adds none to it
- **THEN** `reserve` is not a touched function

#### Scenario: A new method is touched
- **WHEN** a run adds a method `restock` to an existing class in a `.ts` file
- **THEN** `restock` is a touched function, and the class's other methods are not

### Requirement: Change complexity
For a target that lists `eslint`, the grader SHALL record a `change-complexity` criterion from HEAD, the grading base and the run's diff. It SHALL hold the added code lines, the number of touched functions and their code lines, and erosion. For cyclomatic complexity it SHALL hold the sum, the largest value, the number of touched functions above 10 and how many of those were above 10 at the grading base; for cognitive complexity the sum, the largest value and the number above 15. It SHALL record the versions of `eslint` and of each lint package. `graders/change-quality.mjs` records this criterion and `change-duplication`, from the pure measures of `lib/change-quality.mjs`.

Only erosion and the count of functions above 10 at the base need the base tree. When the base tree cannot be measured, those two SHALL be absent with the reason, and every other value SHALL be recorded from HEAD. With no touched function the counts and the sums are 0, and each largest value SHALL be absent with the reason `no touched function`.

#### Scenario: One small function
- **WHEN** a run's only production change is a new function of 12 code lines, with cyclomatic complexity 3 and cognitive complexity 2
- **THEN** the criterion records 12 added code lines, 1 touched function of 12 code lines, a largest cyclomatic value of 3 with none above 10, a largest cognitive value of 2 with none above 15, and erosion 0

#### Scenario: A function with no decision has cognitive complexity 0
- **WHEN** a touched function holds no branch, loop or boolean operator
- **THEN** its cyclomatic complexity is 1 and its cognitive complexity is 0

#### Scenario: TypeScript and JSX are measured
- **WHEN** a griddle run adds a component to a `.tsx` file
- **THEN** the component is a touched function with a cyclomatic and a cognitive value, and no project configuration of the run's tree was read

#### Scenario: A file that cannot be parsed is not guessed
- **WHEN** a production file the run added cannot be parsed
- **THEN** `change-complexity` is `unobserved`, and its reason names the file

#### Scenario: A lint report of another shape is not guessed
- **WHEN** the lint report of a production file that the run added lines to is readable JSON that holds no list of functions
- **THEN** `change-complexity` is `unobserved`, and its reason names the file

#### Scenario: A file the run left alone does not void the measure
- **WHEN** a production file that the run's diff does not touch cannot be parsed
- **THEN** `change-complexity` is recorded

#### Scenario: The base tree cannot be measured
- **WHEN** the run of `eslint` on the grading-base tree fails and the run on HEAD succeeds
- **THEN** `complexity` is `unobserved`, and `change-complexity` records its values from HEAD, with erosion absent and the failure as its reason

#### Scenario: A change with no production code
- **WHEN** a run's diff adds lines only under `test/` and to `README.md`
- **THEN** the criterion records 0 added code lines and 0 touched functions, with 0 above 10 and 0 above 15
- **AND** erosion and the two largest values are absent with the reason `no touched function`

### Requirement: Erosion
Erosion SHALL be the share of the complexity mass a run added that went into functions above the limit. The mass of a function is its cyclomatic complexity multiplied by the square root of its code lines, as SlopCodeBench (arXiv 2603.24755) defines it. The added mass of a touched function is its mass at HEAD less its mass at the grading base, and never below 0; a function that is new has a base mass of 0. Erosion is the added mass of the touched functions whose cyclomatic complexity at HEAD is above 10, divided by the added mass of all touched functions. It is a number from 0 to 1. With no touched function, or with no added mass, it SHALL be absent with that reason, never 0.

A function's base version is found through the tokens of the lines that the run left unchanged, indentation aside. Each such token has an innermost function at HEAD and one at the base, and the two functions with the most tokens in common are matched first, the earlier in the file on a tie. A function at either side is matched once at most. A function at HEAD with no match is new. Files are matched by path, so every function of a renamed file is new.

#### Scenario: Complexity concentrated in one function
- **WHEN** a run adds two functions, one with cyclomatic complexity 12 and 36 code lines and one with cyclomatic complexity 2 and 16 code lines
- **THEN** their added masses are 72 and 8, and erosion is 0.9

#### Scenario: An old complex function is not charged to the run
- **WHEN** a run changes one line of a function that has cyclomatic complexity 25 and 100 code lines before and after, and adds a function with cyclomatic complexity 2 and 16 code lines
- **THEN** their added masses are 0 and 8, erosion is 0, and the criterion records 1 touched function above 10 that was above 10 at the base

#### Scenario: A branch added to a complex function counts for what it adds
- **WHEN** a run takes a function of 36 code lines from cyclomatic complexity 11 to 12, and adds a function with cyclomatic complexity 2 and 4 code lines
- **THEN** their added masses are 6 and 4, and erosion is 0.6

#### Scenario: A callback keeps its own base version
- **WHEN** a run edits one string in a function of cyclomatic complexity 3 and one string in the callback inside it, which has cyclomatic complexity 12, and changes nothing else
- **THEN** both are touched, both added masses are 0, erosion is absent with the reason `no added complexity`, and the criterion records 1 touched function above 10 that was above 10 at the base

#### Scenario: Re-indented code is not new
- **WHEN** a run wraps the body of a function of cyclomatic complexity 15 in one `if`, so that every line of the body is indented further
- **THEN** the function keeps its base version, and its added mass is what the `if` added

#### Scenario: A change of indentation only
- **WHEN** a run's only change to a file is to indent a function of cyclomatic complexity 15 further
- **THEN** the function keeps its base version, its added mass is 0, and erosion is absent with the reason `no added complexity`

#### Scenario: A change that adds no complexity
- **WHEN** a run only edits a string in one function of several lines
- **THEN** erosion is absent with the reason `no added complexity`

#### Scenario: No function above the limit
- **WHEN** a run adds complexity, and every touched function has a cyclomatic complexity of 10 or less
- **THEN** erosion is 0

### Requirement: Change duplication
For a target that lists `jscpd`, the grader SHALL record a `change-duplication` criterion from HEAD and the run's diff. It SHALL hold the added lines of production code, the number of them that lie inside a clone that `jscpd` reports in the HEAD tree, and that number divided by the added lines. A clone may pair an added line with existing code or with other added code. A run that adds no production line SHALL record the share as absent with that reason. The criterion needs only HEAD, so a failed measurement of the grading-base tree SHALL NOT void it.

#### Scenario: A copied helper
- **WHEN** a run adds 100 production lines, 20 of which are a copy of a function that already exists in another file
- **THEN** the criterion records 100 added lines, 20 cloned added lines and a share of 0.2

#### Scenario: Old duplication is not the run's
- **WHEN** the grading-base tree already holds a clone between two files, and the run adds lines to a third file that match nothing
- **THEN** the criterion records 0 cloned added lines

#### Scenario: A clone in TypeScript is found
- **WHEN** a griddle run adds the same 15-line block to two `.ts` files
- **THEN** all 30 lines are cloned added lines

#### Scenario: Every production file type can hold a clone
- **WHEN** a run adds the same 15-line block to two `.jsx` files
- **THEN** all 30 lines are cloned added lines

### Requirement: Lint packages at their pins
The complexity measures SHALL load `eslint-plugin-sonarjs` and `@typescript-eslint/parser` as the running `eslint` program resolves them, and each SHALL be at the version that `graders/static-tools.json` pins. The `typescript` that each of the two loads SHALL be at its pin too. When one of them is missing or at another version, `complexity` and `change-complexity` SHALL be `unobserved`, with the package, the version found and the pin in the reason. A lint configuration file or an inline lint comment inside the run's tree SHALL NOT change a measure.

#### Scenario: A package at another version
- **WHEN** the `typescript` that `@typescript-eslint/parser` loads reports a version other than its pin
- **THEN** `complexity` and `change-complexity` are `unobserved`, and each reason names `typescript`, the version found and the pin

#### Scenario: A missing package
- **WHEN** the running `eslint` cannot resolve `eslint-plugin-sonarjs`
- **THEN** `change-complexity` is `unobserved` with a reason that names the package, and no cognitive value is recorded as 0

#### Scenario: The run cannot switch the measure off
- **WHEN** a run adds an `eslint.config.mjs` to its tree and a comment that disables the complexity rules for one function
- **THEN** that function is measured as any other
