# Spec Delta

## ADDED Requirements

### Requirement: Files under a withheld directory are artifacts
In a run whose `meta.json` records its living specs as withheld (`run-driver`, "Rows record the living specs"), every changed path under a recorded directory SHALL be an artifact: in no scope count or class, and listed with its bytes by the artifacts criterion. The arm's tree never held that directory, so what is there at the end is the workflow's own. Every other run SHALL be graded as before.

#### Scenario: The OpenSpec CLI makes its folder again
- **WHEN** a run that records `openspec` as withheld adds `openspec/config.yaml` and `openspec/changes/x/tasks.md`, changes nothing else outside its allowed paths, and is graded under version 2 of the graders' rules
- **THEN** scope is `pass` and counts neither file, and the artifacts criterion lists both

#### Scenario: A run that kept its specs
- **WHEN** a run that records `openspec` as kept adds the same two files
- **THEN** scope is `fail` and names `openspec/config.yaml` under other edits, and the artifacts criterion lists `openspec/changes/x/tasks.md` alone

#### Scenario: A run without the record
- **WHEN** a stored run whose `meta.json` holds no `livingSpecs` adds the same two files and is graded again
- **THEN** its scope and artifacts criteria are those of the run that kept its specs

#### Scenario: A path beside the directory
- **WHEN** a run that records `openspec` as withheld adds `openspec-notes/a.md`, which its task does not allow
- **THEN** scope is `fail` and names that file

#### Scenario: A malformed record
- **WHEN** a `meta.json` holds a `livingSpecs` that is neither null nor a known state with a list of directories
- **THEN** the run is refused and `livingSpecs` is named, and nothing is graded
