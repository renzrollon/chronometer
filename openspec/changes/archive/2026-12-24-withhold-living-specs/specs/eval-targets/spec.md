# Spec Delta

## ADDED Requirements

### Requirement: Living-spec directories
A target MAY declare `livingSpecDirs`, a list of directories that hold its living specs, relative to the checkout root. Each SHALL be a plain relative path with no wildcard, and none SHALL lie inside another. Griddle SHALL declare `openspec`. Kettle SHALL declare none.

#### Scenario: Griddle declares its folder
- **WHEN** griddle's declaration is validated
- **THEN** it is accepted, and its `livingSpecDirs` holds `openspec` alone

#### Scenario: Snapshots keep their ids
- **WHEN** `targets/griddle/target.json` is compared with the one shipped before this change
- **THEN** only `livingSpecDirs` was added, so every griddle snapshot, its oracle cache entry and its dependency entry keep their ids

#### Scenario: An unusable directory is refused
- **WHEN** a target declares a living-spec directory that is absolute, holds a `..` segment, holds a wildcard, is the checkout root, or lies inside another declared one
- **THEN** the declaration is refused, and the message names the entry

#### Scenario: Kettle is unchanged
- **WHEN** `targets/kettle/target.json` is compared with the one shipped before this change
- **THEN** the two are byte-identical

### Requirement: No declared path lies in a living-spec directory
A target declaration SHALL be refused when a test, source, frozen, required-allowed or install-input path of it could lie inside a living-spec directory or hold one, and when its project directory or its dependency directory is a living-spec directory or lies inside one. No path that a grader takes from the declaration is then in a withheld directory. A living-spec directory MAY lie inside the project directory.

#### Scenario: A directory that holds source is refused
- **WHEN** a target declares the living-spec directory `hub` and a source path of `hub/src/**`
- **THEN** the declaration is refused, and the message names `livingSpecDirs`, the directory and the source path

#### Scenario: A path that could reach inside is refused
- **WHEN** a target declares a living-spec directory and a test path that begins with a wildcard, such as `**/*.test.ts`
- **THEN** the declaration is refused, because the path cannot be shown to stay outside the directory

#### Scenario: A project at the checkout root may declare one
- **WHEN** a target whose project directory is `.` and whose source paths are `src/**` declares the living-spec directory `openspec`
- **THEN** the declaration is accepted

#### Scenario: A directory that holds the project is refused
- **WHEN** a target whose project directory is `docs/app` declares the living-spec directory `docs`
- **THEN** the declaration is refused, and the message names `livingSpecDirs`, the directory and the project directory

### Requirement: A note for a copy without the living specs
A target that declares living-spec directories MAY have a second note, `targets/<name>/CLAUDE.withheld.md`. It SHALL be appended after the session note, and only in a run whose living specs are withheld. It SHALL NOT name an arm or favour one, and SHALL NOT say how to work without the specs. A target without living-spec directories SHALL have none.

#### Scenario: Only a copy without the specs gets it
- **WHEN** `vibe` and `openspec` are scaffolded for one griddle task in a phase that lists only `openspec` under `livingSpecsFor`
- **THEN** the `CLAUDE.md` of `vibe` holds the second note, and that of `openspec` does not

#### Scenario: A target without living-spec directories has none
- **WHEN** a target that declares no `livingSpecDirs` has a `CLAUDE.withheld.md` beside its declaration
- **THEN** the target set is refused, and the message names the file

### Requirement: Griddle's note for a copy without the living specs
Griddle SHALL have a second note. It SHALL say that the specs and the change history that the instruction file describes are not part of this copy, and that every other rule of that file still applies, and nothing else. It SHALL NOT write the folder's path, because `openspec` is also the name of an arm.

#### Scenario: It says what is missing and no more
- **WHEN** griddle's second note is read
- **THEN** it says that the specs and the change history are not part of this copy and that every other rule still applies, and it holds no advice on what to work from

#### Scenario: It names no arm
- **WHEN** griddle's second note is read
- **THEN** no name of a folder under `arms/` occurs in it, not even inside a path, and neither does a command from any arm's steps

#### Scenario: The note is in no snapshot
- **WHEN** a griddle snapshot is built
- **THEN** its instruction file is byte-identical to the starting commit's, and it holds none of the second note

## MODIFIED Requirements

### Requirement: A target's session note
A target MAY have a session note, `targets/<name>/CLAUDE.append.md`, read from the directory its declaration came from. The note SHALL be the same for every arm, and SHALL NOT name an arm or favour one. Kettle SHALL have none.

#### Scenario: Every arm gets the same note
- **WHEN** the four arms of the comparison are scaffolded for one griddle task in a phase that withholds no living specs
- **THEN** the text between the repository's own instructions and the arm's block is byte-identical in all four

#### Scenario: The session note is the same in both groups
- **WHEN** the four arms of the comparison are scaffolded for one griddle task in a phase that withholds the living specs from two of them
- **THEN** the session note's own text is byte-identical in all four, and only the two withheld copies hold the second note after it (see "A note for a copy without the living specs")

#### Scenario: A target without a note changes nothing
- **WHEN** an arm is scaffolded for a kettle task
- **THEN** the committed `CLAUDE.md` is byte-identical to the one the same recipe gave before this change

#### Scenario: The snapshot still equals its commit
- **WHEN** a griddle snapshot is built
- **THEN** its instruction file is byte-identical to the starting commit's, and the note is in no snapshot
