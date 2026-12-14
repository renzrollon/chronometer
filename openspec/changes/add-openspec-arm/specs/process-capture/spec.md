# Spec Delta

## MODIFIED Requirements

### Requirement: Workflow evidence
Before cleanup, the driver SHALL check each glob in the arm's declared workflow evidence, and the arm's task list when it declares one. A glob is rooted at the work tree, or at the config directory when it starts with `{cfg}/`. The driver SHALL record a `workflow-complete` criterion:
- `pass` when every evidence glob matched at least one path and, for an arm with a task list, every task in it is checked;
- `fail` when an evidence glob matched nothing, listing the unmatched globs, or when a task is known to be unfinished, naming the file with its checked and total counts;
- `unobserved`, with the reason, when no failure is known and a task list file cannot be read;
- `n/a` for an arm that declares no evidence.

A task is a Markdown list item, under any list marker and at any indentation, that starts with a checkbox holding at most one marker. Only `x` or `X` SHALL count as checked; an empty box and every other marker SHALL count as unfinished. A link bullet is not a task. These are the rules by which OpenSpec 2.3.0 counts its own tasks. A task list glob that matches no file, or a matching file with no task, SHALL fail.

The criterion SHALL NOT change the run's status. A run that skipped its workflow is still scored on what it produced, and the report shows how often that happened.

#### Scenario: A shortcut run is visible
- **WHEN** a spec-kit run passes every hidden test and no file matches `specs/*/tasks.md`
- **THEN** `workflow-complete` is `fail` and names that glob, and the run stays `ok`

#### Scenario: An unfinished task list is visible
- **WHEN** an arm's task list file holds 5 checked and 2 unchecked tasks at the end of the run
- **THEN** `workflow-complete` is `fail`, names the file and `5/7`, and the run's status does not change

#### Scenario: An unusual marker is an unfinished task
- **WHEN** the task list file holds six `- [x]` lines and one of `- [~] 2.3 deferred`, `- [] 2.3`, `+ [ ] 2.3` or `1. [ ] 2.3`
- **THEN** `workflow-complete` is `fail` and names `6/7`

#### Scenario: A link bullet is not a task
- **WHEN** the task list file holds six `- [x]` lines and the line `- [A](https://example.com)`
- **THEN** `workflow-complete` is `pass` with 6 of 6 tasks

#### Scenario: A file with no task is not a finished task list
- **WHEN** the arm's task list glob matches a file that holds no task
- **THEN** `workflow-complete` is `fail` and names the file

#### Scenario: A task list that cannot be read is unobserved
- **WHEN** the arm's task list glob matches a file that cannot be read, and no other matching file holds an unfinished task
- **THEN** `workflow-complete` is `unobserved` with the reason

#### Scenario: An arm without a task list is judged on its globs alone
- **WHEN** an Interlock run leaves `openspec/changes/add-sold-out/tasks.md` with unchecked tasks, and the arm declares no task list
- **THEN** `workflow-complete` is `pass`, as before this requirement named task lists
