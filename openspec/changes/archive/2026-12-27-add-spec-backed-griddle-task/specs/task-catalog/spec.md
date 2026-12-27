# Spec Delta

## ADDED Requirements

### Requirement: Spec-backed tasks
An open task MAY declare `specBacked` in `task.json`: an object whose `capabilities` names the living-spec capabilities that the task's behaviours fall under. The validator SHALL accept the key only on an open task whose target declares `livingSpecDirs`, and only with a list of one or more different folder names. A task without the key is validated as before.

#### Scenario: A declared list
- **WHEN** an open griddle task declares four different capability names
- **THEN** the validator passes

#### Scenario: A target without living specs
- **WHEN** a kettle task declares `specBacked`
- **THEN** the validator refuses it and says that the target declares no living-spec directory

#### Scenario: A detailed task
- **WHEN** a task without `style: "open"` declares `specBacked`
- **THEN** the validator refuses it

#### Scenario: A list that names nothing, twice, or a path
- **WHEN** `capabilities` is empty, repeats a name, or holds `../other` or `a/b`
- **THEN** the validator refuses the list and names the entry

### Requirement: The precheck finds the specs a task names
The precheck of a spec-backed task SHALL confirm that the task's snapshot holds `specs/<name>/spec.md` for each named capability under one of the target's living-spec directories. It SHALL name each capability it does not find, with the path it looked for.

#### Scenario: Every capability is there
- **WHEN** `griddle-8` names four capabilities and its snapshot holds `openspec/specs/<name>/spec.md` for each
- **THEN** the precheck passes

#### Scenario: A capability the snapshot lacks
- **WHEN** a task names a capability whose spec file is not in its snapshot
- **THEN** the precheck fails and names that capability and the path

### Requirement: A spec-backed task is fair to an arm without the living specs
A hidden test of a spec-backed task SHALL check only what the brief says, what the brief clearly implies, or what the tree without the target's living-spec directories establishes: its code, its tests and the documents that stay. A fact that only a file under a living-spec directory states SHALL NOT decide a behaviour.

#### Scenario: A rule that only the specs state
- **WHEN** a living spec states a rule that neither the brief nor any file outside the living-spec directories states
- **THEN** no hidden test of a spec-backed task fails an answer for breaking it

#### Scenario: A rule the code already keeps
- **WHEN** the application's code or tests already keep a rule that the request touches, and a living spec states it too
- **THEN** a hidden test may check it

### Requirement: The basis of each behaviour is recorded
Before a spec-backed task is adopted, its author SHALL record for each behaviour the sentence of the brief, or the file of the tree without the living-spec directories, that the behaviour rests on. The record lives beside the draft in an ignored path. The good answers of the two-way proof SHALL be written from that tree.

#### Scenario: A behaviour with no basis outside the specs
- **WHEN** the author finds that a behaviour rests on a living spec alone
- **THEN** the behaviour is taken out or the task is not adopted

#### Scenario: Good answers written without the specs
- **WHEN** the two-way proof of a spec-backed task is made
- **THEN** each of its good answers was written from the tree without the living-spec directories, and each meets every behaviour

### Requirement: A test that the withholding skips stays as it is
The answer of a spec-backed task SHALL NOT need to change a test of the target that is skipped when a living-spec directory is absent, or a file that such a test reads. Such a test counts for no group of arms: it cannot fail in a run that started without the directory.

#### Scenario: The table that one griddle test reads
- **WHEN** a candidate change for `griddle-8` would have to edit the file under `openspec/` that an existing test reads
- **THEN** that candidate is not chosen

### Requirement: The spec-backed task
The catalog SHALL hold one spec-backed task, `griddle-8`: an open task taken from griddle's history. Its answer SHALL list more source files than the answer of any griddle task that ran before it, and its behaviours SHALL fall under at least four living-spec capabilities. The plan of the phases that run it SHALL state both numbers. The rules of the other open tasks hold for it.

#### Scenario: Larger than the tasks before it
- **WHEN** `tasks/griddle-8/task.json` is read
- **THEN** its `oracle` lists more than the 21 files of `griddle-5`, and its `specBacked.capabilities` holds at least four names

### Requirement: The snapshot of the spec-backed task holds no plan of its answer
The snapshot of `griddle-8` SHALL NOT hold the OpenSpec change that its answer was built from, and its living specs SHALL NOT describe the behaviour the task asks for. The living specs there state the rules the application already has.

#### Scenario: The change of the answer is stripped
- **WHEN** the snapshot of `griddle-8` is built
- **THEN** it holds no file of the OpenSpec change of its answer

### Requirement: A start that does not turn red with the calendar
When a test of a task's starting tree is found to pass only before some date, and no phase holds a row on the task, the task SHALL start from a new commit whose parent is the old start and which changes only that test, so that it passes on any date. The request, the hidden tests and the answer SHALL stay as they are. A task that has rows SHALL keep its start.

#### Scenario: One test expires
- **WHEN** a test of griddle's starting tree passes only until 31 December 2026, and no arm has run `griddle-7-2` or `griddle-8`
- **THEN** both start from a commit that repairs that test alone, and their starting suites pass before and after that date

#### Scenario: A task with rows
- **WHEN** the same test is in the starting tree of `griddle-7`, on which phases hold rows
- **THEN** `griddle-7` keeps its starting commit, and the guide says from which date its phases can start no new run

## MODIFIED Requirements

### Requirement: The fair tasks
The catalog SHALL hold eight more open tasks. `T11-2`, `T12-2` and `griddle-7-2` are the requests of T11, T12 and `griddle-7`, word for word, from the same starting points, with new hidden tests; the start of `griddle-7-2` differs from that of `griddle-7` in one repaired line of one existing test; the old tasks stay as they are, because a phase that has rows on them keeps their tests. T14, T15 and T16 start from the kettle baseline, T17 and T18 from kettle's finished app. The rules of the other open tasks hold for all eight. "The four open tasks" names the first four only.

#### Scenario: The same request, other tests
- **WHEN** the files of T11 and `T11-2` are compared
- **THEN** the briefs are equal and the hidden tests are not
